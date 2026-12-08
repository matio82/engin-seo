import crypto from "node:crypto";
import type { AppDatabase } from "../db/client.js";
import type { CrawledPageRow, FindingRow } from "../db/schema.js";
import { classifyPageTypeAndIntent, type SearchIntentType, type SeoPageType } from "../crawler/page-classifier.js";
import {
  computePageIndexability,
  extractHtmlSignals,
} from "../crawler/html-extractor.js";
import { parseRobotsTxt } from "../crawler/robots.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";
import {
  PERSIAN_SERP_DESCRIPTION_MAX_PX,
  PERSIAN_SERP_TITLE_MAX_PX,
  estimateSerpPixelWidth,
  extractTopKeywords,
} from "../persian/seo-text.js";
import { RuleEngine } from "../rules/engine.js";
import {
  computeAuditHealthScore,
  prioritizeFindingsWithTrafficCorrelation,
  type AuditHealthSummary,
  type FindingEffortLevel,
} from "../rules/health-and-report.js";
import { PostgresRateLimiter, hashRateLimitKey } from "../security/rate-limit.js";
import { redactSensitiveData } from "../security/redaction.js";
import { safeFetch, type SafeFetchOptions } from "../security/safe-fetch.js";
import { assertPublicHttpUrl, SsrfPolicyError } from "../security/ssrf-policy.js";

export type DemoAnalysisErrorCode =
  | "VALIDATION_ERROR"
  | "SSRF_BLOCKED"
  | "RATE_LIMITED"
  | "FETCH_ERROR"
  | "DATAFORSEO_ERROR";

export class DemoAnalysisError extends Error {
  constructor(
    message: string,
    public readonly code: DemoAnalysisErrorCode,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = "DemoAnalysisError";
  }
}

export interface DataForSeoLocationPreset {
  locationCode: number;
  languageCode: string;
  labelFa: string;
}

export const DATAFORSEO_LOCATION_PRESETS: ReadonlyArray<DataForSeoLocationPreset> = [
  { locationCode: 2840, languageCode: "en", labelFa: "ایالات متحده / بین‌المللی (US)" },
  { locationCode: 2784, languageCode: "en", labelFa: "امارات متحده عربی (UAE)" },
  { locationCode: 2792, languageCode: "tr", labelFa: "ترکیه (TR)" },
  { locationCode: 2826, languageCode: "en", labelFa: "بریتانیا (UK)" },
  { locationCode: 2276, languageCode: "de", labelFa: "آلمان (DE)" },
];

export interface DataForSeoApiResponse {
  status_code?: number;
  status_message?: string;
  cost?: number;
  tasks?: Array<{
    status_code?: number;
    status_message?: string;
    cost?: number;
    result?: Array<Record<string, unknown>>;
  }>;
}

export interface DataForSeoTransport {
  post(
    endpointPath: string,
    payload: unknown[],
    authHeader: string,
    timeoutMs: number,
  ): Promise<DataForSeoApiResponse>;
}

export interface DataForSeoDemoServiceConfig {
  login?: string | undefined;
  password?: string | undefined;
  base64Token?: string | undefined;
  defaultLocationCode?: number;
  timeoutMs?: number;
  transport?: DataForSeoTransport;
  fetchOptions?: SafeFetchOptions;
  rateLimitMaxPerWindow?: number;
  rateLimitWindowSeconds?: number;
}

export interface DemoLandingSnapshot {
  url: string;
  finalUrl: string;
  statusCode: number | null;
  responseTimeMs: number | null;
  pageType: SeoPageType;
  searchIntent: SearchIntentType;
  title: string | null;
  titleLength: number;
  titlePixelWidth: number;
  titleMaxPx: number;
  metaDescription: string | null;
  metaDescriptionLength: number;
  metaDescriptionPixelWidth: number;
  metaDescriptionMaxPx: number;
  h1Texts: string[];
  h2Texts: string[];
  h3Count: number;
  canonicalUrl: string | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  indexability: string;
  wordCount: number;
  mainContentWordCount: number;
  htmlSizeKb: number;
  scriptTagsCount: number;
  hasClientShellOnly: boolean;
  htmlLang: string | null;
  htmlDir: string | null;
  hasViewport: boolean;
  internalLinksCount: number;
  externalLinksCount: number;
  structuredDataTypes: string[];
  imagesTotal: number;
  imagesMissingAlt: number;
  detectedTechHints: string[];
}

export interface DemoEngineKeywordSignal {
  term: string;
  occurrences: number;
  prominenceScore: number;
  inTitle: boolean;
  inH1: boolean;
  inMeta: boolean;
  inUrl: boolean;
}

export interface DemoEngineOnPageCheck {
  key: string;
  labelFa: string;
  passed: boolean;
  detailFa: string;
}

export interface DemoEngineIntelligence {
  onPageScore: number;
  onPageGrade: "A" | "B" | "C" | "D";
  avgResponseTimeMs: number | null;
  altCoveragePercent: number;
  passedChecksCount: number;
  totalChecksCount: number;
  checks: DemoEngineOnPageCheck[];
  topicKeywords: DemoEngineKeywordSignal[];
}

export interface DemoQuickFinding {
  ruleId: string;
  title: string;
  severity: string;
  confidence: string;
  effortLevel: FindingEffortLevel;
  description: string;
  remediation: string;
  affectedUrls: string[];
  evidence: Array<{ kind: string; location: string; summary: string }>;
}

export interface DemoDataForSeoOnPage {
  onpageScore: number | null;
  statusCode: number | null;
  renderedTitle: string | null;
  renderedDescription: string | null;
  renderedWordCount: number | null;
  pageTiming: {
    timeToInteractiveMs: number | null;
    domCompleteMs: number | null;
    largestContentfulPaintMs: number | null;
  };
  lighthouse: {
    performance: number | null;
    accessibility: number | null;
    bestPractices: number | null;
    seo: number | null;
  } | null;
  failedChecks: string[];
}

export interface DemoDataForSeoDomainOverview {
  locationCode: number;
  languageCode: string;
  etv: number;
  totalRankedKeywords: number;
  pos1: number;
  pos2To3: number;
  pos4To10: number;
  pos11To20: number;
  pos21To50: number;
  pos51To100: number;
  isNew: number;
  isUp: number;
  isDown: number;
  isLost: number;
  estimatedPaidTrafficCost: number;
}

