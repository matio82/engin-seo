import crypto from "node:crypto";
import { and, desc, eq, ne } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  audits,
  crawledPages,
  findings,
  gscConnections,
  gscSearchMetrics,
  gscSyncBatches,
  gscUrlInspections,
  notifications,
  type AuditSummaryCounts,
  type GscSearchMetricRow,
  type GscSyncBatchRow,
  type GscSyncBatchStatus,
  type GscUrlInspectionRow,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";
import { buildDiffedFindingRows } from "../rules/audit-diff.js";
import { sortFindingsByPriority } from "../rules/engine.js";
import { evaluateGscDiagnosticRules } from "../rules/gsc-rules.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { redactSensitiveData } from "../security/redaction.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";
import {
  listGscSyncBatches,
  loadHealthyGscSearchMetrics,
  loadHealthyGscUrlInspections,
  loadPreviousHealthyGscPageMetrics,
} from "./queries.js";
import {
  type GscOAuthService,
  type SerializedGscConnection,
} from "./oauth-service.js";
import {
  GoogleSearchConsoleProvider,
  createDefaultGscTransport,
  type GscApiTransport,
} from "./provider.js";

export interface GscSyncBatchSummary {
  id: string;
  dateRangeStart: string;
  dateRangeEnd: string;
  status: GscSyncBatchStatus;
  metricsCount: number;
  inspectionsCount: number;
  inspectionsRequested: number;
  errorMessage: string | null;
  fetchedAt: string;
}

function serializeSyncBatch(row: GscSyncBatchRow): GscSyncBatchSummary {
  return {
    id: row.id,
    dateRangeStart: row.dateRangeStart,
    dateRangeEnd: row.dateRangeEnd,
    status: row.status,
    metricsCount: row.metricsCount,
    inspectionsCount: row.inspectionsCount,
    inspectionsRequested: row.inspectionsRequested,
    errorMessage: row.errorMessage,
    fetchedAt: row.fetchedAt.toISOString(),
  };
}

