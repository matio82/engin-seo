import { describe, expect, it } from "vitest";
import {
  RuleEngine,
  buildGuardedInteractionPrompt,
  buildSanitizedAiInput,
  buildSiteTechnicalSnapshot,
  classifyPageTypeAndIntent,
  classifyQueryIntent,
  computeRuleFalsePositiveFeedbackSummary,
  detectJalaliDateInSchema,
  estimateSerpPixelWidth,
  evaluateGscDiagnosticRules,
  extractHtmlSignals,
  extractTopKeywords,
  parseAndFactCheckAiOutput,
  prioritizeFindingsWithTrafficCorrelation,
  type CrawledPageRecord,
  type GscSearchMetricRow,
} from "@seo-engine/core";

function makePage(overrides: Partial<CrawledPageRecord>): CrawledPageRecord {
  return {
    id: `p-${Math.random().toString(16).slice(2)}`,
    workspaceId: "w-1",
    siteId: "s-1",
    auditId: "a-1",
    url: "https://gold.example.ir/",
    normalizedUrl: "https://gold.example.ir/",
    requestedUrl: "https://gold.example.ir/",
    depth: 0,
    discoveredFrom: "seed",
    inSitemap: true,
    blockedByRobots: false,
    robotsMatchedRule: null,
    statusCode: 200,
    fetchError: null,
    contentType: "text/html; charset=utf-8",
    responseTimeMs: 40,
    contentLengthBytes: 2500,
    redirectChain: [],
    xRobotsTag: null,
    metaRobots: null,
    indexability: "indexable",
    title: "گالری طلا",
    titleNormalized: "گالری طلا",
    metaDescription: "خرید آنلاین طلای ظریف کودک و سکه پارسیان با فاکتور رسمی و ارسال بیمه‌شده.",
    canonicalUrl: "https://gold.example.ir/",
    canonicalNormalized: "https://gold.example.ir/",
    hreflangLinks: [],
    headings: { h1: ["گالری طلا"], h2: [], h3Count: 0 },
    imagesTotal: 1,
    imagesMissingAlt: 0,
    imagesSampleMissing: [],
    internalLinksOut: [],
    externalLinksCount: 0,
    inlinksCount: 2,
    wordCount: 200,
    contentHash: "hash-default",
    structuredDataTypes: ["Organization", "WebSite"],
    structuredDataErrors: 0,
    structuredDataIssues: [],
    htmlLang: "fa",
    htmlDir: "rtl",
    hasViewport: true,
    detectedTechHints: [],
    technicalSignals: null,
    createdAt: new Date(),
    ...overrides,
  };
}