export interface DemoDataForSeoKeywordItem {
  keyword: string;
  position: number;
  searchVolume: number;
  cpc: number;
  etv: number;
  url: string | null;
  isNew: boolean;
  isUp: boolean;
  isDown: boolean;
}

export interface DemoLiveAnalysisResult {
  analyzedAt: string;
  targetUrl: string;
  domain: string;
  locationPreset: DataForSeoLocationPreset;
  engineIntelligence: DemoEngineIntelligence;
  crawlSummary: {
    pagesSampled: number;
    robotsFound: boolean;
    sitemapFound: boolean;
    healthScore: AuditHealthSummary;
    landing: DemoLandingSnapshot;
    findings: DemoQuickFinding[];
  };
  dataForSeo: {
    configured: boolean;
    status: "ok" | "partial" | "not_configured" | "error";
    costUsd: number;
    onPage: DemoDataForSeoOnPage | null;
    domainOverview: DemoDataForSeoDomainOverview | null;
    rankedKeywords: DemoDataForSeoKeywordItem[];
    notices: string[];
  };
}

function createDefaultDataForSeoTransport(): DataForSeoTransport {
  return {
    async post(endpointPath, payload, authHeader, timeoutMs) {
      const response = await fetch(`https://api.dataforseo.com${endpointPath}`, {
        method: "POST",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        throw new Error(
          `DataForSEO HTTP ${response.status}: ${rawErr.slice(0, 240)}`,
        );
      }
      return (await response.json()) as DataForSeoApiResponse;
    },
  };
}

function normalizeDemoUrl(
  rawInput: string,
  customValidator?: (raw: string) => URL,
): URL {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new DemoAnalysisError("لطفاً آدرس وب‌سایت را وارد کنید.", "VALIDATION_ERROR", 400);
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return customValidator ? customValidator(withScheme) : assertPublicHttpUrl(withScheme);
  } catch (err) {
    throw new DemoAnalysisError(
      err instanceof Error ? err.message : "آدرس واردشده عمومی یا معتبر نیست.",
      "SSRF_BLOCKED",
      400,
    );
  }
}

function safeNormUrl(raw: string): string {
  try {
    return normalizeUrlForComparison(raw);
  } catch {
    return raw.trim();
  }
}

