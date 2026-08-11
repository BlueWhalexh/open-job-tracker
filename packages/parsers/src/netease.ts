import { extractApplicationCandidates } from "./application-list";
import { clean, inferRecruitmentType, result } from "./helpers";
import type { PageParser } from "./types";

export const neteaseParser: PageParser = {
  id: "netease-game-application-v1",
  site: "generic",
  matches(url) {
    return /(^|\.)campus\.game\.163\.com$/i.test(url.hostname)
      || url.hostname === "netease.localhost";
  },
  parse(url, document) {
    const pageText = clean(document.body?.textContent);
    const defaultRecruitmentType = inferRecruitmentType(document.title) || inferRecruitmentType(pageText) || "校招";
    const candidates = extractApplicationCandidates(document, {
      company: "网易互娱",
      pageUrl: url.toString(),
      defaultRecruitmentType,
      recordSelector: ".m-personal-apply-item",
      titleSelector: ".title.mr-8",
      statusSelector: ".top-status"
    });
    const selected = candidates[0];

    return result({
      company: "网易互娱",
      role: selected?.role || "",
      city: selected?.cities.length === 1 ? selected.cities[0] : undefined,
      cityOptions: selected?.cities || [],
      candidates,
      recruitmentType: defaultRecruitmentType,
      channel: "企业官网",
      jobUrl: url.toString(),
      status: selected?.status || "已投递",
      appliedAt: selected?.appliedAt,
      confidence: {
        company: "high",
        role: selected ? "high" : "low",
        city: selected?.cities.length ? "high" : "low",
        recruitmentType: "high",
        channel: "high",
        jobUrl: "high",
        status: selected?.status ? "high" : "medium"
      },
      source: { site: "generic", parser: "netease-game-application-v1", parserVersion: "0.3.0" },
      diagnostics: [candidates.length
        ? `从应聘记录中识别到 ${candidates.length} 个职位，可勾选本次要保存的记录`
        : "应聘记录尚未渲染或未识别；请等待列表出现后重试，也可点选职位卡片"]
    });
  }
};
