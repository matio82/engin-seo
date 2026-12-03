import { and, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  audits,
  competitorBenchmarks,
  crawledPages,
  type CompetitorBenchmarkRow,
  type CompetitorGapItem,
  type CompetitorGapReport,
  type StructuredDataIssue,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { extractHtmlSignals, type ExtractedHtmlSignals } from "../crawler/html-extractor.js";
import { isRootPageUrl } from "../rules/types.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { safeFetch, type SafeFetchOptions } from "../security/safe-fetch.js";
import { assertPublicHttpUrl } from "../security/ssrf-policy.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";

export type CompetitorErrorCode =
  | "COMPETITOR_VALIDATION"
  | "COMPETITOR_FETCH_ERROR"
  | "SITE_NOT_VERIFIED";

export class CompetitorError extends Error {
  constructor(
    message: string,
    public readonly code: CompetitorErrorCode,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = "CompetitorError";
  }
}

export interface SerializedCompetitorBenchmark {
  id: string;
  siteId: string;
  competitorUrl: string;
  competitorDomain: string;
  statusCode: number | null;
  title: string | null;
  metaDescription: string | null;
  wordCount: number;
  h1Count: number;
  h2Count: number;
  imagesCount: number;
  imagesMissingAlt: number;
  internalLinksCount: number;
  externalLinksCount: number;
  structuredDataTypes: string[];
  structuredDataErrors: number;
  structuredDataIssues: StructuredDataIssue[];
  responseTimeMs: number | null;
  comparisonSummary: CompetitorGapReport;
  measuredAt: string;
}

function serializeBenchmark(
  row: CompetitorBenchmarkRow,
): SerializedCompetitorBenchmark {
  return {
    id: row.id,
    siteId: row.siteId,
    competitorUrl: row.competitorUrl,
    competitorDomain: row.competitorDomain,
    statusCode: row.statusCode,
    title: row.title,
    metaDescription: row.metaDescription,
    wordCount: row.wordCount,
    h1Count: row.h1Count,
    h2Count: row.h2Count,
    imagesCount: row.imagesCount,
    imagesMissingAlt: row.imagesMissingAlt,
    internalLinksCount: row.internalLinksCount,
    externalLinksCount: row.externalLinksCount,
    structuredDataTypes: row.structuredDataTypes,
    structuredDataErrors: row.structuredDataErrors,
    structuredDataIssues: row.structuredDataIssues,
    responseTimeMs: row.responseTimeMs,
    comparisonSummary: row.comparisonSummary,
    measuredAt: row.measuredAt.toISOString(),
  };
}

function computeGapReport(params: {
  ownUrl: string;
  ownSignals: {
    wordCount: number;
    h1Count: number;
    h2Count: number;
    title: string | null;
    metaDescription: string | null;
    imagesMissingAlt: number;
    internalLinksCount: number;
    structuredDataTypes: string[];
    responseTimeMs: number | null;
  } | null;
  competitorSignals: ExtractedHtmlSignals;
  competitorResponseMs: number;
}): CompetitorGapReport {
  const gaps: CompetitorGapItem[] = [];
  const advantages: string[] = [];

  const own = params.ownSignals;
  const compTypes = new Set(params.competitorSignals.structuredDataTypes);
  const ownTypes = new Set(own?.structuredDataTypes ?? []);

  const missingSchemaTypes = Array.from(compTypes).filter(
    (t) => !ownTypes.has(t),
  );

  if (own) {
    if (missingSchemaTypes.length > 0) {
      gaps.push({
        dimension: "schema",
        severity: "high",
        title: "شکاف داده‌های ساختاریافته (Schema.org)",
        summary: `رقیب از اسکیماهای ${missingSchemaTypes.join("، ")} استفاده کرده اما در صفحه شما وجود ندارد.`,
        actionFa: `افزودن JSON-LD معتبر برای ${missingSchemaTypes.join(" و ")} جهت دریافت Rich Snippet در نتایج گوگل.`,
      });
    } else if (ownTypes.size > 0) {
      advantages.push("پوشش کامل اسکیماهای ساختاریافته رقیب");
    }

    if (params.competitorSignals.wordCount > Math.max(200, own.wordCount * 1.45)) {
      gaps.push({
        dimension: "content",
        severity: "medium",
        title: "عمق محتوای متنی کمتر از رقیب",
        summary: `تعداد کلمات رقیب ${params.competitorSignals.wordCount} در مقایسه با ${own.wordCount} کلمه در صفحه شماست.`,
        actionFa:
          "غنی‌سازی محتوا با بخش سوالات متداول، مقایسه فنی یا توضیحات تکمیلی کاربردی.",
      });
    } else if (own.wordCount >= params.competitorSignals.wordCount) {
      advantages.push(`غنای متنی بالاتر (${own.wordCount} کلمه در برابر ${params.competitorSignals.wordCount})`);
    }

    if (params.competitorSignals.headings.h2.length > own.h2Count + 2) {
      gaps.push({
        dimension: "headings",
        severity: "low",
        title: "ساختار زیرعنوان‌های (H2) محدودتر",
        summary: `رقیب از ${params.competitorSignals.headings.h2.length} زیرعنوان H2 برای بخش‌بندی محتوا استفاده کرده (شما: ${own.h2Count}).`,
        actionFa: "بخش‌بندی واضح‌تر محتوا با زیرعنوان‌های H2 هدفمند و هم‌راستا با نیت جستجو.",
      });
    }

    if (!own.metaDescription && params.competitorSignals.metaDescription) {
      gaps.push({
        dimension: "meta",
        severity: "medium",
        title: "نبود Meta Description در برابر رقیب",
        summary: "رقیب دارای توضیحات متا اختصاصی است اما صفحه شما فاقد meta description می‌باشد.",
        actionFa: "نوشتن متا دیسکریپشن جذاب ۱۲۰ تا ۱۵۵ کاراکتری برای افزایش CTR.",
      });
    }

    if (params.competitorSignals.internalLinksOut.length > own.internalLinksCount + 5) {
      gaps.push({
        dimension: "links",
        severity: "low",
        title: "لینک‌سازی داخلی قوی‌تر در صفحه رقیب",
        summary: `صفحه رقیب ${params.competitorSignals.internalLinksOut.length} لینک داخلی دارد (شما: ${own.internalLinksCount}).`,
        actionFa: "تقویت خوشه‌های موضوعی با لینک‌های داخلی مرتبط به دسته‌بندی‌ها و مقالات کلیدی.",
      });
    }

    if (
      own.responseTimeMs !== null &&
      own.responseTimeMs > params.competitorResponseMs + 400
    ) {
      gaps.push({
        dimension: "speed",
        severity: "medium",
        title: "زمان پاسخ سرور (TTFB) کندتر از رقیب",
        summary: `پاسخ اولیه سرور شما ${own.responseTimeMs}ms در برابر ${params.competitorResponseMs}ms برای رقیب است.`,
        actionFa: "بهینه‌سازی کش سرور (Edge/CDN) و کاهش زمان کوئری‌های سمت سرور.",
      });
    } else if (
      own.responseTimeMs !== null &&
      own.responseTimeMs <= params.competitorResponseMs
    ) {
      advantages.push(`زمان پاسخ سرور سریع‌تر (${own.responseTimeMs}ms)`);
    }
  } else {
    if (missingSchemaTypes.length > 0) {
      gaps.push({
        dimension: "schema",
        severity: "medium",
        title: "اسکیماهای شناسایی‌شده نزد رقیب",
        summary: `رقیب دارای Schema.org نوع ${missingSchemaTypes.join("، ")} است (برای مقایسه دقیق‌تر ابتدا یک بار خزش سایت خود را اجرا کنید).`,
        actionFa: "خزش سایت خود را اجرا کنید تا مقایسه کامل دوطرفه نمایش داده شود.",
      });
    }
  }

  let parityScore = own ? 88 : 70;
  for (const gap of gaps) {
    parityScore -= gap.severity === "high" ? 18 : gap.severity === "medium" ? 10 : 5;
  }
  parityScore += Math.min(10, advantages.length * 4);
  parityScore = Math.max(15, Math.min(100, parityScore));

  return {
    ownPageUrl: params.ownUrl,
    overallParityScore: parityScore,
    gaps,
    advantages,
    missingSchemaTypes,
  };
}

/**
 * Benchmarks verified sites against public competitor URLs cleanly with SSRF guards,
 * inspecting content depth, headings, internal links, TTFB, and Schema.org gaps.
 */
export class CompetitorBenchmarkService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;

  constructor(private readonly db: AppDatabase) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
  }

  async listBenchmarks(
    scope: TenantScope,
    siteId: string,
    limit = 15,
  ): Promise<SerializedCompetitorBenchmark[]> {
    await this.tenantRepo.getSite(scope, siteId);

    const rows = await this.db
      .select()
      .from(competitorBenchmarks)
      .where(
        and(
          eq(competitorBenchmarks.workspaceId, scope.workspaceId),
          eq(competitorBenchmarks.siteId, siteId),
        ),
      )
      .orderBy(desc(competitorBenchmarks.measuredAt))
      .limit(Math.min(Math.max(limit, 1), 30));

    return rows.map(serializeBenchmark);
  }

  async benchmarkCompetitor(
    scope: TenantScope,
    siteId: string,
    input: {
      competitorUrl: string;
      ownTargetUrl?: string | undefined;
      ipAddress?: string | null | undefined;
      fetchOptions?: SafeFetchOptions | undefined;
    },
  ): Promise<SerializedCompetitorBenchmark> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به تحلیل رقبا نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    if (site.ownershipStatus !== "verified") {
      throw new CompetitorError(
        "برای پیشگیری از سوءاستفاده پراکسی، تحلیل رقبا تنها برای دامنه‌های تأییدشده فعال است.",
        "SITE_NOT_VERIFIED",
        403,
      );
    }

    let parsedTarget: URL;
    try {
      parsedTarget = input.fetchOptions?.validateInitialUrl
        ? input.fetchOptions.validateInitialUrl(input.competitorUrl.trim())
        : assertPublicHttpUrl(input.competitorUrl.trim());
    } catch (err) {
      throw new CompetitorError(
        err instanceof Error
          ? err.message
          : "نشانی صفحه رقیب معتبر یا عمومی نیست.",
        "COMPETITOR_VALIDATION",
        400,
      );
    }

    if (parsedTarget.hostname === site.domain) {
      throw new CompetitorError(
        "نشانی واردشده مربوط به دامنه خودتان است؛ آدرس یک سایت رقیب را وارد کنید.",
        "COMPETITOR_VALIDATION",
        400,
      );
    }

    let fetchRes;
    try {
      fetchRes = await safeFetch(parsedTarget.toString(), {
        ...optionsFromFetch(input.fetchOptions),
        maxRedirects: 4,
        timeoutMs: 12_000,
        maxBytes: 4 * 1024 * 1024,
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
      });
    } catch (err) {
      throw new CompetitorError(
        `دریافت صفحه رقیب ناموفق بود: ${err instanceof Error ? err.message : "خطای شبکه"}`,
        "COMPETITOR_FETCH_ERROR",
        502,
      );
    }

    if (fetchRes.statusCode >= 400) {
      throw new CompetitorError(
        `صفحه رقیب کد وضعیت ${fetchRes.statusCode} برگرداند و قابل تحلیل محتوا نبود.`,
        "COMPETITOR_FETCH_ERROR",
        502,
      );
    }

    const html = fetchRes.body.toString("utf8");
    const signals = extractHtmlSignals(html, fetchRes.finalUrl);

    // Load latest crawled page of own site (matching ownTargetUrl or root homepage)
    const [latestCrawlAudit] = await this.db
      .select()
      .from(audits)
      .where(
        and(
          eq(audits.workspaceId, scope.workspaceId),
          eq(audits.siteId, site.id),
          eq(audits.status, "completed"),
        ),
      )
      .orderBy(desc(audits.finishedAt), desc(audits.createdAt))
      .limit(1);

    let ownBaseline: {
      wordCount: number;
      h1Count: number;
      h2Count: number;
      title: string | null;
      metaDescription: string | null;
      imagesMissingAlt: number;
      internalLinksCount: number;
      structuredDataTypes: string[];
      responseTimeMs: number | null;
      url: string;
    } | null = null;

    if (latestCrawlAudit) {
      const ownPages = await this.db
        .select()
        .from(crawledPages)
        .where(
          and(
            eq(crawledPages.workspaceId, scope.workspaceId),
            eq(crawledPages.auditId, latestCrawlAudit.id),
          ),
        )
        .limit(100);

      const desiredUrl = input.ownTargetUrl?.trim();
      const matchedPage =
        (desiredUrl
          ? ownPages.find((p) => p.url === desiredUrl || p.normalizedUrl === desiredUrl)
          : undefined) ??
        ownPages.find((p) => isRootPageUrl(p.normalizedUrl, site.baseUrl)) ??
        ownPages[0];

      if (matchedPage) {
        ownBaseline = {
          wordCount: matchedPage.wordCount,
          h1Count: matchedPage.headings.h1.length,
          h2Count: matchedPage.headings.h2.length,
          title: matchedPage.title,
          metaDescription: matchedPage.metaDescription,
          imagesMissingAlt: matchedPage.imagesMissingAlt,
          internalLinksCount: matchedPage.internalLinksOut.length,
          structuredDataTypes: matchedPage.structuredDataTypes,
          responseTimeMs: matchedPage.responseTimeMs,
          url: matchedPage.url,
        };
      }
    }

    const report = computeGapReport({
      ownUrl: ownBaseline?.url ?? site.baseUrl,
      ownSignals: ownBaseline,
      competitorSignals: signals,
      competitorResponseMs: fetchRes.responseTimeMs,
    });

    const finalParsed = new URL(fetchRes.finalUrl);
    const [inserted] = await this.db
      .insert(competitorBenchmarks)
      .values({
        workspaceId: scope.workspaceId,
        siteId: site.id,
        competitorUrl: fetchRes.finalUrl,
        competitorDomain: finalParsed.hostname,
        statusCode: fetchRes.statusCode,
        title: signals.title,
        metaDescription: signals.metaDescription,
        wordCount: signals.wordCount,
        h1Count: signals.headings.h1.length,
        h2Count: signals.headings.h2.length,
        imagesCount: signals.imagesTotal,
        imagesMissingAlt: signals.imagesMissingAlt,
        internalLinksCount: signals.internalLinksOut.length,
        externalLinksCount: signals.externalLinksCount,
        structuredDataTypes: signals.structuredDataTypes,
        structuredDataErrors: signals.structuredDataErrors,
        structuredDataIssues: signals.structuredDataIssues,
        responseTimeMs: fetchRes.responseTimeMs,
        comparisonSummary: report,
      })
      .returning();

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "competitor.analyzed",
      targetType: "site",
      targetId: site.id,
      ipAddress: input.ipAddress ?? null,
      metadata: {
        competitorUrl: fetchRes.finalUrl,
        parityScore: report.overallParityScore,
        gapsCount: report.gaps.length,
      },
    });

    return serializeBenchmark(inserted!);
  }

  async deleteBenchmark(
    scope: TenantScope,
    siteId: string,
    benchmarkId: string,
  ): Promise<void> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به حذف گزارش رقیب نیست.",
        "FORBIDDEN",
        403,
      );
    }

    await this.tenantRepo.getSite(scope, siteId);
    await this.db
      .delete(competitorBenchmarks)
      .where(
        and(
          eq(competitorBenchmarks.id, benchmarkId),
          eq(competitorBenchmarks.workspaceId, scope.workspaceId),
          eq(competitorBenchmarks.siteId, siteId),
        ),
      );
  }
}

function optionsFromFetch(
  opts?: SafeFetchOptions | undefined,
): Partial<SafeFetchOptions> {
  return opts ? { ...opts } : {};
}
