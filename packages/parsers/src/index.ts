import { bossParser } from "./boss";
import { baiduParser } from "./baidu";
import { genericParser } from "./generic";
import { jsonLdParser } from "./jsonld";
import { nowcoderParser } from "./nowcoder";
import { neteaseParser } from "./netease";
import type { PageParser, ParsedJobPage } from "./types";

export * from "./types";
export { extractCandidateFromElement } from "./application-list";
export type { CandidateExtractOptions } from "./application-list";

export const parsers: PageParser[] = [nowcoderParser, bossParser, baiduParser, neteaseParser, jsonLdParser, genericParser];

export function parseJobPage(document: Document, href: string): ParsedJobPage {
  const url = new URL(href);
  const parser = parsers.find((candidate) => candidate.matches(url, document)) || genericParser;
  return parser.parse(url, document);
}
