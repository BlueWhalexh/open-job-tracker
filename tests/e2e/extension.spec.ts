import { expect, test, chromium, type BrowserContext, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { loadConfig, saveConfig } from "../../apps/sync-server/src/config";
import { startServer } from "../../apps/sync-server/src/server";

const workspace = path.resolve(import.meta.dirname, "../..");
const extensionPath = path.join(workspace, "apps/extension/dist");
const testData = path.join(import.meta.dirname, `.tmp-${process.pid}`);
const screenshotDir = path.join(workspace, "output/playwright");
const syncPort = 17329;
const execFileAsync = promisify(execFile);
const expectedExtensionId = "ipjihlapbenhmknppokdojbnjpgeahma";
const nativeManifestPath = path.join(process.env.LOCALAPPDATA || "", "Programs", "OpenJobTracker", "com.openjobtracker.native_host.json");
const remoteRecords = new Map<string, Record<string, unknown>>();
const mockFields = new Set(["公司", "职位"]);
let context: BrowserContext;
let mockFeishu: Server;
let fixtures: Server;
let syncServer: Awaited<ReturnType<typeof startServer>>;
let extensionId: string;
let fixturePort: number;
let larkVerified = false;

test.beforeAll(async () => {
  await mkdir(testData, { recursive: true });
  await mkdir(screenshotDir, { recursive: true });
  process.env.JOBTRACKER_DATA_DIR = testData;
  process.env.LARK_CLI_ENTRY = path.join(workspace, "tests/fixtures/lark-cli-mock.mjs");
  await registerNativeHost();
  mockFeishu = createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    response.setHeader("content-type", "application/json");
    if (url.pathname.endsWith("/tenant_access_token/internal")) {
      return response.end(JSON.stringify({ code: 0, tenant_access_token: "e2e-token", expire: 7200 }));
    }
    if (url.pathname.endsWith("/fields")) {
      if (request.method === "POST") {
        const field = await jsonBody(request) as { field_name: string };
        mockFields.add(field.field_name);
        return response.end(JSON.stringify({ code: 0, data: { field: { field_name: field.field_name } } }));
      }
      return response.end(JSON.stringify({ code: 0, data: { items: [...mockFields].map((field_name) => ({ field_name })) } }));
    }
    const recordMatch = url.pathname.match(/\/records(?:\/([^/]+))?$/);
    if (recordMatch && request.method === "POST") {
      const fields = (await jsonBody(request) as { fields: Record<string, unknown> }).fields;
      const id = `rec-${remoteRecords.size + 1}`;
      remoteRecords.set(id, fields);
      return response.end(JSON.stringify({ code: 0, data: { record: { record_id: id, fields } } }));
    }
    if (recordMatch?.[1] && request.method === "PUT") {
      const fields = (await jsonBody(request) as { fields: Record<string, unknown> }).fields;
      remoteRecords.set(recordMatch[1], fields);
      return response.end(JSON.stringify({ code: 0, data: { record: { record_id: recordMatch[1], fields } } }));
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ code: 404, msg: "not found" }));
  });
  const mockAddress = await listen(mockFeishu);

  const config = await loadConfig();
  config.port = syncPort;
  config.feishu = {
    appId: "e2e-app",
    appSecret: "e2e-secret",
    appToken: "e2e-base",
    tableId: "e2e-table",
    baseUrl: mockAddress
  };
  config.retry = { maxAttempts: 3, baseDelayMs: 50 };
  await saveConfig(config);
  syncServer = await startServer({
    port: syncPort,
    larkRuntime: {
      profileExists: async () => true,
      status: async () => ({ available: true, verified: larkVerified, identities: { user: { userName: "不应显示的测试身份" } } }),
      startLogin: async () => ({ verificationUrl: `http://jobs.localhost:${fixturePort}/feishu-official-authorize`, deviceCode: "e2e-device" }),
      finishLogin: async () => { larkVerified = true; return { ok: true }; }
    }
  });

  fixtures = createServer((request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    const host = request.headers.host || "";
    if (host.startsWith("nowcoder.localhost")) return response.end(nowcoderFixture());
    if (host.startsWith("boss.localhost")) return response.end(bossFixture());
    if (host.startsWith("baidu.localhost")) return response.end(baiduApplicationsFixture());
    if (host.startsWith("oppo.localhost")) return response.end(oppoApplicationsFixture());
    if (host.startsWith("netease.localhost")) return response.end(neteaseApplicationsFixture());
    if (host.startsWith("dynamic.localhost")) return response.end(dynamicJobFixture());
    if (host.startsWith("opaque.localhost")) return response.end(opaqueJobFixture());
    return response.end(companyFixture());
  });
  const fixtureAddress = await listen(fixtures);
  fixturePort = Number(new URL(fixtureAddress).port);

  context = await chromium.launchPersistentContext(path.join(testData, "chrome-profile"), {
    executablePath: process.env.PLAYWRIGHT_CHROME_PATH || chromium.executablePath(),
    headless: false,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessRestrictions,BlockInsecurePrivateNetworkRequests"
    ]
  });
  await context.grantPermissions(["local-network-access"]);
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  extensionId = new URL(worker.url()).host;
  expect(extensionId).toBe(expectedExtensionId);
});

