import { execFile, spawn } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { JobApplication } from "@jobtracker/core";
import { APPLICATION_STATUSES } from "@jobtracker/core";
import { DEFAULT_FIELD_MAP, type FeishuFieldKey } from "@jobtracker/feishu-adapter";

const execFileAsync = promisify(execFile);

export interface LarkCliConfig {
  baseUrl: string;
  baseToken: string;
  tableId: string;
  profile?: string;
  fieldMap?: Partial<Record<FeishuFieldKey, string>>;
}

export type PendingLarkCliBase = Omit<LarkCliConfig, "tableId">;

export const DEFAULT_BASE_NAME = "Open Job Tracker 求职记录";
export const DEFAULT_TABLE_NAME = "职位记录";

type CliFieldDefinition = Record<string, unknown> & { type: string };

export const DEFAULT_CLI_FIELD_DEFINITIONS: Record<FeishuFieldKey, CliFieldDefinition> = {
  localId: { type: "text", description: "JobTracker 本地唯一标识，用于幂等更新，请勿手动修改" },
  company: { type: "text" },
  role: { type: "text" },
  city: { type: "text" },
  recruitmentType: {
    type: "select",
    multiple: false,
    options: ["校招", "社招", "实习", "其他"].map((name) => ({ name }))
  },
  channel: { type: "text" },
  jobUrl: { type: "text", style: { type: "url" } },
  status: {
    type: "select",
    multiple: false,
    options: APPLICATION_STATUSES.map((name) => ({ name }))
  },
  appliedAt: { type: "datetime", style: { format: "yyyy/MM/dd" } },
  statusUpdatedAt: { type: "datetime", style: { format: "yyyy/MM/dd" } },
  salary: { type: "text" },
  notes: { type: "text" },
  tags: { type: "text", description: "多个标签使用逗号分隔" },
  sourceSite: { type: "text" },
  createdAt: { type: "datetime", style: { format: "yyyy/MM/dd HH:mm" } },
  updatedAt: { type: "datetime", style: { format: "yyyy/MM/dd HH:mm" } }
};

export class LarkCliAdapter {
  constructor(private readonly config: LarkCliConfig) {}

  async healthCheck(): Promise<{ ok: true; fieldNames: string[] }> {
    const fields = await this.fields();
    return { ok: true, fieldNames: fields.map((field) => String(field.name || field.field_name || "")).filter(Boolean) };
  }

  async ensureDefaultFields(): Promise<{ created: string[]; existing: string[] }> {
    const health = await this.healthCheck();
    const existing = new Set(health.fieldNames);
    const names = { ...DEFAULT_FIELD_MAP, ...this.config.fieldMap };
    const created: string[] = [];
    for (const key of Object.keys(names) as FeishuFieldKey[]) {
      const name = names[key];
      if (existing.has(name)) continue;
      await runLark([
        "base", "+field-create", "--base-token", this.config.baseToken, "--table-id", this.config.tableId,
        "--json", JSON.stringify({ name, ...DEFAULT_CLI_FIELD_DEFINITIONS[key] }), "--as", "user"
      ], false, this.config.profile);
      created.push(name);
    }
    return { created, existing: health.fieldNames };
  }

  async create(record: JobApplication): Promise<{ remoteRecordId: string }> {
    const result = await this.upsert(record);
    const remoteRecordId = findString(result, ["record_id", "recordId"]) || await this.waitForRemoteId(record.id);
    if (!remoteRecordId) throw new Error("飞书 CLI 新增成功但未返回 record_id");
    return { remoteRecordId };
  }

  async update(remoteRecordId: string, record: JobApplication): Promise<void> {
    await this.upsert(record, remoteRecordId);
  }

  async get(remoteRecordId: string): Promise<unknown> {
    return runLark(["base", "+record-get", "--base-token", this.config.baseToken, "--table-id", this.config.tableId, "--record-id", remoteRecordId, "--format", "json", "--as", "user"], false, this.config.profile);
  }

  private async upsert(record: JobApplication, remoteRecordId?: string): Promise<unknown> {
    const args = ["base", "+record-upsert", "--base-token", this.config.baseToken, "--table-id", this.config.tableId, "--json", JSON.stringify(toCliFields(record, this.config.fieldMap)), "--as", "user"];
    if (remoteRecordId) args.push("--record-id", remoteRecordId);
    return runLark(args, false, this.config.profile);
  }

