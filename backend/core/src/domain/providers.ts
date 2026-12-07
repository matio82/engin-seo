import type { FindingDraft } from "./types.js";

/**
 * Pluggable framework adapter contract for static code analysis (no customer code execution).
 */
export interface CodeAnalysisInput {
  siteId: string;
  workspaceId: string;
  extractedDir: string;
  crawledUrls: string[];
}

export interface CodeRouteMapping {
  routePattern: string;
  filePath: string;
  layoutFiles: string[];
  isDynamic: boolean;
  metadataMode: "static" | "dynamic" | "missing" | "unknown";
}

export interface CodeAnalysisResult {
  framework: string;
  routes: CodeRouteMapping[];
  findings: FindingDraft[];
  warnings: string[];
}

export interface CodeAnalyzerAdapter {
  readonly framework: string;
  detect(extractedDir: string): Promise<{ matched: boolean; reason: string }>;
  analyze(input: CodeAnalysisInput): Promise<CodeAnalysisResult>;
}

/**
 * Future Search Console boundary (inactive in MVP).
 * Separates performance metrics from indexation inspection status as required.
 */
export interface SearchPerformanceRow {
  url: string;
  query?: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  dateRange: { start: string; end: string };
}

export interface IndexStatusRecord {
  url: string;
  coverageState: string;
  verdict: "PASS" | "PARTIAL" | "FAIL" | "NEUTRAL" | "UNKNOWN";
  lastCrawlTime?: string;
}

export interface SearchConsoleProvider {
  readonly providerName: string;
  fetchPerformance(params: {
    siteUrl: string;
    startDate: string;
    endDate: string;
  }): Promise<SearchPerformanceRow[]>;
  inspectUrlIndexStatus(params: {
    siteUrl: string;
    inspectionUrl: string;
  }): Promise<IndexStatusRecord>;
}

/**
 * Future AI interpretation boundary (inactive in MVP).
 * AI never replaces crawling, rules, or tests and never fabricates metrics or index state.
 */
export interface AIInterpretationRequest {
  workspaceId: string;
  findings: ReadonlyArray<
    Pick<
      FindingDraft,
      | "ruleId"
      | "ruleVersion"
      | "title"
      | "impactScope"
      | "findingType"
      | "confidence"
      | "severity"
      | "evidence"
      | "limitations"
    >
  >;
  detectedTech: string[];
  maxOutputTokens: number;
}

export interface AIInterpretationResponse {
  modelVersion: string;
  summaryFa: string;
  prioritizedActions: Array<{
    ruleId: string;
    rationaleFa: string;
    caveatsFa: string;
  }>;
  tokenUsage: { input: number; output: number };
}

export interface AIProvider {
  readonly providerName: string;
  interpretFindings(
    request: AIInterpretationRequest,
  ): Promise<AIInterpretationResponse>;
}

export interface NotificationPayload {
  workspaceId: string;
  userId?: string;
  type: "audit_completed" | "audit_failed" | "new_critical_findings" | "system";
  title: string;
  body: string;
  link?: string;
}

export interface NotificationChannel {
  readonly channelName: string;
  send(payload: NotificationPayload): Promise<void>;
}
