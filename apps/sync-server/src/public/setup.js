const token = new URLSearchParams(location.search).get("token") || "";
const headers = { "content-type": "application/json", "x-jobtracker-setup-token": token };
const form = document.querySelector("#config-form");
const state = document.querySelector("#service-state");
const message = document.querySelector("#save-message");
const diagnostic = document.querySelector("#diagnostic-panel");
const cliState = document.querySelector("#cli-state");
const cliMessage = document.querySelector("#cli-message");
let authTimer;
let configTimer;
let cliProfileReady = false;
let cliAuthReady = false;
let baseConfigured = false;
let baseReady = false;
let extensionPaired = false;

document.querySelector("#refresh-state").addEventListener("click", async () => {
  setNextAction("正在重新检测", "读取本地配置和飞书 CLI 状态…", "auth");
  await refreshState();
});

document.querySelector("#cli-login").addEventListener("click", async () => {
  if (!cliProfileReady) return void startCliConfig();
  cliMessage.textContent = "正在创建飞书授权会话…";
  try {
    const result = await api("/api/setup/lark/auth/start", { method: "POST", body: "{}" });
    window.open(result.verificationUrl, "_blank", "noopener");
    document.querySelector("#cli-finish").classList.remove("hidden");
    cliMessage.textContent = "已打开飞书授权页，本机服务正在后台等待确认";
    startAuthPolling();
  } catch (error) { cliMessage.textContent = error.message; }
});

document.querySelector("#cli-finish").addEventListener("click", async () => {
  await checkAuthState();
});

document.querySelector("#resolve-base").addEventListener("click", async () => {
  cliMessage.textContent = "正在解析并连接多维表格…";
  try {
    const baseUrl = document.querySelector("#lark-base-url").value.trim();
    const config = await api("/api/setup/lark/resolve", { method: "POST", body: JSON.stringify({ baseUrl }) });
    fill(config);
    baseReady = false;
    baseConfigured = true;
    cliMessage.textContent = "Base 目标已保存；请点击“测试连接”验证权限和字段。";
    state.textContent = "服务在线 · Base 待诊断";
    setNextAction("测试 Base 连接", "目标已保存，下一步验证读取权限和字段结构。", "base");
  } catch (error) { cliMessage.textContent = error.message; }
});

document.querySelector("#open-base").addEventListener("click", () => {
  const baseUrl = document.querySelector("#lark-base-url").value.trim();
  if (baseUrl) window.open(baseUrl, "_blank", "noopener");
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  message.textContent = "正在保存…";
  try {
    const data = new FormData(form);
    const response = await api("/api/setup/config", {
      method: "POST",
      body: JSON.stringify({
        feishu: {
          appId: data.get("appId"),
          appSecret: data.get("appSecret"),
          appToken: data.get("appToken"),
          tableId: data.get("tableId"),
          baseUrl: data.get("baseUrl")
        },
        retry: {
          maxAttempts: Number(data.get("maxAttempts")),
          baseDelayMs: Number(data.get("baseDelayMs"))
        }
      })
    });
    fill(response);
    baseConfigured = Boolean(response.configured);
    baseReady = false;
    message.textContent = "配置已保存在本机";
    renderNextAction();
  } catch (error) {
    message.textContent = error.message;
  }
});

document.querySelector("#diagnose").addEventListener("click", async () => {
  await runDiagnostic(true);
});

async function runDiagnostic(showPanel) {
  if (showPanel) {
  diagnostic.classList.remove("hidden");
  diagnostic.innerHTML = "<p>正在检查飞书权限和表结构…</p>";
  }
  try {
    const result = await api("/api/setup/diagnose", { method: "POST", body: "{}" });
    if (showPanel) diagnostic.innerHTML = `<p class="section-index">DIAGNOSTIC</p><h2 class="diagnostic-success">连接正常</h2><p>已读取 ${result.fieldNames.length} 个字段：${escapeHtml(result.fieldNames.join("、"))}</p>`;
    baseReady = true;
    setStep("base", true);
    renderNextAction();
  } catch (error) {
    baseReady = false;
    if (showPanel) diagnostic.innerHTML = `<p class="section-index">DIAGNOSTIC</p><h2 class="diagnostic-error">连接失败</h2><p>${escapeHtml(error.message)}</p>`;
    renderNextAction();
  }
}