test.afterAll(async () => {
  await context?.close();
  await registerNativeHost().catch(() => undefined);
  await syncServer?.close();
  await close(fixtures);
  await close(mockFeishu);
  delete process.env.JOBTRACKER_DATA_DIR;
  delete process.env.LARK_CLI_ENTRY;
  await rm(testData, { recursive: true, force: true });
});

test("本机助手自动启动并解析四类招聘页面", async () => {
  const settings = await context.newPage();
  settings.on("console", (entry) => console.log(`[settings:${entry.type()}] ${entry.text()}`));
  settings.on("requestfailed", (request) => console.log(`[settings:requestfailed] ${request.url()} ${request.failure()?.errorText}`));
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);
  await expect(settings.getByLabel("默认招聘类型")).toHaveValue("校招");
  await expect(settings.getByLabel("默认标签")).toHaveValue("秋招");
  await settings.getByRole("button", { name: "连接飞书", exact: true }).click();
  await expect(settings.locator("#health")).toContainText("连接成功");
  await expect(settings.locator("#host-step-state")).toHaveText("本机助手可用");
  await expect(settings.locator("body")).not.toContainText("127.0.0.1");
  await expect(settings.locator("body")).not.toContainText("配对码");

  const cases = [
    { url: `http://nowcoder.localhost:${fixturePort}/jobs/detail/1001`, company: "星海科技", role: "Java 后端开发工程师" },
    { url: `http://boss.localhost:${fixturePort}/job_detail/2002.html`, company: "云杉网络", role: "平台研发工程师" },
    { url: `http://jobs.localhost:${fixturePort}/jobs/3003`, company: "远山机器人", role: "后端研发实习生" }
  ];
  for (const item of cases) {
    const source = await context.newPage();
    await source.goto(item.url);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(item.url)}`);
    await expect(popup.locator("#form-readiness")).toContainText("可随时手动填写");
    await expect(popup.getByLabel("公司")).toHaveValue(item.company);
    await expect(popup.getByLabel("职位", { exact: true })).toHaveValue(item.role);
    await expect(popup.getByLabel("标签")).toHaveValue("秋招");
    await popup.close();
    await source.close();
  }

  const listUrl = `http://baidu.localhost:${fixturePort}/campus/center`;
  const listSource = await context.newPage();
  await listSource.goto(listUrl);
  const listPopup = await context.newPage();
  await listPopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(listUrl)}`);
  await expect(listPopup.getByLabel("公司")).toHaveValue("百度");
  await expect(listPopup.locator("#candidate-count")).toHaveText("2/2 已勾选");
  await expect(listPopup.getByLabel("职位", { exact: true })).toHaveValue("全栈开发工程师");
  await expect(listPopup.getByLabel("城市", { exact: true })).toHaveValue("深圳");
  await expect(listPopup.getByLabel("招聘类型")).toHaveValue("校招");
  await listPopup.setViewportSize({ width: 620, height: 760 });
  await listPopup.screenshot({ path: path.join(screenshotDir, "baidu-candidates.png") });
  await expect(listPopup.getByLabel("投递日期")).toHaveValue("2026-08-11");
  await listPopup.getByRole("button", { name: "选择职位：后端开发实习生" }).click();
  await expect(listPopup.getByLabel("职位", { exact: true })).toHaveValue("后端开发实习生");
  await expect(listPopup.getByLabel("城市", { exact: true })).toHaveValue("北京");
  await expect(listPopup.getByLabel("当前状态")).toHaveValue("已拒绝");
  await expect(listPopup.getByLabel("投递日期")).toHaveValue("2026-03-10");
  await expect(listPopup.getByLabel("招聘类型")).toHaveValue("实习");
  await listPopup.getByRole("checkbox", { name: "保存职位：后端开发实习生" }).uncheck();
  await expect(listPopup.locator("#candidate-count")).toHaveText("1/2 已勾选");
  await expect(listPopup.getByLabel("职位", { exact: true })).toHaveValue("后端开发实习生");
  await expect(listPopup.locator("#draft-state")).toContainText("草稿已保存");
  await listPopup.screenshot({ path: path.join(screenshotDir, "baidu-candidate-selection.png") });
  await listPopup.close();
  const reopenedListPopup = await context.newPage();
  await reopenedListPopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(listUrl)}`);
  await expect(reopenedListPopup.locator("#candidate-count")).toHaveText("1/2 已勾选");
  await expect(reopenedListPopup.getByRole("checkbox", { name: "保存职位：后端开发实习生" })).not.toBeChecked();
  await reopenedListPopup.getByRole("checkbox", { name: "保存职位：后端开发实习生" }).check();
  await expect(reopenedListPopup.locator("#candidate-count")).toHaveText("2/2 已勾选");
  await reopenedListPopup.close();
  await listSource.close();

  const oppoUrl = `http://oppo.localhost:${fixturePort}/university/oppo/center/history`;
  const oppoSource = await context.newPage();
  await oppoSource.goto(oppoUrl);
  const oppoPopup = await context.newPage();
  await oppoPopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(oppoUrl)}`);
  await expect(oppoPopup.getByLabel("公司")).toHaveValue("OPPO");
  await expect(oppoPopup.locator("#candidate-count")).toHaveText("2/2 已勾选");
  await expect(oppoPopup.getByLabel("职位", { exact: true })).toHaveValue("AI全栈工程师");
  await expect(oppoPopup.getByLabel("城市", { exact: true })).toHaveValue("深圳");
  await expect(oppoPopup.getByRole("group", { name: "识别到的城市选项" }).getByRole("button", { name: "南京" })).toBeVisible();
  await expect(oppoPopup.getByLabel("招聘类型")).toHaveValue("校招");
  await expect(oppoPopup.getByLabel("当前状态")).toHaveValue("简历筛选");
  await oppoPopup.getByRole("button", { name: "选择职位：应用工程师" }).click();
  await expect(oppoPopup.getByLabel("城市", { exact: true })).toHaveValue("深圳");
  await oppoPopup.close();
  await oppoSource.close();

  const neteaseUrl = `http://netease.localhost:${fixturePort}/app/personal/apply`;
  const neteaseSource = await context.newPage();
  await neteaseSource.goto(neteaseUrl);
  const neteasePopup = await context.newPage();
  await neteasePopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(neteaseUrl)}`);
  const neteaseTruth = [
    { label: "平台开发工程师（平台产品）", date: "2026-03-11", status: "已拒绝", recruitmentType: "实习" },
    { label: "AI应用开发工程师", date: "2026-03-10", status: "已拒绝", recruitmentType: "实习" },
    { label: "AI应用工程师", date: "2026-08-10", status: "简历筛选", recruitmentType: "校招" },
    { label: "平台开发工程师（平台产品）", date: "2026-08-10", status: "简历筛选", recruitmentType: "校招" }
  ];
  await expect(neteasePopup.getByLabel("公司")).toHaveValue("网易互娱");
  await expect(neteasePopup.locator("#candidate-count")).toHaveText("4/4 已勾选");
  for (const [index, truth] of neteaseTruth.entries()) {
    await neteasePopup.getByRole("button", { name: `选择职位：${truth.label}` }).nth(index === 3 ? 1 : 0).click();
    await expect(neteasePopup.getByLabel("职位", { exact: true })).toHaveValue(truth.label);
    await expect(neteasePopup.getByLabel("城市", { exact: true })).toHaveValue("");
    await expect(neteasePopup.getByLabel("投递日期")).toHaveValue(truth.date);
    await expect(neteasePopup.getByLabel("当前状态")).toHaveValue(truth.status);
    await expect(neteasePopup.getByLabel("招聘类型")).toHaveValue(truth.recruitmentType);
  }
  await expect(neteasePopup.getByLabel("标签")).toHaveValue("秋招");
  await neteasePopup.setViewportSize({ width: 620, height: 760 });
  await neteasePopup.screenshot({ path: path.join(screenshotDir, "netease-candidates.png") });
  await neteasePopup.getByRole("button", { name: "保存 4 条到工作台" }).click();
  await expect(neteasePopup.locator("#save-state")).toContainText("已保存 4 条到工作台");
  await neteasePopup.screenshot({ path: path.join(screenshotDir, "netease-batch-saved.png") });
  await neteasePopup.close();
  await neteaseSource.close();
});

test("配置中心诊断连接并补齐默认字段", async ({ page }) => {
  const config = await loadConfig();
  await page.goto(`http://127.0.0.1:${syncPort}/setup?token=${encodeURIComponent(config.setupToken)}`);
  await page.getByRole("button", { name: "测试连接" }).click();
  await expect(page.locator("#diagnostic-panel")).toContainText("连接正常");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "补齐默认字段" }).click();
  await expect(page.locator("#diagnostic-panel")).toContainText("字段检查完成");
  expect(mockFields.size).toBeGreaterThan(2);
});

