import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createJobApplication } from "@jobtracker/core";
import { createDefaultLarkBase, DEFAULT_CLI_FIELD_DEFINITIONS, LarkCliAdapter, larkCliProfileExists, larkCliStatus, parseLarkCliOutput, resolveLarkBase, toCliFields } from "./lark-cli";

const previousEntry = process.env.LARK_CLI_ENTRY;

beforeEach(() => {
  process.env.LARK_CLI_ENTRY = path.resolve(import.meta.dirname, "../../../tests/fixtures/lark-cli-mock.mjs");
});

afterEach(() => {
  if (previousEntry) process.env.LARK_CLI_ENTRY = previousEntry;
  else delete process.env.LARK_CLI_ENTRY;
});

test("检测 CLI 登录态并解析 Base 链接", async () => {
  expect((await larkCliStatus() as { verified: boolean }).verified).toBe(true);
  await expect(larkCliProfileExists()).resolves.toBe(true);
  await expect(resolveLarkBase("https://example.feishu.cn/base/bas_e2e?table=tbl_e2e")).resolves.toMatchObject({
    baseToken: "bas_e2e",
    tableId: "tbl_e2e"
  });
});

test("一次创建带推荐 schema 的求职 Base", async () => {
  let pending: unknown;
  await expect(createDefaultLarkBase("jobtracker", async (value) => { pending = value; })).resolves.toEqual({
    baseUrl: "https://example.feishu.cn/base/bas_created",
    baseToken: "bas_created",
    tableId: "tbl_created",
    profile: "jobtracker"
  });
  expect(pending).toEqual({
    baseUrl: "https://example.feishu.cn/base/bas_created",
    baseToken: "bas_created",
    profile: "jobtracker"
  });
});

test("通过 lark-cli 新增和更新记录", async () => {
  const adapter = new LarkCliAdapter({ baseUrl: "https://example.feishu.cn/base/bas_e2e?table=tbl_e2e", baseToken: "bas_e2e", tableId: "tbl_e2e", profile: "jobtracker" });
  const record = createJobApplication({ company: "星海科技", role: "Java 工程师", jobUrl: "https://jobs.example/1", status: "已投递", statusUpdatedAt: "2026-08-04", source: { site: "generic", capturedAt: new Date().toISOString(), parserVersion: "test" } });
  await expect(adapter.create(record)).resolves.toEqual({ remoteRecordId: "rec_cli_e2e" });
  await expect(adapter.update("rec_existing", record)).resolves.toBeUndefined();
});

test("按 Base 字段类型创建 schema，并输出兼容 CLI 的日期和链接值", () => {
  expect(DEFAULT_CLI_FIELD_DEFINITIONS.jobUrl).toMatchObject({ type: "text", style: { type: "url" } });
  expect(DEFAULT_CLI_FIELD_DEFINITIONS.appliedAt).toMatchObject({ type: "datetime" });
  expect(DEFAULT_CLI_FIELD_DEFINITIONS.status).toMatchObject({ type: "select", multiple: false });
  const record = createJobApplication({
    company: "百度",
    role: "全栈开发工程师",
    jobUrl: "https://talent.baidu.com/jobs/1",
    appliedAt: "2026-08-11",
    tags: ["秋招", "重点"]
  }, new Date("2026-08-11T08:09:10.000Z"));
  expect(toCliFields(record)).toMatchObject({
    职位链接: "https://talent.baidu.com/jobs/1",
    投递日期: "2026-08-11 00:00:00",
    状态更新时间: "2026-08-11 00:00:00",
    标签: "秋招, 重点",
    创建时间: "2026-08-11 16:09:10"
  });
});

test("忽略 CLI 更新提示并提取完整 JSON", () => {
  expect(parseLarkCliOutput("lark-cli version update available\n{\"ok\":true,\"data\":[\"上海\"]}\n"))
    .toEqual({ ok: true, data: ["上海"] });
  expect(() => parseLarkCliOutput("lark-cli returned no payload")).toThrow("未返回可解析的 JSON");
});
