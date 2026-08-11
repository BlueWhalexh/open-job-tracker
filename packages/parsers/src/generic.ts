import { extractApplicationCandidates } from "./application-list";
import { inferCity, inferRecruitmentType, meta, result, stripTitleSuffix, text } from "./helpers";
import type { PageParser } from "./types";

export const genericParser: PageParser = {
  id: "generic-v1",
  site: "generic",
  matches() {
    return true;
  },
  parse(url, document) {
    const pageText = document.body?.textContent || "";
    const company = meta(document, ['meta[property="og:site_name"]']) || inferCompany(url.hostname);
    const description = meta(document, ['meta[name="description"]', 'meta[property="og:description"]']);
    const location = inferCity(document);
    const discoveredCandidates = extractApplicationCandidates(document, {
      company,
      pageUrl: url.toString(),
      defaultRecruitmentType: inferRecruitmentType(document.title)
    });
    const listPage = /\/(history|applications?|records?|deliver(?:y|ies)|submissions?)(?:\/|$)/i.test(url.pathname)
      || /(?:投递记录|申请记录|我的投递|申请进度)\s*(?:[-—·]\s*)?\d*\s*(?:条)?/.test(pageText)
      || discoveredCandidates.length > 1;
    const candidates = listPage ? discoveredCandidates : discoveredCandidates.slice(0, 1);
    const role = listPage ? "" : text(document, ["h1"]) || stripTitleSuffix(document.title);
    const selectedCandidate = candidates[0];

    return result({
      company,
      role: selectedCandidate?.role || role,
      city: selectedCandidate
        ? selectedCandidate.cities.length === 1 ? selectedCandidate.cities[0] : undefined
        : location.city || undefined,
      cityOptions: selectedCandidate?.cities || (location.city ? location.city.split("、") : []),
      candidates,
      recruitmentType: inferRecruitmentType(`${document.title} ${description}`),
      channel: "企业官网",
      jobUrl: url.toString(),
      status: "已投递",
      confidence: {
        company: "low",
        role: selectedCandidate ? "medium" : text(document, ["h1"]) ? "medium" : "low",
        city: selectedCandidate?.cities.length || location.city ? "medium" : "low",
        recruitmentType: "low",
        channel: "medium",
        jobUrl: "high",
        status: "low"
      },
      source: { site: "generic", parser: "generic-v1", parserVersion: "0.1.0" },
      diagnostics: [candidates.length > 1
        ? `识别到 ${candidates.length} 个职位候选，请选择要记录的职位；不需要的候选可以移除`
        : location.ambiguous
        ? "页面包含多个不同城市，无法可靠判断当前职位城市，请人工确认"
        : listPage
        ? "检测到包含多个职位的列表页，为避免记错职位，请手动填写或打开单个职位详情"
        : "使用通用解析器，请重点检查公司、职位和招聘类型"]
    });
  }
};

function inferCompany(hostname: string): string {
  const parts = hostname.replace(/^www\./, "").split(".");
  const value = parts.length > 1 ? parts[parts.length - 2] : parts[0];
  const aliases: Record<string, string> = { oppo: "OPPO", vivo: "vivo" };
  if (value && aliases[value.toLowerCase()]) return aliases[value.toLowerCase()]!;
  return (value || "").replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