test("未知站点支持 SPA 稳定识别和页面点选回退", async () => {
  const dynamicUrl = `http://dynamic.localhost:${fixturePort}/portal`;
  const dynamicSource = await context.newPage();
  await dynamicSource.goto(dynamicUrl);
  const dynamicPopup = await context.newPage();
  await dynamicPopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(dynamicUrl)}`);
  await expect(dynamicPopup.getByLabel("职位", { exact: true })).toHaveValue("云原生平台");
  await expect(dynamicPopup.getByLabel("城市", { exact: true })).toHaveValue("武汉");
  await dynamicPopup.close();
  await dynamicSource.close();

  const opaqueUrl = `http://opaque.localhost:${fixturePort}/opaque`;
  const opaqueSource = await context.newPage();
  await opaqueSource.goto(opaqueUrl);
  const firstPopup = await context.newPage();
  await firstPopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(opaqueUrl)}`);
  await expect(firstPopup.getByLabel("职位", { exact: true })).not.toHaveValue("量化策略");
  await firstPopup.getByRole("button", { name: "从页面点选" }).click();
  await expect(opaqueSource.locator('[data-ojt-picker="notice"]')).toBeVisible();
  await opaqueSource.locator("#opaque-card b").hover();
  await opaqueSource.locator("#opaque-card b").click();
  await expect(opaqueSource.locator('[data-ojt-picker="success"]')).toContainText("职位卡片已选中");

  const pickedPopup = await context.newPage();
  await pickedPopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(opaqueUrl)}`);
  await expect(pickedPopup.locator("#capture-state")).toContainText("已载入你从页面点选的职位卡片");
  await expect(pickedPopup.getByLabel("职位", { exact: true })).toHaveValue("量化策略");
  await expect(pickedPopup.getByLabel("城市", { exact: true })).toHaveValue("杭州");
  await pickedPopup.setViewportSize({ width: 620, height: 760 });
  await pickedPopup.screenshot({ path: path.join(screenshotDir, "universal-page-picker.png") });
  await pickedPopup.close();
  await opaqueSource.close();
});

