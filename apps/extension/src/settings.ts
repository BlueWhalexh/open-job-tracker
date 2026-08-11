import type { NativeConnectResult } from "@jobtracker/sync-contract";
import { getSettings, setSettings, type ExtensionSettings } from "./storage";

type Health = { configured: boolean; profileExists: boolean; authorized: boolean };

const form = document.querySelector<HTMLFormElement>("#settings-form")!;
const health = document.querySelector<HTMLElement>("#health")!;
const flow = document.querySelector<HTMLElement>("#flow-status")!;
const flowCopy = document.querySelector<HTMLElement>("#flow-copy")!;
const message = document.querySelector<HTMLElement>("#message")!;
const connectButton = document.querySelector<HTMLButtonElement>("#connect-feishu")!;
const basePanel = document.querySelector<HTMLElement>("#base-panel")!;
const baseInput = document.querySelector<HTMLInputElement>("#base-url")!;
const createBaseButton = document.querySelector<HTMLButtonElement>("#create-base")!;
const saveBaseButton = document.querySelector<HTMLButtonElement>("#save-base")!;
const recommendedBase = document.querySelector<HTMLElement>("#base-recommended")!;
const existingBase = document.querySelector<HTMLDetailsElement>("#existing-base")!;
let settings = await getSettings();
let connecting = false;
let lastOpenedUrl = "";
let initialHealth: Promise<void> | undefined;

fill(settings);
form.addEventListener("submit", (event) => { event.preventDefault(); void savePreferences(true); });
form.addEventListener("change", () => void savePreferences(false));
connectButton.addEventListener("click", () => void connectFeishu());
saveBaseButton.addEventListener("click", () => void configureBase());
createBaseButton.addEventListener("click", () => void createRecommendedBase());
document.querySelector("#open-base")!.addEventListener("click", () => void openBase());
document.querySelector("#retry-host")!.addEventListener("click", () => void checkHealth(true));
document.querySelector("#change-base")!.addEventListener("click", () => {
  basePanel.classList.remove("hidden");
  recommendedBase.classList.add("hidden");
  existingBase.open = true;
  baseInput.focus();
  setFlow("连接另一张多维表格", "粘贴目标数据表的完整链接；检查字段成功后，后续同步会切换到这张表。", "");
});
window.addEventListener("focus", () => { if (!connecting) void checkHealth(false); });
initialHealth = checkHealth(false).finally(() => { initialHealth = undefined; });

async function connectFeishu(): Promise<void> {
  if (connecting) return;
  connecting = true;
  connectButton.disabled = true;
  setConnectButton("正在唤起本机助手…", "loading");
  try {
    if (initialHealth) await initialHealth;
    await savePreferences(false);
    const result = await sendRuntime<NativeConnectResult>({ type: "connect-feishu" });
    await handleConnect(result);
  } catch (error) {
    connectionError(error);
  } finally {
    connecting = false;
    connectButton.disabled = false;
  }
}

async function handleConnect(first: NativeConnectResult): Promise<void> {
  let result = first;
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (result.status === "connected") {
      basePanel.classList.add("hidden");
      setStep("host", "本机助手可用", true);
      setStep("feishu", "飞书已授权", true);
      setStep("base", "多维表格已连接", true);
      setConnectButton("连接成功", "success");
      setFlow("连接成功", "无需启动服务或保持终端窗口，保存职位时本机助手会自动运行。", "ok");
      return;
    }
    if (result.status === "base_required") {
      setStep("host", "本机助手可用", true);
      setStep("feishu", "飞书已授权", true);
      setStep("base", "正在创建推荐表格", false);
      basePanel.classList.remove("hidden");
      recommendedBase.classList.remove("hidden");
      setConnectButton("正在创建求职表格…", "loading");
      setFlow("正在准备你的求职记录表", "本机助手会在飞书中自动创建推荐字段，无需复制链接。", "");
      try {
        result = await requestRecommendedBase();
        continue;
      } catch (error) {
        setStep("base", "自动创建失败", false);
        setConnectButton("连接未完成", "error");
        setFlow("自动创建表格失败", `${friendlyError(error)}。可以重试，或在高级选项中连接已有表格。`, "error");
        createBaseButton.focus();
        return;
      }
    }
    if (result.status === "error") throw new Error(result.error || "飞书连接失败");
    const waitingProfile = result.status === "waiting_profile";
    setStep("host", "本机助手可用", true);
    setStep("feishu", waitingProfile ? "等待初始化 CLI" : "等待官方授权", false);
    setConnectButton(waitingProfile ? "正在初始化飞书 CLI…" : "等待飞书授权…", "loading");
    setFlow(waitingProfile ? "请完成飞书 CLI 初始化" : "请在飞书官方页面授权", "完成页面操作后，这里会自动继续，无需复制配对码。", "");
    await openVerificationUrl(result.verificationUrl);
    await delay(1200);
    result = await sendRuntime<NativeConnectResult>({ type: "get-connect-feishu-status" });
  }
  throw new Error("等待飞书授权超时，请重新点击连接飞书");
}

async function createRecommendedBase(): Promise<void> {
  createBaseButton.disabled = true;
  createBaseButton.textContent = "正在创建…";
  setStep("base", "正在创建推荐表格", false);
  setFlow("正在准备你的求职记录表", "创建完成后会自动保存连接并显示打开入口。", "");
  try {
    await handleConnect(await requestRecommendedBase());
  } catch (error) {
    setStep("base", "自动创建失败", false);
    setFlow("自动创建表格失败", `${friendlyError(error)}。可以重试，或在高级选项中连接已有表格。`, "error");
  } finally {
    createBaseButton.disabled = false;
    createBaseButton.textContent = "自动创建推荐表格";
  }
}

