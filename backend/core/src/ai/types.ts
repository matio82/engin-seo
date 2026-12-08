import type { SearchIntentType, SeoPageType } from "../crawler/page-classifier.js";
import type { AiTaskType } from "../db/schema.js";
import type {
  FindingEffortLevel,
  RuleFalsePositiveSummary,
} from "../rules/health-and-report.js";

export type GscConnectionState =
  | "not_connected"
  | "pending_property_selection"
  | "connected_no_data"
  | "connected_with_data";

export interface SanitizedFindingDto {
  ruleId: string;
  ruleVersion: string;
  title: string;
  severity: string;
  confidence: string;
  effortLevel: FindingEffortLevel;
  findingType: string;
  impactScope: string;
  status: string;
  detectedState: string;
  description: string;
  seoImpact: string;
  remediation: string;
  limitations: string | null;
  pageGroupSummary: string[];
  affectedUrls: string[];
  affectedFiles: Array<{
    filePath: string;
    symbolName?: string;
    isSharedTemplate: boolean;
  }>;
  evidenceSummaries: Array<{
    kind: string;
    location: string;
    summary: string;
  }>;
}

export interface SanitizedPageDto {
  url: string;
  statusCode: number | null;
  pageType: SeoPageType;
  searchIntent: SearchIntentType;
  title: string | null;
  metaDescription: string | null;
  h1Texts: string[];
  h1Count: number;
  wordCount: number;
  mainContentWordCount: number;
  bodyExcerpt: string | null;
  topKeywords: string[];
  noindexSource: "meta" | "x_robots" | "both" | null;
  indexable: boolean;
}

export interface SanitizedGscSignalsDto {
  connected: boolean;
  connectionState: GscConnectionState;
  dateRange: { start: string; end: string } | null;
  summary: {
    totalClicks: number;
    totalImpressions: number;
    avgCtrPercent: number;
    avgPosition: number;
    inspectedCount: number;
    nonPassCount: number;
  } | null;
  topPages: Array<{
    url: string;
    clicks: number;
    impressions: number;
    ctrPercent: number;
    position: number;
  }>;
  topQueries: Array<{
    query: string;
    url: string;
    clicks: number;
    impressions: number;
    ctrPercent: number;
    position: number;
  }>;
  inspectionIssues: Array<{
    url: string;
    verdict: string;
    coverageState: string;
    googleCanonical: string | null;
    userCanonical: string | null;
  }>;
}

export interface SanitizedAiInputPayload {
  taskType: AiTaskType;
  site: {
    baseUrl: string;
    siteType: string;
    languages: string[];
  };
  audit: {
    id: string;
    auditScope: string;
    status: string;
    pagesCrawled: number;
    findingsCount: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    hasCodeFilesMapped: boolean;
  };
  findings: SanitizedFindingDto[];
  pages: SanitizedPageDto[];
  gscSignals: SanitizedGscSignalsDto;
  ignoredFeedback?: RuleFalsePositiveSummary[];
}

export interface RuleEvidenceEntry {
  findingIds: ReadonlySet<string>;
  allowedUrls: ReadonlySet<string>;
  allowedFilePaths: ReadonlySet<string>;
  evidenceLocations: ReadonlySet<string>;
}

export interface AiEvidenceContext {
  validRuleIds: ReadonlySet<string>;
  validUrls: ReadonlySet<string>;
  validFilePaths: ReadonlySet<string>;
  validQueries: ReadonlySet<string>;
  hasConnectedGsc: boolean;
  gscConnectionState?: GscConnectionState;
  findingsCount: number;
  ruleEvidenceMap?: ReadonlyMap<string, RuleEvidenceEntry>;
}
