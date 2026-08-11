import type { JobApplication, RecruitmentType } from "@jobtracker/core";
import type { ParsedJobPage } from "@jobtracker/parsers";
import type { SyncTaskRequest } from "@jobtracker/sync-contract";

const RECORDS_KEY = "openJobTracker.records.v1";
const OUTBOX_KEY = "openJobTracker.outbox.v1";
const SETTINGS_KEY = "openJobTracker.settings.v1";
const DRAFTS_KEY = "openJobTracker.drafts.v1";
const PICKED_CAPTURE_KEY = "openJobTracker.pickedCapture.v1";

export interface JobFormDraft {
  sourceUrl: string;
  values: Record<string, string>;
  dirtyFields?: string[];
  updatedAt: string;
  candidateState?: {
    /** @deprecated v0.2 migration only; new drafts persist selectedIds. */
    removedIds?: string[];
    selectedIds?: string[];
    activeId?: string;
    valuesById?: Record<string, Record<string, string>>;
  };
}

export interface PickedCapture {
  sourceUrl: string;
  data: ParsedJobPage;
  createdAt: string;
}

export interface ExtensionSettings {
  autoSync: boolean;
  showSalary: boolean;
  defaultRecruitmentType: RecruitmentType | "";
  defaultTags: string[];
  disabledParsers: string[];
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  autoSync: true,
  showSalary: false,
  defaultRecruitmentType: "校招",
  defaultTags: ["秋招"],
  disabledParsers: []
};

export async function getRecords(): Promise<JobApplication[]> {
  const value = await storageGet(RECORDS_KEY);
  return Array.isArray(value) ? value as JobApplication[] : [];
}

export async function setRecords(records: JobApplication[]): Promise<void> {
  await storageSet(RECORDS_KEY, records);
}

export async function getOutbox(): Promise<SyncTaskRequest[]> {
  const value = await storageGet(OUTBOX_KEY);
  return Array.isArray(value) ? value as SyncTaskRequest[] : [];
}

export async function setOutbox(tasks: SyncTaskRequest[]): Promise<void> {
  await storageSet(OUTBOX_KEY, tasks);
}

export async function getSettings(): Promise<ExtensionSettings> {
  const value = await storageGet(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(value && typeof value === "object" ? value as Partial<ExtensionSettings> : {}) };
}

export async function setSettings(settings: ExtensionSettings): Promise<void> {
  await storageSet(SETTINGS_KEY, settings);
}

export async function getDraft(sourceUrl: string): Promise<JobFormDraft | undefined> {
  return (await draftMap())[sourceUrl];
}

export async function setDraft(draft: JobFormDraft): Promise<void> {
  const drafts = await draftMap();
  drafts[draft.sourceUrl] = draft;
  const recent = Object.fromEntries(
    Object.entries(drafts)
      .sort(([, left], [, right]) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, 50)
  );
  await storageSet(DRAFTS_KEY, recent);
}

export async function clearDraft(sourceUrl: string): Promise<void> {
  const drafts = await draftMap();
  delete drafts[sourceUrl];
  await storageSet(DRAFTS_KEY, drafts);
}

export async function getPickedCapture(sourceUrl: string): Promise<PickedCapture | undefined> {
  const value = await storageGet(PICKED_CAPTURE_KEY);
  if (!value || typeof value !== "object") return undefined;
  const picked = value as PickedCapture;
  if (picked.sourceUrl !== sourceUrl) return undefined;
  if (Date.now() - Date.parse(picked.createdAt) > 10 * 60_000) {
    await storageSet(PICKED_CAPTURE_KEY, undefined);
    return undefined;
  }
  return picked;
}

export async function setPickedCapture(capture: PickedCapture): Promise<void> {
  await storageSet(PICKED_CAPTURE_KEY, capture);
}

export async function clearPickedCapture(): Promise<void> {
  await storageSet(PICKED_CAPTURE_KEY, undefined);
}

async function draftMap(): Promise<Record<string, JobFormDraft>> {
  const value = await storageGet(DRAFTS_KEY);
  return value && typeof value === "object" ? value as Record<string, JobFormDraft> : {};
}

async function storageGet(key: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(key, (result) => {
      const error = chrome.runtime.lastError;
      if (error) reject(error);
      else resolve(result[key]);
    });
  });
}

async function storageSet(key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set({ [key]: value }, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(error);
      else resolve();
    });
  });
}
