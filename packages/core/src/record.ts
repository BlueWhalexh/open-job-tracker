import {
  APPLICATION_STATUSES,
  type ApplicationStatus,
  type JobApplication,
  type JobApplicationInput
} from "./types";

const URL_TRACKING_PARAMETERS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "from",
  "source"
]);

export function createJobApplication(
  input: JobApplicationInput,
  now = new Date()
): JobApplication {
  const timestamp = now.toISOString();
  const today = timestamp.slice(0, 10);
  const status = normalizeStatus(input.status);

  return {
    id: input.id?.trim() || crypto.randomUUID(),
    company: clean(input.company),
    role: clean(input.role),
    city: optionalClean(input.city),
    recruitmentType: input.recruitmentType,
    channel: optionalClean(input.channel),
    jobUrl: normalizeJobUrl(input.jobUrl),
    status,
    appliedAt: input.appliedAt || (status === "收藏" || status === "待投递" ? undefined : today),
    statusUpdatedAt: input.statusUpdatedAt || today,
    salary: optionalClean(input.salary),
    notes: optionalClean(input.notes),
    tags: normalizeTags(input.tags),
    source: {
      site: input.source?.site || "generic",
      capturedAt: input.source?.capturedAt || timestamp,
      parserVersion: input.source?.parserVersion || "0.1.0"
    },
    sync: {
      status: input.sync?.status || "pending",
      remoteRecordId: optionalClean(input.sync?.remoteRecordId),
      taskId: optionalClean(input.sync?.taskId),
      contentVersion: input.sync?.contentVersion || 1,
      lastSyncedAt: input.sync?.lastSyncedAt,
      lastError: optionalClean(input.sync?.lastError)
    },
    createdAt: input.createdAt || timestamp,
    updatedAt: input.updatedAt || timestamp
  };
}

export function updateJobApplication(
  current: JobApplication,
  changes: Partial<JobApplication>,
  now = new Date()
): JobApplication {
  const next = createJobApplication(
    {
      ...current,
      ...changes,
      id: current.id,
      source: { ...current.source, ...changes.source },
      sync: {
        ...current.sync,
        ...changes.sync,
        status: "pending",
        contentVersion: current.sync.contentVersion + 1,
        lastError: undefined
      },
      createdAt: current.createdAt,
      updatedAt: now.toISOString()
    },
    now
  );

  if (changes.status && changes.status !== current.status && !changes.statusUpdatedAt) {
    next.statusUpdatedAt = now.toISOString().slice(0, 10);
  }
  return next;
}

export function normalizeJobUrl(value: string): string {
  const raw = clean(value);
  if (!raw) return "";
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (URL_TRACKING_PARAMETERS.has(key.toLowerCase())) {
        url.searchParams.delete(key);
      }
    }
    url.pathname = url.pathname.replace(/\/$/, "") || "/";
    return url.toString();
  } catch {
    return raw;
  }
}

export function duplicateKey(record: Pick<JobApplication, "company" | "role" | "recruitmentType" | "appliedAt" | "jobUrl">): string {
  const normalizedUrl = normalizeJobUrl(record.jobUrl);
  // Application-history pages legitimately contain several positions under
  // one URL, while detail pages should still update the same record even when
  // the user corrects its title.
  if (normalizedUrl) {
    const normalized = normalizedUrl.toLowerCase();
    const collectionPage = /\/(?:apply|history|applications?|records?|deliver(?:y|ies)|submissions?|center)(?:\/|$)/i.test(new URL(normalizedUrl).pathname);
    return collectionPage
      ? [
          `url:${normalized}`,
          `role:${clean(record.role).toLocaleLowerCase("zh-CN")}`,
          `type:${clean(record.recruitmentType).toLocaleLowerCase("zh-CN")}`,
          `date:${clean(record.appliedAt)}`
        ].join("|")
      : `url:${normalized}`;
  }
  return [record.company, record.role, record.recruitmentType, record.appliedAt]
    .map((value) => clean(value).toLocaleLowerCase("zh-CN"))
    .join("|");
}

export function findDuplicate(
  records: JobApplication[],
  candidate: Pick<JobApplication, "company" | "role" | "recruitmentType" | "appliedAt" | "jobUrl">
): JobApplication | undefined {
  const key = duplicateKey(candidate);
  return records.find((record) => duplicateKey(record) === key);
}

function normalizeStatus(value: unknown): ApplicationStatus {
  return APPLICATION_STATUSES.includes(value as ApplicationStatus)
    ? (value as ApplicationStatus)
    : "已投递";
}

function normalizeTags(tags: string[] | undefined): string[] {
  return [...new Set((tags || []).map(clean).filter(Boolean))];
}

function clean(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function optionalClean(value: unknown): string | undefined {
  const result = clean(value);
  return result || undefined;
}
