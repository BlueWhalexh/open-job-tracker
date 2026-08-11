import type { ApplicationStatus, RecruitmentType, SourceSite } from "@jobtracker/core";

export type Confidence = "high" | "medium" | "low";
export type ParsedField =
  | "company"
  | "role"
  | "city"
  | "recruitmentType"
  | "channel"
  | "jobUrl"
  | "status"
  | "salary";

export interface ParsedJobCandidate {
  id: string;
  company?: string;
  role: string;
  cities: string[];
  jobUrl?: string;
  status?: ApplicationStatus;
  appliedAt?: string;
  recruitmentType?: RecruitmentType;
}

export interface ParsedJobPage {
  company: string;
  role: string;
  city?: string;
  recruitmentType?: RecruitmentType;
  channel?: string;
  jobUrl: string;
  status: ApplicationStatus;
  salary?: string;
  appliedAt?: string;
  cityOptions?: string[];
  candidates?: ParsedJobCandidate[];
  confidence: Partial<Record<ParsedField, Confidence>>;
  source: {
    site: SourceSite;
    parser: string;
    parserVersion: string;
  };
  diagnostics: string[];
}

export interface PageParser {
  readonly id: string;
  readonly site: SourceSite;
  matches(url: URL, document: Document): boolean;
  parse(url: URL, document: Document): ParsedJobPage;
}
