import { sql } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  AffectedFileRef,
  AuditScope,
  AuditStatus,
  AuditTriggerType,
  ConfidenceLevel,
  DetectedState,
  EvidenceItem,
  FindingImpactScope,
  FindingStatus,
  FindingType,
  JobStatus,
  JobType,
  OwnershipStatus,
  ScheduleInterval,
  SeverityLevel,
  VerificationMethod,
  WorkspaceRole,
} from "../domain/types.js";

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    fullName: text("full_name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [uniqueIndex("users_email_unique_idx").on(table.email)],
);

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    maxSites: integer("max_sites").notNull().default(3),
    maxPagesPerCrawl: integer("max_pages_per_crawl").notNull().default(500),
    maxZipSizeMb: integer("max_zip_size_mb").notNull().default(50),
    retentionDays: integer("retention_days").notNull().default(90),
    maxConcurrentJobs: integer("max_concurrent_jobs").notNull().default(2),
    maxAiCallsPerMonth: integer("max_ai_calls_per_month").notNull().default(100),
    aiMonthlyTokenCap: integer("ai_monthly_token_cap").notNull().default(500000),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [uniqueIndex("workspaces_slug_unique_idx").on(table.slug)],
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<WorkspaceRole>().notNull().default("owner"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("workspace_members_unique_idx").on(
      table.workspaceId,
      table.userId,
    ),
    index("workspace_members_user_idx").on(table.userId),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activeWorkspaceId: uuid("active_workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_unique_idx").on(table.tokenHash),
    index("sessions_user_idx").on(table.userId),
    index("sessions_expires_idx").on(table.expiresAt),
  ],
);

export const sites = pgTable(
  "sites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    baseUrl: text("base_url").notNull(),
    ownershipStatus: text("ownership_status")
      .$type<OwnershipStatus>()
      .notNull()
      .default("pending"),
    verificationMethod: text("verification_method")
      .$type<VerificationMethod>()
      .notNull()
      .default("dns_txt"),
    verificationToken: text("verification_token").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    languages: jsonb("languages").$type<string[]>().notNull().default(["fa"]),
    siteType: text("site_type").notNull().default("general"),
    detectedTech: jsonb("detected_tech")
      .$type<string[]>()
      .notNull()
      .default([]),
    scheduleInterval: text("schedule_interval")
      .$type<ScheduleInterval>()
      .notNull()
      .default("manual"),
    nextScheduledRunAt: timestamp("next_scheduled_run_at", {
      withTimezone: true,
    }),
    lastAuditId: uuid("last_audit_id"),
    lastAuditStatus: text("last_audit_status").$type<AuditStatus>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("sites_workspace_domain_unique_idx").on(
      table.workspaceId,
      table.domain,
    ),
    index("sites_workspace_idx").on(table.workspaceId),
  ],
);

export interface RuleVersionChange {
  ruleId: string;
  fingerprint: string;
  previousVersion: string;
  currentVersion: string;
  previousSeverity: SeverityLevel;
  currentSeverity: SeverityLevel;
}

export interface AuditSummaryCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  newCount: number;
  recurringCount: number;
  resolvedCount: number;
  ruleVersionChanges?: RuleVersionChange[];
}

export interface AuditCrawlMetadata {
  robotsFound: boolean;
  robotsFetchError: string | null;
  sitemapUrlsFound: number;
  sitemapErrors: string[];
  detectedTechHints: string[];
  crawlTruncated?: boolean;
  totalRequestsMade?: number;
  failedRequestsCount?: number;
  totalBytesTransferred?: number;
}

