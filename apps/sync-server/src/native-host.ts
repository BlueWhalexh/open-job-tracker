import { stdin, stdout } from "node:process";
import {
  NATIVE_PROTOCOL_VERSION,
  SYNC_PROTOCOL_VERSION,
  type NativeConnectResult,
  type NativeRequest,
  type NativeResponse,
  type SyncTaskResult
} from "@jobtracker/sync-contract";
import { databasePath, isConfigured, loadConfig, maskedConfig, saveConfig } from "./config";
import {
  beginLarkCliConfig,
  completeDefaultLarkBase,
  createDefaultLarkBase,
  finishLarkCliLogin,
  larkCliProfileExists,
  larkCliStatus,
  LarkCliAdapter,
  resolveLarkBase,
  startLarkCliLogin
} from "./lark-cli";
import { SyncQueue } from "./queue";
import { SyncWorker } from "./worker";

type Flow = { status: "waiting" | "done" | "error"; verificationUrl?: string; error?: string };

const queue = new SyncQueue(databasePath());
const worker = new SyncWorker(queue);
let profileFlow: Flow = { status: "done" };
let authFlow: Flow = { status: "done" };
let input = Buffer.alloc(0);
let writeQueue = Promise.resolve();
let activeRequests = 0;
let shutdownRequested = false;
let closed = false;

validateCaller();
stdin.on("data", (chunk: Buffer) => {
  input = Buffer.concat([input, chunk]);
  consumeFrames();
});
stdin.on("end", requestShutdown);
stdin.on("error", (error) => logError(error));
process.on("SIGTERM", requestShutdown);
process.on("SIGINT", requestShutdown);

function consumeFrames(): void {
  while (input.length >= 4) {
    const length = input.readUInt32LE(0);
    if (length > 64 * 1024 * 1024) return fatal("Native Messaging 请求超过 64 MiB");
    if (input.length < length + 4) return;
    const body = input.subarray(4, length + 4);
    input = input.subarray(length + 4);
    void handleFrame(body);
  }
}

async function handleFrame(body: Buffer): Promise<void> {
  activeRequests += 1;
  let requestId = "unknown";
  try {
    const request = JSON.parse(body.toString("utf8")) as NativeRequest;
    requestId = request.requestId;
    if (!requestId || request.protocolVersion !== NATIVE_PROTOCOL_VERSION) throw new Error("Native Messaging 协议版本不兼容");
    const result = await dispatch(request);
    send({ requestId, ok: true, result });
  } catch (error) {
    send({ requestId, ok: false, error: safeError(error) });
  } finally {
    activeRequests -= 1;
    if (shutdownRequested && activeRequests === 0) void writeQueue.finally(shutdown);
  }
}

async function dispatch(request: NativeRequest): Promise<unknown> {
  switch (request.method) {
    case "health": {
      const config = await loadConfig();
      const profileExists = await larkCliProfileExists();
      const status = profileExists ? publicLarkStatus(await larkCliStatus()) : { available: true, verified: false };
      return {
        ok: true,
        version: "0.1.0",
        configured: isConfigured(config),
        profileExists,
        authorized: status.verified,
        baseUrl: config.larkCli?.baseUrl,
        queue: queue.counts()
      };
    }
    case "sync-task":
      if (request.task.protocolVersion !== SYNC_PROTOCOL_VERSION) throw new Error("同步协议版本不兼容");
      return syncTask(request.task);
    case "connect":
      return prepareConnection();
    case "connect-status":
      return connectionStatus();
    case "create-default-base":
      return createRecommendedBase();
    case "configure-base":
      return configureBase(request.baseUrl);
    case "diagnostics": {
      const config = await loadConfig();
      return { config: maskedConfig(config), queue: queue.recent(20), connection: await connectionStatus() };
    }
  }
}

async function syncTask(task: Extract<NativeRequest, { method: "sync-task" }>["task"]): Promise<SyncTaskResult> {
  queue.enqueue(task);
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const result = queue.get(task.taskId);
    if (result?.status === "synced" || result?.status === "failed") return result;
    if (!await worker.tick()) await delay(100);
  }
  return queue.get(task.taskId) || (() => { throw new Error("同步任务未能入队"); })();
}