test("未保存的职位表单会按职位链接缓存，关闭后重新打开仍可继续填写", async () => {
  const jobUrl = `http://nowcoder.localhost:${fixturePort}/jobs/detail/draft-1001`;
  const source = await context.newPage();
  await source.goto(jobUrl);

  const firstPopup = await context.newPage();
  await firstPopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await firstPopup.getByLabel("职位", { exact: true }).fill("草稿中的 Java 职位");
  await firstPopup.getByLabel("备注").fill("下次打开还要继续填写");
  await firstPopup.close();

  const reopenedPopup = await context.newPage();
  await reopenedPopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await expect(reopenedPopup.getByLabel("职位", { exact: true })).toHaveValue("草稿中的 Java 职位");
  await expect(reopenedPopup.getByLabel("备注")).toHaveValue("下次打开还要继续填写");
  await expect(reopenedPopup.locator("#draft-state")).toContainText("已恢复草稿");

  await reopenedPopup.getByRole("button", { name: "只保存到工作台" }).click();
  await expect(reopenedPopup.getByRole("button", { name: "已保存到工作台" })).toBeVisible();
  await expect(reopenedPopup.locator("#save-state")).toContainText("已正式保存到工作台");
  await reopenedPopup.close();

  const afterSavePopup = await context.newPage();
  await afterSavePopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await expect(afterSavePopup.locator("#draft-state")).not.toContainText("已恢复草稿");

  await afterSavePopup.close();
  await source.close();
});