export interface GscQuickWinOpportunity {
  url: string;
  query: string | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscSiteOverview {
  oauthConfigured: boolean;
  connection: SerializedGscConnection | null;
  totals: {
    clicks: number;
    impressions: number;
    avgCtr: number;
    avgPosition: number;
    trackedPagesCount: number;
    trackedQueriesCount: number;
    inspectedUrlsCount: number;
    nonPassInspectionsCount: number;
    dateRangeStart: string | null;
    dateRangeEnd: string | null;
  };
  topPages: Array<{
    url: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  }>;
  topQueries: Array<{
    query: string;
    url: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  }>;
  quickWins: GscQuickWinOpportunity[];
  inspections: Array<{
    url: string;
    verdict: string;
    coverageState: string;
    indexingState: string | null;
    googleCanonical: string | null;
    userCanonical: string | null;
    lastCrawlTime: string | null;
  }>;
  latestBatch?: GscSyncBatchSummary | null;
  syncHistory?: GscSyncBatchSummary[];
}

export interface GscSyncResult {
  auditId: string;
  syncBatchId: string;
  syncStatus: GscSyncBatchStatus;
  metricsCount: number;
  inspectionsCount: number;
  summaryCounts: AuditSummaryCounts;
  overview: GscSiteOverview;
}

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function safeNormalizeUrl(raw: string): string {
  try {
    return normalizeUrlForComparison(raw);
  } catch {
    return raw.trim();
  }
}

export function buildGscOverviewFromRows(params: {
  oauthConfigured: boolean;
  connection: SerializedGscConnection | null;
  metrics: ReadonlyArray<GscSearchMetricRow>;
  inspections: ReadonlyArray<GscUrlInspectionRow>;
  batches?: ReadonlyArray<GscSyncBatchRow>;
}): GscSiteOverview {
  const pageRows = params.metrics.filter((m) => !m.query);
  const queryRows = params.metrics.filter((m) => Boolean(m.query));

  let totalClicks = 0;
  let totalImpressions = 0;
  let weightedPositionSum = 0;

  for (const row of pageRows) {
    totalClicks += row.clicks;
    totalImpressions += row.impressions;
    weightedPositionSum += row.position * Math.max(row.impressions, 1);
  }

  const totalWeight = pageRows.reduce(
    (sum, r) => sum + Math.max(r.impressions, 1),
    0,
  );
  const avgCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
  const avgPosition = totalWeight > 0 ? weightedPositionSum / totalWeight : 0;

  const topPages = [...pageRows]
    .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
    .slice(0, 15)
    .map((r) => ({
      url: r.pageUrl,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
    }));

  const topQueries = [...queryRows]
    .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
    .slice(0, 20)
    .map((r) => ({
      query: r.query!,
      url: r.pageUrl,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
    }));

  const quickWins: GscQuickWinOpportunity[] = [
    ...queryRows
      .filter((r) => r.impressions >= 30 && r.position >= 5 && r.position <= 20)
      .sort((a, b) => b.impressions * (1 - b.ctr) - a.impressions * (1 - a.ctr)),
  ]
    .slice(0, 10)
    .map((r) => ({
      url: r.pageUrl,
      query: r.query,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
    }));

  const inspections = [...params.inspections]
    .sort((a, b) => {
      const aBad = a.verdict === "PASS" ? 1 : 0;
      const bBad = b.verdict === "PASS" ? 1 : 0;
      return aBad - bBad;
    })
    .slice(0, 25)
    .map((insp) => ({
      url: insp.pageUrl,
      verdict: insp.verdict,
      coverageState: insp.coverageState,
      indexingState: insp.indexingState,
      googleCanonical: insp.googleCanonical,
      userCanonical: insp.userCanonical,
      lastCrawlTime: insp.lastCrawlTime ? insp.lastCrawlTime.toISOString() : null,
    }));

  const syncHistory = (params.batches ?? []).map(serializeSyncBatch);

  return {
    oauthConfigured: params.oauthConfigured,
    connection: params.connection,
    totals: {
      clicks: totalClicks,
      impressions: totalImpressions,
      avgCtr,
      avgPosition,
      trackedPagesCount: pageRows.length,
      trackedQueriesCount: queryRows.length,
      inspectedUrlsCount: params.inspections.length,
      nonPassInspectionsCount: params.inspections.filter(
        (i) => i.verdict !== "PASS",
      ).length,
      dateRangeStart: params.metrics[0]?.dateRangeStart ?? null,
      dateRangeEnd: params.metrics[0]?.dateRangeEnd ?? null,
    },
    topPages,
    topQueries,
    quickWins,
    inspections,
    latestBatch: syncHistory[0] ?? null,
    syncHistory,
  };
}

/**
 * Synchronizes Google Search Console Search Analytics & URL Inspection data,
 * persists time-bounded metrics, and evaluates cross-correlation SEO rules (`GSC_*`).
 */
export class GscSyncService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;
  private readonly transport: GscApiTransport;

