import type { ApplicationStatus, RecruitmentType } from "@jobtracker/core";
import { clean, inferRecruitmentType, normalizeCity } from "./helpers";
import type { ParsedJobCandidate } from "./types";

interface TextSignal {
  element: Element;
  text: string;
  semanticTitle: boolean;
  explicitJobTitle: boolean;
  labeledRole: boolean;
}

interface CandidateTitle {
  signal: TextSignal;
  code?: string;
  role: string;
  city?: string;
  score: number;
}

export interface CandidateExtractOptions {
  company: string;
  pageUrl: string;
  defaultRecruitmentType?: RecruitmentType;
  recordSelector?: string;
  titleSelector?: string;
  statusSelector?: string;
}

const JOB_CODE = /(?:[（(]([A-Za-z]\d{3,})[)）]|(?:职位|岗位)?编号\s*[：:]?\s*([A-Za-z0-9_-]{4,}))/;
const ROLE_WORDS = /(?:工程师|开发|研发|算法|产品|设计|运营|测试(?:工程师|开发|专家|经理|实习生|岗)|实习生|顾问|经理|专员|架构师|研究员|分析师|科学家|技术|销售|市场|财务|法务|采购|供应链|策划|美术|原画|动画|特效|客户端|服务端|项目管理|用户研究|内容编辑)/;
const FIELD_ANCHOR = /(?:投递职位|申请职位|职位名称|岗位名称|意向城市|工作城市|所在城市|工作地点|职位地点|意向岗位|投递时间|申请时间|申请状态|当前状态|撤销申请)\s*[：:]?/;
const NON_ROLE_TITLES = /^(?:投递记录|申请记录|我的投递|校园招聘|社会招聘|职位列表|招聘职位|查看简历|第一意向|第二意向|第三意向|应届生|往届生|软件类|硬件类|产品类|设计类|职能类|筛选|面试|入职|Offer|OFFER评估|简历投递|简历筛选|待评估)$/i;
const SEMANTIC_TITLE_SELECTOR = [
  "h1", "h2", "h3", "h4",
  '[itemprop="title"]', '[data-testid*="job-title" i]', '[data-testid*="position" i]',
  '[data-job-title]', '[data-position-name]', '[class*="position-name" i]',
  '[class*="position-title" i]', '[class*="job-name" i]', '[class*="job-title" i]'
].join(",");
const EXPLICIT_JOB_TITLE_SELECTOR = [
  '[itemprop="title"]', '[data-testid*="job-title" i]', '[data-testid*="position" i]',
  '[data-job-title]', '[data-position-name]', '[class*="position-name" i]',
  '[class*="position-title" i]', '[class*="job-name" i]', '[class*="job-title" i]'
].join(",");
const SEMANTIC_CARD_SELECTOR = [
  "article", "li", "tr", '[role="listitem"]',
  "[data-job-id]", "[data-position-id]", "[data-application-id]",
  '[class*="job-card" i]', '[class*="position-card" i]', '[class*="application-card" i]',
  '[class*="delivery-item" i]', '[class*="record-item" i]'
].join(",");

export function extractApplicationCandidates(document: Document, options: CandidateExtractOptions): ParsedJobCandidate[] {
  const pageRoot = document.body || document.documentElement;
  if (options.recordSelector) {
    const hintedRoots = [...pageRoot.querySelectorAll(options.recordSelector)]
      .filter((root) => clean(root.textContent).length <= 2400);
    if (hintedRoots.length > 0) return buildCandidates(hintedRoots, options, false);
  }
  const signals = collectTextSignals(pageRoot, options.titleSelector);
  const titles = collectCandidateTitles(signals, false);
  const roots = discoverCandidateRoots(pageRoot, signals, titles);
  return buildCandidates(roots, options, false);
}

export function extractCandidateFromElement(element: Element, options: CandidateExtractOptions): ParsedJobCandidate | undefined {
  const root = expandSelectedBoundary(element);
  return buildCandidate(root, options, true);
}

