import { describe, expect, it } from "vitest";
import { createJobApplication, duplicateKey, updateJobApplication } from "./record";

const now = new Date("2026-08-04T08:00:00.000Z");

describe("job application records", () => {
  it("normalizes a captured record and removes tracking parameters", () => {
    const record = createJobApplication(
      {
        company: "  示例   科技 ",
        role: " Java 后端 ",
        jobUrl: "https://jobs.example.com/123/?utm_source=feed&ref=keep#apply",
        status: "已投递",
        tags: ["后端", "后端", " Java "]
      },
      now
    );

    expect(record.company).toBe("示例 科技");
    expect(record.jobUrl).toBe("https://jobs.example.com/123?ref=keep");
    expect(record.appliedAt).toBe("2026-08-04");
    expect(record.tags).toEqual(["后端", "Java"]);
    expect(record.sync).toMatchObject({ status: "pending", contentVersion: 1 });
  });

  it("increments content version and refreshes status date on edits", () => {
    const original = createJobApplication(
      { company: "示例", role: "研发", jobUrl: "https://example.com/job/1" },
      now
    );
    const updated = updateJobApplication(
      original,
      { status: "一面", notes: "周五下午" },
      new Date("2026-08-08T09:00:00.000Z")
    );

    expect(updated.statusUpdatedAt).toBe("2026-08-08");
    expect(updated.sync.contentVersion).toBe(2);
    expect(updated.sync.status).toBe("pending");
  });

  it("uses the normalized URL as the primary duplicate key", () => {
    const base = {
      company: "示例",
      role: "研发",
      jobUrl: "https://example.com/job/1?utm_source=a",
      recruitmentType: "校招" as const,
      appliedAt: "2026-08-01"
    };
    expect(duplicateKey(base)).toBe(
      duplicateKey({ ...base, jobUrl: "https://example.com/job/1?utm_source=b" })
    );
    expect(duplicateKey(base)).toBe(duplicateKey({ ...base, role: "产品", jobUrl: base.jobUrl }));
    expect(duplicateKey({ ...base, jobUrl: "https://example.com/apply", role: "研发" })).not.toBe(
      duplicateKey({ ...base, jobUrl: "https://example.com/apply", role: "产品" })
    );
    expect(duplicateKey({ ...base, jobUrl: "https://example.com/apply", role: "研发" })).not.toBe(
      duplicateKey({ ...base, jobUrl: "https://example.com/apply", role: "研发", recruitmentType: "实习", appliedAt: "2026-03-11" })
    );
  });
});