function asNumber(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function asString(val: unknown): string | null {
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

function extractTaskResult(res: DataForSeoApiResponse): {
  ok: boolean;
  message: string | null;
  cost: number;
  resultItem: Record<string, unknown> | null;
} {
  const task = res.tasks?.[0];
  const cost = Number(res.cost ?? task?.cost ?? 0) || 0;
  const statusCode = task?.status_code ?? res.status_code ?? 0;
  if (statusCode !== 20000) {
    return {
      ok: false,
      message: task?.status_message ?? res.status_message ?? `Status ${statusCode}`,
      cost,
      resultItem: null,
    };
  }
  return {
    ok: true,
    message: null,
    cost,
    resultItem: task?.result?.[0] ?? null,
  };
}

const FAILING_ONPAGE_CHECK_KEYS = new Set([
  "title_missing",
  "title_too_long",
  "title_too_short",
  "description_missing",
  "description_too_long",
  "no_h1_tag",
  "duplicate_title",
  "duplicate_description",
  "low_content_rate",
  "no_image_alt",
  "is_broken",
  "canonical_to_redirect",
  "canonical_to_broken",
  "has_meta_refresh_redirect",
  "no_encoding_meta_tag",
  "no_doctype",
  "has_render_blocking_resources",
]);

function parseOnPageResult(res: DataForSeoApiResponse): {
  onPage: DemoDataForSeoOnPage | null;
  cost: number;
  notice: string | null;
} {
  const extracted = extractTaskResult(res);
  if (!extracted.ok) {
    return {
      onPage: null,
      cost: extracted.cost,
      notice: `On-Page API: ${extracted.message ?? "خطا در تحلیل صفحه"}`,
    };
  }

  const items = Array.isArray(extracted.resultItem?.items)
    ? (extracted.resultItem.items as Array<Record<string, unknown>>)
    : [];
  const item = items[0];
  if (!item) {
    return {
      onPage: null,
      cost: extracted.cost,
      notice: "تحلیل عمیق رندر برای این نشانی پاسخی برنگرداند.",
    };
  }

  const meta = (item.meta as Record<string, unknown> | undefined) ?? {};
  const content = (meta.content as Record<string, unknown> | undefined) ?? {};
  const timing = (item.page_timing as Record<string, unknown> | undefined) ?? {};
  const checks = (item.checks as Record<string, unknown> | undefined) ?? {};
  const lh = item.lighthouse as Record<string, unknown> | undefined;

  const failedChecks = Object.entries(checks)
    .filter(([key, val]) => FAILING_ONPAGE_CHECK_KEYS.has(key) && val === true)
    .map(([key]) => key);

  return {
    onPage: {
      onpageScore: asNumber(item.onpage_score),
      statusCode: asNumber(item.status_code),
      renderedTitle: asString(meta.title),
      renderedDescription: asString(meta.description),
      renderedWordCount: asNumber(content.plain_text_word_count),
      pageTiming: {
        timeToInteractiveMs: asNumber(timing.time_to_interactive),
        domCompleteMs: asNumber(timing.dom_complete),
        largestContentfulPaintMs: asNumber(timing.largest_contentful_paint),
      },
      lighthouse: lh
        ? {
            performance: asNumber(lh.performance),
            accessibility: asNumber(lh.accessibility),
            bestPractices: asNumber(lh.best_practices),
            seo: asNumber(lh.seo),
          }
        : null,
      failedChecks,
    },
    cost: extracted.cost,
    notice: null,
  };
}

function parseDomainOverviewResult(
  res: DataForSeoApiResponse,
  preset: DataForSeoLocationPreset,
): {
  overview: DemoDataForSeoDomainOverview | null;
  cost: number;
  notice: string | null;
} {
  const extracted = extractTaskResult(res);
  if (!extracted.ok) {
    return {
      overview: null,
      cost: extracted.cost,
      notice: `Domain Overview: ${extracted.message ?? "داده در دسترس نیست"}`,
    };
  }

  const items = Array.isArray(extracted.resultItem?.items)
    ? (extracted.resultItem.items as Array<Record<string, unknown>>)
    : [];
  const item = items[0];
  const metrics = (item?.metrics as Record<string, unknown> | undefined) ?? {};
  const organic = metrics.organic as Record<string, unknown> | undefined;
  if (!organic) {
    return {
      overview: null,
      cost: extracted.cost,
      notice: `برای این دامنه در دیتابیس ${preset.labelFa} داده‌ی رتبه‌بندی ارگانیک ثبت نشده است.`,
    };
  }

  return {
    overview: {
      locationCode: preset.locationCode,
      languageCode: preset.languageCode,
      etv: Number((asNumber(organic.etv) ?? 0).toFixed(1)),
      totalRankedKeywords: asNumber(organic.count) ?? 0,
      pos1: asNumber(organic.pos_1) ?? 0,
      pos2To3: asNumber(organic.pos_2_3) ?? 0,
      pos4To10: asNumber(organic.pos_4_10) ?? 0,
      pos11To20: asNumber(organic.pos_11_20) ?? 0,
      pos21To50: asNumber(organic.pos_21_50) ?? 0,
      pos51To100: asNumber(organic.pos_51_100) ?? 0,
      isNew: asNumber(organic.is_new) ?? 0,
      isUp: asNumber(organic.is_up) ?? 0,
      isDown: asNumber(organic.is_down) ?? 0,
      isLost: asNumber(organic.is_lost) ?? 0,
      estimatedPaidTrafficCost: Number(
        (asNumber(organic.estimated_paid_traffic_cost) ?? 0).toFixed(1),
      ),
    },
    cost: extracted.cost,
    notice: null,
  };
}

function parseRankedKeywordsResult(res: DataForSeoApiResponse): {
  keywords: DemoDataForSeoKeywordItem[];
  cost: number;
  notice: string | null;
} {
  const extracted = extractTaskResult(res);
  if (!extracted.ok) {
    return {
      keywords: [],
      cost: extracted.cost,
      notice: `Ranked Keywords: ${extracted.message ?? "داده در دسترس نیست"}`,
    };
  }

  const items = Array.isArray(extracted.resultItem?.items)
    ? (extracted.resultItem.items as Array<Record<string, unknown>>)
    : [];

  const keywords: DemoDataForSeoKeywordItem[] = [];
  for (const entry of items) {
    const kwData = (entry.keyword_data as Record<string, unknown> | undefined) ?? {};
    const kwInfo = (kwData.keyword_info as Record<string, unknown> | undefined) ?? {};
    const serpElem =
      (entry.ranked_serp_element as Record<string, unknown> | undefined) ?? {};
    const serpItem =
      (serpElem.serp_item as Record<string, unknown> | undefined) ??
      ((kwData.serp_info as Record<string, unknown> | undefined)?.serp_item as
        | Record<string, unknown>
        | undefined) ??
      {};

    const keyword = asString(kwData.keyword);
    const position =
      asNumber(serpItem.rank_absolute) ??
      asNumber(serpItem.rank_group) ??
      asNumber(serpItem.position);
    if (!keyword || position === null) continue;

    keywords.push({
      keyword,
      position,
      searchVolume: asNumber(kwInfo.search_volume) ?? 0,
      cpc: Number((asNumber(kwInfo.cpc) ?? 0).toFixed(2)),
      etv: Number((asNumber(serpItem.etv) ?? 0).toFixed(1)),
      url: asString(serpItem.url) ?? asString(serpItem.relative_url),
      isNew: Boolean(serpItem.is_new),
      isUp: Boolean(serpItem.is_up),
      isDown: Boolean(serpItem.is_down),
    });
  }

  return {
    keywords: keywords.slice(0, 12),
    cost: extracted.cost,
    notice: null,
  };
}

function computeNativeEngineIntelligence(params: {
  landing: DemoLandingSnapshot;
  pages: CrawledPageRow[];
  robotsFound: boolean;
  sitemapFound: boolean;
  bodyTextPool: string;
}): DemoEngineIntelligence {
  const { landing, pages, robotsFound, sitemapFound, bodyTextPool } = params;

  const altCoveragePercent =
    landing.imagesTotal > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              ((landing.imagesTotal - landing.imagesMissingAlt) / landing.imagesTotal) *
                100,
            ),
          ),
        )
      : 100;

  const timedPages = pages
    .map((p) => p.responseTimeMs)
    .filter((ms): ms is number => typeof ms === "number" && ms >= 0);
  const avgResponseTimeMs =
    timedPages.length > 0
      ? Math.round(timedPages.reduce((sum, ms) => sum + ms, 0) / timedPages.length)
      : landing.responseTimeMs;

  const checks: Array<DemoEngineOnPageCheck & { weight: number; partialWeight?: number }> = [
    {
      key: "title_fit",
      labelFa: "عنوان صفحه (Title) و عرض پیکسلی SERP",
      passed:
        Boolean(landing.title) &&
        landing.titlePixelWidth > 0 &&
        landing.titlePixelWidth <= landing.titleMaxPx,
      detailFa: landing.title
        ? `${landing.titlePixelWidth}px از ${landing.titleMaxPx}px (${landing.titleLength} کاراکتر)`
        : "تگ Title یافت نشد.",
      weight: 14,
      partialWeight: landing.title ? 7 : 0,
    },
    {
      key: "meta_fit",
      labelFa: "توضیحات متا (Meta Description)",
      passed:
        Boolean(landing.metaDescription) &&
        landing.metaDescriptionPixelWidth >= 220 &&
        landing.metaDescriptionPixelWidth <= landing.metaDescriptionMaxPx,
      detailFa: landing.metaDescription
        ? `${landing.metaDescriptionPixelWidth}px از ${landing.metaDescriptionMaxPx}px (${landing.metaDescriptionLength} کاراکتر)`
        : "Meta Description تنظیم نشده است.",
      weight: 11,
      partialWeight: landing.metaDescription ? 5 : 0,
    },
    {
      key: "h1_structure",
      labelFa: "ساختار هدینگ اصلی (یک تگ H1 + سلسله‌مراتب)",
      passed: landing.h1Texts.length === 1 && landing.h2Texts.length >= 1,
      detailFa:
        landing.h1Texts.length === 0
          ? "تگ H1 در صفحه اصلی یافت نشد."
          : `${landing.h1Texts.length} تگ H1 · ${landing.h2Texts.length} تگ H2 · ${landing.h3Count} تگ H3`,
      weight: 10,
      partialWeight: landing.h1Texts.length === 1 ? 7 : 2,
    },
    {
      key: "canonical_ok",
      labelFa: "برچسب Canonical استاندارد",
      passed: Boolean(landing.canonicalUrl),
      detailFa: landing.canonicalUrl
        ? "تگ Canonical معتبر شناسایی شد."
        : "برچسب Canonical در صفحه وجود ندارد.",
      weight: 9,
    },
    {
      key: "indexable",
      labelFa: "قابلیت ایندکس‌پذیری صفحه فرود",
      passed: landing.indexability === "indexable",
      detailFa:
        landing.indexability === "indexable"
          ? "صفحه آماده ایندکس بدون بلاک robots/noindex است."
          : `وضعیت فعلی: ${landing.indexability}`,
      weight: 14,
    },
    {
      key: "crawl_files",
      labelFa: "زیرساخت خزش (robots.txt و Sitemap XML)",
      passed: robotsFound && sitemapFound,
      detailFa: `robots.txt: ${robotsFound ? "موجود" : "ناموجود"} · sitemap.xml: ${sitemapFound ? "موجود" : "ناموجود"}`,
      weight: 10,
      partialWeight: robotsFound || sitemapFound ? 5 : 0,
    },
    {
      key: "mobile_lang",
      labelFa: "آمادگی موبایل (Viewport) و زبان صفحه",
      passed: landing.hasViewport && Boolean(landing.htmlLang),
      detailFa: `Viewport: ${landing.hasViewport ? "فعال" : "ناقص"} · lang: ${landing.htmlLang ?? "تنظیم‌نشده"}`,
      weight: 8,
      partialWeight: landing.hasViewport || landing.htmlLang ? 4 : 0,
    },
    {
      key: "alt_coverage",
      labelFa: "پوشش متن جایگزین تصاویر (Alt)",
      passed: landing.imagesTotal === 0 || altCoveragePercent >= 85,
      detailFa:
        landing.imagesTotal > 0
          ? `${altCoveragePercent}% پوشش (${landing.imagesTotal - landing.imagesMissingAlt} از ${landing.imagesTotal} تصویر)`
          : "تصویری برای ارزیابی در صفحه اصلی ثبت نشد.",
      weight: 8,
      partialWeight: altCoveragePercent >= 50 ? 4 : 1,
    },
    {
      key: "schema_jsonld",
      labelFa: "داده‌های ساختاری (JSON-LD / Schema)",
      passed: landing.structuredDataTypes.length > 0,
      detailFa:
        landing.structuredDataTypes.length > 0
          ? landing.structuredDataTypes.slice(0, 4).join("، ")
          : "اسکیما JSON-LD در صفحه فرود یافت نشد.",
      weight: 8,
    },
    {
      key: "ssr_content",
      labelFa: "رندر سمت سرور (SSR) و عمق محتوایی",
      passed: !landing.hasClientShellOnly && landing.mainContentWordCount >= 180,
      detailFa: landing.hasClientShellOnly
        ? "HTML اولیه بسیار سبک/Client-only است."
        : `${landing.mainContentWordCount} کلمه محتوای اصلی در HTML اولیه`,
      weight: 8,
      partialWeight: !landing.hasClientShellOnly && landing.mainContentWordCount >= 60 ? 4 : 0,
    },
  ];

  let scoreTotal = 0;
  let passedChecksCount = 0;
  const normalizedChecks: DemoEngineOnPageCheck[] = checks.map((chk) => {
    if (chk.passed) {
      passedChecksCount += 1;
      scoreTotal += chk.weight;
    } else if (chk.partialWeight) {
      scoreTotal += chk.partialWeight;
    }
    return {
      key: chk.key,
      labelFa: chk.labelFa,
      passed: chk.passed,
      detailFa: chk.detailFa,
    };
  });

  const onPageScore = Math.max(15, Math.min(100, Math.round(scoreTotal)));
  const onPageGrade: DemoEngineIntelligence["onPageGrade"] =
    onPageScore >= 85 ? "A" : onPageScore >= 70 ? "B" : onPageScore >= 50 ? "C" : "D";

  const combinedKeywordCorpus = [
    landing.title ?? "",
    landing.title ?? "",
    landing.h1Texts.join(" "),
    landing.h1Texts.join(" "),
    landing.metaDescription ?? "",
    landing.h2Texts.join(" "),
    bodyTextPool,
  ]
    .filter(Boolean)
    .join(" ");

  const rawKeywords = extractTopKeywords(combinedKeywordCorpus, 10);
  const normalizedTitle = (landing.title ?? "").toLowerCase();
  const normalizedH1 = landing.h1Texts.join(" ").toLowerCase();
  const normalizedMeta = (landing.metaDescription ?? "").toLowerCase();
  const normalizedUrl = landing.finalUrl.toLowerCase();
  const lowerPool = bodyTextPool.toLowerCase();

  const topicKeywords: DemoEngineKeywordSignal[] = rawKeywords.map((term) => {
    const t = term.toLowerCase();
    const inTitle = normalizedTitle.includes(t);
    const inH1 = normalizedH1.includes(t);
    const inMeta = normalizedMeta.includes(t);
    const inUrl = normalizedUrl.includes(t);
    const matches = lowerPool.split(t).length - 1;
    const occurrences = Math.max(1, matches);
    const prominenceScore = Math.min(
      100,
      (inTitle ? 34 : 0) +
        (inH1 ? 26 : 0) +
        (inMeta ? 18 : 0) +
        (inUrl ? 10 : 0) +
        Math.min(12, occurrences * 2),
    );
    return {
      term,
      occurrences,
      prominenceScore,
      inTitle,
      inH1,
      inMeta,
      inUrl,
    };
  });

  return {
    onPageScore,
    onPageGrade,
    avgResponseTimeMs,
    altCoveragePercent,
    passedChecksCount,
    totalChecksCount: normalizedChecks.length,
    checks: normalizedChecks,
    topicKeywords,
  };
}

