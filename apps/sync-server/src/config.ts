import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { FeishuConfig } from "@jobtracker/feishu-adapter";
import type { LarkCliConfig, PendingLarkCliBase } from "./lark-cli";

export interface LocalConfig {
  version: 1;
  port: number;
  pairingCode: string;
  setupToken: string;
  serviceToken: string;
  allowedExtensionIds: string[];
  feishu?: FeishuConfig;
  larkCli?: LarkCliConfig;
  pendingLarkCliBase?: PendingLarkCliBase;
  retry: {
    maxAttempts: number;
    baseDelayMs: number;
  };
}

export function dataDirectory(): string {
  if (process.env.JOBTRACKER_DATA_DIR) return path.resolve(process.env.JOBTRACKER_DATA_DIR);
  const base = process.env.LOCALAPPDATA || path.join(homedir(), ".local", "share");
  return path.join(base, "OpenJobTracker");
}

export function configPath(): string {
  return path.join(dataDirectory(), "config.json");
}

export function databasePath(): string {
  return path.join(dataDirectory(), "sync.sqlite");
}

export async function loadConfig(): Promise<LocalConfig> {
  try {
    const stored = JSON.parse(await readFile(configPath(), "utf8")) as LocalConfig;
    return {
      ...defaultConfig(),
      ...stored,
      retry: { ...defaultConfig().retry, ...stored.retry }
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const created = defaultConfig();
    await saveConfig(created);
    return created;
  }
}

export async function saveConfig(config: LocalConfig): Promise<void> {
  await mkdir(dataDirectory(), { recursive: true });
  await writeFile(configPath(), `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    await chmod(configPath(), 0o600);
  } catch {
    // Windows ACLs are inherited from the current user's application-data directory.
  }
}

export function maskedConfig(config: LocalConfig) {
  return {
    version: config.version,
    port: config.port,
    configured: isConfigured(config),
    provider: config.larkCli?.baseToken && config.larkCli?.tableId ? "lark-cli" : config.feishu ? "openapi" : "none",
    pairingCode: config.pairingCode,
    allowedExtensionIds: config.allowedExtensionIds,
    retry: config.retry,
    feishu: config.feishu ? {
      ...config.feishu,
      appSecret: mask(config.feishu.appSecret)
    } : undefined,
    larkCli: config.larkCli,
    dataDirectory: dataDirectory()
  };
}

export function isConfigured(config: LocalConfig): boolean {
  return Boolean(
    (config.larkCli?.baseToken && config.larkCli?.tableId)
    || (config.feishu?.appId && config.feishu?.appSecret && config.feishu?.appToken && config.feishu?.tableId)
  );
}

export function rotatePairingCode(config: LocalConfig): LocalConfig {
  return { ...config, pairingCode: digits(8) };
}

function defaultConfig(): LocalConfig {
  return {
    version: 1,
    port: 17321,
    pairingCode: digits(8),
    setupToken: randomBytes(24).toString("base64url"),
    serviceToken: randomBytes(32).toString("base64url"),
    allowedExtensionIds: [],
    retry: { maxAttempts: 6, baseDelayMs: 1_000 }
  };
}

function digits(length: number): string {
  let value = "";
  while (value.length < length) value += String(Math.floor(Math.random() * 10));
  return value;
}

function mask(value: string): string {
  if (!value) return "";
  if (value.length <= 6) return "******";
  return `${value.slice(0, 3)}${"*".repeat(Math.min(12, value.length - 5))}${value.slice(-2)}`;
}