document.querySelector("#ensure-schema").addEventListener("click", async () => {
  if (!confirm("将在当前数据表中创建缺失的默认字段，是否继续？")) return;
  diagnostic.classList.remove("hidden");
  diagnostic.innerHTML = "<p>正在检查并创建缺失字段…</p>";
  try {
    const result = await api("/api/setup/schema", { method: "POST", body: "{}" });
    diagnostic.innerHTML = `<p class="section-index">SCHEMA</p><h2 class="diagnostic-success">字段检查完成</h2><p>${result.created.length ? `已创建：${escapeHtml(result.created.join("、"))}` : "默认字段均已存在，无需修改。"}</p>`;
  } catch (error) {
    diagnostic.innerHTML = `<p class="section-index">SCHEMA</p><h2 class="diagnostic-error">字段补齐失败</h2><p>${escapeHtml(error.message)}</p>`;
  }
});

document.querySelector("[name='baseLink']").addEventListener("change", (event) => {
  try {
    const url = new URL(event.target.value);
    const parts = url.pathname.split("/").filter(Boolean);
    const baseIndex = parts.findIndex((part) => part === "base");
    if (baseIndex >= 0 && parts[baseIndex + 1]) form.elements.appToken.value = parts[baseIndex + 1];
    const table = url.searchParams.get("table");
    if (table) form.elements.tableId.value = table;
  } catch { /* Allow users to enter tokens manually. */ }
});

void refreshState();

async function refreshState() {
  await Promise.all([load(), loadCliStatus()]);
  if (cliAuthReady && baseConfigured) await runDiagnostic(false);
  renderNextAction();
}

async function load() {
  try {
    const config = await api("/api/setup/config");
    fill(config);
    state.textContent = config.configured ? "服务在线 · 已保存连接" : "服务在线 · 待配置";
    state.classList.add("ok");
    baseConfigured = Boolean(config.configured);
    baseReady = false;
    extensionPaired = Array.isArray(config.allowedExtensionIds) && config.allowedExtensionIds.length > 0;
    setStep("pairing", extensionPaired);
    const browserState = document.querySelector("#browser-state");
    browserState.classList.toggle("ready", extensionPaired);
    browserState.querySelector("strong").textContent = extensionPaired ? "浏览器已连接" : "等待扩展发起连接";
    browserState.querySelector("p").textContent = extensionPaired
      ? "本机令牌已经自动回填到浏览器扩展，可以返回扩展继续使用。"
      : "无需复制任何内容；请从扩展设置点击“连接飞书”并完成本机确认。";
  } catch (error) {
    state.textContent = error.message;
  }
}

function fill(config) {
  if (config.feishu) {
    for (const name of ["appId", "appToken", "tableId", "baseUrl"]) {
      form.elements[name].value = config.feishu[name] || "";
    }
    form.elements.appSecret.value = "";
    form.elements.appSecret.placeholder = config.feishu.appSecret ? `已保存：${config.feishu.appSecret}` : "仅保存在本机";
  }
  if (config.larkCli?.baseUrl) {
    document.querySelector("#lark-base-url").value = config.larkCli.baseUrl;
    document.querySelector("#open-base").classList.remove("hidden");
  }
  form.elements.maxAttempts.value = config.retry?.maxAttempts || 6;
  form.elements.baseDelayMs.value = config.retry?.baseDelayMs || 1000;
  document.querySelector("#pairing-code").textContent = config.pairingCode || "────────";
}