/**
 * Stateless, no-login live analyzer powered natively by SEO ENGIN's crawler,
 * RuleEngine diagnostics, On-Page scorer & semantic keyword extractor (with optional stealth SERP enrichment).
 */
export class DataForSeoDemoService {
  private readonly authHeader: string | null;
  private readonly defaultLocationCode: number;
  private readonly timeoutMs: number;
  private readonly transport: DataForSeoTransport;
  private readonly fetchOptions: SafeFetchOptions;
  private readonly rateLimiter: PostgresRateLimiter;

  constructor(
    db: AppDatabase,
    config: DataForSeoDemoServiceConfig = {},
  ) {
    const login = (config.login ?? process.env.DATAFORSEO_LOGIN ?? "").trim();
    const password = (config.password ?? process.env.DATAFORSEO_PASSWORD ?? "").trim();
    const b64 = (
      config.base64Token ??
      process.env.DATAFORSEO_BASE64_TOKEN ??
      ""
    ).trim();

    if (b64) {
      this.authHeader = `Basic ${b64}`;
    } else if (login && password) {
      this.authHeader = `Basic ${Buffer.from(`${login}:${password}`).toString("base64")}`;
    } else {
      this.authHeader = null;
    }

    const envLoc = Number(process.env.DATAFORSEO_DEFAULT_LOCATION_CODE);
    this.defaultLocationCode =
      config.defaultLocationCode ??
      (Number.isFinite(envLoc) && envLoc > 0 ? envLoc : 2840);
    this.timeoutMs = config.timeoutMs ?? 22_000;
    this.transport = config.transport ?? createDefaultDataForSeoTransport();
    this.fetchOptions = config.fetchOptions ?? {};
    const maxPerWin = config.rateLimitMaxPerWindow ?? 12;
    const windowMs = (config.rateLimitWindowSeconds ?? 900) * 1000;
    this.rateLimiter = new PostgresRateLimiter(db, maxPerWin, windowMs);
  }