function buildCandidates(roots: Element[], options: CandidateExtractOptions, selected: boolean): ParsedJobCandidate[] {
  const candidates: ParsedJobCandidate[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    const candidate = buildCandidate(root, options, selected);
    if (!candidate) continue;
    const key = candidate.id.startsWith("job-") ? candidate.id : `${candidate.role}|${candidate.cities.join("|")}|${candidate.appliedAt || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(candidate);
  }
  return candidates.slice(0, 20);
}

function buildCandidate(root: Element, options: CandidateExtractOptions, selected: boolean): ParsedJobCandidate | undefined {
  const signals = collectTextSignals(root, options.titleSelector);
  const titles = collectCandidateTitles(signals, selected);
  const title = titles.sort((left, right) => right.score - left.score)[0];
  if (!title) return undefined;
  const cities = unique([title.city, ...extractCities(signals, root)].filter(Boolean) as string[]);
  const appliedAt = extractAppliedAt(signals);
  const recordText = signals.map(({ text }) => text).join(" ");
  const identity = title.code || `${title.role}|${cities.join("|")}|${appliedAt || ""}`;
  const anchor = title.signal.element.closest("a[href]") || root.querySelector("a[href]");
  const href = anchor?.getAttribute("href");
  return {
    id: title.code ? `job-${title.code}` : `job-${stableHash(identity)}`,
    company: options.company,
    role: title.role,
    cities,
    jobUrl: href ? new URL(href, options.pageUrl).toString() : options.pageUrl,
    status: extractStatus(signals, options.statusSelector ? clean(root.querySelector(options.statusSelector)?.textContent) : ""),
    appliedAt,
    recruitmentType: inferRecruitmentType(recordText) || inferRecruitmentType(title.role) || options.defaultRecruitmentType
  };
}

function discoverCandidateRoots(pageRoot: Element, signals: TextSignal[], titles: CandidateTitle[]): Element[] {
  const roots: Element[] = [];
  // A value explicitly pointed to by “投递职位/职位名称” is stronger than
  // every heading on the page. On personal centers this prevents campaign
  // names, recruiting tabs and project banners from becoming candidates.
  const labeledTitles = titles.filter((title) => title.signal.labeledRole);
  const effectiveTitles = labeledTitles.length ? labeledTitles : titles;
  for (const title of effectiveTitles) addRoot(roots, findTitleBoundary(title, effectiveTitles, pageRoot));
  if (roots.length > 0) return roots;
  for (const signal of signals.filter(({ text }) => FIELD_ANCHOR.test(text))) {
    addRoot(roots, findAnchorBoundary(signal.element, pageRoot, signals));
  }
  return roots;
}

function findTitleBoundary(title: CandidateTitle, titles: CandidateTitle[], pageRoot: Element): Element {
  const semantic = title.signal.element.closest(SEMANTIC_CARD_SELECTOR);
  if (semantic && semantic !== pageRoot && clean(semantic.textContent).length <= 2000) return semantic;
  let current: Element = title.signal.element;
  while (current.parentElement && current !== pageRoot) {
    const parent = current.parentElement;
    const childBranches = [...parent.children].filter((child) => titles.some((candidate) => child.contains(candidate.signal.element)));
    if (childBranches.length >= 2) return current;
    current = parent;
  }
  return title.signal.element.parentElement || title.signal.element;
}

function findAnchorBoundary(anchor: Element, pageRoot: Element, signals: TextSignal[]): Element {
  const semantic = anchor.closest(SEMANTIC_CARD_SELECTOR);
  if (semantic && semantic !== pageRoot && clean(semantic.textContent).length <= 2000) return semantic;
  let current: Element = anchor;
  let best = anchor.parentElement || anchor;
  while (current.parentElement && current !== pageRoot) {
    const parent = current.parentElement;
    const value = clean(parent.textContent);
    if (value.length > 2000) break;
    if (hasPossibleTitle(parent, signals)) best = parent;
    const siblingEvidence = [...parent.children].filter((child) => candidateEvidenceCount(child, signals) > 0);
    if (siblingEvidence.length >= 2 && candidateEvidenceCount(current, signals) > 0) return current;
    current = parent;
  }
  return best;
}

function expandSelectedBoundary(element: Element): Element {
  const semantic = element.closest(SEMANTIC_CARD_SELECTOR);
  if (semantic && clean(semantic.textContent).length <= 2400) return semantic;
  let current: Element = element;
  let best = element;
  for (let depth = 0; current.parentElement && depth < 7; depth += 1) {
    const parent = current.parentElement;
    const value = clean(parent.textContent);
    if (value.length > 2400) break;
    best = parent;
    if ((FIELD_ANCHOR.test(value) || parent.querySelector("[data-city],[itemprop='addressLocality']")) && hasRoleSignal(parent)) return parent;
    current = parent;
  }
  return best;
}

function collectTextSignals(root: Element, titleSelector?: string): TextSignal[] {
  const signals: TextSignal[] = [];
  for (const element of [root, ...root.querySelectorAll("*")]) {
    if (element.closest("script,style,noscript,template,[hidden],[aria-hidden='true'],nav,header,footer,aside")) continue;
    const ownText = clean([...element.childNodes]
      .filter((node) => node.nodeType === 3)
      .map((node) => node.textContent)
      .join(" "));
    const value = ownText || (element.children.length === 0 ? clean(element.textContent) : "");
    if (value) signals.push({
      element,
      text: value,
      semanticTitle: element.matches(SEMANTIC_TITLE_SELECTOR) || Boolean(titleSelector && element.matches(titleSelector)),
      explicitJobTitle: element.matches(EXPLICIT_JOB_TITLE_SELECTOR) || Boolean(titleSelector && element.matches(titleSelector)),
      labeledRole: isLabeledRoleValue(element)
    });
  }
  return signals;
}

function collectCandidateTitles(signals: TextSignal[], selected: boolean): CandidateTitle[] {
  const titles: CandidateTitle[] = [];
  for (const signal of signals) {
    const contextual = selected || hasApplicationCardContext(signal.element);
    const parsed = parseCandidateTitle(signal, selected, contextual);
    if (parsed) titles.push(parsed);
  }
  return titles;
}

function parseCandidateTitle(signal: TextSignal, selected: boolean, contextual: boolean): CandidateTitle | undefined {
  const value = signal.text;
  if (!value || value.length > 120 || NON_ROLE_TITLES.test(value) || FIELD_ANCHOR.test(value)) return undefined;
  if (/(?:校园招聘|社会招聘|招聘官网)$/.test(value) || /^\d{4}\s*届.*招聘/.test(value)) return undefined;
  const codeMatch = value.match(JOB_CODE);
  const code = (codeMatch?.[1] || codeMatch?.[2])?.toUpperCase();
  const hasRoleWord = ROLE_WORDS.test(value);
  // Headings also contain names, navigation and profile labels. Automatic
  // extraction requires job-specific evidence; weak text remains available
  // only through the explicit page-picker interaction.
  if (!code && !hasRoleWord && !signal.explicitJobTitle && !signal.labeledRole && !selected) return undefined;
  const rawTitle = clean(value
    .replace(/^(?:投递职位|申请职位|职位名称|岗位名称)\s*[：:]?\s*/, "")
    .replace(/\s*(?:未通过|已通过)\s*$/, "")
    .replace(JOB_CODE, ""))
    .split(/\s*[|｜]\s*/)[0] || "";
  const cityPrefix = rawTitle.match(/^([\u4e00-\u9fa5]{2,8})市?\s*[-—]\s*(.+)$/);
  const role = clean(cityPrefix?.[2] || rawTitle);
  if (!plausibleRole(role, hasRoleWord || Boolean(code) || signal.semanticTitle || signal.labeledRole)) return undefined;
  const city = cityPrefix?.[1] ? normalizeCity(cityPrefix[1]) : "";
  let score = 0;
  if (code) score += 10;
  if (signal.labeledRole) score += 12;
  if (signal.explicitJobTitle) score += 8;
  else if (signal.semanticTitle) score += 3;
  if (hasRoleWord) score += 6;
  if (contextual) score += 3;
  if (role.length <= 36) score += 2;
  if (/^(?:AI|Java|C\+\+|C#|Go|Web|iOS|Android)/i.test(role)) score += 1;
  return { signal, code, role, city: city || undefined, score };
}

function isLabeledRoleValue(element: Element): boolean {
  const label = /^(?:投递职位|申请职位|职位名称|岗位名称)\s*[：:]?$/;
  if (label.test(clean(element.previousElementSibling?.textContent))) return true;
  const parent = element.parentElement;
  if (!parent) return false;
  const siblings = [...parent.children];
  const index = siblings.indexOf(element);
  return index > 0 && label.test(clean(siblings[index - 1]?.textContent));
}

function plausibleRole(value: string, strongEvidence: boolean): boolean {
  if (value.length < 2 || value.length > 80 || NON_ROLE_TITLES.test(value)) return false;
  if (/(?:登录|注册|隐私|同意|手机号|验证码|个人中心|员工故事|招聘官网|正在加载|加载中|暂无职位|暂无数据)/.test(value)) return false;
  if (/(?:简历投递|投递简历|简历筛选|简历初筛|待评估|OFFER评估|撤销申请|面试.*(?:Offer|入职)|投递.*(?:筛选|面试))/.test(value)) return false;
  if (/^[\d\s./:-]+$/.test(value) || /^\d+\s*(?:条|个|项|页)$/.test(value)) return false;
  return strongEvidence || value.length <= 36;
}

function hasApplicationCardContext(element: Element): boolean {
  let current: Element | null = element;
  for (let depth = 0; current && depth < 6; depth += 1, current = current.parentElement) {
    const value = clean(current.textContent);
    if (value.length > 1600) return false;
    if (FIELD_ANCHOR.test(value)) return true;
  }
  return false;
}

function hasRoleSignal(root: Element): boolean {
  return collectTextSignals(root).some((signal) => Boolean(parseCandidateTitle(signal, true, true)));
}

function hasPossibleTitle(root: Element, signals: TextSignal[]): boolean {
  return signals.some((signal) => root.contains(signal.element) && Boolean(parseCandidateTitle(signal, true, true)));
}

function candidateEvidenceCount(root: Element, signals: TextSignal[]): number {
  return signals.filter((signal) => root.contains(signal.element) && FIELD_ANCHOR.test(signal.text)).length;
}

function addRoot(roots: Element[], root: Element): void {
  if (!roots.includes(root)) roots.push(root);
}

function extractCities(signals: TextSignal[], root: Element): string[] {
  const cities: string[] = [];
  const add = (value: unknown) => {
    const normalized = normalizeCity(value);
    for (const city of normalized.split("、").filter(Boolean)) if (!cities.includes(city)) cities.push(city);
  };
  for (const element of root.querySelectorAll("[data-city],[itemprop='addressLocality']")) {
    add(element.getAttribute("data-city") || element.textContent);
  }
  for (const { element, text } of signals) {
    const labeled = text.match(/(?:意向城市|工作城市|所在城市|工作地点|职位地点|城市|地点)\s*[：:]\s*(.+)/)?.[1];
    const leading = text.match(/^([\u4e00-\u9fa5]{2,8})市(?:\s|投递时间|推荐人|$)/)?.[1];
    add(labeled || leading);
    if (/^(?:意向城市|工作城市|所在城市|工作地点|职位地点|城市|地点)\s*[：:]?$/.test(text)) {
      add(element.nextElementSibling?.textContent);
    }
  }
  return cities;
}

function extractAppliedAt(signals: TextSignal[]): string | undefined {
  for (const { element, text } of signals) {
    const inline = text.match(/(?:投递时间|申请时间)\s*[：:]?\s*(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    const adjacentText = /^(?:投递时间|申请时间)\s*[：:]?$/.test(text)
      ? clean(element.nextElementSibling?.textContent)
      : "";
    const adjacent = adjacentText.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    const match = inline || adjacent;
    if (match) return `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}`;
  }
  return undefined;
}

function extractStatus(signals: TextSignal[], explicitStatus = ""): ApplicationStatus {
  const values = signals.map(({ text }) => text.trim());
  const state = explicitStatus || values.join(" ");
  if (/(?:不通过|未通过|已淘汰|已拒绝)/.test(state)) return "已拒绝";
  if (values.some((value) => /^(?:已发放\s*Offer|Offer\s*已发放|已录用)$/i.test(value))) return "Offer";
  if (/(?:待评估|筛选中|待筛选|初筛中|简历评估|等待筛选结果)/.test(state)) return "简历筛选";
  if (/(?:面试中|待面试|进入面试)/.test(state)) return "一面";
  if (/(?:笔试中|待笔试|等待笔试)/.test(state)) return "测评/笔试";
  return "已投递";
}

function stableHash(value: string): string {
  let hash = 5381;
  for (const char of value) hash = ((hash << 5) + hash) ^ char.charCodeAt(0);
  return (hash >>> 0).toString(36);
}

function unique(values: string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}