  private async fields(): Promise<Array<Record<string, unknown>>> {
    const result = await runLark(["base", "+field-list", "--base-token", this.config.baseToken, "--table-id", this.config.tableId, "--limit", "200", "--as", "user"], false, this.config.profile);
    return findArray(result, ["items", "fields"]);
  }

  private async findByLocalId(localId: string): Promise<string | undefined> {
    const fieldName = { ...DEFAULT_FIELD_MAP, ...this.config.fieldMap }.localId;
    const result = await runLark([
      "base", "+record-search", "--base-token", this.config.baseToken, "--table-id", this.config.tableId,
      "--keyword", localId, "--search-field", fieldName, "--field-id", fieldName,
      "--limit", "2", "--format", "json", "--as", "user"
    ], false, this.config.profile);
    return findFirstArrayString(result, ["record_id_list", "recordIds"]);
  }

  private async waitForRemoteId(localId: string): Promise<string | undefined> {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500));
      const remoteRecordId = await this.findByLocalId(localId);
      if (remoteRecordId) return remoteRecordId;
    }
    return undefined;
  }
}

export async function larkCliStatus(profile = "jobtracker"): Promise<unknown> {
  return runLark(["auth", "status", "--json", "--verify"], true, profile);
}

export async function larkCliProfileExists(profile = "jobtracker"): Promise<boolean> {
  const result = await runLark(["profile", "list"], true);
  return Array.isArray(result) && result.some((item) => item && typeof item === "object" && (item as { name?: string }).name === profile);
}

export async function beginLarkCliConfig(profile = "jobtracker"): Promise<{ verificationUrl: string; completion: Promise<void> }> {
  const entry = await larkCliEntry();
  const child = spawn(await nodeExecutable(), [entry, "config", "init", "--new", "--name", profile], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: "1", LARKSUITE_CLI_NO_SKILLS_NOTIFIER: "1" }
  });
  let output = "";
  let urlResolved = false;
  let resolveUrl!: (url: string) => void;
  let rejectUrl!: (error: Error) => void;
  const urlReady = new Promise<string>((resolve, reject) => { resolveUrl = resolve; rejectUrl = reject; });
  const inspect = (chunk: Buffer) => {
    output += chunk.toString("utf8");
    const match = output.match(/https:\/\/open\.feishu\.cn\/page\/cli\?[^\s]+/);
    if (match && !urlResolved) { urlResolved = true; resolveUrl(match[0]); }
  };
  child.stdout.on("data", inspect);
  child.stderr.on("data", inspect);
  const completion = new Promise<void>((resolve, reject) => {
    child.once("error", (error) => { if (!urlResolved) rejectUrl(error); reject(error); });
    child.once("close", (code) => {
      if (code === 0) resolve();
      else {
        const error = new Error(output.trim() || `飞书 CLI 初始化退出（${code}）`);
        if (!urlResolved) rejectUrl(error);
        reject(error);
      }
    });
  });
  const verificationUrl = await Promise.race([
    urlReady,
    new Promise<string>((_, reject) => setTimeout(() => reject(new Error("飞书 CLI 初始化未及时返回配置链接")), 15_000))
  ]);
  return { verificationUrl, completion };
}

export async function startLarkCliLogin(profile = "jobtracker"): Promise<{ verificationUrl: string; deviceCode: string }> {
  const result = await runLark(["auth", "login", "--domain", "base", "--no-wait", "--json"], false, profile);
  const verificationUrl = findString(result, ["verification_url", "verification_uri_complete", "verificationUrl"]);
  const deviceCode = findString(result, ["device_code", "deviceCode"]);
  if (!verificationUrl || !deviceCode) throw new Error("飞书 CLI 未返回授权链接，请运行 lark-cli config init --new");
  return { verificationUrl, deviceCode };
}

export async function finishLarkCliLogin(deviceCode: string, profile = "jobtracker"): Promise<unknown> {
  if (!/^[A-Za-z0-9._~-]{6,512}$/.test(deviceCode)) throw new Error("授权会话无效，请重新发起授权");
  return runLark(["auth", "login", "--device-code", deviceCode], false, profile);
}

export async function resolveLarkBase(baseUrl: string, profile = "jobtracker"): Promise<{ baseToken: string; tableId: string; raw: unknown }> {
  const url = new URL(baseUrl);
  if (url.protocol !== "https:") throw new Error("请输入 https 飞书多维表格链接");
  const raw = await runLark(["base", "+url-resolve", "--url", url.toString(), "--as", "user"], false, profile);
  const baseToken = findString(raw, ["base_token", "baseToken"]);
  const tableId = findString(raw, ["table_id", "tableId"]);
  if (!baseToken || !tableId) throw new Error("链接已解析，但没有定位到具体数据表；请复制打开数据表后的完整链接");
  return { baseToken, tableId, raw };
}