describe("Stage 18: Senior SEO Advisor, Persian SERP Pixels, Intent/Boilerplate & Effort Priority", () => {
  it("estimates Persian SERP pixel width, filters stopwords, and detects Jalali dates in JSON-LD", () => {
    const shortTitlePx = estimateSerpPixelWidth("خرید دستبند طلای کودک | هانا گالری", 20);
    const wideTitlePx = estimateSerpPixelWidth(
      "خرید آنلاین انواع دستبند طلای کودک و نوزاد ۱۸ عیار با فاکتور رسمی و ارسال رایگان به سراسر کشور",
      20,
    );
    expect(shortTitlePx).toBeLessThan(600);
    expect(wideTitlePx).toBeGreaterThan(600);

    expect(detectJalaliDateInSchema("1404/09/15")).toBe(true);
    expect(detectJalaliDateInSchema("۱۴۰۳-۰۵-۱۰")).toBe(true);
    expect(detectJalaliDateInSchema("15 آذر 1404")).toBe(true);
    expect(detectJalaliDateInSchema("2026-12-08T00:00:00Z")).toBe(false);

    const keywords = extractTopKeywords(
      "خرید دستبند طلای کودک و دستبند کارتیر برای نوزاد در این فروشگاه",
      4,
    );
    expect(keywords).not.toContain("برای");
    expect(keywords).not.toContain("این");
    expect(keywords).toContain("دستبند");
  });

  it("classifies page types/intents and strips cross-page div boilerplate before SimHash", () => {
    const prodCls = classifyPageTypeAndIntent({
      url: "https://gold.example.ir/product/gold-bracelet",
      isRoot: false,
      structuredDataTypes: ["Product"],
    });
    expect(prodCls.pageType).toBe("product");
    expect(prodCls.searchIntent).toBe("transactional");

    expect(classifyQueryIntent("خرید سکه پارسیان")).toBe("transactional");
    expect(classifyQueryIntent("چگونه طلای اصل را تشخیص دهیم")).toBe("informational");

    const repeatedMenu = `<div class="mega-menu">${Array.from({ length: 70 }, (_, i) => `<p>آیتم منوی مشترک طلای شماره ${i} گالری طلا</p>`).join("")}</div>`;
    const sig1 = extractHtmlSignals(
      `<html><head><title>تماس</title><link rel="canonical" href="https://gold.example.ir/contact"/></head><body>${repeatedMenu}<p>تلفن و آدرس گالری جهت مراجعه حضوری و پشتیبانی مشتریان عزیز.</p></body></html>`,
      "https://gold.example.ir/contact",
    );
    const sig2 = extractHtmlSignals(
      `<html><head><title>گوشواره</title><link rel="canonical" href="https://gold.example.ir/gold/earring"/></head><body>${repeatedMenu}<p>${Array.from({ length: 65 }, (_, i) => `گوشواره طلای ظریف مدل ${i} با وزن سبک`).join(" ")}</p></body></html>`,
      "https://gold.example.ir/gold/earring",
    );
    const sig3 = extractHtmlSignals(
      `<html><head><title>سکه</title><link rel="canonical" href="https://gold.example.ir/coin"/></head><body>${repeatedMenu}<p>${Array.from({ length: 65 }, (_, i) => `سکه پارسیان و سکه تمام بهار آزادی عیار ${i}`).join(" ")}</p></body></html>`,
      "https://gold.example.ir/coin",
    );

    const snap = buildSiteTechnicalSnapshot(
      [
        makePage({
          url: "https://gold.example.ir/contact",
          normalizedUrl: "https://gold.example.ir/contact",
          canonicalUrl: "https://gold.example.ir/contact",
          canonicalNormalized: "https://gold.example.ir/contact",
          wordCount: sig1.wordCount,
          contentHash: sig1.contentHash,
          technicalSignals: sig1.technicalSignals,
        }),
        makePage({
          url: "https://gold.example.ir/gold/earring",
          normalizedUrl: "https://gold.example.ir/gold/earring",
          canonicalUrl: "https://gold.example.ir/gold/earring",
          canonicalNormalized: "https://gold.example.ir/gold/earring",
          wordCount: sig2.wordCount,
          contentHash: sig2.contentHash,
          technicalSignals: sig2.technicalSignals,
        }),
        makePage({
          url: "https://gold.example.ir/coin",
          normalizedUrl: "https://gold.example.ir/coin",
          canonicalUrl: "https://gold.example.ir/coin",
          canonicalNormalized: "https://gold.example.ir/coin",
          wordCount: sig3.wordCount,
          contentHash: sig3.contentHash,
          technicalSignals: sig3.technicalSignals,
        }),
      ],
      "https://gold.example.ir",
    );
    expect(snap.nearDuplicateClusters).toHaveLength(0);
    expect(sig2.technicalSignals.bodyExcerpt).toContain("گوشواره طلای ظریف");
  });

  it("reports noindex sources & page groups, Jalali date schema warning, pixel width, and trust signals", () => {
    const blogHtml = `<!doctype html><html lang="fa"><head><title>مقاله</title>
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Article","headline":"راهنمای طلا","author":"تحریریه","datePublished":"1404/08/20","image":"https://gold.example.ir/a.jpg"}
      </script></head><body><h1>مقاله</h1></body></html>`;
    const blogSig = extractHtmlSignals(blogHtml, "https://gold.example.ir/blog/gold-guide");
    expect(blogSig.structuredDataIssues[0]?.missingFields).toContain(
      "datePublished (ISO-8601 required instead of Jalali)",
    );

    const engine = new RuleEngine();
    const pages: CrawledPageRecord[] = [
      makePage({ url: "https://gold.example.ir/", normalizedUrl: "https://gold.example.ir/" }),
      makePage({
        url: "https://gold.example.ir/coin/",
        normalizedUrl: "https://gold.example.ir/coin",
        indexability: "noindex",
        metaRobots: "noindex, follow",
      }),
      makePage({
        url: "https://gold.example.ir/account/",
        normalizedUrl: "https://gold.example.ir/account",
        indexability: "noindex",
        xRobotsTag: "noindex",
      }),
      makePage({
        url: "https://gold.example.ir/blog/gold-guide",
        normalizedUrl: "https://gold.example.ir/blog/gold-guide",
        structuredDataTypes: blogSig.structuredDataTypes,
        structuredDataIssues: blogSig.structuredDataIssues,
        title: "عنوان بسیار طولانی برای آزمایش عرض پیکسلی نمایش در نتایج جستجوی گوگل فارسی که قطعاً از ۶۰۰ پیکسل عبور می‌کند",
      }),
      makePage({
        url: "https://gold.example.ir/product/bangle",
        normalizedUrl: "https://gold.example.ir/product/bangle",
        structuredDataTypes: ["Product"],
      }),
      makePage({
        url: "https://gold.example.ir/brand/cartier",
        normalizedUrl: "https://gold.example.ir/brand/cartier",
      }),
    ];

    const drafts = engine.evaluate({
      siteBaseUrl: "https://gold.example.ir",
      siteDomain: "gold.example.ir",
      pages,
      crawlMetadata: {
        robotsFound: true,
        robotsFetchError: null,
        sitemapUrlsFound: 6,
        sitemapErrors: [],
        detectedTechHints: [],
        crawlTruncated: false,
      },
      detectedTechHints: [],
    });

    const noindexFinding = drafts.find((d) => d.ruleId === "INDEX_NOINDEX_ON_PAGES");
    expect(noindexFinding?.description).toContain("meta robots");
    expect(noindexFinding?.description).toContain("X-Robots-Tag");
    expect(noindexFinding?.description).toContain("دسته‌بندی");

    const titleWide = drafts.find(
      (d) =>
        d.ruleId === "META_MISSING_OR_DUPLICATE_TITLE" &&
        d.evidence.some((e) => e.actualValue?.includes("px")),
    );
    expect(titleWide).toBeDefined();

    expect(drafts.some((d) => d.ruleId === "SCHEMA_TRUST_ECOMMERCE_SIGNALS")).toBe(true);
  });

  it("evaluates GSC internal anchor opportunities, intent mismatch, content decay, and effort-weighted priority", () => {
    const pages: CrawledPageRecord[] = [
      makePage({
        url: "https://gold.example.ir/",
        normalizedUrl: "https://gold.example.ir/",
        depth: 0,
        inlinksCount: 5,
        internalLinksOut: ["https://gold.example.ir/blog/gold-care"],
      }),
      makePage({
        url: "https://gold.example.ir/coin/parsian",
        normalizedUrl: "https://gold.example.ir/coin/parsian",
        depth: 2,
        inlinksCount: 1,
      }),
      makePage({
        url: "https://gold.example.ir/blog/gold-care",
        normalizedUrl: "https://gold.example.ir/blog/gold-care",
        depth: 1,
        inlinksCount: 3,
        structuredDataTypes: ["Article"],
      }),
    ];

    const now = new Date();
    const mkMetric = (
      pageUrl: string,
      norm: string,
      query: string | null,
      clicks: number,
      impressions: number,
      ctr: number,
      position: number,
    ): GscSearchMetricRow => ({
      id: `m-${Math.random().toString(16).slice(2)}`,
      workspaceId: "w-1",
      siteId: "s-1",
      syncBatchId: "b-2",
      dateRangeStart: "2026-11-08",
      dateRangeEnd: "2026-12-08",
      pageUrl,
      normalizedUrl: norm,
      query,
      clicks,
      impressions,
      ctr,
      position,
      syncedAt: now,
    });

    const drafts = evaluateGscDiagnosticRules({
      siteBaseUrl: "https://gold.example.ir",
      siteDomain: "gold.example.ir",
      pages,
      metrics: [
        mkMetric("https://gold.example.ir/coin/parsian", "https://gold.example.ir/coin/parsian", null, 12, 300, 0.04, 11),
        mkMetric("https://gold.example.ir/coin/parsian", "https://gold.example.ir/coin/parsian", "خرید سکه پارسیان هدیه", 5, 180, 0.028, 11.4),
        mkMetric("https://gold.example.ir/blog/gold-care", "https://gold.example.ir/blog/gold-care", "خرید دستبند طلا ارزان", 2, 160, 0.012, 9.2),
      ],
      previousMetrics: [
        mkMetric("https://gold.example.ir/coin/parsian", "https://gold.example.ir/coin/parsian", null, 45, 950, 0.047, 7.2),
      ],
      inspections: [],
    });

    const ids = drafts.map((d) => d.ruleId);
    expect(ids).toContain("GSC_INTERNAL_LINK_ANCHOR_OPPORTUNITY");
    expect(ids).toContain("GSC_SEARCH_INTENT_MISMATCH");
    expect(ids).toContain("GSC_CONTENT_DECAY");

    const prioritized = prioritizeFindingsWithTrafficCorrelation({
      findings: [
        {
          id: "f-alt",
          ruleId: "MEDIA_IMAGES_MISSING_ALT",
          ruleVersion: "1.0.0",
          title: "alt",
          description: "d",
          diagnosticLogic: "l",
          impactScope: "multi_page",
          affectedUrls: ["https://gold.example.ir/coin/parsian"],
          affectedFiles: [],
          confidence: "high",
          severity: "low",
          seoImpact: "s",
          remediation: "r",
          limitations: null,
          status: "open",
          statusReason: null,
          detectedState: "new",
        },
        {
          id: "f-noindex",
          ruleId: "INDEX_NOINDEX_ON_PAGES",
          ruleVersion: "1.1.0",
          title: "noindex",
          description: "d",
          diagnosticLogic: "l",
          impactScope: "multi_page",
          affectedUrls: ["https://gold.example.ir/coin/parsian"],
          affectedFiles: [],
          confidence: "high",
          severity: "critical",
          seoImpact: "s",
          remediation: "r",
          limitations: null,
          status: "open",
          statusReason: null,
          detectedState: "new",
        },
      ],
    });
    expect(prioritized[0]?.id).toBe("f-noindex");
    expect(prioritized[0]?.priority.effortLevel).toBe("low");
    expect(prioritized[1]?.priority.effortLevel).toBe("high");

    const feedback = computeRuleFalsePositiveFeedbackSummary([
      {
        ruleId: "CONTENT_THIN_HTML",
        status: "ignored",
        statusReason: "صفحه تماس با ما عمداً کوتاه است",
      },
      { ruleId: "CONTENT_THIN_HTML", status: "open", statusReason: null },
    ]);
    expect(feedback[0]?.ignoreRatePercent).toBe(50);
    expect(feedback[0]?.sampleReasons[0]).toContain("تماس با ما");
  });

  it("enriches AI input packet with excerpt/H1/pageType and checks pixel widths, JSON-LD & forbidden claims", () => {
    const page = makePage({
      url: "https://gold.example.ir/kids-gold/bangle/",
      normalizedUrl: "https://gold.example.ir/kids-gold/bangle",
      headings: { h1: ["النگو طلای کودک و نوزاد"], h2: [], h3Count: 0 },
      technicalSignals: {
        canonicalTagCount: 1,
        canonicalDeclarations: ["https://gold.example.ir/kids-gold/bangle/"],
        paginationNext: null,
        paginationPrev: null,
        pageParamValue: null,
        simHash: "0123456789abcdef",
        mainContentWordCount: 180,
        bodyExcerpt: "النگو طلای کودک ۱۸ عیار بدون اجرت بالا و با قفل ایمن مناسب هدیه نوزاد.",
        externalLinksSample: [],
        invalidExternalLinks: [],
        scriptTagsCount: 2,
        hasClientShellOnly: false,
      },
    });

    const { payload, evidenceContext } = buildSanitizedAiInput({
      taskType: "seo_strategist",
      site: { baseUrl: "https://gold.example.ir", siteType: "ecommerce", languages: ["fa"] },
      audit: {
        id: "a-1",
        auditScope: "crawl",
        status: "completed",
        pagesCrawled: 1,
        summaryCounts: { critical: 0, high: 0, medium: 1, low: 0, newCount: 1, recurringCount: 0, resolvedCount: 0 },
      },
      findings: [
        {
          id: "f-1",
          workspaceId: "w-1",
          siteId: "s-1",
          auditId: "a-1",
          fingerprint: "fp-1",
          ruleId: "META_MISSING_OR_DUPLICATE_DESCRIPTION",
          ruleVersion: "1.1.0",
          title: "متای تکراری",
          description: "متا تکراری است",
          diagnosticLogic: "dup",
          impactScope: "multi_page",
          affectedUrls: ["https://gold.example.ir/kids-gold/bangle/"],
          affectedFiles: [],
          evidence: [{ kind: "html", location: "https://gold.example.ir/kids-gold/bangle/", summary: "dup" }],
          findingType: "definite",
          confidence: "high",
          severity: "medium",
          seoImpact: "ctr",
          remediation: "fix",
          limitations: null,
          status: "open",
          statusReason: null,
          statusUpdatedAt: null,
          detectedState: "new",
          firstSeenAt: new Date(),
          lastSeenAt: new Date(),
        },
      ],
      pages: [page],
      gscConnected: false,
    });

    expect(payload.pages[0]?.pageType).toBe("category");
    expect(payload.pages[0]?.h1Texts).toEqual(["النگو طلای کودک و نوزاد"]);
    expect(payload.pages[0]?.bodyExcerpt).toContain("النگو طلای کودک");

    const prompt = buildGuardedInteractionPrompt("seo_strategist", payload);
    expect(prompt.systemInstruction).toContain("GOLDEN FEW-SHOT PATTERNS");
    expect(prompt.systemInstruction).toContain("Impact × Confidence ÷ Effort");

    const checked = parseAndFactCheckAiOutput(
      "seo_strategist",
      JSON.stringify({
        diagnosisSummaryFa: "بررسی النگو طلای کودک.",
        strategicMoves: [
          {
            moveTitleFa: "بهینه‌سازی متای النگو کودک",
            leverageCategory: "content_meta_gap",
            relatedRuleId: "META_MISSING_OR_DUPLICATE_DESCRIPTION",
            targetUrlOrFile: "https://gold.example.ir/kids-gold/bangle/",
            targetQuery: null,
            rootCauseFa: "متای تکراری باعث افزایش ۳۰٪ ترافیک نخواهد شد و نیاز به بازنویسی دارد.",
            exactExecutionPlanFa: "اصلاح متای صفحه با هدف تضمین نمایش ریتچ اسنیپت در گوگل",
            expectedImpactFa: "بهبود تمایز نتیجه",
            observedFactsFa: "متای مشترک در دسته‌بندی تکرار شده است.",
            aiInferenceFa: "متای اختصاصی با ذکر عیار و قفل ایمن شفاف‌تر است.",
            effortLevel: "low",
            riskLevel: "low",
            successMetricFa: "بررسی CTR در GSC طی ۴ هفته",
            readyArtifactFa: "{\"@context\":\"https://schema.org\", invalidJson}",
          },
        ],
        stopDoingOrWatchoutsFa: [],
        evidenceBoundaryNoticeFa: "فقط بر اساس داده‌های خزش.",
      }),
      evidenceContext,
    );

    expect(checked.guardWarnings.some((w) => w.includes("JSON-LD"))).toBe(true);
    expect(checked.guardWarnings.some((w) => w.includes("Rich Results"))).toBe(true);
  });
});
