import type { JobApplication } from "@jobtracker/core";

export const SYNC_PROTOCOL_VERSION = 1;

export interface PairRequest {
  code: string;
  extensionId: string;
}

export interface PairResponse {
  token: string;
  serverVersion: string;
}

export interface SyncTaskRequest {
  protocolVersion: typeof SYNC_PROTOCOL_VERSION;
  taskId: string;
  record: JobApplication;
}

export interface SyncTaskAccepted {
  taskId: string;
  status: "pending" | "syncing" | "synced" | "failed";
  acceptedVersion: number;
}

export interface SyncTaskResult extends SyncTaskAccepted {
  remoteRecordId?: string;
  lastError?: string;
  updatedAt: string;
}

export interface HealthResult {
  ok: boolean;
  version: string;
  configured: boolean;
  queue: { pending: number; failed: number };
}

export const NATIVE_HOST_NAME = "com.openjobtracker.native_host";
export const NATIVE_PROTOCOL_VERSION = 1;

export type NativeConnectStatus = "connected" | "waiting_profile" | "waiting_auth" | "base_required" | "error";

export interface NativeConnectResult {
  status: NativeConnectStatus;
  verificationUrl?: string;
  baseUrl?: string;
  error?: string;
}

export type NativeRequest =
  | { requestId: string; protocolVersion: typeof NATIVE_PROTOCOL_VERSION; method: "health" }
  | { requestId: string; protocolVersion: typeof NATIVE_PROTOCOL_VERSION; method: "sync-task"; task: SyncTaskRequest }
  | { requestId: string; protocolVersion: typeof NATIVE_PROTOCOL_VERSION; method: "connect" }
  | { requestId: string; protocolVersion: typeof NATIVE_PROTOCOL_VERSION; method: "connect-status" }
  | { requestId: string; protocolVersion: typeof NATIVE_PROTOCOL_VERSION; method: "create-default-base" }
  | { requestId: string; protocolVersion: typeof NATIVE_PROTOCOL_VERSION; method: "configure-base"; baseUrl: string }
  | { requestId: string; protocolVersion: typeof NATIVE_PROTOCOL_VERSION; method: "diagnostics" };

export interface NativeResponse<T = unknown> {
  requestId: string;
  ok: boolean;
  result?: T;
  error?: string;
}