export async function createDefaultLarkBase(
  profile = "jobtracker",
  onCreated?: (base: PendingLarkCliBase) => Promise<void>
): Promise<LarkCliConfig> {
  const names = DEFAULT_FIELD_MAP;
  const order: FeishuFieldKey[] = [
    "role", "company", "city", "recruitmentType", "status", "appliedAt", "statusUpdatedAt",
    "channel", "jobUrl", "salary", "tags", "notes", "sourceSite", "localId", "createdAt", "updatedAt"
  ];
  const fields = order.map((key) => ({ name: names[key], ...DEFAULT_CLI_FIELD_DEFINITIONS[key] }));
  const raw = await runLark([
    "base", "+base-create",
    "--name", DEFAULT_BASE_NAME,
    "--table-name", DEFAULT_TABLE_NAME,
    "--fields", JSON.stringify(fields),
    "--time-zone", "Asia/Shanghai",
    "--format", "json",
    "--as", "user"
  ], false, profile);
  const baseToken = findString(raw, ["base_token", "baseToken", "app_token", "appToken"]);
  if (!baseToken) throw new Error("多维表格已创建，但飞书 CLI 未返回 Base token；请在高级设置中连接已有表格");
  let baseUrl = findString(raw, ["url", "base_url", "baseUrl", "app_url", "appUrl"]);
  if (!baseUrl) {
    const details = await runLark(["base", "+base-get", "--base-token", baseToken, "--as", "user", "--format", "json"], false, profile);
    baseUrl = findString(details, ["url", "base_url", "baseUrl", "app_url", "appUrl"]);
  }
  if (!baseUrl) throw new Error("多维表格已创建，但无法读取表格地址；请在高级设置中连接已有表格");
  const url = new URL(baseUrl);
  if (url.protocol !== "https:" || !isTrustedLarkHost(url.hostname)) {
    throw new Error("飞书 CLI 返回了不受信任的多维表格地址");
  }
  const pending = { baseUrl: url.toString(), baseToken, profile };
  await onCreated?.(pending);
  const tableId = findString(raw, ["table_id", "tableId"]);
  return tableId ? { ...pending, tableId } : completeDefaultLarkBase(pending);
}

export async function completeDefaultLarkBase(base: PendingLarkCliBase): Promise<LarkCliConfig> {
  const tables = await runLark(["base", "+table-list", "--base-token", base.baseToken, "--as", "user", "--format", "json"], false, base.profile);
  const tableId = findNamedItemString(tables, ["tables", "items"], DEFAULT_TABLE_NAME, ["table_id", "tableId", "id"]);
  if (!tableId) throw new Error("多维表格已经创建，但暂时无法读取首张数据表；重试会继续配置同一张表");
  return { ...base, tableId };
}

async function runLark(args: string[], allowUnavailable = false, profile?: string): Promise<unknown> {
  try {
    const entry = await larkCliEntry();
    const profileArgs = profile ? ["--profile", profile] : [];
    const { stdout, stderr } = await execFileAsync(await nodeExecutable(), [entry, ...profileArgs, ...args], {
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
      timeout: 60_000,
      windowsHide: true,
      env: { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: "1", LARKSUITE_CLI_NO_SKILLS_NOTIFIER: "1" }
    });
    const payload = parseLarkCliOutput(String(stdout || stderr || "{}")) as Record<string, unknown>;
    if (payload.ok === false) throw new Error(larkError(payload));
    return payload;
  } catch (error) {
    if (allowUnavailable && (error as NodeJS.ErrnoException).code === "ENOENT") return { available: false, message: "未检测到 lark-cli" };
    const stdout = String((error as { stdout?: string }).stdout || "");
    const stderr = String((error as { stderr?: string }).stderr || "");
    for (const output of [stdout, stderr]) {
      try {
        const payload = parseLarkCliOutput(output) as Record<string, unknown>;
        throw new Error(larkError(payload));
      } catch (parsed) {
        if (parsed instanceof SyntaxError) continue;
        throw parsed;
      }
    }
    throw error;
  }
}

