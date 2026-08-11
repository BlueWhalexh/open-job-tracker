import { clean, inferCity, inferRecruitmentType, result, text } from "./helpers";
import type { PageParser } from "./types";

export const nowcoderParser: PageParser = {
  id: "nowcoder-v1",
  site: "nowcoder",
  matches(url) {
    return /(^|\.)nowcoder\.com$/i.test(url.hostname) || url.hostname === "nowcoder.localhost";
  },
  parse(url, document) {
    const role = text(document, [
      "[data-testid='job-title']",
      ".job-title",
      ".job-name",
      ".terminal-job-title h1",
      "h1"
    ]);
    const company = text(document, [
      "[data-testid='company-name']",
      ".company-name",
      ".com-name",
      ".company-card h3"
    ]);
    const city = inferCity(document, ["[data-testid='job-city']", ".job-address", ".job-location"]).city;
    const pageText = clean(document.body?.textContent);
    const salary = text(document, [".job-salary", ".salary"]);

    return result({
      company,
      role,
      city: city || undefined,
      recruitmentType: inferRecruitmentType(pageText),
      channel: "牛客",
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
      source: { site: "nowcoder", parser: "nowcoder-v1", parserVersion: "0.1.0" },
      diagnostics: company && role ? [] : ["牛客页面结构未完全匹配，请检查公司和职位字段"]
    });
  }
};
