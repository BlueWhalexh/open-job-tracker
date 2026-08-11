import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { loadConfig, saveConfig } from "../../apps/sync-server/src/config";

const workspace = path.resolve(import.meta.dirname, "../..");
const extensionPath = path.join(workspace, "apps/extension/dist");
const testData = path.join(import.meta.dirname, `.native-tmp-${process.pid}`);
const expectedExtensionId = "ipjihlapbenhmknppokdojbnjpgeahma";
let context: BrowserContext;
let fixtures: Server;
let fixtureUrl: string;

test.beforeAll(async () => {
  await mkdir(testData, { recursive: true });
  process.env.JOBTRACKER_DATA_DIR = testData;
  process.env.LARK_CLI_ENTRY = path.join(workspace, "tests/fixtures/lark-cli-mock.mjs");
  const config = await loadConfig();
  config.feishu = undefined;
  config.larkCli = { baseUrl: "https://example.feishu.cn/base/e2e?table=tbl_e2e", baseToken: "bas_e2e", tableId: "tbl_e2e", profile: "jobtracker" };
  await saveConfig(config);

  fixtures = createServer((_request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    const posting = JSON.stringify({ "@context": "https://schema.org", "@type": "JobPosting", title: "Native Messaging 后端工程师", hiringOrganization: { name: "本机助手验收公司" }, jobLocation: { address: { addressLocality: "上海" } } });
    response.end(`<!doctype html><html><head><title>Native Messaging 测试职位</title><script type="application/ld+json">${posting}</script></head><body><main><h1>Native Messaging 后端工程师</h1></main></body></html>`);
  });
  fixtureUrl = await listen(fixtures);
  context = await chromium.launchPersistentContext(path.join(testData, "chrome-profile"), {
    executablePath: process.env.PLAYWRIGHT_CHROME_PATH || chromium.executablePath(),
    headless: false,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`]
  });
});

test.afterAll(async () => {
  await context?.close();
  await close(fixtures);
  delete process.env.JOBTRACKER_DATA_DIR;
  delete process.env.LARK_CLI_ENTRY;
  await rm(testData, { recursive: true, force: true });
});

test("真实 Native Messaging Host 可按需启动并完成职位同步", async () => {
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  expect(new URL(worker.url()).host).toBe(expectedExtensionId);

  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${expectedExtensionId}/settings.html`);
  await expect(settings.locator("#host-step-state")).toHaveText("已安装 · 按需启动");
  await expect(settings.locator("#health")).toContainText("连接可用");
  await expect(settings.locator("body")).not.toContainText("127.0.0.1");
  await expect(settings.locator("body")).not.toContainText("配对码");

  const jobUrl = `${fixtureUrl}/jobs/native-host-e2e`;
  const source = await context.newPage();
  await source.goto(jobUrl);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${expectedExtensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await expect(popup.getByLabel("公司")).toHaveValue("本机助手验收公司");
  await expect(popup.getByLabel("职位", { exact: true })).toHaveValue("Native Messaging 后端工程师");
  await popup.getByRole("button", { name: "保存到工作台并同步" }).click();
  await expect(popup.locator("#save-state")).toContainText("已同步到飞书");

  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${expectedExtensionId}/dashboard.html`);
  const row = dashboard.locator("tr", { hasText: "Native Messaging 后端工程师" });
  await expect(row).toContainText("已同步");
  await expect(row).toContainText("本机助手验收公司");

  await settings.screenshot({ path: path.join(workspace, "output/playwright/native-messaging-settings.png"), fullPage: true });
  await settings.close();
  await popup.close();
  await dashboard.close();
  await source.close();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("测试服务启动失败");
  return `http://127.0.0.1:${address.port}`;
}
async function close(server?: Server): Promise<void> {
  if (!server?.listening) return;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