  get isConfigured(): boolean {
    return this.authHeader !== null;
  }

  private resolveLocationPreset(requestedCode?: number): DataForSeoLocationPreset {
    const targetCode = requestedCode ?? this.defaultLocationCode;
    return (
      DATAFORSEO_LOCATION_PRESETS.find((p) => p.locationCode === targetCode) ??
      DATAFORSEO_LOCATION_PRESETS[0]!
    );
  }

  private async fetchLandingResilient(targetUrlObj: URL) {
    const requestedStr = targetUrlObj.toString();
    try {
      return await safeFetch(requestedStr, {
        ...this.fetchOptions,
        timeoutMs: 14_000,
        maxBytes: 1_500_000,
        maxRetries: 1,
      });
    } catch (primaryErr) {
      const host = targetUrlObj.hostname;
      const isApexDomain =
        !host.startsWith("www.") &&
        host.split(".").length === 2 &&
        !this.fetchOptions.validateInitialUrl;
      if (isApexDomain) {
        const wwwUrl = new URL(requestedStr);
        wwwUrl.hostname = `www.${host}`;
        try {
          const validatedWww = assertPublicHttpUrl(wwwUrl.toString());
          return await safeFetch(validatedWww.toString(), {
            ...this.fetchOptions,
            timeoutMs: 12_000,
            maxBytes: 1_500_000,
            maxRetries: 1,
          });
        } catch {
          // Fall through to throw primary failure cleanly
        }
      }
      throw primaryErr;
    }
  }

