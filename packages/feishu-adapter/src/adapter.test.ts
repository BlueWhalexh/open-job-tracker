import { describe, expect, it, vi } from "vitest";
import { createJobApplication } from "@jobtracker/core";
import { FeishuAdapter, toFeishuFields } from "./index";

describe("FeishuAdapter", () => {
  it("maps a job record to configurable Base fields", () => {
    const record = createJobApplication({
      company: "远山机器人",
      role: "后端开发",
      city: "杭州",
      jobUrl: "https://careers.example.com/42",
      status: "一面",
      appliedAt: "2026-08-01",
      tags: ["Java"]
    }, new Date("2026-08-04T08:00:00.000Z"));
    const fields = toFeishuFields(record, { company: "企业名称" });
    expect(fields["企业名称"]).toBe("远山机器人");
    expect(fields["职位链接"]).toEqual({
      text: "https://careers.example.com/42",
      link: "https://careers.example.com/42"
    });
    expect(fields["投递日期"]).toBeTypeOf("number");
  });

  it("authenticates and creates a Base record", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, tenant_access_token: "tenant-token", expire: 7200 })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, data: { record: { record_id: "rec-1" } } })));
    const adapter = new FeishuAdapter({
      appId: "app-id",
      appSecret: "secret",
      appToken: "base-token",
      tableId: "table-id",
      baseUrl: "http://127.0.0.1:9000"
    }, fetcher);
    const record = createJobApplication({ company: "示例", role: "研发", jobUrl: "https://example.com/1" });

    await expect(adapter.create(record)).resolves.toEqual({ remoteRecordId: "rec-1" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject({ authorization: "Bearer tenant-token" });
  });
});
