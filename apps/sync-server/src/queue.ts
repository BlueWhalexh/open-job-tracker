import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { JobApplication } from "@jobtracker/core";
import type { SyncTaskRequest, SyncTaskResult } from "@jobtracker/sync-contract";

interface TaskRow {
  task_id: string;
  record_json: string;
  content_version: number;
  status: SyncTaskResult["status"];
  remote_record_id: string | null;
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
  updated_at: string;
}

export interface ClaimedTask {
  taskId: string;
  record: JobApplication;
  contentVersion: number;
  remoteRecordId?: string;
  attempts: number;
}

export class SyncQueue {
  private readonly db: DatabaseSync;

  constructor(filename: string) {
    mkdirSync(path.dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sync_tasks (
        task_id TEXT PRIMARY KEY,
        record_json TEXT NOT NULL,
        content_version INTEGER NOT NULL,
        status TEXT NOT NULL,
        remote_record_id TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sync_tasks_ready
        ON sync_tasks(status, next_attempt_at, updated_at);
    `);
    this.db.exec("UPDATE sync_tasks SET status='pending' WHERE status='syncing';");
  }

  enqueue(task: SyncTaskRequest): SyncTaskResult {
    const existing = this.row(task.taskId);
    if (existing && existing.content_version > task.record.sync.contentVersion) {
      return toResult(existing);
    }
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO sync_tasks (
        task_id, record_json, content_version, status, remote_record_id,
        attempts, next_attempt_at, last_error, updated_at
      ) VALUES (?, ?, ?, 'pending', ?, 0, 0, NULL, ?)
      ON CONFLICT(task_id) DO UPDATE SET
        record_json=excluded.record_json,
        content_version=excluded.content_version,
        status='pending',
        remote_record_id=COALESCE(sync_tasks.remote_record_id, excluded.remote_record_id),
        attempts=0,
        next_attempt_at=0,
        last_error=NULL,
        updated_at=excluded.updated_at
      WHERE excluded.content_version >= sync_tasks.content_version
    `).run(
      task.taskId,
      JSON.stringify(task.record),
      task.record.sync.contentVersion,
      task.record.sync.remoteRecordId || null,
      now
    );
    return this.get(task.taskId)!;
  }

  claimNext(): ClaimedTask | undefined {
    const row = this.db.prepare(`
      SELECT * FROM sync_tasks
      WHERE status IN ('pending', 'failed') AND next_attempt_at <= ?
      ORDER BY updated_at ASC LIMIT 1
    `).get(Date.now()) as TaskRow | undefined;
    if (!row) return undefined;
    this.db.prepare("UPDATE sync_tasks SET status='syncing', updated_at=? WHERE task_id=?")
      .run(new Date().toISOString(), row.task_id);
    return {
      taskId: row.task_id,
      record: JSON.parse(row.record_json) as JobApplication,
      contentVersion: row.content_version,
      remoteRecordId: row.remote_record_id || undefined,
      attempts: row.attempts
    };
  }

  markSynced(taskId: string, contentVersion: number, remoteRecordId: string): void {
    this.db.prepare(`
      UPDATE sync_tasks SET status='synced', remote_record_id=?, last_error=NULL,
        next_attempt_at=0, updated_at=?
      WHERE task_id=? AND content_version=?
    `).run(remoteRecordId, new Date().toISOString(), taskId, contentVersion);
  }

  markFailed(taskId: string, contentVersion: number, error: string, retryAt: number): void {
    this.db.prepare(`
      UPDATE sync_tasks SET status='failed', attempts=attempts+1, last_error=?,
        next_attempt_at=?, updated_at=?
      WHERE task_id=? AND content_version=?
    `).run(redact(error), retryAt, new Date().toISOString(), taskId, contentVersion);
  }

  get(taskId: string): SyncTaskResult | undefined {
    const row = this.row(taskId);
    return row ? toResult(row) : undefined;
  }

  counts(): { pending: number; failed: number } {
    const rows = this.db.prepare("SELECT status, COUNT(*) count FROM sync_tasks GROUP BY status").all() as Array<{ status: string; count: number }>;
    return {
      pending: rows.filter((row) => row.status === "pending" || row.status === "syncing").reduce((sum, row) => sum + Number(row.count), 0),
      failed: Number(rows.find((row) => row.status === "failed")?.count || 0)
    };
  }

  retryAll(): number {
    const result = this.db.prepare("UPDATE sync_tasks SET status='pending', next_attempt_at=0, last_error=NULL WHERE status='failed'").run();
    return Number(result.changes);
  }

  recent(limit = 20): SyncTaskResult[] {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db.prepare(`SELECT * FROM sync_tasks ORDER BY updated_at DESC LIMIT ${safeLimit}`).all() as unknown as TaskRow[];
    return rows.map(toResult);
  }

  close(): void {
    this.db.close();
  }

  private row(taskId: string): TaskRow | undefined {
    return this.db.prepare("SELECT * FROM sync_tasks WHERE task_id=?").get(taskId) as TaskRow | undefined;
  }
}

function toResult(row: TaskRow): SyncTaskResult {
  return {
    taskId: row.task_id,
    status: row.status,
    acceptedVersion: row.content_version,
    remoteRecordId: row.remote_record_id || undefined,
    lastError: row.last_error || undefined,
    updatedAt: row.updated_at
  };
}

function redact(message: string): string {
  return message
    .replace(/(app[_ -]?secret|authorization|token)["'=:\s]+[^\s,"']+/gi, "$1=***")
    .slice(0, 500);
}