export function parseLarkCliOutput(output: string): unknown {
  const value = output.trim();
  if (!value) return {};
  try { return JSON.parse(value); } catch { /* Search around CLI notices. */ }
  const starts: number[] = [];
  const ends: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === "{" || value[index] === "[") starts.push(index);
    if (value[index] === "}" || value[index] === "]") ends.unshift(index + 1);
  }
  for (const start of starts) {
    for (const end of ends) {
      if (end <= start) continue;
      try { return JSON.parse(value.slice(start, end)); } catch { /* Try the next complete range. */ }
    }
  }
  throw new SyntaxError("飞书 CLI 未返回可解析的 JSON");
}

async function larkCliEntry(): Promise<string> {
  const candidates = [
    process.env.LARK_CLI_ENTRY,
    path.join(path.dirname(process.execPath), "lark-cli", "scripts", "run.js"),
    path.join(process.cwd(), "apps", "sync-server", "node_modules", "@larksuite", "cli", "scripts", "run.js"),
    path.join(path.dirname(process.execPath), "node_modules", "@larksuite", "cli", "scripts", "run.js"),
    ...String(process.env.PATH || "").split(path.delimiter).map((directory) => path.join(directory, "node_modules", "@larksuite", "cli", "scripts", "run.js"))
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    try { await access(candidate); return candidate; } catch { /* Try the next PATH location. */ }
  }
  const error = new Error("未检测到 lark-cli，请先安装或设置 LARK_CLI_ENTRY") as NodeJS.ErrnoException;
  error.code = "ENOENT";
  throw error;
}

async function nodeExecutable(): Promise<string> {
  const adjacent = path.join(path.dirname(process.execPath), "node.exe");
  if (process.platform === "win32" && path.basename(process.execPath).toLowerCase() === "jobtracker-native-host.exe") {
    try { await access(adjacent); return adjacent; } catch { /* Fall through to PATH. */ }
  }
  return process.execPath;
}

function larkError(payload: Record<string, unknown>): string {
  const error = payload.error as Record<string, unknown> | undefined;
  return String(error?.message || error?.hint || payload.message || "飞书 CLI 调用失败");
}

function findString(value: unknown, keys: string[]): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (keys.includes(key) && typeof child === "string" && child) return child;
    const nested = findString(child, keys);
    if (nested) return nested;
  }
  return undefined;
}

function findArray(value: unknown, keys: string[]): Array<Record<string, unknown>> {
  if (!value || typeof value !== "object") return [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (keys.includes(key) && Array.isArray(child)) return child as Array<Record<string, unknown>>;
    const nested = findArray(child, keys);
    if (nested.length) return nested;
  }
  return [];
}

function findFirstArrayString(value: unknown, keys: string[]): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (keys.includes(key) && Array.isArray(child)) {
      const match = child.find((item) => typeof item === "string");
      if (typeof match === "string") return match;
    }
    const nested = findFirstArrayString(child, keys);
    if (nested) return nested;
  }
  return undefined;
}

function findNamedItemString(value: unknown, arrayKeys: string[], name: string, valueKeys: string[]): string | undefined {
  const items = findArray(value, arrayKeys);
  const match = items.find((item) => String(item.name || item.table_name || "") === name) || items[0];
  if (!match) return undefined;
  return findString(match, valueKeys);
}

function isTrustedLarkHost(hostname: string): boolean {
  return hostname === "feishu.cn" || hostname.endsWith(".feishu.cn")
    || hostname === "larksuite.com" || hostname.endsWith(".larksuite.com");
}

export function toCliFields(record: JobApplication, overrides: LarkCliConfig["fieldMap"] = {}): Record<string, unknown> {
  const fields = { ...DEFAULT_FIELD_MAP, ...overrides };
  const result: Record<string, unknown> = {
    [fields.localId]: record.id,
    [fields.company]: record.company,
    [fields.role]: record.role,
    [fields.jobUrl]: record.jobUrl,
    [fields.status]: record.status,
    [fields.statusUpdatedAt]: toCliDateTime(record.statusUpdatedAt),
    [fields.tags]: record.tags.join(", "),
    [fields.sourceSite]: record.source.site,
    [fields.createdAt]: toCliDateTime(record.createdAt),
    [fields.updatedAt]: toCliDateTime(record.updatedAt)
  };
  const optional: Array<[FeishuFieldKey, unknown]> = [
    ["city", record.city], ["recruitmentType", record.recruitmentType], ["channel", record.channel],
    ["appliedAt", record.appliedAt ? toCliDateTime(record.appliedAt) : undefined], ["salary", record.salary], ["notes", record.notes]
  ];
  for (const [key, value] of optional) if (value !== undefined && value !== "") result[fields[key]] = value;
  return result;
}

function toCliDateTime(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value} 00:00:00`;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}`;
}