export const audits = pgTable(
  "audits",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    triggerType: text("trigger_type")
      .$type<AuditTriggerType>()
      .notNull()
      .default("manual"),
    auditScope: text("audit_scope")
      .$type<AuditScope>()
      .notNull()
      .default("crawl"),
    status: text("status").$type<AuditStatus>().notNull().default("queued"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    pagesCrawled: integer("pages_crawled").notNull().default(0),
    summaryCounts: jsonb("summary_counts").$type<AuditSummaryCounts>(),
    crawlMetadata: jsonb("crawl_metadata").$type<AuditCrawlMetadata>(),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("audits_workspace_site_idx").on(table.workspaceId, table.siteId),
    index("audits_created_idx").on(table.createdAt),
  ],
);

export const findings = pgTable(
  "findings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    auditId: uuid("audit_id")
      .notNull()
      .references(() => audits.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    ruleId: text("rule_id").notNull(),
    ruleVersion: text("rule_version").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    diagnosticLogic: text("diagnostic_logic").notNull(),
    impactScope: text("impact_scope").$type<FindingImpactScope>().notNull(),
    affectedUrls: jsonb("affected_urls")
      .$type<string[]>()
      .notNull()
      .default([]),
    affectedFiles: jsonb("affected_files")
      .$type<AffectedFileRef[]>()
      .notNull()
      .default([]),
    evidence: jsonb("evidence").$type<EvidenceItem[]>().notNull().default([]),
    findingType: text("finding_type").$type<FindingType>().notNull(),
    confidence: text("confidence").$type<ConfidenceLevel>().notNull(),
    severity: text("severity").$type<SeverityLevel>().notNull(),
    seoImpact: text("seo_impact").notNull(),
    remediation: text("remediation").notNull(),
    limitations: text("limitations"),
    status: text("status").$type<FindingStatus>().notNull().default("open"),
    statusReason: text("status_reason"),
    statusUpdatedAt: timestamp("status_updated_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    detectedState: text("detected_state")
      .$type<DetectedState>()
      .notNull()
      .default("new"),
  },
  (table) => [
    index("findings_workspace_site_idx").on(table.workspaceId, table.siteId),
    index("findings_audit_idx").on(table.auditId),
    index("findings_fingerprint_idx").on(table.siteId, table.fingerprint),
  ],
);

export const codeSnapshots = pgTable(
  "code_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    framework: text("framework").notNull(),
    archiveSha256: text("archive_sha256").notNull(),
    fileCount: integer("file_count").notNull(),
    totalUncompressedBytes: integer("total_uncompressed_bytes").notNull(),
    status: text("status").notNull().default("uploaded"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("code_snapshots_workspace_site_idx").on(
      table.workspaceId,
      table.siteId,
    ),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id").references(() => sites.id, { onDelete: "cascade" }),
    jobType: text("job_type").$type<JobType>().notNull(),
    dedupKey: text("dedup_key").notNull(),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text("status").$type<JobStatus>().notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAfter: timestamp("run_after", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("jobs_active_dedup_unique_idx")
      .on(table.dedupKey)
      .where(sql`${table.status} IN ('pending', 'running')`),
    index("jobs_workspace_status_idx").on(table.workspaceId, table.status),
    index("jobs_poll_idx").on(table.status, table.runAfter),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    link: text("link"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("notifications_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
  ],
);

export type AiTaskType =
  | "interpret_audit"
  | "suggest_meta"
  | "triage_review"
  | "seo_strategist";
export type AiAnalysisStatus = "completed" | "rejected_by_guard" | "failed";

export const aiAnalyses = pgTable(
  "ai_analyses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    auditId: uuid("audit_id")
      .notNull()
      .references(() => audits.id, { onDelete: "cascade" }),
    taskType: text("task_type").$type<AiTaskType>().notNull(),
    inputHash: text("input_hash").notNull(),
    modelName: text("model_name").notNull(),
    modelVersion: text("model_version").notNull(),
    promptVersion: text("prompt_version").notNull(),
    status: text("status").$type<AiAnalysisStatus>().notNull(),
    outputJson: jsonb("output_json").$type<Record<string, unknown>>(),
    guardWarnings: jsonb("guard_warnings")
      .$type<string[]>()
      .notNull()
      .default([]),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("ai_analyses_lookup_idx").on(
      table.workspaceId,
      table.auditId,
      table.taskType,
      table.inputHash,
    ),
    index("ai_analyses_quota_idx").on(table.workspaceId, table.createdAt),
  ],
);

export interface RedirectHop {
  url: string;
  statusCode: number;
  location: string;
}

export interface HreflangEntry {
  hreflang: string;
  href: string;
}

export interface PageExtendedSignals {
  canonicalTagCount: number;
  canonicalDeclarations: string[];
  paginationNext: string | null;
  paginationPrev: string | null;
  pageParamValue: string | null;
  simHash: string | null;
  mainContentWordCount?: number;
  bodyExcerpt?: string;
  mainTextChunks?: string[];
  titlePixelWidth?: number;
  metaDescriptionPixelWidth?: number;
  externalLinksSample: string[];
  invalidExternalLinks: string[];
  scriptTagsCount: number;
  hasClientShellOnly: boolean;
}

export interface PageHeadingsSummary {
  h1: string[];
  h2: string[];
  h3Count: number;
}

export interface StructuredDataIssue {
  schemaType: string;
  missingFields: string[];
  severity: "high" | "medium";
  requirementLevel?: "required" | "recommended" | "type_mismatch";
  note?: string;
}

export type PageIndexability =
  | "indexable"
  | "noindex"
  | "blocked_by_robots"
  | "non_200"
  | "canonicalized"
  | "fetch_error";

export const crawledPages = pgTable(
  "crawled_pages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    auditId: uuid("audit_id")
      .notNull()
      .references(() => audits.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    normalizedUrl: text("normalized_url").notNull(),
    requestedUrl: text("requested_url").notNull(),
    depth: integer("depth").notNull().default(0),
    discoveredFrom: text("discovered_from").notNull().default("seed"),
    inSitemap: boolean("in_sitemap").notNull().default(false),
    blockedByRobots: boolean("blocked_by_robots").notNull().default(false),
    robotsMatchedRule: text("robots_matched_rule"),
    statusCode: integer("status_code"),
    fetchError: text("fetch_error"),
    contentType: text("content_type"),
    responseTimeMs: integer("response_time_ms"),
    contentLengthBytes: integer("content_length_bytes").notNull().default(0),
    redirectChain: jsonb("redirect_chain")
      .$type<RedirectHop[]>()
      .notNull()
      .default([]),
    xRobotsTag: text("x_robots_tag"),
    metaRobots: text("meta_robots"),
    indexability: text("indexability")
      .$type<PageIndexability>()
      .notNull()
      .default("indexable"),
    title: text("title"),
    titleNormalized: text("title_normalized"),
    metaDescription: text("meta_description"),
    canonicalUrl: text("canonical_url"),
    canonicalNormalized: text("canonical_normalized"),
    hreflangLinks: jsonb("hreflang_links")
      .$type<HreflangEntry[]>()
      .notNull()
      .default([]),
    headings: jsonb("headings")
      .$type<PageHeadingsSummary>()
      .notNull()
      .default({ h1: [], h2: [], h3Count: 0 }),
    imagesTotal: integer("images_total").notNull().default(0),
    imagesMissingAlt: integer("images_missing_alt").notNull().default(0),
    imagesSampleMissing: jsonb("images_sample_missing")
      .$type<string[]>()
      .notNull()
      .default([]),
    internalLinksOut: jsonb("internal_links_out")
      .$type<string[]>()
      .notNull()
      .default([]),
    externalLinksCount: integer("external_links_count").notNull().default(0),
    inlinksCount: integer("inlinks_count").notNull().default(0),
    wordCount: integer("word_count").notNull().default(0),
    contentHash: text("content_hash"),
    structuredDataTypes: jsonb("structured_data_types")
      .$type<string[]>()
      .notNull()
      .default([]),
    structuredDataErrors: integer("structured_data_errors").notNull().default(0),
    structuredDataIssues: jsonb("structured_data_issues")
      .$type<StructuredDataIssue[]>()
      .notNull()
      .default([]),
    htmlLang: text("html_lang"),
    htmlDir: text("html_dir"),
    hasViewport: boolean("has_viewport").notNull().default(false),
    detectedTechHints: jsonb("detected_tech_hints")
      .$type<string[]>()
      .notNull()
      .default([]),
    technicalSignals: jsonb("technical_signals")
      .$type<PageExtendedSignals | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("crawled_pages_workspace_audit_idx").on(
      table.workspaceId,
      table.auditId,
    ),
    index("crawled_pages_audit_norm_idx").on(
      table.auditId,
      table.normalizedUrl,
    ),
  ],
);

export const securityAuditLogs = pgTable(
  "security_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, {
      onDelete: "set null",
    }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    eventType: text("event_type").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("security_audit_logs_workspace_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("security_audit_logs_event_idx").on(table.eventType),
  ],
);

export type GscConnectionStatus =
  | "pending_property_selection"
  | "connected"
  | "revoked"
  | "error";

export type GscPermissionLevel =
  | "siteOwner"
  | "siteFullUser"
  | "siteRestrictedUser"
  | "siteUnverifiedUser"
  | "unknown";

export type GscUrlVerdict =
  | "PASS"
  | "PARTIAL"
  | "FAIL"
  | "NEUTRAL"
  | "UNKNOWN";

export type GitHubConnectionStatus =
  | "pending_repo_selection"
  | "connected"
  | "revoked"
  | "error";

export interface GitHubRepoSummary {
  id: number;
  fullName: string;
  defaultBranch: string;
  private: boolean;
}

export const gscConnections = pgTable(
  "gsc_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    googleEmail: text("google_email").notNull(),
    gscPropertyUrl: text("gsc_property_url"),
    permissionLevel: text("permission_level")
      .$type<GscPermissionLevel>()
      .notNull()
      .default("unknown"),
    availableProperties: jsonb("available_properties")
      .$type<Array<{ siteUrl: string; permissionLevel: string }>>()
      .notNull()
      .default([]),
    encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
    encryptedAccessToken: text("encrypted_access_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    scopes: text("scopes").notNull(),
    status: text("status")
      .$type<GscConnectionStatus>()
      .notNull()
      .default("connected"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastSyncError: text("last_sync_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("gsc_connections_site_unique_idx").on(table.siteId),
    index("gsc_connections_workspace_idx").on(table.workspaceId),
  ],
);

export const siteOnboardingInvites = pgTable(
  "site_onboarding_invites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    tokenHash: text("token_hash").notNull(),
    recipientLabel: text("recipient_label"),
    allowedScopes: jsonb("allowed_scopes")
      .$type<string[]>()
      .notNull()
      .default(["gsc_connect", "verify_domain"]),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("site_onboarding_invites_token_unique_idx").on(table.tokenHash),
    index("site_onboarding_invites_site_idx").on(
      table.workspaceId,
      table.siteId,
    ),
  ],
);

export const gscSearchMetrics = pgTable(
  "gsc_search_metrics",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    syncBatchId: uuid("sync_batch_id").notNull(),
    dateRangeStart: text("date_range_start").notNull(),
    dateRangeEnd: text("date_range_end").notNull(),
    pageUrl: text("page_url").notNull(),
    normalizedUrl: text("normalized_url").notNull(),
    query: text("query"),
    clicks: integer("clicks").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    ctr: doublePrecision("ctr").notNull().default(0),
    position: doublePrecision("position").notNull().default(0),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("gsc_search_metrics_site_synced_idx").on(
      table.workspaceId,
      table.siteId,
      table.syncedAt,
    ),
    index("gsc_search_metrics_url_idx").on(table.siteId, table.normalizedUrl),
    index("gsc_search_metrics_batch_idx").on(table.syncBatchId),
  ],
);

export type GscSyncBatchStatus = "complete" | "partial" | "failed";

export const gscSyncBatches = pgTable(
  "gsc_sync_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    dateRangeStart: text("date_range_start").notNull(),
    dateRangeEnd: text("date_range_end").notNull(),
    status: text("status").$type<GscSyncBatchStatus>().notNull(),
    metricsCount: integer("metrics_count").notNull().default(0),
    inspectionsCount: integer("inspections_count").notNull().default(0),
    inspectionsRequested: integer("inspections_requested").notNull().default(0),
    errorMessage: text("error_message"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("gsc_sync_batches_site_fetched_idx").on(
      table.workspaceId,
      table.siteId,
      table.fetchedAt,
    ),
  ],
);

export const gscUrlInspections = pgTable(
  "gsc_url_inspections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    syncBatchId: uuid("sync_batch_id"),
    pageUrl: text("page_url").notNull(),
    normalizedUrl: text("normalized_url").notNull(),
    verdict: text("verdict").$type<GscUrlVerdict>().notNull(),
    coverageState: text("coverage_state").notNull(),
    indexingState: text("indexing_state"),
    robotsTxtState: text("robots_txt_state"),
    googleCanonical: text("google_canonical"),
    userCanonical: text("user_canonical"),
    lastCrawlTime: timestamp("last_crawl_time", { withTimezone: true }),
    inspectedAt: timestamp("inspected_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("gsc_url_inspections_site_url_idx").on(
      table.siteId,
      table.normalizedUrl,
      table.inspectedAt,
    ),
    index("gsc_url_inspections_batch_idx").on(table.syncBatchId),
    index("gsc_url_inspections_workspace_idx").on(
      table.workspaceId,
      table.siteId,
    ),
  ],
);

export const githubConnections = pgTable(
  "github_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    githubLogin: text("github_login").notNull(),
    installationId: text("installation_id"),
    selectedRepoFullName: text("selected_repo_full_name"),
    selectedBranch: text("selected_branch"),
    availableRepos: jsonb("available_repos")
      .$type<GitHubRepoSummary[]>()
      .notNull()
      .default([]),
    encryptedRefreshToken: text("encrypted_refresh_token"),
    encryptedAccessToken: text("encrypted_access_token").notNull(),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    lastCommitSha: text("last_commit_sha"),
    status: text("status")
      .$type<GitHubConnectionStatus>()
      .notNull()
      .default("connected"),
    lastAnalyzedAt: timestamp("last_analyzed_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("github_connections_site_unique_idx").on(table.siteId),
    index("github_connections_workspace_idx").on(table.workspaceId),
  ],
);

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type SiteRow = typeof sites.$inferSelect;
export type AuditRow = typeof audits.$inferSelect;
export type FindingRow = typeof findings.$inferSelect;
export type CrawledPageRow = typeof crawledPages.$inferSelect;
export type AiAnalysisRow = typeof aiAnalyses.$inferSelect;
export type GscConnectionRow = typeof gscConnections.$inferSelect;
export type SiteOnboardingInviteRow = typeof siteOnboardingInvites.$inferSelect;
export type GscSearchMetricRow = typeof gscSearchMetrics.$inferSelect;
export type GscSyncBatchRow = typeof gscSyncBatches.$inferSelect;
export type GscUrlInspectionRow = typeof gscUrlInspections.$inferSelect;
export type GitHubConnectionRow = typeof githubConnections.$inferSelect;

export type CwvStrategy = "mobile" | "desktop";
export type CwvMetricSource = "crux_field" | "lighthouse_lab";

export interface CwvOptimizationOpportunity {
  id: string;
  title: string;
  savingsMs?: number;
  savingsBytes?: number;
  displayValue?: string;
}

export const pageSpeedMetrics = pgTable(
  "page_speed_metrics",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    auditId: uuid("audit_id")
      .notNull()
      .references(() => audits.id, { onDelete: "cascade" }),
    pageUrl: text("page_url").notNull(),
    normalizedUrl: text("normalized_url").notNull(),
    strategy: text("strategy").$type<CwvStrategy>().notNull(),
    metricSource: text("metric_source").$type<CwvMetricSource>().notNull(),
    performanceScore: integer("performance_score"),
    seoScore: integer("seo_score"),
    accessibilityScore: integer("accessibility_score"),
    lcpMs: doublePrecision("lcp_ms"),
    cls: doublePrecision("cls"),
    inpMs: doublePrecision("inp_ms"),
    tbtMs: doublePrecision("tbt_ms"),
    fcpMs: doublePrecision("fcp_ms"),
    ttfbMs: doublePrecision("ttfb_ms"),
    isCrawlable: boolean("is_crawlable"),
    renderedCanonical: text("rendered_canonical"),
    lcpElement: text("lcp_element"),
    opportunities: jsonb("opportunities")
      .$type<CwvOptimizationOpportunity[]>()
      .notNull()
      .default([]),
    measuredAt: timestamp("measured_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("page_speed_metrics_site_measured_idx").on(
      table.workspaceId,
      table.siteId,
      table.measuredAt,
    ),
    index("page_speed_metrics_url_strategy_idx").on(
      table.siteId,
      table.normalizedUrl,
      table.strategy,
    ),
  ],
);