  private async runQuickTechnicalAudit(targetUrlObj: URL): Promise<{
    pagesSampled: number;
    robotsFound: boolean;
    sitemapFound: boolean;
    healthScore: AuditHealthSummary;
    landing: DemoLandingSnapshot;
    findings: DemoQuickFinding[];
    engineIntelligence: DemoEngineIntelligence;
  }> {
    const baseUrl = targetUrlObj.origin;
    const requestedStr = targetUrlObj.toString();

    const robotsUrl = `${baseUrl}/robots.txt`;
    const defaultSitemapUrl = `${baseUrl}/sitemap.xml`;

    const [landingRes, robotsRes] = await Promise.all([
      this.fetchLandingResilient(targetUrlObj),
      safeFetch(robotsUrl, {
        ...this.fetchOptions,
        timeoutMs: 6_000,
        maxBytes: 128_000,
      }).catch(() => null),
    ]);

    const robotsFound = Boolean(
      robotsRes && robotsRes.statusCode >= 200 && robotsRes.statusCode < 300,
    );
    const parsedRobots = robotsFound && robotsRes
      ? parseRobotsTxt(robotsRes.body.toString("utf8"))
      : null;

    const sitemapCandidates = [
      ...(parsedRobots?.sitemaps ?? []),
      defaultSitemapUrl,
    ].slice(0, 2);

    let sitemapFound = false;
    for (const smUrl of sitemapCandidates) {
      try {
        const smRes = await safeFetch(smUrl, {
          ...this.fetchOptions,
          timeoutMs: 6_000,
          maxBytes: 256_000,
        });
        const smBody = smRes.body.toString("utf8");
        if (
          smRes.statusCode >= 200 &&
          smRes.statusCode < 300 &&
          (smBody.includes("<urlset") || smBody.includes("<sitemapindex"))
        ) {
          sitemapFound = true;
          break;
        }
      } catch {
        // Ignore individual sitemap probe failures in instant demo
      }
    }

    const landingHtml = landingRes.body.toString("utf8");
    const landingSignals = extractHtmlSignals(landingHtml, landingRes.finalUrl);
    const landingNorm = safeNormUrl(landingRes.finalUrl);
    const landingXRobots = landingRes.headers["x-robots-tag"] ?? null;
    const landingUrlObj = new URL(landingRes.finalUrl);
    const landingRobotsEval = parsedRobots
      ? parsedRobots.isAllowed(`${landingUrlObj.pathname}${landingUrlObj.search}`)
      : { allowed: true, matchedRule: null };

    const landingIndexability = computePageIndexability({
      blockedByRobots: !landingRobotsEval.allowed,
      statusCode: landingRes.statusCode,
      xRobotsTag: landingXRobots,
      metaRobots: landingSignals.metaRobots,
      canonicalNormalized: landingSignals.canonicalNormalized,
      pageNormalizedUrl: landingNorm,
    });

    const now = new Date();
    const buildPageRecord = (params: {
      url: string;
      requestedUrl: string;
      depth: number;
      statusCode: number | null;
      responseTimeMs: number | null;
      contentLengthBytes: number;
      redirectChain: CrawledPageRow["redirectChain"];
      xRobotsTag: string | null;
      contentType: string | null;
      blockedByRobots: boolean;
      robotsMatchedRule: string | null;
      signals: ReturnType<typeof extractHtmlSignals>;
      indexability: CrawledPageRow["indexability"];
      inlinksCount: number;
    }): CrawledPageRow => ({
      id: crypto.randomUUID(),
      workspaceId: "demo",
      siteId: "demo",
      auditId: "demo",
      url: params.url,
      normalizedUrl: safeNormUrl(params.url),
      requestedUrl: params.requestedUrl,
      depth: params.depth,
      discoveredFrom: params.depth === 0 ? "seed" : "internal_link",
      inSitemap: params.depth === 0 && sitemapFound,
      blockedByRobots: params.blockedByRobots,
      robotsMatchedRule: params.robotsMatchedRule,
      statusCode: params.statusCode,
      fetchError: null,
      contentType: params.contentType,
      responseTimeMs: params.responseTimeMs,
      contentLengthBytes: params.contentLengthBytes,
      redirectChain: params.redirectChain,
      xRobotsTag: params.xRobotsTag,
      metaRobots: params.signals.metaRobots,
      indexability: params.indexability,
      title: params.signals.title,
      titleNormalized: params.signals.titleNormalized,
      metaDescription: params.signals.metaDescription,
      canonicalUrl: params.signals.canonicalUrl,
      canonicalNormalized: params.signals.canonicalNormalized,
      hreflangLinks: params.signals.hreflangLinks,
      headings: params.signals.headings,
      imagesTotal: params.signals.imagesTotal,
      imagesMissingAlt: params.signals.imagesMissingAlt,
      imagesSampleMissing: params.signals.imagesSampleMissing,
      internalLinksOut: params.signals.internalLinksOut.map(safeNormUrl),
      externalLinksCount: params.signals.externalLinksCount,
      inlinksCount: params.inlinksCount,
      wordCount: params.signals.wordCount,
      contentHash: params.signals.contentHash,
      structuredDataTypes: params.signals.structuredDataTypes,
      structuredDataErrors: params.signals.structuredDataErrors,
      structuredDataIssues: params.signals.structuredDataIssues,
      htmlLang: params.signals.htmlLang,
      htmlDir: params.signals.htmlDir,
      hasViewport: params.signals.hasViewport,
      detectedTechHints: params.signals.detectedTechHints,
      technicalSignals: params.signals.technicalSignals,
      createdAt: now,
    });

    const pages: CrawledPageRow[] = [
      buildPageRecord({
        url: landingRes.finalUrl,
        requestedUrl: requestedStr,
        depth: 0,
        statusCode: landingRes.statusCode,
        responseTimeMs: landingRes.responseTimeMs,
        contentLengthBytes: landingRes.body.length,
        redirectChain: landingRes.redirectChain,
        xRobotsTag: landingXRobots,
        contentType: landingRes.headers["content-type"] ?? null,
        blockedByRobots: !landingRobotsEval.allowed,
        robotsMatchedRule: landingRobotsEval.matchedRule,
        signals: landingSignals,
        indexability: landingIndexability,
        inlinksCount: 1,
      }),
    ];

    // Sample up to 4 same-origin internal pages in parallel for richer instant diagnostics
    const internalTargets: string[] = [];
    const seenSampleNorms = new Set<string>([landingNorm]);
    for (const candidateUrl of landingSignals.internalLinksOut) {
      if (internalTargets.length >= 4) break;
      const norm = safeNormUrl(candidateUrl);
      if (seenSampleNorms.has(norm)) continue;
      seenSampleNorms.add(norm);
      internalTargets.push(candidateUrl);
    }

    const subResults = await Promise.allSettled(
      internalTargets.map(async (subUrl) => {
        const subFetch = await safeFetch(subUrl, {
          ...this.fetchOptions,
          timeoutMs: 8_000,
          maxBytes: 1_000_000,
        });
        const subCt = (subFetch.headers["content-type"] ?? "").toLowerCase();
        if (
          subCt &&
          !subCt.includes("text/html") &&
          !subCt.includes("application/xhtml+xml")
        ) {
          return null;
        }
        const subHtml = subFetch.body.toString("utf8");
        const subSignals = extractHtmlSignals(subHtml, subFetch.finalUrl);
        const subNorm = safeNormUrl(subFetch.finalUrl);
        const subXRobots = subFetch.headers["x-robots-tag"] ?? null;
        const subUrlObj = new URL(subFetch.finalUrl);
        const subRobots = parsedRobots
          ? parsedRobots.isAllowed(`${subUrlObj.pathname}${subUrlObj.search}`)
          : { allowed: true, matchedRule: null };
        const subIdx = computePageIndexability({
          blockedByRobots: !subRobots.allowed,
          statusCode: subFetch.statusCode,
          xRobotsTag: subXRobots,
          metaRobots: subSignals.metaRobots,
          canonicalNormalized: subSignals.canonicalNormalized,
          pageNormalizedUrl: subNorm,
        });
        return buildPageRecord({
          url: subFetch.finalUrl,
          requestedUrl: subUrl,
          depth: 1,
          statusCode: subFetch.statusCode,
          responseTimeMs: subFetch.responseTimeMs,
          contentLengthBytes: subFetch.body.length,
          redirectChain: subFetch.redirectChain,
          xRobotsTag: subXRobots,
          contentType: subFetch.headers["content-type"] ?? null,
          blockedByRobots: !subRobots.allowed,
          robotsMatchedRule: subRobots.matchedRule,
          signals: subSignals,
          indexability: subIdx,
          inlinksCount: 1,
        });
      }),
    );

    for (const r of subResults) {
      if (r.status === "fulfilled" && r.value) {
        pages.push(r.value);
      }
    }

    const engine = new RuleEngine();
    const rawDrafts = engine.evaluate({
      siteBaseUrl: baseUrl,
      siteDomain: targetUrlObj.hostname,
      pages,
      crawlMetadata: {
        robotsFound,
        robotsFetchError: null,
        sitemapUrlsFound: sitemapFound ? 1 : 0,
        sitemapErrors: [],
        detectedTechHints: landingSignals.detectedTechHints,
        crawlTruncated: true,
      },
      detectedTechHints: landingSignals.detectedTechHints,
    });

    const findingInputs: FindingRow[] = rawDrafts.map((draft, idx) => ({
      id: `demo-finding-${idx}`,
      workspaceId: "demo",
      siteId: "demo",
      auditId: "demo",
      fingerprint: draft.fingerprint,
      ruleId: draft.ruleId,
      ruleVersion: draft.ruleVersion,
      title: draft.title,
      description: draft.description,
      diagnosticLogic: draft.diagnosticLogic,
      impactScope: draft.impactScope,
      affectedUrls: draft.affectedUrls,
      affectedFiles: draft.affectedFiles,
      evidence: draft.evidence,
      findingType: draft.findingType,
      confidence: draft.confidence,
      severity: draft.severity,
      seoImpact: draft.seoImpact,
      remediation: draft.remediation,
      limitations: draft.limitations,
      status: "open",
      statusReason: null,
      statusUpdatedAt: null,
      detectedState: "new",
      firstSeenAt: now,
      lastSeenAt: now,
    }));

    const prioritized = prioritizeFindingsWithTrafficCorrelation({
      findings: findingInputs,
    });
    const healthScore = computeAuditHealthScore(findingInputs, {
      completedLayers: { crawl: true, codeAst: false, gsc: false, cwv: false },
    });

    const landingCls = classifyPageTypeAndIntent({
      url: landingRes.finalUrl,
      isRoot:
        safeNormUrl(landingRes.finalUrl) === safeNormUrl(baseUrl) ||
        targetUrlObj.pathname === "/",
      structuredDataTypes: landingSignals.structuredDataTypes,
      title: landingSignals.title,
    });

    const landing: DemoLandingSnapshot = {
      url: requestedStr,
      finalUrl: landingRes.finalUrl,
      statusCode: landingRes.statusCode,
      responseTimeMs: landingRes.responseTimeMs,
      pageType: landingCls.pageType,
      searchIntent: landingCls.searchIntent,
      title: landingSignals.title,
      titleLength: landingSignals.title?.length ?? 0,
      titlePixelWidth:
        landingSignals.technicalSignals.titlePixelWidth ??
        (landingSignals.title ? estimateSerpPixelWidth(landingSignals.title, 20) : 0),
      titleMaxPx: PERSIAN_SERP_TITLE_MAX_PX,
      metaDescription: landingSignals.metaDescription,
      metaDescriptionLength: landingSignals.metaDescription?.length ?? 0,
      metaDescriptionPixelWidth:
        landingSignals.technicalSignals.metaDescriptionPixelWidth ??
        (landingSignals.metaDescription
          ? estimateSerpPixelWidth(landingSignals.metaDescription, 14)
          : 0),
      metaDescriptionMaxPx: PERSIAN_SERP_DESCRIPTION_MAX_PX,
      h1Texts: landingSignals.headings.h1.slice(0, 3),
      h2Texts: landingSignals.headings.h2.slice(0, 6),
      h3Count: landingSignals.headings.h3Count,
      canonicalUrl: landingSignals.canonicalUrl,
      metaRobots: landingSignals.metaRobots,
      xRobotsTag: landingXRobots,
      indexability: landingIndexability,
      wordCount: landingSignals.wordCount,
      mainContentWordCount:
        landingSignals.technicalSignals.mainContentWordCount ??
        landingSignals.wordCount,
      htmlSizeKb: Number((landingRes.body.length / 1024).toFixed(1)),
      scriptTagsCount: landingSignals.technicalSignals.scriptTagsCount,
      hasClientShellOnly: landingSignals.technicalSignals.hasClientShellOnly,
      htmlLang: landingSignals.htmlLang,
      htmlDir: landingSignals.htmlDir,
      hasViewport: landingSignals.hasViewport,
      internalLinksCount: landingSignals.internalLinksOut.length,
      externalLinksCount: landingSignals.externalLinksCount,
      structuredDataTypes: landingSignals.structuredDataTypes,
      imagesTotal: landingSignals.imagesTotal,
      imagesMissingAlt: landingSignals.imagesMissingAlt,
      detectedTechHints: landingSignals.detectedTechHints,
    };

    const bodyTextPool = pages
      .map(
        (p) =>
          p.technicalSignals?.mainTextChunks?.join(" ") ??
          p.technicalSignals?.bodyExcerpt ??
          "",
      )
      .join(" ");

    const engineIntelligence = computeNativeEngineIntelligence({
      landing,
      pages,
      robotsFound,
      sitemapFound,
      bodyTextPool,
    });

    const findings: DemoQuickFinding[] = prioritized.slice(0, 12).map((f) => ({
      ruleId: f.ruleId,
      title: f.title,
      severity: f.severity,
      confidence: f.confidence,
      effortLevel: f.priority.effortLevel,
      description: f.description,
      remediation: f.remediation,
      affectedUrls: f.affectedUrls.slice(0, 5),
      evidence: f.evidence.slice(0, 4).map((e) => ({
        kind: e.kind,
        location: e.location,
        summary: e.summary,
      })),
    }));

    return {
      pagesSampled: pages.length,
      robotsFound,
      sitemapFound,
      healthScore,
      landing,
      findings,
      engineIntelligence,
    };
  }

