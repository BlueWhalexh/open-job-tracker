import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FeishuAdapter } from "@jobtracker/feishu-adapter";
import { SYNC_PROTOCOL_VERSION, type PairRequest, type SyncTaskRequest } from "@jobtracker/sync-contract";
import { databasePath, isConfigured, loadConfig, maskedConfig, rotatePairingCode, saveConfig, type LocalConfig } from "./config";
import { beginLarkCliConfig, finishLarkCliLogin, LarkCliAdapter, larkCliProfileExists, larkCliStatus, resolveLarkBase, startLarkCliLogin } from "./lark-cli";
import { SyncQueue } from "./queue";
import { SyncWorker } from "./worker";
import { PairingSessions } from "./pairing";

export function mergeFeishuConfig(
  existing: LocalConfig["feishu"],
  incoming: Partial<NonNullable<LocalConfig["feishu"]>>
): NonNullable<LocalConfig["feishu"]> {
  const submittedSecret = incoming.appSecret?.trim() || "";
  return {
    appId: incoming.appId ?? existing?.appId ?? "",
    appSecret: submittedSecret && !submittedSecret.includes("*") ? submittedSecret : existing?.appSecret || "",
    appToken: incoming.appToken ?? existing?.appToken ?? "",
    tableId: incoming.tableId ?? existing?.tableId ?? "",
    baseUrl: incoming.baseUrl ?? existing?.baseUrl,
    fieldMap: incoming.fieldMap ?? existing?.fieldMap
  };
}

type LarkStatusRuntime = {
  profileExists: () => Promise<boolean>;
  status: () => Promise<unknown>;
  startLogin: () => Promise<{ verificationUrl: string; deviceCode: string }>;
  finishLogin: (deviceCode: string) => Promise<unknown>;
};

export function publicLarkStatus(value: unknown): { available: boolean; verified: boolean } {
  const status = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const identities = status.identities && typeof status.identities === "object" ? status.identities as Record<string, unknown> : {};
  const user = identities.user && typeof identities.user === "object" ? identities.user as Record<string, unknown> : {};
  return {
    available: status.available !== false,
    verified: status.verified === true || user.available === true || user.status === "active"
  };
}

