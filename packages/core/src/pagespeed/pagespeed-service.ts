import { and, desc, eq, isNull, ne } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  audits,
  crawledPages,
  findings,
  gscSearchMetrics,
  notifications,
  pageSpeedMetrics,
  type AuditSummaryCounts,
  type CwvMetricSource,
  type CwvOptimizationOpportunity,
  type CwvStrategy,
  type PageSpeedMetricRow,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";
import { buildDiffedFindingRows } from "../rules/audit-diff.js";
import { evaluateCwvDiagnosticRules } from "../rules/cwv-rules.js";
import { sortFindingsByPriority } from "../rules/engine.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { redactSensitiveData } from "../security/redaction.js";
import { assertPublicHttpUrl } from "../security/ssrf-policy.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";

export type PageSpeedErrorCode =
  | "CWV_VALIDATION_ERROR"
  | "CWV_RATE_LIMITED"
  | "CWV_API_ERROR";

export class PageSpeedError extends Error {
  constructor(
    message: string,
    public readonly code: PageSpeedErrorCode,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = "PageSpeedError";
  }
}

export interface PageSpeedApiMeasurement {
  pageUrl: string;
  strategy: CwvStrategy;
  metricSource: CwvMetricSource;
  performanceScore: number | null;
  seoScore: number | null;
  accessibilityScore: number | null;
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
  tbtMs: number | null;
  fcpMs: number | null;
  ttfbMs: number | null;
  isCrawlable: boolean | null;
  renderedCanonical: string | null;
  lcpElement: string | null;
  opportunities: CwvOptimizationOpportunity[];
}

export interface PageSpeedTransport {
  runPageSpeed(params: {
    url: string;
    strategy: CwvStrategy;
    apiKey?: string | undefined;
  }): Promise<PageSpeedApiMeasurement>;
}

export interface SerializedPageSpeedMetric {
  id: string;
  pageUrl: string;
  strategy: CwvStrategy;
  metricSource: CwvMetricSource;
  performanceScore: number | null;
  seoScore: number | null;
  accessibilityScore: number | null;
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
  tbtMs: number | null;
  fcpMs: number | null;
  ttfbMs: number | null;
  isCrawlable: boolean | null;
  renderedCanonical: string | null;
  lcpElement: string | null;
  opportunities: CwvOptimizationOpportunity[];
  measuredAt: string;
}

export interface StrategyCwvAggregate {
  pagesCount: number;
  avgPerformanceScore: number | null;
  avgSeoScore: number | null;
  worstLcpMs: number | null;
  worstCls: number | null;
  worstInpOrTbtMs: number | null;
  worstTtfbMs: number | null;
}

export interface PageSpeedSiteOverview {
  apiKeyConfigured: boolean;
  lastMeasuredAt: string | null;
  metrics: SerializedPageSpeedMetric[];
  mobileSummary: StrategyCwvAggregate | null;
  desktopSummary: StrategyCwvAggregate | null;
}

interface PsiCategoryObj {
  score?: number | null;
}

interface PsiAuditObj {
  id?: string;
  title?: string;
  score?: number | null;
  numericValue?: number | null;
  displayValue?: string;
  details?: {
    type?: string;
    overallSavingsMs?: number;
    overallSavingsBytes?: number;
    items?: Array<{
      node?: { snippet?: string; selector?: string };
      url?: string;
    }>;
  };
}

interface PsiResponsePayload {
  id?: string;
  loadingExperience?: {
    metrics?: Record<string, { percentile?: number }>;
  };
  lighthouseResult?: {
    finalDisplayedUrl?: string;
    categories?: {
      performance?: PsiCategoryObj;
      seo?: PsiCategoryObj;
      accessibility?: PsiCategoryObj;
    };
    audits?: Record<string, PsiAuditObj>;
  };
  error?: { code?: number; message?: string };
}

