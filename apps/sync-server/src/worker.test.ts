import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { rm } from "node:fs/promises";
import path from "node:path";
import { createJobApplication, updateJobApplication } from "@jobtracker/core";
import { SYNC_PROTOCOL_VERSION } from "@jobtracker/sync-contract";
import { loadConfig, saveConfig } from "./config";
import { SyncQueue } from "./queue";
import { SyncWorker } from "./worker";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  delete process.env.JOBTRACKER_DATA_DIR;
  for (const directory of temporaryDirectories.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe("durable sync worker", () => {
  it("keeps only the newest content version for a task", async () => {
    const directory = await temporaryDirectory("version");
    const queue = new SyncQueue(path.join(directory, "queue.sqlite"));
    const first = createJobApplication({ company: "示例", role: "后端", jobUrl: "https://example.com/1" });
    const second = updateJobApplication(first, { notes: "最新版本" });
    queue.enqueue({ protocolVersion: SYNC_PROTOCOL_VERSION, taskId: first.id, record: second });
    queue.enqueue({ protocolVersion: SYNC_PROTOCOL_VERSION, taskId: first.id, record: first });
    expect(queue.get(first.id)?.acceptedVersion).toBe(2);
    queue.close();
  });

  it("retries a temporary Feishu failure and keeps a single remote record", async () => {
    const directory = await temporaryDirectory("retry");
    let recordAttempts = 0;
    let created = 0;
    const server = createServer((request, response) => {
      response.setHeader("content-type", "application/json");
      if (request.url?.includes("tenant_access_token")) return response.end(JSON.stringify({ code: 0, tenant_access_token: "token", expire: 7200 }));
      if (request.method === "POST" && request.url?.endsWith("/records")) {
        recordAttempts += 1;
        if (recordAttempts === 1) {
          response.statusCode = 503;
          return response.end(JSON.stringify({ code: 503, msg: "temporary" }));
        }
        created += 1;
        return response.end(JSON.stringify({ code: 0, data: { record: { record_id: "rec-retry" } } }));
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ code: 404, msg: "not found" }));
    });
    const baseUrl = await listen(server);
    try {
      const config = await loadConfig();
      config.feishu = { appId: "app", appSecret: "secret", appToken: "base", tableId: "table", baseUrl };
      config.retry = { maxAttempts: 3, baseDelayMs: 20 };
      await saveConfig(config);
      const queue = new SyncQueue(path.join(directory, "queue.sqlite"));
      const record = createJobApplication({ company: "示例", role: "后端", jobUrl: "https://example.com/retry" });
      queue.enqueue({ protocolVersion: SYNC_PROTOCOL_VERSION, taskId: record.id, record });
      const worker = new SyncWorker(queue);
      await expect(worker.tick()).resolves.toBe(false);
      expect(queue.get(record.id)?.status).toBe("failed");
      await new Promise((resolve) => setTimeout(resolve, 300));
      await expect(worker.tick()).resolves.toBe(true);
      expect(queue.get(record.id)).toMatchObject({ status: "synced", remoteRecordId: "rec-retry" });
      expect(created).toBe(1);
      queue.close();
    } finally {
      await close(server);
    }
  });
});

async function temporaryDirectory(label: string): Promise<string> {
  const directory = path.resolve(`apps/sync-server/.tmp-test-${label}-${process.pid}-${Date.now()}`);
  temporaryDirectories.push(directory);
  process.env.JOBTRACKER_DATA_DIR = directory;
  return directory;
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("mock server failed");
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