export async function startServer(options: { port?: number; host?: string; larkRuntime?: LarkStatusRuntime } = {}) {
  const larkRuntime = options.larkRuntime || {
    profileExists: () => larkCliProfileExists(),
    status: () => larkCliStatus(),
    startLogin: () => startLarkCliLogin(),
    finishLogin: (deviceCode: string) => finishLarkCliLogin(deviceCode)
  };
  let config = await loadConfig();
  let larkLogin: { status: "idle" | "waiting" | "connected" | "error"; verificationUrl?: string; error?: string } = { status: "idle" };
  let larkConfig: { status: "idle" | "waiting" | "configured" | "error"; verificationUrl?: string; error?: string } = { status: "idle" };
  const queue = new SyncQueue(databasePath());
  const worker = new SyncWorker(queue);
  const pairingSessions = new PairingSessions();
  const publicDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");

  const server = createHttpServer(async (request, response) => {
    try {
      config = await loadConfig();
      setSecurityHeaders(response);
      if (handleCors(request, response, config)) return;
      const url = new URL(request.url || "/", `http://${request.headers.host || "127.0.0.1"}`);

      if (request.method === "GET" && url.pathname === "/health") {
        return json(response, 200, {
          ok: true,
          version: "0.1.0",
          configured: isConfigured(config),
          provider: config.larkCli ? "lark-cli" : config.feishu ? "openapi" : "none",
          queue: queue.counts()
        });
      }
      if (request.method === "GET" && (url.pathname === "/setup" || url.pathname === "/")) {
        return file(response, path.join(publicDirectory, "setup.html"), "text/html; charset=utf-8");
      }
      if (request.method === "GET" && url.pathname === "/setup.css") {
        return file(response, path.join(publicDirectory, "setup.css"), "text/css; charset=utf-8");
      }
      if (request.method === "GET" && url.pathname === "/setup.js") {
        return file(response, path.join(publicDirectory, "setup.js"), "text/javascript; charset=utf-8");
      }
      if (request.method === "POST" && url.pathname === "/api/pairing/start") {
        const body = await bodyJson<{ extensionId?: string }>(request);
        const extensionId = extensionOriginId(request);
        if (!extensionId || body.extensionId !== extensionId) return json(response, 403, { error: "只能由当前浏览器扩展发起连接" });
        const session = pairingSessions.start(extensionId);
        const address = `http://${request.headers.host || `127.0.0.1:${config.port}`}`;
        const approvalUrl = `${address}/pairing/confirm?session=${encodeURIComponent(session.id)}&token=${encodeURIComponent(session.approvalToken)}`;
        return json(response, 200, {
          sessionId: session.id,
          pollSecret: session.pollSecret,
          expiresAt: new Date(session.expiresAt).toISOString(),
          approvalUrl
        });
      }
      if (request.method === "POST" && url.pathname === "/api/pairing/status") {
        const body = await bodyJson<{ sessionId?: string; pollSecret?: string }>(request);
        const extensionId = extensionOriginId(request);
        if (!extensionId || !body.sessionId || !body.pollSecret) return json(response, 403, { error: "连接会话无效" });
        const status = pairingSessions.consume(body.sessionId, body.pollSecret, extensionId);
        return status === "connected"
          ? json(response, 200, { status, token: config.serviceToken, serverVersion: "0.1.0" })
          : json(response, 200, { status });
      }
      if (request.method === "GET" && url.pathname === "/pairing/confirm") {
        const sessionId = url.searchParams.get("session") || "";
        const approvalToken = url.searchParams.get("token") || "";
        const extensionId = pairingSessions.inspectApproval(sessionId, approvalToken);
        return html(response, 200, pairingConfirmPage(sessionId, approvalToken, extensionId));
      }
      if (request.method === "POST" && url.pathname === "/pairing/confirm") {
        const body = new URLSearchParams(await bodyText(request));
        const extensionId = pairingSessions.approve(body.get("session") || "", body.get("token") || "");
        const next = rotatePairingCode({
          ...config,
          allowedExtensionIds: [...new Set([...config.allowedExtensionIds, extensionId])]
        });
        await saveConfig(next);
        config = next;
        return html(response, 200, pairingConnectedPage());
      }
      if (request.method === "POST" && url.pathname === "/pair") {
        const body = await bodyJson<PairRequest>(request);
        if (body.code !== config.pairingCode || !body.extensionId) return json(response, 401, { error: "配对码无效" });
        const next: LocalConfig = rotatePairingCode({
          ...config,
          allowedExtensionIds: [...new Set([...config.allowedExtensionIds, body.extensionId])]
        });
        await saveConfig(next);
        config = next;
        return json(response, 200, { token: config.serviceToken, serverVersion: "0.1.0" });
      }
      if (url.pathname.startsWith("/api/setup/")) {
        if (request.headers["x-jobtracker-setup-token"] !== config.setupToken) return json(response, 401, { error: "配置令牌无效" });
        if (request.method === "GET" && url.pathname === "/api/setup/config") {
          return json(response, 200, maskedConfig(config));
        }
        if (request.method === "POST" && url.pathname === "/api/setup/config") {
          const body = await bodyJson<{ feishu?: Partial<NonNullable<LocalConfig["feishu"]>>; retry?: LocalConfig["retry"] }>(request);
          const next: LocalConfig = {
            ...config,
            retry: { ...config.retry, ...body.retry },
            feishu: body.feishu ? mergeFeishuConfig(config.feishu, body.feishu) : config.feishu
          };
          await saveConfig(next);
          config = next;
          return json(response, 200, maskedConfig(config));
        }
        if (request.method === "GET" && url.pathname === "/api/setup/lark/status") {
          return json(response, 200, publicLarkStatus(await larkRuntime.status()));
        }
        if (request.method === "GET" && url.pathname === "/api/setup/lark/profile") {
          return json(response, 200, { exists: await larkRuntime.profileExists() });
        }
        if (request.method === "POST" && url.pathname === "/api/setup/lark/config/start") {
          if (await larkCliProfileExists()) return json(response, 200, { status: "configured" });
          if (larkConfig.status === "waiting" && larkConfig.verificationUrl) return json(response, 200, larkConfig);
          const session = await beginLarkCliConfig();
          larkConfig = { status: "waiting", verificationUrl: session.verificationUrl };
          void session.completion.then(
            () => { larkConfig = { status: "configured" }; },
            (error) => { larkConfig = { status: "error", error: safeError(error) }; }
          );
          return json(response, 200, larkConfig);
        }
        if (request.method === "GET" && url.pathname === "/api/setup/lark/config/state") {
          if (larkConfig.status === "idle" && await larkCliProfileExists()) larkConfig = { status: "configured" };
          return json(response, 200, larkConfig);
        }
        if (request.method === "POST" && url.pathname === "/api/setup/lark/auth/start") {
          if (larkLogin.status === "waiting" && larkLogin.verificationUrl) return json(response, 200, larkLogin);
          const login = await startLarkCliLogin();
          larkLogin = { status: "waiting", verificationUrl: login.verificationUrl };
          void finishLarkCliLogin(login.deviceCode).then(
            () => { larkLogin = { status: "connected" }; },
            (error) => { larkLogin = { status: "error", error: safeError(error) }; }
          );
          return json(response, 200, larkLogin);
        }
        if (request.method === "GET" && url.pathname === "/api/setup/lark/auth/state") {
          return json(response, 200, larkLogin);
        }
        if (request.method === "POST" && url.pathname === "/api/setup/lark/resolve") {
          const body = await bodyJson<{ baseUrl?: string }>(request);
          if (!body.baseUrl) return json(response, 400, { error: "请粘贴飞书多维表格链接" });
          const resolved = await resolveLarkBase(body.baseUrl);
          config = { ...config, larkCli: { baseUrl: body.baseUrl, baseToken: resolved.baseToken, tableId: resolved.tableId, profile: "jobtracker" } };
          await saveConfig(config);
          return json(response, 200, maskedConfig(config));
        }
        if (request.method === "POST" && url.pathname === "/api/setup/diagnose") {
          if (!config.feishu && !config.larkCli) return json(response, 400, { ok: false, error: "请先连接飞书 CLI 或保存自建应用配置" });
          const result = config.larkCli
            ? await new LarkCliAdapter(config.larkCli).healthCheck()
            : await new FeishuAdapter(config.feishu!).healthCheck();
          return json(response, 200, result);
        }
        if (request.method === "POST" && url.pathname === "/api/setup/schema") {
          if (!config.feishu && !config.larkCli) return json(response, 400, { ok: false, error: "请先连接飞书 CLI 或保存自建应用配置" });
          const result = config.larkCli
            ? await new LarkCliAdapter(config.larkCli).ensureDefaultFields()
            : await new FeishuAdapter(config.feishu!).ensureDefaultFields();
          return json(response, 200, { ok: true, ...result });
        }
      }
      if (request.method === "GET" && url.pathname === "/api/control/setup-url") {
        if (!authorized(request, config)) return json(response, 401, { error: "扩展尚未配对" });
        const address = `http://${request.headers.host || `127.0.0.1:${config.port}`}`;
        return json(response, 200, { url: `${address}/setup?token=${encodeURIComponent(config.setupToken)}` });
      }
      if (request.method === "POST" && url.pathname === "/api/control/connect") {
        if (!authorized(request, config)) return json(response, 401, { error: "扩展尚未配对" });
        const address = `http://${request.headers.host || `127.0.0.1:${config.port}`}`;
        if (!await larkRuntime.profileExists()) {
          return json(response, 200, { status: "setup_required", setupUrl: `${address}/setup?token=${encodeURIComponent(config.setupToken)}` });
        }
        const status = publicLarkStatus(await larkRuntime.status());
        if (status.verified) {
          return json(response, 200, isConfigured(config)
            ? { status: "connected" }
            : { status: "setup_required", setupUrl: `${address}/setup?token=${encodeURIComponent(config.setupToken)}` });
        }
        if (larkLogin.status !== "waiting" || !larkLogin.verificationUrl) {
          const login = await larkRuntime.startLogin();
          larkLogin = { status: "waiting", verificationUrl: login.verificationUrl };
          void larkRuntime.finishLogin(login.deviceCode).then(
            () => { larkLogin = { status: "connected" }; },
            (error) => { larkLogin = { status: "error", error: safeError(error) }; }
          );
        }
        return json(response, 200, larkLogin);
      }
      if (request.method === "GET" && url.pathname === "/api/control/connect") {
        if (!authorized(request, config)) return json(response, 401, { error: "扩展尚未配对" });
        const address = `http://${request.headers.host || `127.0.0.1:${config.port}`}`;
        if (larkLogin.status === "waiting" || larkLogin.status === "error") return json(response, 200, larkLogin);
        const profileExists = await larkRuntime.profileExists();
        const status = profileExists ? publicLarkStatus(await larkRuntime.status()) : { available: false, verified: false };
        if (!profileExists) return json(response, 200, { status: "setup_required", setupUrl: `${address}/setup?token=${encodeURIComponent(config.setupToken)}` });
        if (!status.verified) return json(response, 200, { status: "idle" });
        return json(response, 200, isConfigured(config)
          ? { status: "connected" }
          : { status: "setup_required", setupUrl: `${address}/setup?token=${encodeURIComponent(config.setupToken)}` });
      }
      if (request.method === "GET" && url.pathname === "/api/control/status") {
        if (!authorized(request, config)) return json(response, 401, { error: "扩展尚未配对" });
        return json(response, 200, { ok: true, configured: isConfigured(config) });
      }
      if (url.pathname.startsWith("/api/sync/")) {
        if (!authorized(request, config)) return json(response, 401, { error: "扩展尚未配对" });
        if (request.method === "POST" && url.pathname === "/api/sync/tasks") {
          const body = await bodyJson<SyncTaskRequest>(request);
          if (body.protocolVersion !== SYNC_PROTOCOL_VERSION) return json(response, 409, { error: "同步协议版本不兼容" });
          const accepted = queue.enqueue(body);
          void worker.tick();
          return json(response, 202, accepted);
        }
        if (request.method === "GET" && url.pathname.startsWith("/api/sync/tasks/")) {
          const taskId = decodeURIComponent(url.pathname.slice("/api/sync/tasks/".length));
          const task = queue.get(taskId);
          return task ? json(response, 200, task) : json(response, 404, { error: "同步任务不存在" });
        }
      }
      return json(response, 404, { error: "Not found" });
    } catch (error) {
      return json(response, 500, { error: safeError(error) });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port || config.port, options.host || "127.0.0.1", () => resolve());
  });
  worker.start();

  return {
    server,
    queue,
    worker,
    config,
    address: `http://${options.host || "127.0.0.1"}:${options.port || config.port}`,
    async close() {
      worker.stop();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      queue.close();
    }
  };
}