  constructor(
    private readonly db: AppDatabase,
    private readonly oauthService: GscOAuthService,
    transport?: GscApiTransport,
  ) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
    this.transport = transport ?? createDefaultGscTransport();
  }

  async getSiteGscOverview(
    scope: TenantScope,
    siteId: string,
  ): Promise<GscSiteOverview> {
    const connection = await this.oauthService.getConnectionSummary(
      scope,
      siteId,
    );

    const [metrics, inspections, batches] = await Promise.all([
      loadHealthyGscSearchMetrics(this.db, scope.workspaceId, siteId, {
        limit: 600,
      }),
      loadHealthyGscUrlInspections(this.db, scope.workspaceId, siteId, 100),
      listGscSyncBatches(this.db, scope.workspaceId, siteId, 15),
    ]);

    return buildGscOverviewFromRows({
      oauthConfigured: this.oauthService.isOAuthConfigured,
      connection,
      metrics,
      inspections,
      batches,
    });
  }

  async syncSite(
    scope: TenantScope,
    siteId: string,
    options?: {
      inspectLimit?: number;
      ipAddress?: string | null;
      now?: Date;
    },
  ): Promise<GscSyncResult> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به همگام‌سازی Search Console نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const { connection, accessToken } =
      await this.oauthService.resolveValidAccessToken(scope, site.id);

    const propertyUrl = connection.gscPropertyUrl!;
    const provider = new GoogleSearchConsoleProvider(
      accessToken,
      this.transport,
    );

    const now = options?.now ?? new Date();
    const endDate = formatUtcDate(
      new Date(now.getTime() - 2 * 24 * 3600 * 1000),
    );
    const startDate = formatUtcDate(
      new Date(now.getTime() - 30 * 24 * 3600 * 1000),
    );

    let pageMetrics;
    let queryMetrics;
    try {
      [pageMetrics, queryMetrics] = await Promise.all([
        provider.fetchPerformance({
          siteUrl: propertyUrl,
          startDate,
          endDate,
          includeQueries: false,
          rowLimit: 200,
        }),
        provider.fetchPerformance({
          siteUrl: propertyUrl,
          startDate,
          endDate,
          includeQueries: true,
          rowLimit: 250,
        }),
      ]);
    } catch (err) {
      const safeErr = redactSensitiveData(err) as { message?: string };
      const errMsg = (safeErr.message ?? "GSC fetch failed").slice(0, 1000);
      await this.db.transaction(async (tx) => {
        await tx.insert(gscSyncBatches).values({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          dateRangeStart: startDate,
          dateRangeEnd: endDate,
          status: "failed",
          metricsCount: 0,
          inspectionsCount: 0,
          inspectionsRequested: 0,
          errorMessage: errMsg,
          fetchedAt: now,
        });
        await tx
          .update(gscConnections)
          .set({
            lastSyncError: errMsg,
            updatedAt: now,
          })
          .where(eq(gscConnections.id, connection.id));
      });
      throw err;
    }

    // Collect latest crawled pages (if available) to cross-correlate and pick priority inspection URLs
    const [latestCrawlAudit] = await this.db
      .select()
      .from(audits)
      .where(
        and(
          eq(audits.workspaceId, scope.workspaceId),
          eq(audits.siteId, site.id),
          eq(audits.status, "completed"),
          ne(audits.auditScope, "zip"),
          ne(audits.auditScope, "gsc"),
        ),
      )
      .orderBy(desc(audits.createdAt))
      .limit(1);

    const crawledPageRows = latestCrawlAudit
      ? await this.db
          .select()
          .from(crawledPages)
          .where(
            and(
              eq(crawledPages.auditId, latestCrawlAudit.id),
              eq(crawledPages.workspaceId, scope.workspaceId),
            ),
          )
          .limit(200)
      : [];

    const inspectLimit = Math.min(Math.max(options?.inspectLimit ?? 10, 0), 20);
    const candidateInspectUrls: string[] = [];
    const seenInspectNorms = new Set<string>();

    const pushCandidateUrl = (rawUrl: string) => {
      if (candidateInspectUrls.length >= inspectLimit) return;
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
        const norm = safeNormalizeUrl(rawUrl);
        if (seenInspectNorms.has(norm)) return;
        seenInspectNorms.add(norm);
        candidateInspectUrls.push(rawUrl);
      } catch {
        // Ignore non-URL strings
      }
    };

    pushCandidateUrl(site.baseUrl);
    for (const row of [...pageMetrics].sort(
      (a, b) => b.impressions - a.impressions,
    )) {
      pushCandidateUrl(row.url);
    }
    for (const page of crawledPageRows) {
      pushCandidateUrl(page.url);
    }

    const syncBatchId = crypto.randomUUID();
    const inspectionRowsToSave: Array<typeof gscUrlInspections.$inferInsert> =
      [];
    const inspectionErrors: string[] = [];
    for (const targetUrl of candidateInspectUrls) {
      try {
        const insp = await provider.inspectUrlIndexStatus({
          siteUrl: propertyUrl,
          inspectionUrl: targetUrl,
        });
        inspectionRowsToSave.push({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          syncBatchId,
          pageUrl: insp.url,
          normalizedUrl: safeNormalizeUrl(insp.url),
          verdict: insp.verdict,
          coverageState: insp.coverageState,
          indexingState: insp.indexingState,
          robotsTxtState: insp.robotsTxtState,
          googleCanonical: insp.googleCanonical,
          userCanonical: insp.userCanonical,
          lastCrawlTime: insp.lastCrawlTime
            ? new Date(insp.lastCrawlTime)
            : null,
          inspectedAt: now,
        });
      } catch (err) {
        const safeErr = redactSensitiveData(err) as { message?: string };
        inspectionErrors.push(
          `${targetUrl}: ${safeErr.message ?? "URL inspection failed"}`,
        );
      }
    }

    const batchStatus: GscSyncBatchStatus =
      inspectionErrors.length > 0 ? "partial" : "complete";
    const batchErrorSummary =
      inspectionErrors.length > 0
        ? inspectionErrors.slice(0, 5).join("; ").slice(0, 1000)
        : null;

    const metricRowsToInsert: Array<typeof gscSearchMetrics.$inferInsert> = [
      ...pageMetrics.map((m) => ({
        workspaceId: scope.workspaceId,
        siteId: site.id,
        syncBatchId,
        dateRangeStart: startDate,
        dateRangeEnd: endDate,
        pageUrl: m.url,
        normalizedUrl: safeNormalizeUrl(m.url),
        query: null,
        clicks: Math.round(m.clicks),
        impressions: Math.round(m.impressions),
        ctr: m.ctr,
        position: m.position,
        syncedAt: now,
      })),
      ...queryMetrics.map((m) => ({
        workspaceId: scope.workspaceId,
        siteId: site.id,
        syncBatchId,
        dateRangeStart: startDate,
        dateRangeEnd: endDate,
        pageUrl: m.url,
        normalizedUrl: safeNormalizeUrl(m.url),
        query: m.query ?? null,
        clicks: Math.round(m.clicks),
        impressions: Math.round(m.impressions),
        ctr: m.ctr,
        position: m.position,
        syncedAt: now,
      })),
    ];

    const savedData = await this.db.transaction(async (tx) => {
      await tx.insert(gscSyncBatches).values({
        id: syncBatchId,
        workspaceId: scope.workspaceId,
        siteId: site.id,
        dateRangeStart: startDate,
        dateRangeEnd: endDate,
        status: batchStatus,
        metricsCount: metricRowsToInsert.length,
        inspectionsCount: inspectionRowsToSave.length,
        inspectionsRequested: candidateInspectUrls.length,
        errorMessage: batchErrorSummary,
        fetchedAt: now,
      });

      const savedMetrics: GscSearchMetricRow[] = [];
      for (let i = 0; i < metricRowsToInsert.length; i += 50) {
        const batch = metricRowsToInsert.slice(i, i + 50);
        const inserted = await tx
          .insert(gscSearchMetrics)
          .values(batch)
          .returning();
        savedMetrics.push(...inserted);
      }

      const savedInspections: GscUrlInspectionRow[] =
        inspectionRowsToSave.length > 0
          ? await tx
              .insert(gscUrlInspections)
              .values(inspectionRowsToSave)
              .returning()
          : [];

      await tx
        .update(gscConnections)
        .set({
          lastSyncedAt:
            batchStatus === "complete" ? now : connection.lastSyncedAt ?? now,
          lastSyncError: batchErrorSummary,
          updatedAt: now,
        })
        .where(eq(gscConnections.id, connection.id));

      return { savedMetrics, savedInspections };
    });

    // If this sync was partial, preserve healthy complete historical data for diagnostics
    const authoritativeMetrics =
      batchStatus === "complete"
        ? savedData.savedMetrics
        : await loadHealthyGscSearchMetrics(this.db, scope.workspaceId, site.id, {
            limit: 600,
          });
    const authoritativeInspections =
      batchStatus === "complete"
        ? savedData.savedInspections
        : await loadHealthyGscUrlInspections(
            this.db,
            scope.workspaceId,
            site.id,
            100,
          );

    const activeBatchId =
      authoritativeMetrics[0]?.syncBatchId ?? syncBatchId;
    const previousMetrics = await loadPreviousHealthyGscPageMetrics(
      this.db,
      scope.workspaceId,
      site.id,
      activeBatchId,
    );

    const drafts = evaluateGscDiagnosticRules({
      siteBaseUrl: site.baseUrl,
      siteDomain: site.domain,
      pages: crawledPageRows,
      metrics: authoritativeMetrics,
      previousMetrics,
      inspections: authoritativeInspections,
    });

    const [createdAudit] = await this.db
      .insert(audits)
      .values({
        workspaceId: scope.workspaceId,
        siteId: site.id,
        triggerType: "manual",
        auditScope: "gsc",
        status: "running",
        startedAt: now,
        pagesCrawled: pageMetrics.length,
      })
      .returning();

    if (!createdAudit) {
      throw new Error("Failed to create GSC audit record.");
    }

    const [previousGscAudit] = await this.db
      .select()
      .from(audits)
      .where(
        and(
          eq(audits.workspaceId, scope.workspaceId),
          eq(audits.siteId, site.id),
          eq(audits.auditScope, "gsc"),
          eq(audits.status, "completed"),
          ne(audits.id, createdAudit.id),
        ),
      )
      .orderBy(desc(audits.createdAt))
      .limit(1);

    const previousFindings = previousGscAudit
      ? await this.db
          .select()
          .from(findings)
          .where(
            and(
              eq(findings.auditId, previousGscAudit.id),
              eq(findings.workspaceId, scope.workspaceId),
            ),
          )
      : [];

    const { summaryCounts, rowsToInsert } = buildDiffedFindingRows({
      previousFindings,
      drafts,
      workspaceId: scope.workspaceId,
      siteId: site.id,
      auditId: createdAudit.id,
      resolvedReason: "در همگام‌سازی جدید Search Console برطرف شده است.",
      now,
    });

    const persistedFindings: Array<typeof findings.$inferSelect> = [];
    for (let i = 0; i < rowsToInsert.length; i += 50) {
      const batch = rowsToInsert.slice(i, i + 50);
      const inserted = await this.db.insert(findings).values(batch).returning();
      persistedFindings.push(...inserted);
    }

    await this.db
      .update(audits)
      .set({
        status: "completed",
        finishedAt: new Date(),
        summaryCounts,
      })
      .where(eq(audits.id, createdAudit.id));

    const urgentNewCount = sortFindingsByPriority(persistedFindings).filter(
      (f) =>
        f.detectedState === "new" &&
        (f.severity === "critical" || f.severity === "high"),
    ).length;

    if (urgentNewCount > 0) {
      await this.db.insert(notifications).values({
        workspaceId: scope.workspaceId,
        type: "gsc_alert",
        title: `هشدار جدید Search Console برای ${site.domain}`,
        body: `در همگام‌سازی سرچ کنسول، ${urgentNewCount} یافته مهم جدید شناسایی شد.`,
        link: `/dashboard/sites/${site.id}`,
      });
    }

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "gsc.synced",
      targetType: "site",
      targetId: site.id,
      ipAddress: options?.ipAddress ?? null,
      metadata: {
        auditId: createdAudit.id,
        propertyUrl,
        metricsCount: savedData.savedMetrics.length,
        inspectionsCount: savedData.savedInspections.length,
        findingsCount: persistedFindings.length,
      },
    });

    const overview = await this.getSiteGscOverview(scope, site.id);
    return {
      auditId: createdAudit.id,
      syncBatchId,
      syncStatus: batchStatus,
      metricsCount: savedData.savedMetrics.length,
      inspectionsCount: savedData.savedInspections.length,
      summaryCounts,
      overview,
    };
  }
}
