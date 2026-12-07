import http from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AuditAnalysisService,
  AuthService,
  buildFindingFingerprint,
  createDatabaseConnection,
  DomainVerificationService,
  findings,
  isBlockedIpAddress,
  RuleEngine,
  runMigrations,
  SeoCrawlerService,
  TenantRepository,
  type CrawledPageRecord,
  type DatabaseConnection,
  type SeoRule,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

function makePageRecord(
  overrides: Partial<CrawledPageRecord>,
): CrawledPageRecord {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    workspaceId: "00000000-0000-0000-0000-000000000002",
    siteId: "00000000-0000-0000-0000-000000000003",
    auditId: "00000000-0000-0000-0000-000000000004",
    url: "https://example.ir/",
    normalizedUrl: "https://example.ir/",
    requestedUrl: "https://example.ir/",
    depth: 0,
    discoveredFrom: "seed",
    inSitemap: true,
    blockedByRobots: false,
    robotsMatchedRule: null,
    statusCode: 200,
    fetchError: null,
    contentType: "text/html; charset=utf-8",
    responseTimeMs: 40,
    contentLengthBytes: 1200,
    redirectChain: [],
    xRobotsTag: null,
    metaRobots: null,
    indexability: "indexable",
    title: "صفحه نمونه",
    titleNormalized: "صفحه نمونه",
    metaDescription: "توضیح نمونه صفحه برای تست سئو",
    canonicalUrl: "https://example.ir/",
    canonicalNormalized: "https://example.ir/",
    hreflangLinks: [],
    headings: { h1: ["عنوان اصلی"], h2: ["زیرعنوان"], h3Count: 0 },
    imagesTotal: 1,
    imagesMissingAlt: 0,
    imagesSampleMissing: [],
    internalLinksOut: [],
    externalLinksCount: 0,
    inlinksCount: 1,
    wordCount: 250,
    contentHash: "hash-unique-root",
    structuredDataTypes: ["WebPage"],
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

describe("Rule Engine Evaluation & Audit Diff Tracking", () => {
  it("evaluates evidence-backed SEO rules accurately without false-positive certainty on ambiguous cases", () => {
    const engine = new RuleEngine();
    const pages: CrawledPageRecord[] = [
      makePageRecord({
        url: "https://example.ir/",
        normalizedUrl: "https://example.ir/",
        indexability: "noindex",
        metaRobots: "noindex",
        internalLinksOut: ["https://example.ir/broken"],
      }),
      makePageRecord({
        url: "https://example.ir/broken",
        normalizedUrl: "https://example.ir/broken",
        statusCode: 404,
        indexability: "non_200",
        inlinksCount: 1,
        inSitemap: false,
      }),
      makePageRecord({
        url: "https://example.ir/cart",
        normalizedUrl: "https://example.ir/cart",
        indexability: "noindex",
        metaRobots: "noindex",
        inSitemap: true,
      }),
      makePageRecord({
        url: "https://example.ir/blocked-in-sitemap",
        normalizedUrl: "https://example.ir/blocked-in-sitemap",
        blockedByRobots: true,
        robotsMatchedRule: "Disallow: /blocked-in-sitemap",
        statusCode: null,
        indexability: "blocked_by_robots",
        inSitemap: true,
      }),
      makePageRecord({
        url: "https://example.ir/p1",
        normalizedUrl: "https://example.ir/p1",
        title: "فروشگاه کتاب",
        titleNormalized: "فروشگاه کتاب",
        contentHash: "same-persian-hash",
        wordCount: 200,
        imagesTotal: 2,
        imagesMissingAlt: 1,
        imagesSampleMissing: ["/pic.jpg"],
        structuredDataErrors: 1,
      }),
      makePageRecord({
        url: "https://example.ir/p2",
        normalizedUrl: "https://example.ir/p2",
        title: "فروشگاه كتاب",
        titleNormalized: "فروشگاه کتاب",
        contentHash: "same-persian-hash",
        wordCount: 40,
        headings: { h1: [], h2: [], h3Count: 0 },
        canonicalUrl: null,
        canonicalNormalized: null,
        inlinksCount: 0,
        inSitemap: true,
      }),
    ];

    const drafts = engine.evaluate({
      siteBaseUrl: "https://example.ir",
      siteDomain: "example.ir",
      pages,
      crawlMetadata: {
        robotsFound: true,
        robotsFetchError: null,
        sitemapUrlsFound: 4,
        sitemapErrors: [],
        detectedTechHints: ["nextjs"],
      },
      detectedTechHints: ["nextjs"],
    });

    const byRule = new Map(drafts.map((d) => [`${d.ruleId}:${d.findingType}`, d]));

    expect(byRule.get("INDEX_NOINDEX_ON_PAGES:definite")?.severity).toBe("critical");
    expect(byRule.get("INDEX_NOINDEX_ON_PAGES:needs_human_review")?.severity).toBe("medium");
    expect(byRule.get("INDEX_SITEMAP_URL_BLOCKED_BY_ROBOTS:definite")?.severity).toBe("critical");
    expect(byRule.get("TECH_BROKEN_INTERNAL_LINKS:definite")?.evidence[0]?.summary).toContain("https://example.ir/");
    expect(byRule.get("CONTENT_THIN_HTML:needs_human_review")?.limitations).toBeTruthy();
    expect(byRule.has("ORPHAN_SITEMAP_PAGES:probable")).toBe(true);

    // Truncated crawl must suppress ORPHAN_SITEMAP_PAGES false positive
    const truncatedDrafts = engine.evaluate({
      siteBaseUrl: "https://example.ir",
      siteDomain: "example.ir",
      pages,
      crawlMetadata: {
        robotsFound: true,
        robotsFetchError: null,
        sitemapUrlsFound: 500,
        sitemapErrors: [],
        detectedTechHints: [],
        crawlTruncated: true,
      },
      detectedTechHints: [],
    });
    expect(
      truncatedDrafts.some((d) => d.ruleId === "ORPHAN_SITEMAP_PAGES"),
    ).toBe(false);

    for (const draft of drafts) {
      expect(draft.ruleVersion).toMatch(/^\d+\.\d+\.\d+$/);
      expect(draft.diagnosticLogic.length).toBeGreaterThan(5);
      expect(draft.evidence.length).toBeGreaterThan(0);
    }

    // Verify RuleEngine extensibility with a custom v2 rule
    const customRule: SeoRule = {
      id: "CUSTOM_V2_VIEWPORT_CHECK",
      version: "2.0.0",
      category: "technical",
      evaluate: () => [
        {
          fingerprint: buildFindingFingerprint("CUSTOM_V2_VIEWPORT_CHECK", "test"),
          ruleId: "CUSTOM_V2_VIEWPORT_CHECK",
          ruleVersion: "2.0.0",
          title: "قانون آزمایشی نسخه ۲",
          description: "بررسی سفارشی",
          diagnosticLogic: "hasViewport check",
          impactScope: "single_page",
          affectedUrls: ["https://example.ir/"],
          affectedFiles: [],
          evidence: [{ kind: "html", location: "https://example.ir/", summary: "ok" }],
          findingType: "probable",
          confidence: "high",
          severity: "low",
          seoImpact: "کم",
          remediation: "نیازی نیست",
          limitations: null,
        },
      ],
    };

    const extended = engine.withExtraRules([customRule]);
    const extendedDrafts = extended.evaluate({
      siteBaseUrl: "https://example.ir",
      siteDomain: "example.ir",
      pages,
      crawlMetadata: {
        robotsFound: true,
        robotsFetchError: null,
        sitemapUrlsFound: 4,
        sitemapErrors: [],
        detectedTechHints: [],
      },
      detectedTechHints: [],
    });
    expect(
      extendedDrafts.some((d) => d.ruleId === "CUSTOM_V2_VIEWPORT_CHECK"),
    ).toBe(true);
  });

  describe("Multi-audit Diff (new / recurring / resolved) & Re-analysis", () => {
    let server: http.Server;
    let origin: string;
    let fixBroken404 = false;
    let introduce500 = false;
    let verifyToken = "";

    let conn: DatabaseConnection;
    let authService: AuthService;
    let tenantRepo: TenantRepository;
    let verifier: DomainVerificationService;
    let crawler: SeoCrawlerService;
    let analysisService: AuditAnalysisService;

    beforeAll(async () => {
      server = http.createServer((req, res) => {
        const pathOnly = (req.url ?? "/").split("?")[0]!;
        if (pathOnly === "/.well-known/seo-engine-verify.txt") {
          res.statusCode = 200;
          res.end(verifyToken);
          return;
        }
        if (pathOnly === "/robots.txt") {
          res.statusCode = 200;
          res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
          return;
        }
        if (pathOnly === "/sitemap.xml") {
          res.statusCode = 200;
          res.end(`<?xml version="1.0" encoding="UTF-8"?>
            <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
              <url><loc>${origin}/</loc></url>
              <url><loc>${origin}/target</loc></url>
            </urlset>`);
          return;
        }
        if (pathOnly === "/") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(`<html><head>
            <title>صفحه اصلی تست روند</title>
            <meta name="description" content="توضیح یکتا صفحه اصلی" />
            <link rel="canonical" href="${origin}/" />
          </head><body>
            <h1>تیتر اصلی</h1>
            <a href="/broken-page">لینک تست</a>
            <a href="/redirect-old">ریدایرکت</a>
            ${introduce500 ? '<a href="/boom-500">خطا</a>' : ""}
          </body></html>`);
          return;
        }
        if (pathOnly === "/redirect-old") {
          res.statusCode = 301;
          res.setHeader("Location", "/target");
          res.end();
          return;
        }
        if (pathOnly === "/target") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(`<html><head>
            <title>مقصد سالم</title>
            <meta name="description" content="توضیح یکتا مقصد" />
            <link rel="canonical" href="${origin}/target" />
          </head><body><h1>مقصد</h1></body></html>`);
          return;
        }
        if (pathOnly === "/broken-page") {
          if (!fixBroken404) {
            res.statusCode = 404;
            res.end("Not Found");
            return;
          }
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(`<html><head>
            <title>صفحه اصلاح‌شده</title>
            <meta name="description" content="توضیح یکتا صفحه اصلاح‌شده" />
            <link rel="canonical" href="${origin}/broken-page" />
          </head><body><h1>اصلاح شد</h1></body></html>`);
          return;
        }
        if (pathOnly === "/boom-500") {
          res.statusCode = 500;
          res.end("Internal Server Error");
          return;
        }
        res.statusCode = 404;
        res.end("Not found");
      });

      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve());
      });
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    });

    beforeEach(async () => {
      fixBroken404 = false;
      introduce500 = false;
      conn = await createDatabaseConnection({ nodeEnv: "test" });
      await runMigrations(conn);
      authService = new AuthService(conn.db, {
        sessionSecret: TEST_SECRET,
        nodeEnv: "test",
      });
      tenantRepo = new TenantRepository(conn.db);
      verifier = new DomainVerificationService(conn.db);
      crawler = new SeoCrawlerService(conn.db);
      analysisService = new AuditAnalysisService(conn.db);
    });

    afterEach(async () => {
      await conn.close();
    });

    it("tracks new, recurring, resolved findings across consecutive audits and preserves ignored status", async () => {
      const { context } = await authService.register({
        email: "diff@example.ir",
        password: "Password1234!",
        fullName: "تست روند",
        workspaceName: "تیم روند",
      });

      const site = await tenantRepo.createSite(context.scope, {
        baseUrl: "https://diff-test.ir",
        verificationMethod: "http_file",
      });

      verifyToken = site.verificationToken;
      const testFetchOptions = {
        validateInitialUrl: (raw: string) => {
          const u = new URL(raw);
          if (u.hostname === "diff-test.ir") {
            return new URL(`${origin}${u.pathname}${u.search}`);
          }
          return u;
        },
        isBlockedIp: (ip: string) =>
          ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
        dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
      };

      await verifier.verifySiteOwnership(context.scope, site.id, {
        fetchOptions: testFetchOptions,
      });

      await conn.executeRawSql(`UPDATE sites SET base_url = $1 WHERE id = $2`, [
        origin,
        site.id,
      ]);

      const crawlFetchOpts = {
        validateInitialUrl: (raw: string) => new URL(raw),
        isBlockedIp: (ip: string) =>
          ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
      };

      // Audit #1: has 404 broken link + single-hop redirect
      const audit1 = await crawler.crawlSite(context.scope, site.id, {
        politenessDelayMs: 0,
        fetchOptions: crawlFetchOpts,
      });

      const audit1Findings = await tenantRepo.listFindingsForAudit(
        context.scope,
        audit1.auditId,
      );
      expect(audit1Findings.length).toBeGreaterThan(0);
      expect(audit1Findings.every((f) => f.detectedState === "new")).toBe(true);
      expect(
        audit1Findings.some((f) => f.ruleId === "TECH_BROKEN_INTERNAL_LINKS"),
      ).toBe(true);

      // Simulate user ignoring TECH_INTERNAL_REDIRECT_LINKS in Audit #1
      await conn.db
        .update(findings)
        .set({
          status: "ignored",
          statusReason: "در حال مهاجرت مسیر قدیمی",
          statusUpdatedAt: new Date(),
        })
        .where(
          and(
            eq(findings.auditId, audit1.auditId),
            eq(findings.ruleId, "TECH_INTERNAL_REDIRECT_LINKS"),
          ),
        );

      // Fix 404 and introduce 500 for Audit #2
      fixBroken404 = true;
      introduce500 = true;

      const audit2 = await crawler.crawlSite(context.scope, site.id, {
        politenessDelayMs: 0,
        fetchOptions: crawlFetchOpts,
      });

      const audit2Findings = await tenantRepo.listFindingsForAudit(
        context.scope,
        audit2.auditId,
      );

      const resolved404 = audit2Findings.find(
        (f) => f.ruleId === "TECH_BROKEN_INTERNAL_LINKS",
      );
      expect(resolved404?.detectedState).toBe("resolved");

      const new500 = audit2Findings.find((f) => f.ruleId === "TECH_5XX_ERRORS");
      expect(new500?.detectedState).toBe("new");
      expect(new500?.severity).toBe("critical");

      const recurringRedirect = audit2Findings.find(
        (f) => f.ruleId === "TECH_INTERNAL_REDIRECT_LINKS",
      );
      expect(recurringRedirect?.detectedState).toBe("recurring");
      expect(recurringRedirect?.status).toBe("ignored");
      expect(recurringRedirect?.statusReason).toBe("در حال مهاجرت مسیر قدیمی");

      expect(audit2.summaryCounts.resolvedCount).toBeGreaterThanOrEqual(1);
      expect(audit2.summaryCounts.newCount).toBeGreaterThanOrEqual(1);
      expect(audit2.summaryCounts.recurringCount).toBeGreaterThanOrEqual(1);

      // Verify reproducible re-analysis on stored crawl data without re-crawling
      const reanalyzed = await analysisService.evaluateAndPersistAudit(
        context.scope,
        audit2.auditId,
      );
      expect(reanalyzed.findings.length).toBe(audit2Findings.length);
    });
  });
});