function requestRecommendedBase(): Promise<NativeConnectResult> {
  createBaseButton.disabled = true;
  createBaseButton.textContent = "正在创建…";
  return sendRuntime<NativeConnectResult>({ type: "create-default-feishu-base" }).finally(() => {
    createBaseButton.disabled = false;
    createBaseButton.textContent = "自动创建推荐表格";
  });
}

async function configureBase(): Promise<void> {
  const baseUrl = baseInput.value.trim();
  if (!baseUrl) {
    baseInput.focus();
    return setFlow("需要多维表格链接", "请复制浏览器中打开具体数据表后的完整飞书链接。", "error");
  }
  saveBaseButton.disabled = true;
  saveBaseButton.textContent = "正在连接并检查字段…";
  try {
    const result = await sendRuntime<NativeConnectResult>({ type: "configure-feishu-base", baseUrl });
    await handleConnect(result);
  } catch (error) {
    setFlow("多维表格连接失败", friendlyError(error), "error");
  } finally {
    saveBaseButton.disabled = false;
    saveBaseButton.textContent = "连接这张多维表格";
  }
}

async function openBase(): Promise<void> {
  try {
    const result = await sendRuntime<{ opened: boolean }>({ type: "open-feishu-base" });
    if (!result.opened) setFlow("还没有可打开的表格", "请先完成飞书授权并连接一张具体的多维表格。", "error");
  } catch (error) {
    setFlow("无法打开飞书表格", friendlyError(error), "error");
  }
}

async function checkHealth(showMessage: boolean): Promise<void> {
  try {
    const result = await sendRuntime<Health>({ type: "check-service" });
    setStep("host", "已安装 · 按需启动", true);
    setStep("feishu", result.authorized ? "飞书已授权" : result.profileExists ? "等待授权" : "等待初始化", result.authorized);
    setStep("base", result.configured ? "多维表格已连接" : "等待连接", result.configured);
    setFlow(result.configured && result.authorized ? "连接可用" : "本机助手已就绪", result.configured && result.authorized
      ? "保存职位时会自动唤起助手并同步到飞书。"
      : "点击“连接飞书”，按提示完成官方授权与多维表格设置。", result.configured && result.authorized ? "ok" : "");
    setConnectButton(result.configured && result.authorized ? "重新检查连接" : "连接飞书", result.configured && result.authorized ? "success" : "");
    if (showMessage) message.textContent = "本机助手检查完成";
  } catch (error) {
    setStep("host", "未安装或注册失效", false);
    setStep("feishu", "等待本机助手", false);
    setStep("base", "等待本机助手", false);
    setConnectButton("安装后重新连接", "error");
    setFlow("本机助手不可用", `${friendlyError(error)}。请重新运行安装目录中的“安装 JobTracker.cmd”。`, "error");
  }
}

async function savePreferences(showMessage: boolean): Promise<void> {
  const data = new FormData(form);
  settings = {
    autoSync: data.get("autoSync") === "on",
    showSalary: data.get("showSalary") === "on",
    defaultRecruitmentType: String(data.get("defaultRecruitmentType") || "") as ExtensionSettings["defaultRecruitmentType"],
    defaultTags: String(data.get("defaultTags") || "").split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
    disabledParsers: settings.disabledParsers || []
  };
  await setSettings(settings);
  message.textContent = showMessage ? "偏好已保存" : "偏好已自动保存";
}

function fill(value: ExtensionSettings): void {
  (form.elements.namedItem("autoSync") as HTMLInputElement).checked = value.autoSync;
  (form.elements.namedItem("showSalary") as HTMLInputElement).checked = value.showSalary;
  (form.elements.namedItem("defaultRecruitmentType") as HTMLSelectElement).value = value.defaultRecruitmentType;
  (form.elements.namedItem("defaultTags") as HTMLInputElement).value = value.defaultTags.join(", ");
}

async function openVerificationUrl(url?: string): Promise<void> {
  if (!url || url === lastOpenedUrl) return;
  lastOpenedUrl = url;
  await chrome.tabs.create({ url });
}

function connectionError(error: unknown): void {
  setConnectButton("连接失败，点击重试", "error");
  setFlow("连接未完成", friendlyError(error), "error");
}
function setStep(name: "host" | "feishu" | "base", value: string, ready: boolean): void {
  const node = document.querySelector(`#${name}-step-state`)!;
  node.textContent = value;
  node.closest(".connection-step")?.classList.toggle("ready", ready);
}
function setFlow(title: string, copy: string, state: "ok" | "error" | ""): void {
  health.textContent = title;
  flowCopy.textContent = copy;
  flow.className = `flow-status ${state}`;
}
function setConnectButton(label: string, state: "loading" | "success" | "error" | ""): void {
  connectButton.textContent = label;
  if (state) connectButton.dataset.state = state;
  else delete connectButton.dataset.state;
}
function friendlyError(error: unknown): string {
  const value = error instanceof Error ? error.message : String(error);
  if (/native messaging host.*not found|specified native messaging host|failed to start native/i.test(value)) return "没有检测到 JobTracker 本机助手";
  if (/access.*forbidden|not allowed|not permitted/i.test(value)) return "本机助手未允许当前扩展，请重新安装注册";
  return value;
}
function delay(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

function sendRuntime<T = Record<string, unknown>>(messageValue: import("./messages").ExtensionMessage): Promise<T> {
  return new Promise((resolve, reject) => chrome.runtime.sendMessage(messageValue, (response) => {
    const runtimeError = chrome.runtime.lastError;
    if (runtimeError) return reject(new Error(runtimeError.message));
    if (!response?.ok) return reject(new Error(response?.error || "扩展操作失败"));
    resolve(response as T);
  }));
}