  private async runDataForSeoLookup(
    targetUrl: string,
    domain: string,
    preset: DataForSeoLocationPreset,
  ): Promise<DemoLiveAnalysisResult["dataForSeo"]> {
    if (!this.authHeader) {
      return {
        configured: false,
        status: "not_configured",
        costUsd: 0,
        onPage: null,
        domainOverview: null,
        rankedKeywords: [],
        notices: [],
      };
    }

    const authHeader = this.authHeader;
    const cleanDomain = domain.replace(/^www\./i, "");

    const [onPageRes, overviewRes, keywordsRes] = await Promise.allSettled([
      this.transport.post(
        "/v3/on_page/instant_pages",
        [
          {
            url: targetUrl,
            enable_javascript: true,
            load_resources: false,
            disable_cookie_popup: true,
          },
        ],
        authHeader,
        this.timeoutMs,
      ),
      this.transport.post(
        "/v3/dataforseo_labs/google/domain_rank_overview/live",
        [
          {
            target: cleanDomain,
            location_code: preset.locationCode,
            language_code: preset.languageCode,
          },
        ],
        authHeader,
        this.timeoutMs,
      ),
      this.transport.post(
        "/v3/dataforseo_labs/google/ranked_keywords/live",
        [
          {
            target: cleanDomain,
            location_code: preset.locationCode,
            language_code: preset.languageCode,
            limit: 12,
            order_by: ["ranked_serp_element.serp_item.etv,desc"],
          },
        ],
        authHeader,
        this.timeoutMs,
      ),
    ]);

    const notices: string[] = [];
    let totalCost = 0;
    let onPage: DemoDataForSeoOnPage | null = null;
    let domainOverview: DemoDataForSeoDomainOverview | null = null;
    let rankedKeywords: DemoDataForSeoKeywordItem[] = [];
    let successCount = 0;

    if (onPageRes.status === "fulfilled") {
      const parsed = parseOnPageResult(onPageRes.value);
      totalCost += parsed.cost;
      onPage = parsed.onPage;
      if (parsed.onPage) successCount += 1;
      if (parsed.notice) notices.push(parsed.notice);
    } else {
      const msg = (redactSensitiveData(onPageRes.reason) as { message?: string })
        .message;
      notices.push(`بخش رندر لحظه‌ای موقتاً پاسخ نداد: ${msg ?? "Timeout"}`);
    }

    if (overviewRes.status === "fulfilled") {
      const parsed = parseDomainOverviewResult(overviewRes.value, preset);
      totalCost += parsed.cost;
      domainOverview = parsed.overview;
      if (parsed.overview) successCount += 1;
      if (parsed.notice) notices.push(parsed.notice);
    } else {
      const msg = (redactSensitiveData(overviewRes.reason) as { message?: string })
        .message;
      notices.push(`بخش تخمین ترافیک موقتاً پاسخ نداد: ${msg ?? "Timeout"}`);
    }

    if (keywordsRes.status === "fulfilled") {
      const parsed = parseRankedKeywordsResult(keywordsRes.value);
      totalCost += parsed.cost;
      rankedKeywords = parsed.keywords;
      if (parsed.keywords.length > 0) successCount += 1;
      if (parsed.notice) notices.push(parsed.notice);
    } else {
      const msg = (redactSensitiveData(keywordsRes.reason) as { message?: string })
        .message;
      notices.push(`بخش استخراج رتبه‌های جست‌وجو موقتاً پاسخ نداد: ${msg ?? "Timeout"}`);
    }

    const status: DemoLiveAnalysisResult["dataForSeo"]["status"] =
      successCount >= 2 ? "ok" : successCount === 1 ? "partial" : "error";

    return {
      configured: true,
      status,
      costUsd: Number(totalCost.toFixed(4)),
      onPage,
      domainOverview,
      rankedKeywords,
      notices,
    };
  }

