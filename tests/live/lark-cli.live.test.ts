import { describe, expect, it } from "vitest";
import { createJobApplication, updateJobApplication } from "../../packages/core/src/index";
import { loadConfig } from "../../apps/sync-server/src/config";
import { LarkCliAdapter } from "../../apps/sync-server/src/lark-cli";

describe("真实飞书 CLI 多维表格验收", () => {
  it("新增、更新并读回同一条真实记录", async () => {
    const config = (await loadConfig()).larkCli;
    if (!config) throw new Error("缺少 lark-cli 配置，请先在配置中心连接多维表格");
    const adapter = new LarkCliAdapter(config);
    const existingRecordId = process.env.JOBTRACKER_LIVE_RECORD_ID;
    if (existingRecordId) {
      const readback = JSON.stringify(await adapter.get(existingRecordId));
      expect(readback).toContain(process.env.JOBTRACKER_LIVE_MARKER || "OJT-CLI-LIVE");
      expect(readback).toContain("一面");
      console.log(`真实验收记录复核通过：${existingRecordId}，Base：${config.baseUrl}`);
      return;
    }
    const marker = `[OJT-CLI-LIVE-${Date.now()}]`;
    const record = createJobApplication({
      company: marker,
      role: "JobTracker 真实验收记录",
      city: "上海",
      recruitmentType: "社招",
      channel: "JobTracker E2E",
      jobUrl: `https://example.invalid/job/${Date.now()}`,
      status: "已投递",
      notes: "此记录用于确认浏览器插件到飞书 CLI 的真实链路"
    });
    const { remoteRecordId } = await adapter.create(record);
    expect(remoteRecordId).toBeTruthy();

    const updated = updateJobApplication(record, { status: "一面", notes: `${marker} 新增、更新、读回均成功` });
    await adapter.update(remoteRecordId, updated);
    const readback = await pollReadback(adapter, remoteRecordId, "一面");
    expect(readback).toContain(marker);
    expect(readback).toContain("一面");
    console.log(`真实验收记录：${remoteRecordId}，Base：${config.baseUrl}`);
  }, 120_000);
});

async function pollReadback(adapter: LarkCliAdapter, recordId: string, expected: string): Promise<string> {
  let latest = "";
  for (let attempt = 0; attempt < 10; attempt += 1) {
    latest = JSON.stringify(await adapter.get(recordId));
    if (latest.includes(expected)) return latest;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return latest;
}