test("真实扩展入口不带 source 参数时立即关闭也不会丢草稿", async () => {
  const jobUrl = `http://boss.localhost:${fixturePort}/job_detail/real-popup-draft.html`;
  const source = await context.newPage();
  await source.goto(jobUrl);
  await source.bringToFront();

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.getByLabel("备注").fill("真实入口立即关闭仍需恢复");
  await popup.close();

  await source.bringToFront();
  const reopened = await context.newPage();
  await reopened.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(reopened.getByLabel("备注")).toHaveValue("真实入口立即关闭仍需恢复");
  await reopened.getByRole("button", { name: "只保存到工作台" }).click();
  await expect(reopened.locator("#save-state")).toContainText("已正式保存到工作台");

  await reopened.close();
  await source.close();
});

test("本机助手注册失效时保留任务，并可重新安装后恢复", async () => {
  await new Promise((resolve) => setTimeout(resolve, 5_500));
  await unregisterNativeHost();
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);
  await expect(settings.locator("#health")).toContainText("本机助手不可用");
  await expect(settings.locator("#flow-copy")).toContainText("安装 JobTracker.cmd");

  const jobUrl = `http://jobs.localhost:${fixturePort}/jobs/native-host-recovery`;
  const source = await context.newPage();
  await source.goto(jobUrl);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await popup.getByRole("button", { name: "保存到工作台并同步" }).click();
  await expect(popup.locator("#save-state")).toContainText("飞书尚未同步");

  await registerNativeHost();
  await settings.locator("#retry-host").click();
  await expect(settings.locator("#host-step-state")).toContainText("按需启动");
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  const row = dashboard.locator("tr", { hasText: "后端研发实习生" }).first();
  await row.getByRole("button", { name: "重新同步" }).click();
  await expect(row).toContainText("已同步");
  await settings.close(); await source.close(); await popup.close(); await dashboard.close();
});

test("设置页只暴露按需本机助手与飞书配置", async () => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);
  await expect(settings.locator("#host-step-state")).toContainText("按需启动");
  await expect(settings.locator("#connection-steps")).toContainText("飞书授权");
  await expect(settings.locator("#connection-steps")).toContainText("多维表格");
  await expect(settings.getByRole("button", { name: "打开飞书表格 ↗" })).toBeVisible();
  await expect(settings.locator("body")).not.toContainText("服务地址");
  await expect(settings.locator("body")).not.toContainText("配对码");
  await expect(settings.locator("body")).not.toContainText("启动 JobTracker.cmd");
  await settings.screenshot({ path: path.join(screenshotDir, "native-settings.png"), fullPage: true });
  await settings.close();
});