async function prepareConnection(): Promise<NativeConnectResult> {
  if (!await larkCliProfileExists()) {
    if (profileFlow.status !== "waiting") {
      const session = await beginLarkCliConfig();
      profileFlow = { status: "waiting", verificationUrl: session.verificationUrl };
      void session.completion.then(
        () => { profileFlow = { status: "done" }; },
        (error) => { profileFlow = { status: "error", error: safeError(error) }; }
      );
    }
    return { status: "waiting_profile", verificationUrl: profileFlow.verificationUrl };
  }
  const status = publicLarkStatus(await larkCliStatus());
  if (!status.verified) {
    if (authFlow.status !== "waiting") {
      const login = await startLarkCliLogin();
      authFlow = { status: "waiting", verificationUrl: login.verificationUrl };
      void finishLarkCliLogin(login.deviceCode).then(
        () => { authFlow = { status: "done" }; },
        (error) => { authFlow = { status: "error", error: safeError(error) }; }
      );
    }
    return { status: "waiting_auth", verificationUrl: authFlow.verificationUrl };
  }
  const config = await loadConfig();
  return isConfigured(config) ? { status: "connected", baseUrl: config.larkCli?.baseUrl } : { status: "base_required" };
}

async function connectionStatus(): Promise<NativeConnectResult> {
  if (profileFlow.status === "error") return { status: "error", error: profileFlow.error };
  if (profileFlow.status === "waiting") return { status: "waiting_profile", verificationUrl: profileFlow.verificationUrl };
  if (authFlow.status === "error") return { status: "error", error: authFlow.error };
  if (authFlow.status === "waiting") return { status: "waiting_auth", verificationUrl: authFlow.verificationUrl };
  return prepareConnection();
}

async function configureBase(baseUrl: string): Promise<NativeConnectResult> {
  if (!baseUrl.trim()) throw new Error("请粘贴飞书多维表格链接");
  const resolved = await resolveLarkBase(baseUrl.trim());
  const config = await loadConfig();
  config.larkCli = { baseUrl: baseUrl.trim(), baseToken: resolved.baseToken, tableId: resolved.tableId, profile: "jobtracker" };
  await saveConfig(config);
  await new LarkCliAdapter(config.larkCli).ensureDefaultFields();
  return { status: "connected", baseUrl: config.larkCli.baseUrl };
}

async function createRecommendedBase(): Promise<NativeConnectResult> {
  const current = await loadConfig();
  if (isConfigured(current)) return { status: "connected", baseUrl: current.larkCli?.baseUrl };
  const status = publicLarkStatus(await larkCliStatus());
  if (!status.verified) throw new Error("飞书尚未完成授权，请重新点击连接飞书");
  const created = current.pendingLarkCliBase
    ? await completeDefaultLarkBase(current.pendingLarkCliBase)
    : await createDefaultLarkBase("jobtracker", async (pending) => {
        current.pendingLarkCliBase = pending;
        await saveConfig(current);
      });
  current.larkCli = created;
  delete current.pendingLarkCliBase;
  await saveConfig(current);
  await new LarkCliAdapter(created).healthCheck();
  return { status: "connected", baseUrl: created.baseUrl };
}

function send(message: NativeResponse): void {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (body.length > 1024 * 1024) return fatal("Native Messaging 响应超过 1 MiB");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  writeQueue = writeQueue.then(() => new Promise<void>((resolve, reject) => {
    stdout.write(Buffer.concat([header, body]), (error) => error ? reject(error) : resolve());
  })).catch(logError);
}

function validateCaller(): void {
  const origin = process.argv.find((arg) => /^chrome-extension:\/\//.test(arg));
  const allowTest = process.env.JOBTRACKER_NATIVE_ALLOW_ANY_ORIGIN === "1";
  if (!allowTest && origin !== "chrome-extension://ipjihlapbenhmknppokdojbnjpgeahma/") fatal("调用扩展身份不受信任");
}

function requestShutdown(): void {
  shutdownRequested = true;
  if (activeRequests === 0) void writeQueue.finally(shutdown);
}
function shutdown(): void {
  if (closed) return;
  closed = true;
  queue.close();
}
function fatal(message: string): never {
  process.stderr.write(`[OpenJobTracker] ${message}\n`);
  process.exit(1);
}
function logError(error: unknown): void {
  process.stderr.write(`[OpenJobTracker] ${safeError(error)}\n`);
}
function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/(app[_ -]?secret|authorization|token)["'=:\s]+[^\s,"']+/gi, "$1=***")
    .slice(0, 500);
}
function delay(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }
function publicLarkStatus(value: unknown): { available: boolean; verified: boolean } {
  const status = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const identities = status.identities && typeof status.identities === "object" ? status.identities as Record<string, unknown> : {};
  const user = identities.user && typeof identities.user === "object" ? identities.user as Record<string, unknown> : {};
  return {
    available: status.available !== false,
    verified: status.verified === true || user.available === true || user.status === "active"
  };
}