  async analyzeInstantDemo(params: {
    targetUrl: string;
    locationCode?: number | undefined;
    ipAddress?: string | null | undefined;
  }): Promise<DemoLiveAnalysisResult> {
    const rawIp = (params.ipAddress ?? "anonymous").slice(0, 128);
    const rateKey = hashRateLimitKey(
      "demo_scan_ip",
      rawIp,
      process.env.SESSION_SECRET?.trim() || "seo-engine-demo-rate-limit",
    );
    const rate = await this.rateLimiter.consume(rateKey);
    if (!rate.allowed) {
      throw new DemoAnalysisError(
        "تعداد درخواست‌های دموی زنده از این IP موقتاً به سقف مجاز رسیده است؛ لطفاً دقایقی دیگر تلاش کنید یا وارد پنل شوید.",
        "RATE_LIMITED",
        429,
      );
    }

    const parsedUrl = normalizeDemoUrl(
      params.targetUrl,
      this.fetchOptions.validateInitialUrl,
    );
    const preset = this.resolveLocationPreset(params.locationCode);

    const [crawlResult, dfsResult] = await Promise.all([
      this.runQuickTechnicalAudit(parsedUrl).catch((err) => {
        if (err instanceof DemoAnalysisError) throw err;
        if (err instanceof SsrfPolicyError) {
          throw new DemoAnalysisError(err.message, "SSRF_BLOCKED", 400);
        }
        const safe = redactSensitiveData(err) as { message?: string };
        throw new DemoAnalysisError(
          `دریافت مستقیم HTML سایت ناموفق بود: ${safe.message ?? "خطای شبکه یا تایم‌اوت"}`,
          "FETCH_ERROR",
          502,
        );
      }),
      this.runDataForSeoLookup(parsedUrl.toString(), parsedUrl.hostname, preset),
    ]);

    return {
      analyzedAt: new Date().toISOString(),
      targetUrl: parsedUrl.toString(),
      domain: parsedUrl.hostname,
      locationPreset: preset,
      engineIntelligence: crawlResult.engineIntelligence,
      crawlSummary: {
        pagesSampled: crawlResult.pagesSampled,
        robotsFound: crawlResult.robotsFound,
        sitemapFound: crawlResult.sitemapFound,
        healthScore: crawlResult.healthScore,
        landing: crawlResult.landing,
        findings: crawlResult.findings,
      },
      dataForSeo: dfsResult,
    };
  }
}
