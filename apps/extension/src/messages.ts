import type { JobApplication, JobApplicationInput } from "@jobtracker/core";
import type { ParsedJobPage } from "@jobtracker/parsers";
import type { JobFormDraft } from "./storage";

export type ExtensionMessage =
  | { type: "capture-page" }
  | { type: "start-page-picker" }
  | { type: "save-record"; input: JobApplicationInput; sync: boolean; replaceId?: string; allowDuplicate?: boolean }
  | { type: "update-record"; id: string; changes: Partial<JobApplication> }
  | { type: "delete-record"; id: string }
  | { type: "get-records" }
  | { type: "save-draft"; draft: JobFormDraft }
  | { type: "get-draft"; sourceUrl: string }
  | { type: "clear-draft"; sourceUrl: string }
  | { type: "sync-now"; id?: string }
  | { type: "check-service" }
  | { type: "connect-feishu" }
  | { type: "get-connect-feishu-status" }
  | { type: "create-default-feishu-base" }
  | { type: "configure-feishu-base"; baseUrl: string }
  | { type: "open-feishu-base" }
  | { type: "open-dashboard" }
  | { type: "open-settings" }
  | { type: "open-startup-help" }
  | { type: "open-setup" };

export interface CaptureResponse {
  ok: boolean;
  data?: ParsedJobPage;
  error?: string;
}