async function loadCliStatus() {
  try {
    const profile = await api("/api/setup/lark/profile");
    cliProfileReady = profile.exists;
    if (!cliProfileReady) {
      cliAuthReady = false;
      cliState.textContent = "CLI 已安装 · 待初始化";
      document.querySelector("#cli-login").textContent = "初始化飞书 CLI";
      return;
    }
    document.querySelector("#cli-login").textContent = "授权飞书 CLI";
    const status = await api("/api/setup/lark/status");
    const available = status.available !== false && status.verified === true;
    cliAuthReady = available;
    cliState.textContent = available ? "CLI 已登录" : "CLI 已安装 · 待授权";
    cliState.classList.toggle("ok", available);
    setStep("auth", available);
  } catch (error) {
    cliProfileReady = false;
    cliAuthReady = false;
    cliState.textContent = "未检测到飞书 CLI";
    cliMessage.textContent = error.message;
  }
}

function renderNextAction() {
  if (!cliProfileReady) return setNextAction("初始化飞书 CLI", "先创建 JobTracker 的独立 CLI 配置，再完成飞书授权。", "auth");
  if (!cliAuthReady) return setNextAction("完成飞书授权", "授权后再连接用于保存求职记录的 Base。", "auth");
  if (!baseConfigured) return setNextAction("连接一张 Base", "粘贴多维表格链接，保存用于同步求职记录的目标。", "base");
  if (!baseReady) return setNextAction("测试 Base 连接", "连接目标已保存，请验证读取权限和字段结构。", "base");
  if (!extensionPaired) return setNextAction("返回扩展完成本机确认", "从扩展设置点击“连接飞书”，确认后令牌会自动回填。", "pairing");
  return setNextAction("连接完成", "浏览器、本机服务、飞书授权和 Base 字段均已就绪。", "pairing");
}

async function startCliConfig() {
  cliMessage.textContent = "正在启动 JobTracker 独立应用初始化…";
  try {
    const result = await api("/api/setup/lark/config/start", { method: "POST", body: "{}" });
    if (result.verificationUrl) window.open(result.verificationUrl, "_blank", "noopener");
    cliMessage.textContent = "已打开官方应用配置页，完成后此处会自动继续";
    if (configTimer) clearInterval(configTimer);
    configTimer = setInterval(() => void checkConfigState(), 1500);
  } catch (error) { cliMessage.textContent = error.message; }
}

async function checkConfigState() {
  try {
    const result = await api("/api/setup/lark/config/state");
    if (result.status === "waiting") return;
    if (configTimer) clearInterval(configTimer);
    configTimer = undefined;
    if (result.status === "configured") {
      cliProfileReady = true;
      document.querySelector("#cli-login").textContent = "授权飞书 CLI";
      cliMessage.textContent = "CLI 应用初始化完成，请继续授权 Base 权限";
      await loadCliStatus();
      renderNextAction();
    } else if (result.status === "error") cliMessage.textContent = result.error || "CLI 初始化失败";
  } catch (error) { cliMessage.textContent = error.message; }
}

function startAuthPolling() {
  if (authTimer) clearInterval(authTimer);
  authTimer = setInterval(() => void checkAuthState(), 1500);
  void checkAuthState();
}

async function checkAuthState() {
  try {
    const result = await api("/api/setup/lark/auth/state");
    if (result.status === "waiting") return void (cliMessage.textContent = "等待你在飞书页面确认授权…");
    if (authTimer) clearInterval(authTimer);
    authTimer = undefined;
    if (result.status === "connected") {
      document.querySelector("#cli-finish").classList.add("hidden");
      cliMessage.textContent = "飞书 CLI 已授权";
      await loadCliStatus();
      renderNextAction();
    } else if (result.status === "error") {
      cliMessage.textContent = result.error || "授权失败，请重新发起";
    }
  } catch (error) { cliMessage.textContent = error.message; }
}

async function api(url, init = {}) {
  const response = await fetch(url, { ...init, headers });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `请求失败（${response.status}）`);
  return payload;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
  })[character]);
}

function setStep(name, done) {
  const step = document.querySelector(`[data-step="${name}"]`);
  if (!step) return;
  step.classList.toggle("done", done);
}

function setNextAction(title, copy, step) {
  document.querySelector("#next-action-title").textContent = title;
  document.querySelector("#next-action-copy").textContent = copy;
  document.querySelectorAll(".step").forEach((item) => item.classList.remove("active"));
  document.querySelector(`[data-step="${step}"]`)?.classList.add("active");
}