function authorized(request: IncomingMessage, config: LocalConfig): boolean {
  const token = String(request.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (token !== config.serviceToken) return false;
  const origin = String(request.headers.origin || "");
  if (!origin) return true;
  const match = origin.match(/^chrome-extension:\/\/([a-p]{32})$/);
  return Boolean(match && config.allowedExtensionIds.includes(match[1]!));
}

function handleCors(request: IncomingMessage, response: ServerResponse, config: LocalConfig): boolean {
  const origin = String(request.headers.origin || "");
  const match = origin.match(/^chrome-extension:\/\/([a-p]{32})$/);
  const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
  const pairingRequest = pathname === "/pair" || pathname === "/api/pairing/start" || pathname === "/api/pairing/status";
  const allowed = Boolean(match && (pairingRequest || config.allowedExtensionIds.includes(match[1]!)));
  if (allowed) {
    response.setHeader("access-control-allow-origin", origin);
    response.setHeader("vary", "Origin");
    response.setHeader("access-control-allow-headers", "authorization,content-type");
    response.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  }
  if (request.method === "OPTIONS") {
    response.statusCode = allowed ? 204 : 403;
    response.end();
    return true;
  }
  return false;
}

function setSecurityHeaders(response: ServerResponse): void {
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("x-frame-options", "DENY");
  response.setHeader("referrer-policy", "no-referrer");
  response.setHeader("content-security-policy", "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
}

async function bodyJson<T>(request: IncomingMessage): Promise<T> {
  return JSON.parse(await bodyText(request) || "{}") as T;
}

async function bodyText(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const value = Buffer.from(chunk);
    size += value.length;
    if (size > 1_000_000) throw new Error("请求体过大");
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(value));
}

function html(response: ServerResponse, status: number, value: string): void {
  response.statusCode = status;
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(value);
}

function extensionOriginId(request: IncomingMessage): string | undefined {
  return String(request.headers.origin || "").match(/^chrome-extension:\/\/([a-p]{32})$/)?.[1];
}

function pairingConfirmPage(sessionId: string, approvalToken: string, extensionId: string): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>允许连接 Open Job Tracker</title><link rel="stylesheet" href="/setup.css"></head><body><main class="approval-shell"><section class="approval-card"><p class="eyebrow">LOCAL PERMISSION</p><div class="approval-icon" aria-hidden="true">OJT</div><h1>允许这个扩展连接本机服务？</h1><p>确认后，扩展可以把你主动保存的求职记录发送到这台电脑上的 JobTracker 服务。飞书凭证不会交给扩展。</p><dl><div><dt>扩展身份</dt><dd>${extensionId.slice(0, 8)}…${extensionId.slice(-6)}</dd></div><div><dt>数据边界</dt><dd>仅限 127.0.0.1 本机</dd></div></dl><form method="post" action="/pairing/confirm"><input type="hidden" name="session" value="${sessionId}"><input type="hidden" name="token" value="${approvalToken}"><button class="button primary approval-button" type="submit">允许连接并继续</button></form><p class="approval-note">如果不是你刚刚在扩展中发起的操作，请直接关闭此页。</p></section></main></body></html>`;
}

function pairingConnectedPage(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>浏览器已连接</title><link rel="stylesheet" href="/setup.css"></head><body><main class="approval-shell"><section class="approval-card success"><p class="eyebrow">CONNECTED</p><div class="approval-icon" aria-hidden="true">OK</div><h1>浏览器扩展已连接</h1><p>配对令牌已自动回填到扩展。你可以关闭此页，扩展将继续打开飞书连接流程。</p></section></main></body></html>`;
}

async function file(response: ServerResponse, filename: string, contentType: string): Promise<void> {
  await access(filename);
  response.statusCode = 200;
  response.setHeader("content-type", contentType);
  createReadStream(filename).pipe(response);
}

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/(app[_ -]?secret|authorization|token)["'=:\s]+[^\s,"']+/gi, "$1=***")
    .slice(0, 500);
}
