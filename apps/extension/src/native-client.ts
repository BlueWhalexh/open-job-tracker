import {
  NATIVE_HOST_NAME,
  NATIVE_PROTOCOL_VERSION,
  type NativeRequest,
  type NativeResponse
} from "@jobtracker/sync-contract";

type NativeMethod = NativeRequest["method"];
type NativeParams<M extends NativeMethod> = Omit<Extract<NativeRequest, { method: M }>, "requestId" | "protocolVersion" | "method">;

const pending = new Map<string, {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  keepAliveMs: number;
}>();
let port: chrome.runtime.Port | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

export function nativeCall<T, M extends NativeMethod>(method: M, params = {} as NativeParams<M>, timeoutMs = 30_000, keepAliveMs = 0): Promise<T> {
  const requestId = crypto.randomUUID();
  const request = { requestId, protocolVersion: NATIVE_PROTOCOL_VERSION, method, ...params } as NativeRequest;
  const activePort = ensurePort();
  if (idleTimer) clearTimeout(idleTimer);
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error("本机助手响应超时"));
      scheduleDisconnect(keepAliveMs);
    }, timeoutMs);
    pending.set(requestId, { resolve: resolve as (value: unknown) => void, reject, timer, keepAliveMs });
    activePort.postMessage(request);
  });
}

export function disconnectNativeHost(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = undefined;
  port?.disconnect();
  port = undefined;
}

function ensurePort(): chrome.runtime.Port {
  if (port) return port;
  port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
  port.onMessage.addListener((message: NativeResponse) => {
    const request = pending.get(message.requestId);
    if (!request) return;
    clearTimeout(request.timer);
    pending.delete(message.requestId);
    if (message.ok) request.resolve(message.result);
    else request.reject(new Error(message.error || "本机助手请求失败"));
    scheduleDisconnect(request.keepAliveMs);
  });
  port.onDisconnect.addListener(() => {
    const error = new Error(chrome.runtime.lastError?.message || "JobTracker 本机助手连接已断开");
    port = undefined;
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
  });
  return port;
}

function scheduleDisconnect(delayMs = 0): void {
  if (pending.size > 0) return;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(disconnectNativeHost, delayMs);
}
