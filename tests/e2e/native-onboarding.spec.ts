import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const workspace = path.resolve(import.meta.dirname, "../..");
const extensionPath = path.join(workspace, "apps/extension/dist");
const testData = path.join(import.meta.dirname, `.onboarding-tmp-${process.pid}`);
const statePath = path.join(testData, "lark-state.json");
const extensionId = "ipjihlapbenhmknppokdojbnjpgeahma";
let context: BrowserContext;

test.beforeAll(async () => {
  await mkdir(testData, { recursive: true });
  await writeFile(statePath, JSON.stringify({ profile: false, authorized: false }));
  process.env.JOBTRACKER_DATA_DIR = testData;
  process.env.LARK_CLI_ENTRY = path.join(workspace, "tests/fixtures/lark-cli-onboarding-mock.mjs");
  process.env.LARK_MOCK_STATE = statePath;
  context = await chromium.launchPersistentContext(path.join(testData, "chrome-profile"), {
    executablePath: process.env.PLAYWRIGHT_CHROME_PATH || chromium.executablePath(),
    headless: false,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`]
  });
});

test.afterAll(async () => {
  await context?.close();
  delete process.env.JOBTRACKER_DATA_DIR;
  delete process.env.LARK_CLI_ENTRY;
  delete process.env.LARK_MOCK_STATE;
  await rm(testData, { recursive: true, force: true });
});

test("首次连接自动完成 CLI profile、官方授权和 Base 配置", async () => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  expect(new URL(worker.url()).host).toBe(extensionId);
  const openedUrls: string[] = [];
  const profilePages = new Set<object>();
  const authPages = new Set<object>();
  context.on("page", (page) => {
    const remember = (url: string) => {
      openedUrls.push(url);
      if (url.startsWith("https://open.feishu.cn/page/cli")) profilePages.add(page);
      if (url.startsWith("https://accounts.feishu.cn/device")) authPages.add(page);
    };
    remember(page.url());
    page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) remember(frame.url()); });
  });

  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);
  await settings.getByRole("button", { name: "连接飞书", exact: true }).click();
  await expect(settings.locator("#health")).toHaveText("连接成功", { timeout: 30_000 });
  await expect.poll(() => [
    ...openedUrls,
    ...context.pages().map((page) => page.url())
  ].some((url) => url.startsWith("https://open.feishu.cn/page/cli"))).toBe(true);
  await expect.poll(() => [
    ...openedUrls,
    ...context.pages().map((page) => page.url())
  ].some((url) => url.startsWith("https://accounts.feishu.cn/device"))).toBe(true);
  expect(profilePages.size).toBe(1);
  expect(authPages.size).toBe(1);
  const state = JSON.parse(await (await import("node:fs/promises")).readFile(statePath, "utf8")) as { baseCreated?: boolean };
  expect(state.baseCreated).toBe(true);
  await expect(settings.locator("#base-panel")).toBeHidden();
  await expect(settings.locator("#host-step-state")).toHaveText("本机助手可用");
  await expect(settings.locator("#feishu-step-state")).toHaveText("飞书已授权");
  await expect(settings.locator("#base-step-state")).toHaveText("多维表格已连接");
  await context.route("https://example.feishu.cn/**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html",
    body: "<!doctype html><title>测试多维表格</title><h1>测试多维表格</h1>"
  }));
  await settings.getByRole("button", { name: "打开飞书表格 ↗" }).click();
  await expect.poll(() => [
    ...openedUrls,
    ...context.pages().map((page) => page.url())
  ].join("\n")).toContain("example.feishu.cn");
  await settings.screenshot({ path: path.join(workspace, "output/playwright/native-onboarding.png"), fullPage: true });
  for (const page of context.pages().filter((item) => item !== settings)) await page.close().catch(() => undefined);
  await settings.close();
});
