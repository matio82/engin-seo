import { and, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  audits,
  competitorBenchmarks,
  crawledPages,
  type CompetitorBenchmarkRow,
  type CompetitorGapItem,
  type CompetitorGapReport,
  type CompetitorSubScore,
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

  const subScores: CompetitorSubScore[] = [];

  if (own) {
    // 1. Schema Parity (weight 0.25)
    const matchedSchemas = Array.from(compTypes).filter((t) => ownTypes.has(t)).length;
    const schemaScore =
      compTypes.size === 0
        ? ownTypes.size > 0
          ? 100
          : 70
        : Math.round((matchedSchemas / compTypes.size) * 100);
    subScores.push({
      dimension: "schema",
      label: "داده‌های ساختاریافته (Schema)",
      weight: 0.25,
      score: schemaScore,
      ownValue: ownTypes.size > 0 ? Array.from(ownTypes).join(", ") : "ندارد",
      competitorValue: compTypes.size > 0 ? Array.from(compTypes).join(", ") : "ندارد",
      explanation:
        missingSchemaTypes.length > 0
          ? `فقدان ${missingSchemaTypes.length} نوع اسکیما نسبت به رقیب (${missingSchemaTypes.join("، ")})`
          : "پوشش کامل انواع Schema.org رقیب",
    });

    // 2. Content Depth Parity (weight 0.25)
    const compWords = Math.max(1, params.competitorSignals.wordCount);
    const contentScore =
      params.competitorSignals.wordCount === 0
        ? own.wordCount > 0
          ? 100
          : 50
        : Math.min(100, Math.round((own.wordCount / compWords) * 100));
    subScores.push({
      dimension: "content",
      label: "عمق محتوای متنی",
      weight: 0.25,
      score: contentScore,
      ownValue: `${own.wordCount} کلمه`,
      competitorValue: `${params.competitorSignals.wordCount} کلمه`,
      explanation: `نسبت حجم محتوای شما به رقیب (${contentScore}%)`,
    });

    // 3. Heading Structure Parity (weight 0.15)
    const compH2 = params.competitorSignals.headings.h2.length;
    const h1Score = own.h1Count === 1 ? 40 : own.h1Count > 0 ? 25 : 0;
    const h2Ratio = compH2 === 0 ? (own.h2Count > 0 ? 1 : 0.7) : Math.min(1, own.h2Count / compH2);
    const headingsScore = Math.min(100, Math.round(h1Score + h2Ratio * 60));
    subScores.push({
      dimension: "headings",
      label: "ساختار هدینگ‌ها (H1/H2)",
      weight: 0.15,
      score: headingsScore,
      ownValue: `H1:${own.h1Count} · H2:${own.h2Count}`,
      competitorValue: `H1:${params.competitorSignals.headings.h1.length} · H2:${compH2}`,
      explanation: `تطابق H1 استاندارد و عمق زیرعنوان‌های H2`,
    });

    // 4. Title & Meta Description Parity (weight 0.15)
    let metaScore = 0;
    if (own.title && own.title.trim().length >= 10) metaScore += 50;
    if (own.metaDescription && own.metaDescription.trim().length >= 30) metaScore += 50;
    else if (own.metaDescription) metaScore += 30;
    subScores.push({
      dimension: "meta",
      label: "متا تایتل و دیسکریپشن",
      weight: 0.15,
      score: metaScore,
      ownValue: `${own.title ? "Title✓" : "Title✗"} / ${own.metaDescription ? "Desc✓" : "Desc✗"}`,
      competitorValue: `${params.competitorSignals.title ? "Title✓" : "Title✗"} / ${params.competitorSignals.metaDescription ? "Desc✓" : "Desc✗"}`,
      explanation: own.metaDescription ? "عنوان و توضیحات متا تعریف شده‌اند" : "نبود Meta Description کامل",
    });

    // 5. Internal Links Parity (weight 0.10)
    const compInLinks = params.competitorSignals.internalLinksOut.length;
    const linksScore =
      compInLinks === 0
        ? own.internalLinksCount > 0
          ? 100
          : 70
        : Math.min(100, Math.round((own.internalLinksCount / compInLinks) * 100));
    subScores.push({
      dimension: "links",
      label: "لینک‌سازی داخلی",
      weight: 0.1,
      score: linksScore,
      ownValue: `${own.internalLinksCount} لینک`,
      competitorValue: `${compInLinks} لینک`,
      explanation: `تعداد لینک‌های داخلی خروجی صفحه شما در مقایسه با رقیب`,
    });

    // 6. Server Response TTFB Parity (weight 0.10)
    const ownMs = own.responseTimeMs;
    const compMs = Math.max(1, params.competitorResponseMs);
    const speedScore =
      ownMs === null
        ? null
        : ownMs <= compMs
          ? 100
          : Math.max(15, Math.min(100, Math.round((compMs / ownMs) * 100)));
    subScores.push({
      dimension: "speed",
      label: "سرعت پاسخ سرور (TTFB)",
      weight: 0.1,
      score: speedScore,
      ownValue: ownMs !== null ? `${ownMs}ms` : "نامشخص",
      competitorValue: `${params.competitorResponseMs}ms`,
      explanation:
        ownMs === null
          ? "زمان پاسخ صفحه خودتان ثبت نشده است"
          : ownMs <= compMs
            ? "سرعت پاسخ سرور شما برابر یا سریع‌تر از رقیب است"
            : `سرور شما ${ownMs - compMs}ms کندتر از رقیب پاسخ داده است`,
    });
  } else {
    subScores.push({
      dimension: "schema",
      label: "داده‌های ساختاریافته (Schema)",
      weight: 1,
      score: missingSchemaTypes.length > 0 ? Math.max(20, 75 - missingSchemaTypes.length * 15) : 70,
      ownValue: "خزش انجام نشده",
      competitorValue: compTypes.size > 0 ? Array.from(compTypes).join(", ") : "ندارد",
      explanation: "برای محاسبه دقیق تمام شاخص‌ها ابتدا یک خزش سایت خودتان اجرا کنید",
    });
  }

  const scoredItems = subScores.filter((s) => s.score !== null);
  const weightSum = scoredItems.reduce((acc, s) => acc + s.weight, 0);
  const parityScore =
    weightSum > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              scoredItems.reduce((acc, s) => acc + (s.score ?? 0) * s.weight, 0) /
                weightSum,
            ),
          ),
        )
      : 0;

  return {
    ownPageUrl: params.ownUrl,
    overallParityScore: parityScore,
    scoringModelVersion: 2,
    subScores,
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
