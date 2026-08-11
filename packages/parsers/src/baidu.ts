import { extractApplicationCandidates } from "./application-list";
import { clean, inferRecruitmentType, result } from "./helpers";
import type { PageParser } from "./types";

export const baiduParser: PageParser = {
  id: "baidu-job-center-v2",
  site: "generic",
  matches(url) {
    return /(^|\.)talent\.baidu\.com$/i.test(url.hostname) || url.hostname === "baidu.localhost";
  },
  parse(url, document) {
    const pageText = clean(document.body?.textContent);
    const pageLabels = [...document.querySelectorAll("header, nav, h1")]
      .map((element) => clean(element.textContent))
      .join(" ");
    const defaultRecruitmentType = inferRecruitmentType(document.title)
      || inferRecruitmentType(pageLabels)
      || inferRecruitmentType(pageText);
    const candidates = extractApplicationCandidates(document, {
      company: "百度",
      pageUrl: url.toString(),
      defaultRecruitmentType
    });
    const selected = candidates[0];

    return result({
      company: "百度",
      role: selected?.role || "",
      city: selected?.cities.length === 1 ? selected.cities[0] : undefined,
      cityOptions: selected?.cities || [],
      candidates,
      recruitmentType: selected?.recruitmentType || defaultRecruitmentType,
      channel: "企业官网",
      jobUrl: url.toString(),
      status: selected?.status || "已投递",
      appliedAt: selected?.appliedAt,
      confidence: {
        company: "high",
        role: selected ? "high" : "low",
        city: selected?.cities.length ? "high" : "low",
        recruitmentType: selected?.recruitmentType ? "high" : "medium",
        channel: "high",
        jobUrl: "high",
        status: selected?.status ? "high" : "medium"
      },
      source: { site: "generic", parser: "baidu-job-center-v2", parserVersion: "0.2.0" },
      diagnostics: [candidates.length
        ? `从投递记录中识别到 ${candidates.length} 个职位，请选择要记录的职位`
        : "投递卡片尚未识别，请确认记录已加载完成后重试"]
    });
  }
};