test("人工修改后本地保存并新增、更新同一条飞书记录", async () => {
  remoteRecords.clear();
  const jobUrl = `http://nowcoder.localhost:${fixturePort}/jobs/detail/1001`;
  const source = await context.newPage();
  await source.goto(jobUrl);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await popup.getByLabel("职位", { exact: true }).fill("Java 后端开发工程师（人工确认）");
  await popup.getByLabel("备注").fill("E2E 人工备注");
  await popup.getByRole("button", { name: "重新识别" }).click();
  await expect(popup.getByLabel("职位", { exact: true })).toHaveValue("Java 后端开发工程师（人工确认）");
  await popup.getByRole("button", { name: "保存到工作台并同步" }).click();
  await expect(popup.getByRole("button", { name: "已保存并同步" })).toBeVisible();
  await expect(popup.locator("#save-state")).toContainText("已同步到飞书");

  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await expect(dashboard.locator("tbody")).toContainText("Java 后端开发工程师（人工确认）");
  await expect.poll(() => remoteRecords.size).toBe(1);
  await expect.poll(() => [...remoteRecords.values()][0]?.["职位"]).toBe("Java 后端开发工程师（人工确认）");
  await expect.poll(async () => dashboard.locator(".sync-badge").first().textContent()).toContain("已同步");

  await dashboard.locator(".status-select").first().selectOption("一面");
  await expect.poll(() => remoteRecords.size).toBe(1);
  await expect.poll(() => [...remoteRecords.values()][0]?.["状态"]).toBe("一面");

  const duplicatePopup = await context.newPage();
  await duplicatePopup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await duplicatePopup.getByLabel("备注").fill("重复捕获后更新");
  duplicatePopup.once("dialog", (dialog) => dialog.accept());
  await duplicatePopup.getByRole("button", { name: "保存到工作台并同步" }).click();
  await expect(duplicatePopup.locator("#capture-state")).toContainText("已保存");
  await expect.poll(() => remoteRecords.size).toBe(1);

  await source.close();
  await popup.close();
  await duplicatePopup.close();
  await dashboard.close();
});

test("仅保存本地时不依赖本机助手或飞书", async () => {
  const jobUrl = `http://boss.localhost:${fixturePort}/job_detail/offline.html`;
  const source = await context.newPage();
  await source.goto(jobUrl);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await popup.getByLabel("职位", { exact: true }).fill("离线保存验证职位");
  await popup.getByRole("button", { name: "只保存到工作台" }).click();
  await expect(popup.locator("#capture-state")).toContainText("已保存在本地");

  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  const row = dashboard.locator("tr", { hasText: "离线保存验证职位" });
  await expect(row).toContainText("仅本地");
  await source.close(); await popup.close(); await dashboard.close();
});

test("筛选没有结果时显示独立空态并可一键清除", async () => {
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await dashboard.getByRole("searchbox", { name: "搜索求职记录" }).fill("一定不存在的公司名称");
  await expect(dashboard.locator("#filtered-empty")).toBeVisible();
  await expect(dashboard.locator("#filtered-empty")).toContainText("没有符合当前条件的记录");
  await dashboard.getByRole("button", { name: "清除全部筛选" }).click();
  await expect(dashboard.locator("tbody tr").first()).toBeVisible();
  await dashboard.close();
});

test("关闭自动同步后仍可通过工作台手动同步", async () => {
  remoteRecords.clear();
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);
  await expect(settings.locator("#host-step-state")).toContainText("按需启动");
  await settings.getByLabel("自动同步").uncheck();
  await expect(settings.locator("#message")).toContainText("偏好已自动保存");

  const jobUrl = `http://boss.localhost:${fixturePort}/job_detail/manual-sync.html`;
  const source = await context.newPage();
  await source.goto(jobUrl);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await popup.getByLabel("职位", { exact: true }).fill("手动同步专用职位");
  await popup.getByRole("button", { name: "只保存到工作台" }).click();
  await expect(popup.locator("#save-state")).toContainText("仅保存在本机");
  await expect.poll(() => [...remoteRecords.values()].some((fields) => fields["职位"] === "手动同步专用职位"), { timeout: 800 }).toBe(false);

  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await dashboard.getByRole("button", { name: /同步/ }).first().click();
  await expect.poll(() => [...remoteRecords.values()].some((fields) => fields["职位"] === "手动同步专用职位")).toBe(true);

  await settings.getByLabel("自动同步").check();
  await expect(settings.locator("#message")).toContainText("偏好已自动保存");
  await settings.close(); await source.close(); await popup.close(); await dashboard.close();
});

