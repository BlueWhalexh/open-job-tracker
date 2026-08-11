import { clean, inferRecruitmentType, normalizeCity, result } from "./helpers";
import type { PageParser } from "./types";

function findPosting(value: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findPosting(item);
      if (found) return found;
    }
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const type = record["@type"];
    if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) return record;
    if (record["@graph"]) return findPosting(record["@graph"]);
  }
  return undefined;
}

function readPosting(document: Document): Record<string, unknown> | undefined {
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const posting = findPosting(JSON.parse(script.textContent || "null"));
      if (posting) return posting;
    } catch {
      // Malformed JSON-LD should not block manual capture.
    }
  }
  return undefined;
}

function nameOf(value: unknown): string {
  if (typeof value === "string") return clean(value);
  if (value && typeof value === "object") {
    return clean((value as Record<string, unknown>).name);
  }
  return "";
}

export const jsonLdParser: PageParser = {
  id: "jsonld-job-posting-v1",
  site: "company",
  matches(_url, document) {
    return Boolean(readPosting(document));
  },
  parse(url, document) {
    const posting = readPosting(document) || {};
    const role = clean(posting.title);
    const company = nameOf(posting.hiringOrganization);
    const locations = Array.isArray(posting.jobLocation) ? posting.jobLocation : [posting.jobLocation];
    const cities = locations.flatMap((location) => {
      if (typeof location === "string") return [normalizeCity(location)];
      if (!location || typeof location !== "object") return [];
      const address = (location as Record<string, unknown>).address;
      if (typeof address === "string") return [normalizeCity(address)];
      if (!address || typeof address !== "object") return [];
      const record = address as Record<string, unknown>;
      return [normalizeCity(record.addressLocality || record.addressRegion || record.streetAddress)];
    }).filter(Boolean);
    const city = [...new Set(cities)].join("、");
    const description = clean(posting.description);
    const employmentType = clean(posting.employmentType);

    return result({
      company,
      role,
      city: city || undefined,
      recruitmentType: inferRecruitmentType(`${employmentType} ${description}`),
      channel: "企业官网",
      jobUrl: url.toString(),
      status: "已投递",
      confidence: {
        company: company ? "high" : "low",
        role: role ? "high" : "low",
        city: city ? "high" : "low",
        recruitmentType: "medium",
        channel: "high",
        jobUrl: "high",
        status: "low"
      },
      source: { site: "company", parser: "jsonld-job-posting-v1", parserVersion: "0.1.0" },
      diagnostics: []
    });
  }
};
