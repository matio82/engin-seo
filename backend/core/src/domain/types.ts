export const WORKSPACE_ROLES = ["owner", "admin", "member", "viewer"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const OWNERSHIP_STATUSES = ["pending", "verified", "failed"] as const;
export type OwnershipStatus = (typeof OWNERSHIP_STATUSES)[number];

export const VERIFICATION_METHODS = ["dns_txt", "http_file"] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];

export const FINDING_IMPACT_SCOPES = [
  "single_page",
  "multi_page",
  "shared_template",
] as const;
export type FindingImpactScope = (typeof FINDING_IMPACT_SCOPES)[number];

export const FINDING_TYPES = [
  "definite",
  "probable",
  "needs_human_review",
] as const;
export type FindingType = (typeof FINDING_TYPES)[number];

export const CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;
export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[number];

export const SEVERITY_LEVELS = ["critical", "high", "medium", "low"] as const;
export type SeverityLevel = (typeof SEVERITY_LEVELS)[number];

export const FINDING_STATUSES = ["open", "done", "ignored"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const DETECTED_STATES = ["new", "recurring", "resolved"] as const;
export type DetectedState = (typeof DETECTED_STATES)[number];

export const AUDIT_TRIGGER_TYPES = ["manual", "scheduled"] as const;
export type AuditTriggerType = (typeof AUDIT_TRIGGER_TYPES)[number];

export const AUDIT_SCOPES = ["crawl", "zip", "gsc", "cwv", "combined"] as const;
export type AuditScope = (typeof AUDIT_SCOPES)[number];

export const AUDIT_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export const SCHEDULE_INTERVALS = ["manual", "daily", "weekly"] as const;
export type ScheduleInterval = (typeof SCHEDULE_INTERVALS)[number];

export const JOB_TYPES = ["crawl_site", "analyze_zip", "sync_gsc"] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_STATUSES = [
  "pending",
  "running",
  "completed",
  "failed",
  "dead",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/**
 * Written, defensible severity definitions per MVP specification.
 * Technical blockers, content opportunities, and rank-drop hypotheses must never be conflated.
 */
export const SEVERITY_DEFINITIONS: Record<
  SeverityLevel,
  {
    code: SeverityLevel;
    labelFa: string;
    criteriaFa: string;
  }
> = {
  critical: {
    code: "critical",
    labelFa: "بحرانی",
    criteriaFa:
      "خطای فنی قطعی که مانع خزش یا ایندکس صفحات مهم یا کل سایت می‌شود (مثل خطای 5xx سراسری، مسدودسازی اشتباه در robots.txt، noindex در صفحات کلیدی یا حلقه ریدایرکت).",
  },
  high: {
    code: "high",
    labelFa: "بالا",
    criteriaFa:
      "خطای فنی یا ساختاری مشخص با اثر مستقیم روی بودجه خزش، سیگنال canonical یا دسترسی صفحات مهم (مثل canonical متناقض در قالب مشترک، لینک داخلی شکسته در منو، زنجیره ریدایرکت طولانی یا ناهماهنگی sitemap).",
  },
  medium: {
    code: "medium",
    labelFa: "متوسط",
    criteriaFa:
      "مشکل با شواهد روشن در یک یا چند صفحه که بهینه‌سازی یا نمایش در نتایج جستجو را تضعیف می‌کند (مثل تکراری‌بودن title/description، ساختار heading نامنظم یا کمبود alt در تصاویر محتوایی).",
  },
  low: {
    code: "low",
    labelFa: "پایین",
    criteriaFa:
      "فرصت بهبود یا مورد جزئی با اثر محدود یا نیازمند بررسی بیشتر که شواهد فعلی برای ارزیابی تأثیر قطعی آن کافی نیست.",
  },
};

export const MVP_CAPABILITY_FLAGS = {
  headlessRendering: true,
  googleSearchConsole: true,
  aiAnalysis: true,
  controlledCodeEdits: true,
  githubIntegration: true,
  cmsIntegration: true,
} as const;

export interface WorkspaceQuotas {
  maxSites: number;
  maxPagesPerCrawl: number;
  maxZipSizeMb: number;
  retentionDays: number;
  maxConcurrentJobs: number;
  maxAiCallsPerMonth: number;
  aiMonthlyTokenCap: number;
}

export const DEFAULT_WORKSPACE_QUOTAS: WorkspaceQuotas = {
  maxSites: 3,
  maxPagesPerCrawl: 500,
  maxZipSizeMb: 50,
  retentionDays: 90,
  maxConcurrentJobs: 2,
  maxAiCallsPerMonth: 100,
  aiMonthlyTokenCap: 500_000,
};

/**
 * Verified server-side tenant scope attached after session + membership checks.
 * Tenant repositories require this object so callers cannot pass unverified workspace IDs.
 */
export interface TenantScope {
  readonly workspaceId: string;
  readonly userId: string;
  readonly role: WorkspaceRole;
}

export interface EvidenceItem {
  kind: "http" | "html" | "robots" | "sitemap" | "ast" | "config";
  summary: string;
  location: string;
  rawSnippet?: string;
  declaredValue?: string | null;
  expectedValue?: string | null;
  actualValue?: string | null;
  reason?: string;
}

export interface AffectedFileRef {
  filePath: string;
  symbolName?: string;
  lineStart?: number;
  lineEnd?: number;
  isSharedTemplate: boolean;
}

export interface FindingDraft {
  fingerprint: string;
  ruleId: string;
  ruleVersion: string;
  title: string;
  description: string;
  diagnosticLogic: string;
  impactScope: FindingImpactScope;
  affectedUrls: string[];
  affectedFiles: AffectedFileRef[];
  evidence: EvidenceItem[];
  findingType: FindingType;
  confidence: ConfidenceLevel;
  confidenceReason?: string;
  severity: SeverityLevel;
  seoImpact: string;
  remediation: string;
  limitations: string | null;
  falsePositiveNotes?: string[];
}
