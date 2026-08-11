import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { rm } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "../../apps/sync-server/src/config";
import { LarkCliAdapter } from "../../apps/sync-server/src/lark-cli";

const extensionPath = path.resolve("apps/extension/dist");
const expectedExtensionId = "ipjihlapbenhmknppokdojbnjpgeahma";
const profilePath = path.resolve("tmp", "live-e2e", `native-chrome-${process.pid}`);

test("浏览器扩展经过 Native Host 新增、更新并读回真实飞书记录", async () => {
  const config = await loadConfig();
  if (!config.larkCli) throw new Error("缺少 lark-cli Base 配置");

  const context = await chromium.launchPersistentContext(
    profilePath,
    {
      executablePath: process.env.PLAYWRIGHT_CHROME_PATH || chromium.executablePath(),
      headless: false,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`
      ]
    }
  );

  try {
    const extensionId = await resolveExtensionId(context);
    expect(extensionId).toBe(expectedExtensionId);
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/settings.html`);
    await expect(page.locator("#host-step-state")).toContainText("按需启动");
    await expect(page.locator("#health")).toContainText("连接可用");
    await expect(page.locator("body")).not.toContainText("127.0.0.1");
    await expect(page.locator("body")).not.toContainText("配对码");

    const marker = `[OJT-EXT-LIVE-${Date.now()}]`;
    const created = await runtimeMessage(page, {
      type: "save-record",
      sync: true,
      input: {
        company: marker,
        role: "浏览器到飞书真实验收",
        city: "上海",
        recruitmentType: "校招",
        channel: "JobTracker Live E2E",
        jobUrl: `https://example.invalid/jobtracker-live/${Date.now()}`,
        status: "已投递",
        notes: `${marker} 扩展新增`
      }
    });
    expect(created.ok).toBe(true);
    const localRecord = await waitForSyncedRecord(page, (created.record as LiveRecord).id);

    const updated = await runtimeMessage(page, {
      type: "update-record",
      id: localRecord.id,
      changes: { status: "一面", notes: `${marker} 扩展新增、更新、读回均成功` }
    });
    expect(updated.ok).toBe(true);
    const synced = await waitForSyncedRecord(page, localRecord.id);
    expect(synced.sync.remoteRecordId).toBe(localRecord.sync.remoteRecordId);

    await page.waitForTimeout(1_000);
    const readback = JSON.stringify(await new LarkCliAdapter(config.larkCli).get(synced.sync.remoteRecordId!));
    expect(readback).toContain(marker);
    expect(readback).toContain("一面");
    expect(readback).toContain("上海");
    expect(readback).toContain("校招");
    console.log(`真实扩展链路验收记录：${synced.sync.remoteRecordId}`);
  } finally {
    await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 5_000))]);
    await rm(profilePath, { recursive: true, force: true });
  }
});

interface LiveRecord {
  id: string;
  status: string;
  sync: { status: string; remoteRecordId?: string };
}

async function resolveExtensionId(context: BrowserContext): Promise<string> {
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  return new URL(worker.url()).host;
}

async function runtimeMessage(page: Page, message: Record<string, unknown>): Promise<Record<string, unknown>> {
  return page.evaluate((payload) => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, (response) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(response);
    });
  }), message);
}

async function waitForSyncedRecord(page: Page, id: string): Promise<LiveRecord> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const response = await runtimeMessage(page, { type: "get-records" });
    const record = (response.records as LiveRecord[]).find((item) => item.id === id);
    if (record?.sync.status === "synced" && record.sync.remoteRecordId) return record;
    if (record?.sync.status === "failed") throw new Error("真实扩展同步失败");
    await page.waitForTimeout(500);
  }
  throw new Error("等待真实飞书同步超时");
}
