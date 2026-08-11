import { FeishuAdapter, FeishuError } from "@jobtracker/feishu-adapter";
import { loadConfig } from "./config";
import { LarkCliAdapter } from "./lark-cli";
import type { SyncQueue } from "./queue";

export class SyncWorker {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly queue: SyncQueue) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 1_000);
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(): Promise<boolean> {
    if (this.running) return false;
    const task = this.queue.claimNext();
    if (!task) return false;
    this.running = true;
    try {
      const config = await loadConfig();
      if (!config.feishu && !config.larkCli) throw new Error("飞书尚未配置，请运行 jobtracker setup");
      const adapter = config.larkCli ? new LarkCliAdapter(config.larkCli) : new FeishuAdapter(config.feishu!);
      let remoteRecordId = task.remoteRecordId || task.record.sync.remoteRecordId;
      if (remoteRecordId) {
        await adapter.update(remoteRecordId, task.record);
      } else {
        remoteRecordId = (await adapter.create(task.record)).remoteRecordId;
      }
      this.queue.markSynced(task.taskId, task.contentVersion, remoteRecordId);
      return true;
    } catch (error) {
      const config = await loadConfig();
      const attempts = task.attempts + 1;
      const retryable = !(error instanceof FeishuError) || error.retryable;
      const shouldRetry = retryable && attempts < config.retry.maxAttempts;
      const delay = shouldRetry
        ? Math.min(60_000, config.retry.baseDelayMs * (2 ** Math.max(0, attempts - 1))) + Math.floor(Math.random() * 250)
        : 365 * 24 * 60 * 60 * 1000;
      this.queue.markFailed(
        task.taskId,
        task.contentVersion,
        error instanceof Error ? error.message : String(error),
        Date.now() + delay
      );
      return false;
    } finally {
      this.running = false;
    }
  }
}
