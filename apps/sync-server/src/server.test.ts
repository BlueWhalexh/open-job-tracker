import { describe, expect, it } from "vitest";
import type { LocalConfig } from "./config";
import { mergeFeishuConfig, publicLarkStatus } from "./server";

describe("mergeFeishuConfig", () => {
  it("retains the stored secret and field map when the setup form omits them", () => {
    const existing: NonNullable<LocalConfig["feishu"]> = {
      appId: "cli_existing",
      appSecret: "existing-secret",
      appToken: "base-existing",
      tableId: "table-existing",
      baseUrl: "https://open.feishu.cn",
      fieldMap: { company: "自定义公司字段" }
    };

    expect(mergeFeishuConfig(existing, {
      appId: "cli_existing",
      appSecret: "",
      appToken: "base-existing",
      tableId: "table-existing",
      baseUrl: "https://open.feishu.cn"
    })).toEqual(existing);
  });
});

describe("publicLarkStatus", () => {
  it("returns capability flags without exposing identity details", () => {
    expect(publicLarkStatus({
      available: true,
      verified: true,
      identities: { user: { userName: "真实姓名", email: "private@example.com", status: "active" } }
    })).toEqual({ available: true, verified: true });
  });
});