function toScore100(score: number | null | undefined): number | null {
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  return Math.max(0, Math.min(100, Math.round(score * 100)));
}

function toFiniteNumber(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export function parsePageSpeedInsightsPayload(
  payload: unknown,
  requestedUrl: string,
  strategy: CwvStrategy,
): PageSpeedApiMeasurement {
  const data = (payload ?? {}) as PsiResponsePayload;
  const lh = data.lighthouseResult;
  const field = data.loadingExperience?.metrics;

  const fieldLcp = toFiniteNumber(field?.LARGEST_CONTENTFUL_PAINT_MS?.percentile);
  const fieldClsRaw = toFiniteNumber(
    field?.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile,
  );
  // Google PSI v5 reports CrUX CLS percentile multiplied by 100 (e.g. 12 => 0.12)
  const fieldCls = fieldClsRaw !== null ? Number((fieldClsRaw / 100).toFixed(4)) : null;
  const fieldInp = toFiniteNumber(field?.INTERACTION_TO_NEXT_PAINT?.percentile);
  const fieldFcp = toFiniteNumber(field?.FIRST_CONTENTFUL_PAINT_MS?.percentile);
  const fieldTtfb = toFiniteNumber(
    field?.EXPERIMENTAL_TIME_TO_FIRST_BYTE?.percentile,
  );

  const auditsMap = lh?.audits ?? {};
  const labLcp = toFiniteNumber(auditsMap["largest-contentful-paint"]?.numericValue);
  const labCls = toFiniteNumber(auditsMap["cumulative-layout-shift"]?.numericValue);
  const labTbt = toFiniteNumber(auditsMap["total-blocking-time"]?.numericValue);
  const labFcp = toFiniteNumber(auditsMap["first-contentful-paint"]?.numericValue);
  const labTtfb = toFiniteNumber(auditsMap["server-response-time"]?.numericValue);

  const hasCrux =
    fieldLcp !== null || fieldCls !== null || fieldInp !== null;

  const crawlableAudit = auditsMap["is-crawlable"];
  const isCrawlable =
    typeof crawlableAudit?.score === "number"
      ? crawlableAudit.score >= 1
      : null;

  let renderedCanonical: string | null = null;
  const canonicalAudit = auditsMap["canonical"];
  if (canonicalAudit?.details?.items?.[0]?.url) {
    renderedCanonical = canonicalAudit.details.items[0].url;
  }

  const lcpNode = auditsMap["largest-contentful-paint-element"]?.details?.items?.[0]?.node;
  const lcpElement = lcpNode?.snippet
    ? lcpNode.snippet.slice(0, 140)
    : lcpNode?.selector
      ? lcpNode.selector.slice(0, 140)
      : null;

  const opportunities: CwvOptimizationOpportunity[] = [];
  for (const [id, auditObj] of Object.entries(auditsMap)) {
    if (!auditObj?.details || auditObj.details.type !== "opportunity") continue;
    const savingsMs = toFiniteNumber(auditObj.details.overallSavingsMs);
    const savingsBytes = toFiniteNumber(auditObj.details.overallSavingsBytes);
    if ((savingsMs ?? 0) < 50 && (savingsBytes ?? 0) < 20_000) continue;
    const item: CwvOptimizationOpportunity = {
      id,
      title: auditObj.title ?? id,
    };
    if (savingsMs !== null) item.savingsMs = Math.round(savingsMs);
    if (savingsBytes !== null) item.savingsBytes = Math.round(savingsBytes);
    if (auditObj.displayValue) item.displayValue = auditObj.displayValue;
    opportunities.push(item);
  }
  opportunities.sort((a, b) => (b.savingsMs ?? 0) - (a.savingsMs ?? 0));

  return {
    pageUrl: lh?.finalDisplayedUrl ?? requestedUrl,
    strategy,
    metricSource: hasCrux ? "crux_field" : "lighthouse_lab",
    performanceScore: toScore100(lh?.categories?.performance?.score),
    seoScore: toScore100(lh?.categories?.seo?.score),
    accessibilityScore: toScore100(lh?.categories?.accessibility?.score),
    lcpMs: fieldLcp ?? labLcp,
    cls: fieldCls ?? labCls,
    inpMs: fieldInp,
    tbtMs: labTbt,
    fcpMs: fieldFcp ?? labFcp,
    ttfbMs: fieldTtfb ?? labTtfb,
    isCrawlable,
    renderedCanonical,
    lcpElement,
    opportunities: opportunities.slice(0, 6),
  };
}

export function createDefaultPageSpeedTransport(): PageSpeedTransport {
  return {
    async runPageSpeed({ url, strategy, apiKey }) {
      const endpoint = new URL(
        "https://www.googleapis.com/pagespeedonline/v5/runPagespeed",
      );
      endpoint.searchParams.set("url", url);
      endpoint.searchParams.set("strategy", strategy);
      endpoint.searchParams.append("category", "performance");
      endpoint.searchParams.append("category", "seo");
      endpoint.searchParams.append("category", "accessibility");
      if (apiKey && apiKey.trim().length > 0) {
        endpoint.searchParams.set("key", apiKey.trim());
      }

      const res = await fetch(endpoint.toString(), {
        method: "GET",
        signal: AbortSignal.timeout(55_000),
      });

      const body = (await res.json().catch(() => ({}))) as PsiResponsePayload;

      if (res.status === 429) {
        throw new PageSpeedError(
          "سهمیه موقت API سرویس PageSpeed Insights تکمیل شده است؛ چند دقیقه دیگر تلاش کنید یا کلید PAGESPEED_API_KEY را در تنظیمات قرار دهید.",
          "CWV_RATE_LIMITED",
          429,
        );
      }

      if (!res.ok || !body.lighthouseResult) {
        const safeMsg = redactSensitiveData(
          body.error?.message ?? `HTTP ${res.status}`,
        );
        throw new PageSpeedError(
          `دریافت گزارش PageSpeed Insights برای ${url} ناموفق بود: ${String(safeMsg)}`,
          "CWV_API_ERROR",
          502,
        );
      }

      return parsePageSpeedInsightsPayload(body, url, strategy);
    },
  };
}

function safeNormalize(raw: string): string {
  try {
    return normalizeUrlForComparison(raw);
  } catch {
    return raw.trim();
  }
}

export function serializePageSpeedMetric(
  row: PageSpeedMetricRow,
): SerializedPageSpeedMetric {
  return {
    id: row.id,
    pageUrl: row.pageUrl,
    strategy: row.strategy,
    metricSource: row.metricSource,
    performanceScore: row.performanceScore,
    seoScore: row.seoScore,
    accessibilityScore: row.accessibilityScore,
    lcpMs: row.lcpMs,
    cls: row.cls,
    inpMs: row.inpMs,
    tbtMs: row.tbtMs,
    fcpMs: row.fcpMs,
    ttfbMs: row.ttfbMs,
    isCrawlable: row.isCrawlable,
    renderedCanonical: row.renderedCanonical,
    lcpElement: row.lcpElement,
    opportunities: row.opportunities,
    measuredAt: row.measuredAt.toISOString(),
  };
}

function summarizeStrategy(
  rows: ReadonlyArray<SerializedPageSpeedMetric>,
): StrategyCwvAggregate | null {
  if (rows.length === 0) return null;

  const perfScores = rows
    .map((r) => r.performanceScore)
    .filter((v): v is number => v !== null);
  const seoScores = rows
    .map((r) => r.seoScore)
    .filter((v): v is number => v !== null);
  const lcps = rows.map((r) => r.lcpMs).filter((v): v is number => v !== null);
  const clss = rows.map((r) => r.cls).filter((v): v is number => v !== null);
  const inps = rows
    .map((r) => r.inpMs ?? r.tbtMs)
    .filter((v): v is number => v !== null);
  const ttfbs = rows.map((r) => r.ttfbMs).filter((v): v is number => v !== null);

  return {
    pagesCount: rows.length,
    avgPerformanceScore:
      perfScores.length > 0
        ? Math.round(perfScores.reduce((a, b) => a + b, 0) / perfScores.length)
        : null,
    avgSeoScore:
      seoScores.length > 0
        ? Math.round(seoScores.reduce((a, b) => a + b, 0) / seoScores.length)
        : null,
    worstLcpMs: lcps.length > 0 ? Math.max(...lcps) : null,
    worstCls: clss.length > 0 ? Math.max(...clss) : null,
    worstInpOrTbtMs: inps.length > 0 ? Math.max(...inps) : null,
    worstTtfbMs: ttfbs.length > 0 ? Math.max(...ttfbs) : null,
  };
}

export interface PageSpeedMeasurementResult {
  auditId: string;
  measuredCount: number;
  metrics: SerializedPageSpeedMetric[];
  summaryCounts: AuditSummaryCounts;
}

export class PageSpeedService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;
  private readonly transport: PageSpeedTransport;
  private readonly apiKey: string | undefined;

  constructor(
    private readonly db: AppDatabase,
    options?: {
      apiKey?: string | undefined;
      transport?: PageSpeedTransport | undefined;
    },
  ) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
    this.transport = options?.transport ?? createDefaultPageSpeedTransport();
    this.apiKey = options?.apiKey ?? process.env.PAGESPEED_API_KEY?.trim();
  }

  get isApiKeyConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.length > 0);
  }

  async getSiteOverview(
    scope: TenantScope,
    siteId: string,
  ): Promise<PageSpeedSiteOverview> {
    await this.tenantRepo.getSite(scope, siteId);

    const [latestAudit] = await this.db
      .select()
      .from(audits)
      .where(
        and(
          eq(audits.workspaceId, scope.workspaceId),
          eq(audits.siteId, siteId),
          eq(audits.auditScope, "cwv"),
          eq(audits.status, "completed"),
        ),
      )
      .orderBy(desc(audits.createdAt))
      .limit(1);

    const rows = latestAudit
      ? await this.db
          .select()
          .from(pageSpeedMetrics)
          .where(
            and(
              eq(pageSpeedMetrics.workspaceId, scope.workspaceId),
              eq(pageSpeedMetrics.auditId, latestAudit.id),
            ),
          )
          .orderBy(desc(pageSpeedMetrics.measuredAt))
          .limit(20)
      : [];

    const serialized = rows.map(serializePageSpeedMetric);
    const mobileRows = serialized.filter((r) => r.strategy === "mobile");
    const desktopRows = serialized.filter((r) => r.strategy === "desktop");

    return {
      apiKeyConfigured: this.isApiKeyConfigured,
      lastMeasuredAt:
        serialized[0]?.measuredAt ??
        (latestAudit?.finishedAt ? latestAudit.finishedAt.toISOString() : null),
      metrics: serialized,
      mobileSummary: summarizeStrategy(mobileRows),
      desktopSummary: summarizeStrategy(desktopRows),
    };
  }

  async measureSite(
    scope: TenantScope,
    siteId: string,
    options?: {
      targetUrl?: string | undefined;
      strategies?: CwvStrategy[] | undefined;
      maxUrls?: number | undefined;
      ipAddress?: string | null | undefined;
      now?: Date | undefined;
    },
  ): Promise<PageSpeedMeasurementResult> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به اجرای سنجش PageSpeed نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    if (site.ownershipStatus !== "verified") {
      throw new PageSpeedError(
        "پیش از سنجش سرعت واقعی و Core Web Vitals، ابتدا مالکیت دامنه را تأیید کنید.",
        "CWV_VALIDATION_ERROR",
        403,
      );
    }

    const siteOriginUrl = new URL(site.baseUrl);
    const candidateUrls: string[] = [];

    if (options?.targetUrl && options.targetUrl.trim().length > 0) {
      let parsed: URL;
      try {
        parsed = assertPublicHttpUrl(options.targetUrl.trim());
      } catch {
        throw new PageSpeedError(
          "نشانی واردشده برای سنجش PageSpeed معتبر نیست یا غیرعمومی است.",
          "CWV_VALIDATION_ERROR",
          400,
        );
      }
      if (parsed.hostname.toLowerCase() !== siteOriginUrl.hostname.toLowerCase()) {
        throw new PageSpeedError(
          `نشانی باید متعلق به دامنه ${siteOriginUrl.hostname} باشد.`,
          "CWV_VALIDATION_ERROR",
          400,
        );
      }
      candidateUrls.push(parsed.toString());
    } else {
      const maxUrls = Math.min(Math.max(options?.maxUrls ?? 2, 1), 3);
      candidateUrls.push(site.baseUrl);

      const gscTopPages = await this.db
        .select()
        .from(gscSearchMetrics)
        .where(
          and(
            eq(gscSearchMetrics.workspaceId, scope.workspaceId),
            eq(gscSearchMetrics.siteId, site.id),
            isNull(gscSearchMetrics.query),
          ),
        )
        .orderBy(desc(gscSearchMetrics.impressions))
        .limit(5);

      for (const row of gscTopPages) {
        if (candidateUrls.length >= maxUrls) break;
        const norm = safeNormalize(row.pageUrl);
        if (!candidateUrls.some((u) => safeNormalize(u) === norm)) {
          try {
            const parsed = assertPublicHttpUrl(row.pageUrl);
            if (parsed.hostname.toLowerCase() === siteOriginUrl.hostname.toLowerCase()) {
              candidateUrls.push(parsed.toString());
            }
          } catch {
            // Skip invalid URLs
          }
        }
      }
    }

    const [latestCrawlAudit] = await this.db
      .select()
      .from(audits)
      .where(
        and(
          eq(audits.workspaceId, scope.workspaceId),
          eq(audits.siteId, site.id),
          eq(audits.auditScope, "crawl"),
          eq(audits.status, "completed"),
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
              eq(crawledPages.workspaceId, scope.workspaceId),
              eq(crawledPages.auditId, latestCrawlAudit.id),
            ),
          )
          .limit(300)
      : [];

    if (!options?.targetUrl) {
      const maxUrls = Math.min(Math.max(options?.maxUrls ?? 2, 1), 3);
      for (const row of crawledPageRows) {
        if (candidateUrls.length >= maxUrls) break;
        if (row.statusCode !== 200) continue;
        const norm = safeNormalize(row.url);
        if (!candidateUrls.some((u) => safeNormalize(u) === norm)) {
          candidateUrls.push(row.url);
        }
      }
    }

    const now = options?.now ?? new Date();
    const [createdAudit] = await this.db
      .insert(audits)
      .values({
        workspaceId: scope.workspaceId,
        siteId: site.id,
        triggerType: "manual",
        auditScope: "cwv",
        status: "running",
        startedAt: now,
      })
      .returning();

    if (!createdAudit) {
      throw new Error("Failed to create CWV audit record.");
    }

    const requestedStrategies: CwvStrategy[] =
      options?.strategies && options.strategies.length > 0
        ? options.strategies
        : ["mobile", "desktop"];

    const tasks: Array<{ url: string; strategy: CwvStrategy }> = [];
    candidateUrls.forEach((url, index) => {
      if (index === 0) {
        for (const strategy of requestedStrategies) {
          tasks.push({ url, strategy });
        }
      } else {
        tasks.push({ url, strategy: requestedStrategies[0] ?? "mobile" });
      }
    });

    const measuredResults: PageSpeedApiMeasurement[] = [];
    let lastError: unknown = null;

    // Execute in batches of 2 to avoid overwhelming PSI rate limits while staying fast
    for (let i = 0; i < tasks.length; i += 2) {
      const batch = tasks.slice(i, i + 2);
      const settled = await Promise.allSettled(
        batch.map((t) =>
          this.transport.runPageSpeed({
            url: t.url,
            strategy: t.strategy,
            apiKey: this.apiKey,
          }),
        ),
      );
      for (const outcome of settled) {
        if (outcome.status === "fulfilled") {
          measuredResults.push(outcome.value);
        } else {
          lastError = outcome.reason;
        }
      }
    }

    if (measuredResults.length === 0) {
      const errMsg =
        lastError instanceof Error
          ? String(redactSensitiveData(lastError.message))
          : "اجرای سنجش PageSpeed Insights ناموفق بود.";
      await this.db
        .update(audits)
        .set({
          status: "failed",
          finishedAt: new Date(),
          errorMessage: errMsg,
        })
        .where(eq(audits.id, createdAudit.id));
      if (lastError instanceof PageSpeedError) {
        throw lastError;
      }
      throw new PageSpeedError(errMsg, "CWV_API_ERROR", 502);
    }

    const insertedMetrics: PageSpeedMetricRow[] = await this.db
      .insert(pageSpeedMetrics)
      .values(
        measuredResults.map((m) => ({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          auditId: createdAudit.id,
          pageUrl: m.pageUrl,
          normalizedUrl: safeNormalize(m.pageUrl),
          strategy: m.strategy,
          metricSource: m.metricSource,
          performanceScore: m.performanceScore,
          seoScore: m.seoScore,
          accessibilityScore: m.accessibilityScore,
          lcpMs: m.lcpMs,
          cls: m.cls,
          inpMs: m.inpMs,
          tbtMs: m.tbtMs,
          fcpMs: m.fcpMs,
          ttfbMs: m.ttfbMs,
          isCrawlable: m.isCrawlable,
          renderedCanonical: m.renderedCanonical,
          lcpElement: m.lcpElement,
          opportunities: m.opportunities,
          measuredAt: now,
        })),
      )
      .returning();

    const drafts = evaluateCwvDiagnosticRules({
      siteBaseUrl: site.baseUrl,
      siteDomain: site.domain,
      metrics: insertedMetrics,
      crawledPages: crawledPageRows,
    });

    const [previousCwvAudit] = await this.db
      .select()
      .from(audits)
      .where(
        and(
          eq(audits.workspaceId, scope.workspaceId),
          eq(audits.siteId, site.id),
          eq(audits.auditScope, "cwv"),
          eq(audits.status, "completed"),
          ne(audits.id, createdAudit.id),
        ),
      )
      .orderBy(desc(audits.createdAt))
      .limit(1);

    const previousFindings = previousCwvAudit
      ? await this.db
          .select()
          .from(findings)
          .where(
            and(
              eq(findings.auditId, previousCwvAudit.id),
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
      resolvedReason: "در سنجش جدید Core Web Vitals برطرف شده است.",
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
        pagesCrawled: insertedMetrics.length,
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
        type: "cwv_alert",
        title: `هشدار Core Web Vitals برای ${site.domain}`,
        body: `در سنجش سرعت واقعی، ${urgentNewCount} خطای مهم LCP/CLS/رندر JS شناسایی شد.`,
        link: `/dashboard/sites/${site.id}`,
      });
    }

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "cwv.measured",
      targetType: "site",
      targetId: site.id,
      metadata: {
        auditId: createdAudit.id,
        measuredCount: insertedMetrics.length,
        urls: Array.from(new Set(insertedMetrics.map((m) => m.pageUrl))),
      },
      ipAddress: options?.ipAddress ?? null,
    });

    return {
      auditId: createdAudit.id,
      measuredCount: insertedMetrics.length,
      metrics: insertedMetrics.map(serializePageSpeedMetric),
      summaryCounts,
    };
  }
}
