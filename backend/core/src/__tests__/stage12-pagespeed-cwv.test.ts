import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { AuthService } from "../auth/service.js";
import { createDatabaseConnection, type DatabaseConnection } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { audits, crawledPages, sites } from "../db/schema.js";
import {
  PageSpeedService,
  parsePageSpeedInsightsPayload,
  type PageSpeedTransport,
} from "../pagespeed/pagespeed-service.js";
import { evaluateCwvDiagnosticRules } from "../rules/cwv-rules.js";
import { formatSiteReportMarkdown } from "../rules/health-and-report.js";
import { TenantRepository } from "../tenants/repository.js";

const TEST_SECRET = "stage12-pagespeed-cwv-test-secret-key-at-least-32-chars";

describe("Stage 12: PageSpeed Insights, Core Web Vitals & JS Render Parity", () => {
  const conns: DatabaseConnection[] = [];

  afterEach(async () => {
    while (conns.length > 0) {
      await conns.pop()!.close();
    }
  });

  it("parses Google PSI v5 CrUX field and Lighthouse lab payloads accurately", () => {
    const cruxParsed = parsePageSpeedInsightsPayload(
      {
        loadingExperience: {
          metrics: {
            LARGEST_CONTENTFUL_PAINT_MS: { percentile: 4320 },
            CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 18 },
            INTERACTION_TO_NEXT_PAINT: { percentile: 310 },
            FIRST_CONTENTFUL_PAINT_MS: { percentile: 1600 },
            EXPERIMENTAL_TIME_TO_FIRST_BYTE: { percentile: 950 },
          },
        },
        lighthouseResult: {
          finalDisplayedUrl: "https://example.ir/",
          categories: {
            performance: { score: 0.42 },
            seo: { score: 0.91 },
            accessibility: { score: 0.88 },
          },
          audits: {
            "is-crawlable": { score: 1 },
            canonical: {
              score: 1,
              details: { items: [{ url: "https://example.ir/" }] },
            },
            "largest-contentful-paint-element": {
              details: {
                items: [{ node: { snippet: "<img src='/hero.jpg' />" } }],
              },
            },
            "render-blocking-resources": {
              title: "حذف منابع مسدودکننده رندر",
              details: { type: "opportunity", overallSavingsMs: 740 },
            },
          },
        },
      },
      "https://example.ir/",
      "mobile",
    );

    expect(cruxParsed.metricSource).toBe("crux_field");
    expect(cruxParsed.lcpMs).toBe(4320);
    expect(cruxParsed.cls).toBe(0.18);
    expect(cruxParsed.inpMs).toBe(310);
    expect(cruxParsed.ttfbMs).toBe(950);
    expect(cruxParsed.performanceScore).toBe(42);
    expect(cruxParsed.seoScore).toBe(91);
    expect(cruxParsed.isCrawlable).toBe(true);
    expect(cruxParsed.renderedCanonical).toBe("https://example.ir/");
    expect(cruxParsed.opportunities[0]?.savingsMs).toBe(740);

    const labParsed = parsePageSpeedInsightsPayload(
      {
        lighthouseResult: {
          categories: { performance: { score: 0.95 }, seo: { score: 1 } },
          audits: {
            "largest-contentful-paint": { numericValue: 1800 },
            "cumulative-layout-shift": { numericValue: 0.04 },
            "total-blocking-time": { numericValue: 110 },
            "server-response-time": { numericValue: 220 },
            "is-crawlable": { score: 0 },
          },
        },
      },
      "https://example.ir/about",
      "desktop",
    );

    expect(labParsed.metricSource).toBe("lighthouse_lab");
    expect(labParsed.lcpMs).toBe(1800);
    expect(labParsed.cls).toBe(0.04);
    expect(labParsed.inpMs).toBeNull();
    expect(labParsed.tbtMs).toBe(110);
    expect(labParsed.isCrawlable).toBe(false);
  });

  it("evaluates CWV thresholds and detects rendered canonical / crawlability divergence", () => {
    const drafts = evaluateCwvDiagnosticRules({
      siteBaseUrl: "https://shop.ir",
      siteDomain: "shop.ir",
      metrics: [
        {
          id: "m1",
          workspaceId: "w1",
          siteId: "s1",
          auditId: "a1",
          pageUrl: "https://shop.ir/",
          normalizedUrl: "https://shop.ir/",
          strategy: "mobile",
          metricSource: "crux_field",
          performanceScore: 39,
          seoScore: 70,
          accessibilityScore: 80,
          lcpMs: 4600,
          cls: 0.28,
          inpMs: 560,
          tbtMs: 700,
          fcpMs: 2100,
          ttfbMs: 1950,
          isCrawlable: true,
          renderedCanonical: "https://shop.ir/alt-home",
          lcpElement: "<img class='hero' />",
          opportunities: [
            { id: "render-blocking", title: "Reduce blocking CSS", savingsMs: 650 },
          ],
          measuredAt: new Date(),
        },
      ],
      crawledPages: [
        {
          id: "p1",
          workspaceId: "w1",
          siteId: "s1",
          auditId: "a-crawl",
          url: "https://shop.ir/",
          normalizedUrl: "https://shop.ir/",
          requestedUrl: "https://shop.ir/",
          depth: 0,
          discoveredFrom: "seed",
          inSitemap: true,
          blockedByRobots: false,
          robotsMatchedRule: null,
          statusCode: 200,
          fetchError: null,
          contentType: "text/html",
          responseTimeMs: 120,
          contentLengthBytes: 1200,
          redirectChain: [],
          xRobotsTag: null,
          metaRobots: null,
          indexability: "indexable",
          title: "فروشگاه",
          titleNormalized: "فروشگاه",
          metaDescription: "توضیح",
          canonicalUrl: "https://shop.ir/",
          canonicalNormalized: "https://shop.ir/",
          hreflangLinks: [],
          headings: { h1: ["فروشگاه"], h2: ["بخش"], h3Count: 0 },
          imagesTotal: 1,
          imagesMissingAlt: 0,
          imagesSampleMissing: [],
          internalLinksOut: [],
          externalLinksCount: 0,
          inlinksCount: 0,
          wordCount: 300,
          contentHash: "abc",
          structuredDataTypes: [],
          structuredDataErrors: 0,
          structuredDataIssues: [],
          htmlLang: "fa",
          htmlDir: "rtl",
          hasViewport: true,
          detectedTechHints: [],
          technicalSignals: null,
          createdAt: new Date(),
        },
      ],
    });

    const ids = drafts.map((d) => d.ruleId).sort();
    expect(ids).toEqual([
      "CWV_HIGH_CLS",
      "CWV_POOR_LCP",
      "CWV_RENDERED_SEO_DIVERGENCE",
      "CWV_SLOW_INP_OR_TBT",
      "CWV_SLOW_TTFB",
    ]);
    expect(drafts.find((d) => d.ruleId === "CWV_POOR_LCP")?.severity).toBe("critical");
    expect(drafts.find((d) => d.ruleId === "CWV_RENDERED_SEO_DIVERGENCE")?.severity).toBe("critical");
  });

  it("runs PageSpeedService end-to-end with ownership/role guards and feeds unified Health Score + reports", async () => {
    const conn = await createDatabaseConnection({ nodeEnv: "test" });
    conns.push(conn);
    await runMigrations(conn);

    const auth = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    const tenantRepo = new TenantRepository(conn.db);
    const { context } = await auth.register({
      email: "cwv-owner@example.ir",
      password: "StrongPassword!12",
      fullName: "CWV Owner",
      workspaceName: "CWV Workspace",
    });

    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://cwv-shop.ir",
      verificationMethod: "dns_txt",
    });

    const mockTransport: PageSpeedTransport = {
      async runPageSpeed({ url, strategy }) {
        return {
          pageUrl: url,
          strategy,
          metricSource: "crux_field",
          performanceScore: strategy === "mobile" ? 48 : 82,
          seoScore: 95,
          accessibilityScore: 90,
          lcpMs: strategy === "mobile" ? 3600 : 1900,
          cls: strategy === "mobile" ? 0.16 : 0.03,
          inpMs: strategy === "mobile" ? 240 : 120,
          tbtMs: 280,
          fcpMs: 1400,
          ttfbMs: 420,
          isCrawlable: true,
          renderedCanonical: url,
          lcpElement: "<img src='/banner.webp' />",
          opportunities: [],
        };
      },
    };

    const pageSpeedSvc = new PageSpeedService(conn.db, {
      transport: mockTransport,
    });

    // Rejects unverified domain
    await expect(
      pageSpeedSvc.measureSite(context.scope, site.id),
    ).rejects.toMatchObject({ statusCode: 403 });

    await conn.db
      .update(sites)
      .set({ ownershipStatus: "verified" })
      .where(eq(sites.id, site.id));

    // Rejects foreign domain or private SSRF IP
    await expect(
      pageSpeedSvc.measureSite(context.scope, site.id, {
        targetUrl: "https://evil.other/page",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      pageSpeedSvc.measureSite(context.scope, site.id, {
        targetUrl: "http://127.0.0.1:8080/",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Seed a completed crawl audit so cross-layer correlation detects crawl + cwv overlap
    const [crawlAudit] = await conn.db
      .insert(audits)
      .values({
        workspaceId: context.workspace.id,
        siteId: site.id,
        triggerType: "manual",
        auditScope: "crawl",
        status: "completed",
        pagesCrawled: 1,
      })
      .returning();

    await conn.db.insert(crawledPages).values({
      workspaceId: context.workspace.id,
      siteId: site.id,
      auditId: crawlAudit!.id,
      url: "https://cwv-shop.ir/",
      normalizedUrl: "https://cwv-shop.ir/",
      requestedUrl: "https://cwv-shop.ir/",
      statusCode: 200,
      indexability: "indexable",
      inlinksCount: 1,
      wordCount: 350,
    });

    const result = await pageSpeedSvc.measureSite(context.scope, site.id, {
      strategies: ["mobile", "desktop"],
    });
    expect(result.measuredCount).toBe(2);
    expect(result.summaryCounts.high).toBeGreaterThanOrEqual(1);

    const overview = await pageSpeedSvc.getSiteOverview(context.scope, site.id);
    expect(overview.metrics).toHaveLength(2);
    expect(overview.mobileSummary?.avgPerformanceScore).toBe(48);
    expect(overview.desktopSummary?.avgPerformanceScore).toBe(82);

    const unified = await tenantRepo.getSiteUnifiedReport(context.scope, site.id);
    expect(unified.latestCwvAudit).not.toBeNull();
    const perfCat = unified.health.categories.find((c) => c.category === "performance");
    expect(perfCat?.score).not.toBeNull();
    expect(perfCat!.score!).toBeLessThan(100);
    expect(
      unified.prioritizedFindings.some((f) => f.ruleId === "CWV_POOR_LCP"),
    ).toBe(true);

    const md = formatSiteReportMarkdown({
      domain: unified.site.domain,
      baseUrl: unified.site.baseUrl,
      generatedAt: new Date(),
      health: unified.health,
      findings: unified.prioritizedFindings,
      pagesCrawledCount: 1,
      cwvSummary: overview.mobileSummary
        ? {
            mobilePerformanceScore: overview.mobileSummary.avgPerformanceScore,
            worstLcpMs: overview.mobileSummary.worstLcpMs,
            worstCls: overview.mobileSummary.worstCls,
            worstInpOrTbtMs: overview.mobileSummary.worstInpOrTbtMs,
            worstTtfbMs: overview.mobileSummary.worstTtfbMs,
          }
        : undefined,
    });
    expect(md).toContain("Core Web Vitals / PageSpeed");
    expect(md).toContain("CWV_POOR_LCP");
  });
});
