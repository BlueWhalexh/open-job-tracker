import type { JobApplication } from "@jobtracker/core";

export interface FeishuConfig {
  appId: string;
  appSecret: string;
  appToken: string;
  tableId: string;
  baseUrl?: string;
  fieldMap?: Partial<Record<FeishuFieldKey, string>>;
}

export type FeishuFieldKey =
  | "localId"
  | "company"
  | "role"
  | "city"
  | "recruitmentType"
  | "channel"
  | "jobUrl"
  | "status"
  | "appliedAt"
  | "statusUpdatedAt"
  | "salary"
  | "notes"
  | "tags"
  | "sourceSite"
  | "createdAt"
  | "updatedAt";

export const DEFAULT_FIELD_MAP: Record<FeishuFieldKey, string> = {
  localId: "本地 ID",
  company: "公司",
  role: "职位",
  city: "城市",
  recruitmentType: "招聘类型",
  channel: "渠道",
  jobUrl: "职位链接",
  status: "状态",
  appliedAt: "投递日期",
  statusUpdatedAt: "状态更新时间",
  salary: "薪资",
  notes: "备注",
  tags: "标签",
  sourceSite: "来源站点",
  createdAt: "创建时间",
  updatedAt: "更新时间"
};

const DEFAULT_FIELD_TYPES: Record<FeishuFieldKey, number> = {
  localId: 1,
  company: 1,
  role: 1,
  city: 1,
  recruitmentType: 3,
  channel: 1,
  jobUrl: 15,
  status: 3,
  appliedAt: 5,
  statusUpdatedAt: 5,
  salary: 1,
  notes: 1,
  tags: 4,
  sourceSite: 3,
  createdAt: 5,
  updatedAt: 5
};

interface TokenCache {
  value: string;
  expiresAt: number;
}

export class FeishuAdapter {
  private token?: TokenCache;
  private readonly baseUrl: string;

  constructor(
    private readonly config: FeishuConfig,
    private readonly fetcher: typeof fetch = fetch
  ) {
    this.baseUrl = (config.baseUrl || "https://open.feishu.cn").replace(/\/$/, "");
  }

  async healthCheck(): Promise<{ ok: true; fieldNames: string[] }> {
    const response = await this.request<{ items?: Array<{ field_name?: string }> }>(
      `/open-apis/bitable/v1/apps/${encodeURIComponent(this.config.appToken)}/tables/${encodeURIComponent(this.config.tableId)}/fields`
    );
    return {
      ok: true,
      fieldNames: (response.items || []).map((item) => item.field_name || "").filter(Boolean)
    };
  }

  async ensureDefaultFields(): Promise<{ created: string[]; existing: string[] }> {
    const health = await this.healthCheck();
    const existing = new Set(health.fieldNames);
    const names = { ...DEFAULT_FIELD_MAP, ...this.config.fieldMap };
    const created: string[] = [];
    for (const key of Object.keys(names) as FeishuFieldKey[]) {
      const fieldName = names[key];
      if (existing.has(fieldName)) continue;
      await this.request(
        `/open-apis/bitable/v1/apps/${encodeURIComponent(this.config.appToken)}/tables/${encodeURIComponent(this.config.tableId)}/fields`,
        { method: "POST", body: JSON.stringify({ field_name: fieldName, type: DEFAULT_FIELD_TYPES[key] }) }
      );
      created.push(fieldName);
    }
    return { created, existing: health.fieldNames };
  }

  async create(record: JobApplication): Promise<{ remoteRecordId: string }> {
    const data = await this.request<{ record?: { record_id?: string } }>(
      this.recordsPath(),
      { method: "POST", body: JSON.stringify({ fields: toFeishuFields(record, this.config.fieldMap) }) }
    );
    const remoteRecordId = data.record?.record_id;
    if (!remoteRecordId) throw new Error("飞书新增记录成功但未返回 record_id");
    return { remoteRecordId };
  }

