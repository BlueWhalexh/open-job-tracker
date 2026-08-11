import type { Confidence, ParsedJobPage, ParsedField } from "./types";

export function text(document: Document, selectors: string[]): string {
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    const value = clean(element?.textContent);
    if (value) return value;
  }
  return "";
}

export function meta(document: Document, selectors: string[]): string {
  for (const selector of selectors) {
    const value = clean(document.querySelector(selector)?.getAttribute("content"));
    if (value) return value;
  }
  return "";
}

export function clean(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

const CITY_LABEL = /(?:工作地点|工作城市|职位地点|所在城市|意向城市|工作地|城市|地点)\s*[：:]\s*(.+)/i;

export function normalizeCity(value: unknown): string {
  const raw = clean(value)
    .replace(CITY_LABEL, "$1")
    .replace(/^(?:工作地点|工作城市|职位地点|所在城市|意向城市|工作地|城市|地点)\s*/, "")
    .split(/[·•｜|/]/)[0]
    ?.replace(/[（(].*$/, "")
    .trim() || "";
  if (!raw || raw.length > 40 || /(?:薪资|经验|学历|招聘|职位|面试)/.test(raw)) return "";
  return raw
    .split(/[、，,]/)
    .map((part) => part.trim().replace(/市$/, ""))
    .filter(Boolean)
    .filter((part, index, values) => values.indexOf(part) === index)
    .join("、");
}

export function inferCity(document: Document, selectors: string[] = []): { city: string; ambiguous: boolean } {
  const candidates: string[] = [];
  const add = (value: unknown) => {
    const city = normalizeCity(value);
    if (city && !candidates.includes(city)) candidates.push(city);
  };

  add(meta(document, [
    'meta[property="job:location"]',
    'meta[property="og:locality"]',
    'meta[property="place:location:locality"]'
  ]));

  for (const selector of [
    ...selectors,
    '[itemprop="addressLocality"]',
    '[data-testid="job-city"]',
    '[data-city]',
    '.job-address',
    '.job-location',
    '.location-address',
    '.work-address',
    '.job-area',
    '.position-address'
  ]) {
    for (const element of document.querySelectorAll(selector)) add(element.getAttribute("data-city") || element.textContent);
  }

  const walker = document.createTreeWalker(document.body || document.documentElement, 4);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const value = clean(node.textContent);
    const match = value.match(CITY_LABEL);
    if (match?.[1]) add(match[1]);
  }

  return { city: candidates.length === 1 ? candidates[0]! : "", ambiguous: candidates.length > 1 };
}

function unique(values: string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}

export function stripTitleSuffix(value: string): string {
  return clean(value.split(/\s[-_|｜]\s/)[0]);
}

export function inferRecruitmentType(value: string) {
  if (/实习|intern/i.test(value)) return "实习" as const;
  if (/校招|校园|应届|graduate|campus/i.test(value)) return "校招" as const;
  if (/社招|社会招聘|experienced/i.test(value)) return "社招" as const;
  return undefined;
}

export function result(
  input: Omit<ParsedJobPage, "confidence" | "diagnostics"> & {
    confidence?: Partial<Record<ParsedField, Confidence>>;
    diagnostics?: string[];
  }
): ParsedJobPage {
  const cityOptions = input.cityOptions?.length
    ? unique(input.cityOptions)
    : input.city ? unique(input.city.split("、").map((item) => normalizeCity(item)).filter(Boolean)) : [];
  return {
    ...input,
    cityOptions,
    confidence: input.confidence || {},
    diagnostics: input.diagnostics || []
  };
}