test("生成四个核心产品页面的真实浏览器验收截图", async () => {
  larkVerified = true;
  const jobUrl = `http://nowcoder.localhost:${fixturePort}/jobs/detail/screenshot`;
  const source = await context.newPage();
  await source.goto(jobUrl);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 620, height: 760 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html?source=${encodeURIComponent(jobUrl)}`);
  await expect(popup.locator("#form-readiness")).toBeVisible();
  await popup.screenshot({ path: path.join(screenshotDir, "popup.png") });
  await popup.getByRole("button", { name: "只保存到工作台" }).click();
  await expect(popup.locator("#save-state")).toContainText("已正式保存到工作台");
  await expect(popup.getByRole("button", { name: "已保存到工作台" })).toBeEnabled();
  await expect.poll(() => popup.locator("#local-save").evaluate((button) => getComputedStyle(button).backgroundColor)).toBe("rgb(23, 107, 82)");
  await popup.screenshot({ path: path.join(screenshotDir, "popup-saved.png") });

  const dashboard = await context.newPage();
  await dashboard.setViewportSize({ width: 1440, height: 1000 });
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await expect(dashboard.locator("#sync-summary")).toBeVisible();
  await expect(dashboard.locator("tbody")).toContainText("Java 后端开发工程师");
  await dashboard.screenshot({ path: path.join(screenshotDir, "dashboard.png"), fullPage: true });

  const settings = await context.newPage();
  await settings.setViewportSize({ width: 1100, height: 1000 });
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);
  await expect(settings.locator("#host-step-state")).toContainText("按需启动");
  await expect(settings.locator("#connection-steps")).toBeVisible();
  await settings.screenshot({ path: path.join(screenshotDir, "settings.png"), fullPage: true });
  await settings.setViewportSize({ width: 375, height: 812 });
  await expect.poll(() => settings.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await settings.screenshot({ path: path.join(screenshotDir, "settings-mobile.png"), fullPage: true });
  await settings.setViewportSize({ width: 812, height: 375 });
  await expect.poll(() => settings.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await source.close(); await popup.close(); await dashboard.close(); await settings.close();
});

function nowcoderFixture(): string {
  return `<!doctype html><html><head><title>Java 后端开发工程师 - 星海科技</title></head><body><h1 class="job-title">Java 后端开发工程师</h1><a class="company-name">星海科技</a><span class="job-address">上海·浦东新区</span><span class="job-salary">20-30K</span><p>2027 届校园招聘</p></body></html>`;
}
function bossFixture(): string {
  return `<!doctype html><html><body><section class="job-banner"><h1 class="name">平台研发工程师</h1><span class="salary">18-25K</span><p class="job-info">深圳·南山区</p></section><aside class="company-info"><a class="name">云杉网络</a></aside><p>社会招聘</p></body></html>`;
}
function companyFixture(): string {
  const posting = JSON.stringify({ "@context": "https://schema.org", "@type": "JobPosting", title: "后端研发实习生", hiringOrganization: { name: "远山机器人" }, employmentType: "INTERN", jobLocation: { address: { addressLocality: "杭州" } } });
  return `<!doctype html><html><head><script type="application/ld+json">${posting}</script></head><body><h1>后端研发实习生</h1></body></html>`;
}
function baiduApplicationsFixture(): string {
  return `<!doctype html><html><head><title>百度校园招聘</title></head><body><header><h1>百度校园招聘</h1><nav><h3>个人中心</h3><h3>校园招聘</h3></nav></header><main><section class="profile-card"><h2>测试用户</h2><div>国籍/地区 中国</div><div>移动电话 152****4561</div><div>电子邮件 user@example.com</div></section><section><h2>我的简历</h2><div>查看简历</div></section><section><h2>投递记录 - 2条</h2><div><div><div>深圳-全栈开发工程师(J103964)</div><div>深圳市　投递时间：2026-08-11</div><div>投递简历　简历筛选　面试　OFFER评估　入职</div></div></div><div><div><div>后端开发实习生（J98130）</div><span>未通过</span><div>北京市　推荐人：已脱敏　投递时间：2026-03-10</div><div>投递简历　简历初筛</div></div></div></section></main></body></html>`;
}
function oppoApplicationsFixture(): string {
  return `<!doctype html><html><head><title>OPPO招聘 - 加入我们</title></head><body><main><h1>2027届应届生校园招聘</h1><section><div><span>AI全栈工程师</span><span>应届生</span><span>软件类</span></div><div>意向岗位：第一意向</div><div>意向城市：深圳市、南京市</div><div><span>简历投递</span><span>筛选</span><span>待评估</span><span>面试</span><span>Offer</span></div></section><section><div><span>应用工程师</span><span>应届生</span><span>软件类</span></div><div>意向岗位：第二意向</div><div>意向城市：深圳市</div><div><span>简历投递</span><span>筛选</span><span>待评估</span><span>面试</span><span>Offer</span></div></section></main></body></html>`;
}
function neteaseApplicationsFixture(): string {
  return `<!doctype html><html><head><title>网易互娱校招官网</title></head><body><header><nav>首页 应届生 精英实习生 招聘动态 培训发展 关于互娱 个人中心</nav></header><aside><a>应聘记录</a><a>消息通知</a><a>我的简历</a><a>我的收藏</a></aside><main class="p-personal-apply-content"><div class="m-personal-apply-item"><div class="top"><div class="top-position"><span class="title mr-8">平台开发工程师（平台产品）</span><span class="tag">内推</span><span class="tag volunteer">第二志愿</span><div class="title-m">2027届互娱实习生项目 | <span class="title-s">投递时间：2026-03-11 12:18:33</span></div></div><div class="top-status">应聘状态：笔试不通过</div></div></div><div class="m-personal-apply-item"><div class="top"><div class="top-position"><span class="title mr-8">AI应用开发工程师</span><span class="tag">内推</span><div class="title-m">2027届互娱实习生项目 | <span class="title-s">投递时间：2026-03-10 02:02:17</span></div></div><div class="top-status">应聘状态：筛选不通过</div></div></div><div class="m-personal-apply-item"><div class="top"><div class="top-position"><span class="title mr-8">AI应用工程师</span><span class="tag">内推</span><div class="title-m">网易互娱2027届校园招聘 | <span class="title-s">投递时间：2026-08-10 23:49:17</span></div></div><div class="top-status">应聘状态：等待筛选结果</div></div></div><div class="m-personal-apply-item"><div class="top"><div class="top-position"><span class="title mr-8">平台开发工程师（平台产品）</span><span class="tag">内推</span><div class="title-m">网易互娱2027届校园招聘 | <span class="title-s">投递时间：2026-08-10 23:50:45</span></div></div><div class="top-status">应聘状态：等待筛选结果</div></div></div></main></body></html>`;
}
function dynamicJobFixture(): string {
  return `<!doctype html><html><head><title>人才招聘</title></head><body><main id="app">正在加载职位…</main><script>setTimeout(function(){document.getElementById('app').innerHTML='<article><div data-position-name>云原生平台</div><div><span>工作地点：</span><span>武汉</span></div></article>'},650)</script></body></html>`;
}
function opaqueJobFixture(): string {
  return `<!doctype html><html><head><title>人才中心</title></head><body><main><div id="opaque-card"><b>量化策略</b><span data-city="杭州">杭州</span><p>负责策略研究与数据分析</p></div></main></body></html>`;
}
async function registerNativeHost(): Promise<void> {
  for (const key of nativeRegistryKeys()) {
    await execFileAsync("reg.exe", ["ADD", key, "/ve", "/t", "REG_SZ", "/d", nativeManifestPath, "/f"], { windowsHide: true });
  }
}
async function unregisterNativeHost(): Promise<void> {
  for (const key of nativeRegistryKeys()) {
    await execFileAsync("reg.exe", ["DELETE", key, "/f"], { windowsHide: true }).catch(() => undefined);
  }
}
function nativeRegistryKeys(): string[] {
  return [
    "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.openjobtracker.native_host",
    "HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.openjobtracker.native_host"
  ];
}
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
async function jsonBody(request: import("node:http").IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
