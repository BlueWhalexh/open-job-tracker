import { describe, expect, it } from "vitest";
import { createJobApplication, updateJobApplication } from "../../packages/core/src/index";
import { FeishuAdapter } from "../../packages/feishu-adapter/src/index";
import { loadConfig } from "../../apps/sync-server/src/config";

type LiveConfig = ConstructorParameters<typeof FeishuAdapter>[0];
const localConfig = await loadConfig();
const hasEnvironmentConfig = Boolean(
  process.env.FEISHU_APP_ID
  && process.env.FEISHU_APP_SECRET
  && process.env.FEISHU_APP_TOKEN
  && process.env.FEISHU_TABLE_ID
);

describe.skipIf(!hasEnvironmentConfig && !localConfig.feishu)("真实飞书多维表格验收", () => {
  it("具备本机配置中心或环境变量提供的真实验收配置", async () => {
    await expect(resolveLiveConfig()).resolves.toMatchObject({
      appId: expect.any(String),
      appSecret: expect.any(String),
      appToken: expect.any(String),
      tableId: expect.any(String)
    });
  });

  it("新增、更新并按配置清理真实记录", async () => {
    const adapter = new FeishuAdapter(await resolveLiveConfig());
    const marker = `[OJT-LIVE-${Date.now()}]`;
    const record = createJobApplication({
      company: marker,
      role: "真实飞书验收记录",
      jobUrl: `https://example.invalid/job/${Date.now()}`,
      status: "已投递",
      notes: "此记录由 Open Job Tracker 真实验收自动创建"
    });
    const { remoteRecordId } = await adapter.create(record);
    expect(remoteRecordId).toBeTruthy();
    try {
      const updated = updateJobApplication(record, { status: "一面", notes: `${marker} 更新成功` });
      await expect(adapter.update(remoteRecordId, updated)).resolves.toBeUndefined();
    } finally {
      if (process.env.JOBTRACKER_LIVE_KEEP !== "1") await adapter.delete(remoteRecordId);
    }
  });
});

async function resolveLiveConfig(): Promise<LiveConfig> {
  const local = hasEnvironmentConfig ? undefined : localConfig.feishu;
  const config: LiveConfig = {
    appId: process.env.FEISHU_APP_ID || local?.appId || "",
    appSecret: process.env.FEISHU_APP_SECRET || local?.appSecret || "",
    appToken: process.env.FEISHU_APP_TOKEN || local?.appToken || "",
    tableId: process.env.FEISHU_TABLE_ID || local?.tableId || "",
    baseUrl: process.env.FEISHU_BASE_URL || local?.baseUrl || undefined,
    fieldMap: local?.fieldMap
  };
  const missing = Object.entries(config).filter(([key, value]) => key !== "baseUrl" && key !== "fieldMap" && !value).map(([key]) => key);
  if (missing.length) throw new Error(`缺少真实飞书配置：${missing.join(", ")}。请先运行 jobtracker setup。`);
  return config;
}
