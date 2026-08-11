import { clean, inferCity, inferRecruitmentType, result, text } from "./helpers";
import type { PageParser } from "./types";

export const bossParser: PageParser = {
  id: "boss-v1",
  site: "boss",
  matches(url) {
    return /(^|\.)zhipin\.com$/i.test(url.hostname) || url.hostname === "boss.localhost";
  },
  parse(url, document) {
    const role = text(document, [
      "[data-testid='job-title']",
      ".job-banner .name",
      ".job-title",
      "h1"
    ]).replace(/\s+\d+[Kk][-–]\d+[Kk].*$/, "");
    const company = text(document, [
      "[data-testid='company-name']",
      ".company-info .name",
      ".company-name",
      ".sider-company .company-info a"
    ]);
    const city = inferCity(document, [".job-banner .job-info", ".job-location", ".location-address"]).city;
    const salary = text(document, [".job-banner .salary", ".salary"]);
    const pageText = clean(document.body?.textContent);

    return result({
      company,
      role,
      city: city || undefined,
      recruitmentType: inferRecruitmentType(pageText),
      channel: "BOSS 直聘",
      jobUrl: url.toString(),
      status: "已投递",
      salary: salary || undefined,
      confidence: {
        company: company ? "medium" : "low",
        role: role ? "medium" : "low",
        city: city ? "medium" : "low",
        recruitmentType: "medium",
        channel: "high",
        jobUrl: "high",
        status: "low",
        salary: salary ? "medium" : "low"
      },
      source: { site: "boss", parser: "boss-v1", parserVersion: "0.1.0" },
      diagnostics: company && role ? [] : ["BOSS 页面结构未完全匹配，请检查公司和职位字段"]
    });
  }
};