export type PageSpeedMetricRow = typeof pageSpeedMetrics.$inferSelect;

export type CodeFixChangeType = "modify" | "create";
export type CodeFixStatus =
  | "pending_review"
  | "approved"
  | "rejected"
  | "pr_created";

export const codeFixProposals = pgTable(
  "code_fix_proposals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    auditId: uuid("audit_id")
      .notNull()
      .references(() => audits.id, { onDelete: "cascade" }),
    snapshotId: uuid("snapshot_id")
      .notNull()
      .references(() => codeSnapshots.id, { onDelete: "cascade" }),
    findingId: uuid("finding_id").references(() => findings.id, {
      onDelete: "set null",
    }),
    ruleId: text("rule_id").notNull(),
    title: text("title").notNull(),
    rationale: text("rationale").notNull(),
    filePath: text("file_path").notNull(),
    changeType: text("change_type").$type<CodeFixChangeType>().notNull(),
    originalContent: text("original_content"),
    proposedContent: text("proposed_content").notNull(),
    unifiedDiff: text("unified_diff").notNull(),
    baseContentSha256: text("base_content_sha256"),
    status: text("status")
      .$type<CodeFixStatus>()
      .notNull()
      .default("pending_review"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    prBranch: text("pr_branch"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("code_fix_proposals_site_created_idx").on(
      table.workspaceId,
      table.siteId,
      table.createdAt,
    ),
    index("code_fix_proposals_audit_idx").on(table.auditId),
  ],
);

export type CodeFixProposalRow = typeof codeFixProposals.$inferSelect;

export type WpSeoPlugin = "yoast" | "rankmath" | "native" | "unknown";
export type WpCmsConnectionStatus = "connected" | "error" | "disconnected";
export type WpCmsResourceType = "post" | "page" | "product";
export type WpCmsFieldKey = "seo_title" | "seo_description" | "excerpt" | "title";
export type WpCmsProposalStatus =
  | "pending_review"
  | "approved"
  | "rejected"
  | "applied"
  | "failed";

export const wpCmsConnections = pgTable(
  "wp_cms_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    wpSiteUrl: text("wp_site_url").notNull(),
    username: text("username").notNull(),
    encryptedAppPassword: text("encrypted_app_password").notNull(),
    seoPlugin: text("seo_plugin").$type<WpSeoPlugin>().notNull().default("unknown"),
    woocommerceActive: boolean("woocommerce_active").notNull().default(false),
    status: text("status")
      .$type<WpCmsConnectionStatus>()
      .notNull()
      .default("connected"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("wp_cms_connections_site_idx").on(table.siteId),
    index("wp_cms_connections_workspace_idx").on(table.workspaceId, table.siteId),
  ],
);

export type WpCmsConnectionRow = typeof wpCmsConnections.$inferSelect;

export const wpCmsChangeProposals = pgTable(
  "wp_cms_change_proposals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => wpCmsConnections.id, { onDelete: "cascade" }),
    resourceType: text("resource_type").$type<WpCmsResourceType>().notNull(),
    wpObjectId: integer("wp_object_id").notNull(),
    resourceUrl: text("resource_url").notNull(),
    resourceTitle: text("resource_title").notNull(),
    fieldKey: text("field_key").$type<WpCmsFieldKey>().notNull(),
    originalValue: text("original_value"),
    proposedValue: text("proposed_value").notNull(),
    rationale: text("rationale").notNull(),
    status: text("status")
      .$type<WpCmsProposalStatus>()
      .notNull()
      .default("pending_review"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    appliedByUserId: uuid("applied_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("wp_cms_proposals_site_created_idx").on(
      table.workspaceId,
      table.siteId,
      table.createdAt,
    ),
    index("wp_cms_proposals_conn_idx").on(table.connectionId),
  ],
);

export type WpCmsChangeProposalRow = typeof wpCmsChangeProposals.$inferSelect;

export interface CompetitorGapItem {
  dimension: "content" | "schema" | "headings" | "meta" | "links" | "speed";
  severity: "high" | "medium" | "low";
  title: string;
  summary: string;
  actionFa: string;
}

export interface CompetitorSubScore {
  dimension: "content" | "schema" | "headings" | "meta" | "links" | "speed";
  label: string;
  weight: number;
  score: number | null;
  ownValue: string;
  competitorValue: string;
  explanation: string;
}

export interface CompetitorGapReport {
  ownPageUrl: string;
  overallParityScore: number;
  scoringModelVersion?: number;
  subScores?: CompetitorSubScore[];
  gaps: CompetitorGapItem[];
  advantages: string[];
  missingSchemaTypes: string[];
}

export const competitorBenchmarks = pgTable(
  "competitor_benchmarks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    competitorUrl: text("competitor_url").notNull(),
    competitorDomain: text("competitor_domain").notNull(),
    statusCode: integer("status_code"),
    title: text("title"),
    metaDescription: text("meta_description"),
    wordCount: integer("word_count").notNull().default(0),
    h1Count: integer("h1_count").notNull().default(0),
    h2Count: integer("h2_count").notNull().default(0),
    imagesCount: integer("images_count").notNull().default(0),
    imagesMissingAlt: integer("images_missing_alt").notNull().default(0),
    internalLinksCount: integer("internal_links_count").notNull().default(0),
    externalLinksCount: integer("external_links_count").notNull().default(0),
    structuredDataTypes: jsonb("structured_data_types")
      .$type<string[]>()
      .notNull()
      .default([]),
    structuredDataErrors: integer("structured_data_errors").notNull().default(0),
    structuredDataIssues: jsonb("structured_data_issues")
      .$type<StructuredDataIssue[]>()
      .notNull()
      .default([]),
    responseTimeMs: integer("response_time_ms"),
    comparisonSummary: jsonb("comparison_summary")
      .$type<CompetitorGapReport>()
      .notNull(),
    measuredAt: timestamp("measured_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("competitor_benchmarks_site_idx").on(
      table.workspaceId,
      table.siteId,
      table.measuredAt,
    ),
  ],
);

export type CompetitorBenchmarkRow = typeof competitorBenchmarks.$inferSelect;

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull().default(1),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("rate_limits_reset_idx").on(table.resetAt)],
);

export type RateLimitRow = typeof rateLimits.$inferSelect;