  async update(remoteRecordId: string, record: JobApplication): Promise<void> {
    await this.request(
      `${this.recordsPath()}/${encodeURIComponent(remoteRecordId)}`,
      { method: "PUT", body: JSON.stringify({ fields: toFeishuFields(record, this.config.fieldMap) }) }
    );
  }

  async delete(remoteRecordId: string): Promise<void> {
    await this.request(`${this.recordsPath()}/${encodeURIComponent(remoteRecordId)}`, { method: "DELETE" });
  }

  private recordsPath(): string {
    return `/open-apis/bitable/v1/apps/${encodeURIComponent(this.config.appToken)}/tables/${encodeURIComponent(this.config.tableId)}/records`;
  }

  private async accessToken(force = false): Promise<string> {
    if (!force && this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const response = await this.fetcher(`${this.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ app_id: this.config.appId, app_secret: this.config.appSecret })
    });
    const payload = await readJson(response);
    if (!response.ok || Number(payload.code || 0) !== 0 || !payload.tenant_access_token) {
      throw new FeishuError(Number(payload.code || response.status), String(payload.msg || "飞书鉴权失败"), response.status);
    }
    const value = String(payload.tenant_access_token);
    this.token = { value, expiresAt: Date.now() + Number(payload.expire || 7200) * 1000 };
    return value;
  }

  private async request<T = Record<string, never>>(
    path: string,
    init: RequestInit = {},
    retryAuth = true
  ): Promise<T> {
    const token = await this.accessToken();
    const response = await this.fetcher(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json; charset=utf-8",
        authorization: `Bearer ${token}`,
        ...init.headers
      }
    });
    const payload = await readJson(response);
    if ((response.status === 401 || Number(payload.code) === 99991663) && retryAuth) {
      await this.accessToken(true);
      return this.request<T>(path, init, false);
    }
    if (!response.ok || Number(payload.code || 0) !== 0) {
      throw new FeishuError(Number(payload.code || response.status), String(payload.msg || "飞书请求失败"), response.status);
    }
    return (payload.data || {}) as T;
  }
}

export class FeishuError extends Error {
  constructor(
    public readonly code: number,
    message: string,
    public readonly httpStatus: number
  ) {
    super(message);
    this.name = "FeishuError";
  }

  get retryable(): boolean {
    return this.httpStatus === 429 || this.httpStatus >= 500;
  }
}

export function toFeishuFields(
  record: JobApplication,
  overrides: FeishuConfig["fieldMap"] = {}
): Record<string, unknown> {
  const fields = { ...DEFAULT_FIELD_MAP, ...overrides };
  const result: Record<string, unknown> = {
    [fields.localId]: record.id,
    [fields.company]: record.company,
    [fields.role]: record.role,
    [fields.jobUrl]: { text: record.jobUrl, link: record.jobUrl },
    [fields.status]: record.status,
    [fields.statusUpdatedAt]: dateTimestamp(record.statusUpdatedAt),
    [fields.tags]: record.tags,
    [fields.sourceSite]: record.source.site,
    [fields.createdAt]: Date.parse(record.createdAt),
    [fields.updatedAt]: Date.parse(record.updatedAt)
  };
  setOptional(result, fields.city, record.city);
  setOptional(result, fields.recruitmentType, record.recruitmentType);
  setOptional(result, fields.channel, record.channel);
  setOptional(result, fields.salary, record.salary);
  setOptional(result, fields.notes, record.notes);
  if (record.appliedAt) result[fields.appliedAt] = dateTimestamp(record.appliedAt);
  return result;
}

function dateTimestamp(value: string): number {
  return Date.parse(`${value}T00:00:00+08:00`);
}

function setOptional(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined && value !== "") target[key] = value;
}

async function readJson(response: Response): Promise<Record<string, any>> {
  try {
    return await response.json() as Record<string, any>;
  } catch {
    throw new FeishuError(response.status, `飞书返回了无法解析的响应（HTTP ${response.status}）`, response.status);
  }
}
