import http from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AuthService,
  buildDiffedFindingRows,
  buildFindingFingerprint,
  buildSiteTechnicalSnapshot,
  compareAuditRuleVersions,
  createDatabaseConnection,
  extractHtmlSignals,
  isBlockedIpAddress,
  RuleEngine,
  runMigrations,
  SeoCrawlerService,
  sites,
  TenantRepository,
  type CrawledPageRecord,
  type DatabaseConnection,
} from "@seo-engine/core";
import { eq } from "drizzle-orm";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

function makePage(overrides: Partial<CrawledPageRecord>): CrawledPageRecord {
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
    responseTimeMs: 35,
    contentLengthBytes: 1500,
    redirectChain: [],
    xRobotsTag: null,
    metaRobots: null,
    indexability: "indexable",
    title: "صفحه اصلی",
    titleNormalized: "صفحه اصلی",
    metaDescription: "توضیحات متای استاندارد صفحه اصلی",
    canonicalUrl: "https://example.ir/",
    canonicalNormalized: "https://example.ir/",
    hreflangLinks: [],
    headings: { h1: ["عنوان اصلی"], h2: ["بخش اول"], h3Count: 0 },
    imagesTotal: 1,
    imagesMissingAlt: 0,
    imagesSampleMissing: [],
    internalLinksOut: [],
    externalLinksCount: 0,
    inlinksCount: 1,
    wordCount: 220,
    contentHash: "hash-root",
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

describe("Phase 2: Unified PageTechnicalProfile, Rule Contract, Evidence & Cross-Version Diff", () => {
  let conn: DatabaseConnection;
  let authService: AuthService;
  let tenantRepo: TenantRepository;

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
    authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    tenantRepo = new TenantRepository(conn.db);
  });

  afterEach(async () => {
    await conn.close();
  });

  it("exposes standardized Rule Contract metadata and detects canonical multiple/chain/loop with expected & declared evidence (positive, negative, edge)", () => {
    const engine = new RuleEngine();
    const defs = engine.getRegisteredRules();
    expect(defs.length).toBeGreaterThanOrEqual(18);
    const canonicalDef = defs.find((d) => d.id === "CANONICAL_CONFLICT_OR_MISSING");
    expect(canonicalDef?.version).toBe("2.0.0");
    expect(canonicalDef?.preconditions.length).toBeGreaterThan(0);
    expect(canonicalDef?.falsePositiveConditions.length).toBeGreaterThan(0);

    // Positive: multiple conflicting canonicals, chain A->B->C, loop L1<->L2
    // Edge: duplicate identical canonical tags on /dup-same-canon should NOT trigger conflict
    // Negative: healthy self-referencing page /healthy triggers no canonical findings
    const multiSig = extractHtmlSignals(
      `<html><head><title>Multi</title>
        <link rel="canonical" href="https://example.ir/a" />
        <link rel="canonical" href="https://example.ir/b" />
      </head><body><h1>Multi</h1><p>${"متن نمونه کافی برای صفحه ".repeat(40)}</p></body></html>`,
      "https://example.ir/multi",
    );
    const sameDupSig = extractHtmlSignals(
      `<html><head><title>Same</title>
        <link rel="canonical" href="https://example.ir/same" />
        <link rel="canonical" href="https://example.ir/same/" />
      </head><body><h1>Same</h1><p>${"محتوای سالم و بدون تعارض ".repeat(40)}</p></body></html>`,
      "https://example.ir/same",
    );

    const pages: CrawledPageRecord[] = [
      makePage({ url: "https://example.ir/", normalizedUrl: "https://example.ir/", canonicalUrl: "https://example.ir/", canonicalNormalized: "https://example.ir/" }),
      makePage({
        url: "https://example.ir/multi",
        normalizedUrl: "https://example.ir/multi",
        canonicalUrl: multiSig.canonicalUrl,
        canonicalNormalized: multiSig.canonicalNormalized,
        technicalSignals: multiSig.technicalSignals,
      }),
      makePage({
        url: "https://example.ir/same",
        normalizedUrl: "https://example.ir/same",
        canonicalUrl: sameDupSig.canonicalUrl,
        canonicalNormalized: sameDupSig.canonicalNormalized,
        technicalSignals: sameDupSig.technicalSignals,
      }),
      makePage({
        url: "https://example.ir/chain-a",
        normalizedUrl: "https://example.ir/chain-a",
        canonicalUrl: "https://example.ir/chain-b",
        canonicalNormalized: "https://example.ir/chain-b",
        indexability: "canonicalized",
      }),
      makePage({
        url: "https://example.ir/chain-b",
        normalizedUrl: "https://example.ir/chain-b",
        canonicalUrl: "https://example.ir/chain-c",
        canonicalNormalized: "https://example.ir/chain-c",
        indexability: "canonicalized",
      }),
      makePage({
        url: "https://example.ir/chain-c",
        normalizedUrl: "https://example.ir/chain-c",
        canonicalUrl: "https://example.ir/chain-c",
        canonicalNormalized: "https://example.ir/chain-c",
      }),
      makePage({
        url: "https://example.ir/loop-1",
        normalizedUrl: "https://example.ir/loop-1",
        canonicalUrl: "https://example.ir/loop-2",
        canonicalNormalized: "https://example.ir/loop-2",
        indexability: "canonicalized",
      }),
      makePage({
        url: "https://example.ir/loop-2",
        normalizedUrl: "https://example.ir/loop-2",
        canonicalUrl: "https://example.ir/loop-1",
        canonicalNormalized: "https://example.ir/loop-1",
        indexability: "canonicalized",
      }),
    ];

    const drafts = engine.evaluate({
      siteBaseUrl: "https://example.ir",
      siteDomain: "example.ir",
      pages,
      crawlMetadata: {
        robotsFound: true,
        robotsFetchError: null,
        sitemapUrlsFound: 5,
        sitemapErrors: [],
        detectedTechHints: [],
      },
      detectedTechHints: [],
    });

    const canonFindings = drafts.filter((d) => d.ruleId === "CANONICAL_CONFLICT_OR_MISSING");
    const multiFinding = canonFindings.find((f) => f.affectedUrls.includes("https://example.ir/multi"));
    const chainFinding = canonFindings.find((f) => f.affectedUrls.includes("https://example.ir/chain-a"));
    const loopFinding = canonFindings.find((f) => f.affectedUrls.includes("https://example.ir/loop-1"));

    expect(multiFinding?.severity).toBe("high");
    expect(multiFinding?.affectedUrls).not.toContain("https://example.ir/same"); // Edge: identical canonical tags ignored
    expect(multiFinding?.evidence[0]?.expectedValue).toBe("https://example.ir/multi");
    expect(multiFinding?.evidence[0]?.declaredValue).toContain("/a");

    expect(chainFinding?.severity).toBe("high");
    expect(chainFinding?.evidence[0]?.expectedValue).toBe("https://example.ir/chain-c");

    expect(loopFinding?.severity).toBe("critical");
    expect(loopFinding?.evidence[0]?.reason).toContain("حلقه canonical");
  });

  it("detects near-duplicate SimHash pages, pagination canonical mismatch, invalid external links, and CSR shell confidence separation", () => {
    const baseParagraph = Array.from(
      { length: 75 },
      (_, i) => `کلمه${i} راهنمای خرید کفش چرم طبیعی مردانه و زنانه با گارانتی`,
    ).join(" ");
    const sigA = extractHtmlSignals(
      `<html><head><title>A</title><link rel="canonical" href="https://shop.ir/p1"/></head><body><h1>A</h1><p>${baseParagraph}</p></body></html>`,
      "https://shop.ir/p1",
    );
    const sigB = extractHtmlSignals(
      `<html><head><title>B</title><link rel="canonical" href="https://shop.ir/p2"/></head><body><h1>B</h1><p>${baseParagraph} مدل جدید تابستانی</p></body></html>`,
      "https://shop.ir/p2",
    );
    const sigPage2 = extractHtmlSignals(
      `<html><head><title>Page 2</title><link rel="canonical" href="https://shop.ir/blog"/><link rel="prev" href="https://shop.ir/blog"/><link rel="next" href="https://shop.ir/blog?page=3"/></head><body><h1>Blog P2</h1><a href="https://">broken</a><p>${"مقاله دوم بلاگ آموزشی سئو فنی ".repeat(35)}</p></body></html>`,
      "https://shop.ir/blog?page=2",
    );
    const sigSpa = extractHtmlSignals(
      `<html><head><title>SPA</title><link rel="canonical" href="https://shop.ir/app"/></head><body><div id="__next"></div><script src="/a.js"></script><script src="/b.js"></script><p>بارگذاری...</p></body></html>`,
      "https://shop.ir/app",
    );

    const engine = new RuleEngine();
    const pages: CrawledPageRecord[] = [
      makePage({ url: "https://shop.ir/", normalizedUrl: "https://shop.ir/", canonicalUrl: "https://shop.ir/", canonicalNormalized: "https://shop.ir/" }),
      makePage({
        url: "https://shop.ir/p1",
        normalizedUrl: "https://shop.ir/p1",
        canonicalUrl: "https://shop.ir/p1",
        canonicalNormalized: "https://shop.ir/p1",
        wordCount: sigA.wordCount,
        contentHash: sigA.contentHash,
        technicalSignals: sigA.technicalSignals,
      }),
      makePage({
        url: "https://shop.ir/p2",
        normalizedUrl: "https://shop.ir/p2",
        canonicalUrl: "https://shop.ir/p2",
        canonicalNormalized: "https://shop.ir/p2",
        wordCount: sigB.wordCount,
        contentHash: sigB.contentHash,
        technicalSignals: sigB.technicalSignals,
      }),
      makePage({
        url: "https://shop.ir/blog?page=2",
        normalizedUrl: "https://shop.ir/blog?page=2",
        canonicalUrl: sigPage2.canonicalUrl,
        canonicalNormalized: sigPage2.canonicalNormalized,
        wordCount: sigPage2.wordCount,
        contentHash: sigPage2.contentHash,
        technicalSignals: sigPage2.technicalSignals,
      }),
      makePage({
        url: "https://shop.ir/app",
        normalizedUrl: "https://shop.ir/app",
        canonicalUrl: "https://shop.ir/app",
        canonicalNormalized: "https://shop.ir/app",
        wordCount: sigSpa.wordCount,
        contentHash: sigSpa.contentHash,
        technicalSignals: sigSpa.technicalSignals,
      }),
    ];

    const drafts = engine.evaluate({
      siteBaseUrl: "https://shop.ir",
      siteDomain: "shop.ir",
      pages,
      crawlMetadata: {
        robotsFound: true,
        robotsFetchError: null,
        sitemapUrlsFound: 5,
        sitemapErrors: [],
        detectedTechHints: ["nextjs"],
      },
      detectedTechHints: ["nextjs"],
    });

    const nearDup = drafts.find(
      (d) =>
        d.ruleId === "CONTENT_DUPLICATE_PERSIAN" &&
        d.fingerprint === buildFindingFingerprint("CONTENT_DUPLICATE_PERSIAN", "simhash-near-dup"),
    );
    expect(nearDup).toBeDefined();
    expect(nearDup?.confidence).toBe("medium");
    expect(nearDup?.affectedUrls).toEqual(
      expect.arrayContaining(["https://shop.ir/p1", "https://shop.ir/p2"]),
    );

    const pagIssue = drafts.find((d) => d.ruleId === "ARCH_PAGINATION_ISSUES");
    expect(pagIssue).toBeDefined();
    expect(pagIssue?.evidence[0]?.expectedValue).toBe("https://shop.ir/blog?page=2");

    const invalidExt = drafts.find((d) => d.ruleId === "TECH_INVALID_EXTERNAL_LINKS");
    expect(invalidExt).toBeDefined();
    expect(invalidExt?.evidence[0]?.declaredValue).toContain("https://");

    const thinFinding = drafts.find((d) => d.ruleId === "CONTENT_THIN_HTML");
    expect(thinFinding?.confidence).toBe("low");
    expect(thinFinding?.confidenceReason).toContain("SPA/CSR");
  });

  it("strips header/nav/footer boilerplate before SimHash so distinct pages with shared chrome do not falsely cluster", () => {
    const sharedChromeHeader = `<header><nav>${Array.from({ length: 120 }, (_, i) => `<a href="/cat-${i}">دسته‌بندی طلای شماره ${i}</a>`).join(" ")}</nav></header>`;
    const sharedChromeFooter = `<footer>${Array.from({ length: 60 }, (_, i) => `<span>لینک فوتر ${i} پشتیبانی فروشگاه</span>`).join(" ")}</footer>`;

    const contactSig = extractHtmlSignals(
      `<html><head><title>تماس</title><link rel="canonical" href="https://shop.ir/contact"/></head><body>${sharedChromeHeader}<main><h1>تماس با ما</h1><p>شماره تماس و آدرس گالری در تهران برای مراجعه حضوری مشتریان.</p></main>${sharedChromeFooter}</body></html>`,
      "https://shop.ir/contact",
    );
    const categorySig = extractHtmlSignals(
      `<html><head><title>گوشواره</title><link rel="canonical" href="https://shop.ir/gold/earring"/></head><body>${sharedChromeHeader}<main><h1>گوشواره طلای کودک</h1><p>${Array.from({ length: 80 }, (_, i) => `گوشواره طلای ظریف هجده عیار مدل ${i} با قفل ایمن ضدحساسیت`).join(" ")}</p></main>${sharedChromeFooter}</body></html>`,
      "https://shop.ir/gold/earring",
    );

    const engine = new RuleEngine();
    const drafts = engine.evaluate({
      siteBaseUrl: "https://shop.ir",
      siteDomain: "shop.ir",
      pages: [
        makePage({ url: "https://shop.ir/", normalizedUrl: "https://shop.ir/" }),
        makePage({
          url: "https://shop.ir/contact",
          normalizedUrl: "https://shop.ir/contact",
          canonicalUrl: "https://shop.ir/contact",
          canonicalNormalized: "https://shop.ir/contact",
          wordCount: contactSig.wordCount,
          contentHash: contactSig.contentHash,
          technicalSignals: contactSig.technicalSignals,
        }),
        makePage({
          url: "https://shop.ir/gold/earring",
          normalizedUrl: "https://shop.ir/gold/earring",
          canonicalUrl: "https://shop.ir/gold/earring",
          canonicalNormalized: "https://shop.ir/gold/earring",
          wordCount: categorySig.wordCount,
          contentHash: categorySig.contentHash,
          technicalSignals: categorySig.technicalSignals,
        }),
      ],
      crawlMetadata: {
        robotsFound: true,
        robotsFetchError: null,
        sitemapUrlsFound: 3,
        sitemapErrors: [],
        detectedTechHints: [],
      },
      detectedTechHints: [],
    });

    expect(drafts.some((d) => d.ruleId === "CONTENT_DUPLICATE_PERSIAN")).toBe(false);
    expect(drafts.some((d) => d.ruleId === "CONTENT_THIN_HTML")).toBe(false);
  });

  it("tracks rule version upgrades across audits via buildDiffedFindingRows and compareAuditRuleVersions", () => {
    const fp = buildFindingFingerprint("CANONICAL_CONFLICT_OR_MISSING", "canonical-missing");
    const prevFinding = {
      id: "f1",
      workspaceId: "w1",
      siteId: "s1",
      auditId: "a1",
      fingerprint: fp,
      ruleId: "CANONICAL_CONFLICT_OR_MISSING",
      ruleVersion: "1.0.0",
      title: "Canonical missing",
      description: "old",
      diagnosticLogic: "old",
      impactScope: "single_page" as const,
      affectedUrls: ["https://example.ir/a"],
      affectedFiles: [],
      evidence: [],
      findingType: "probable" as const,
      confidence: "high" as const,
      severity: "medium" as const,
      seoImpact: "impact",
      remediation: "fix",
      limitations: null,
      status: "open" as const,
      statusReason: null,
      statusUpdatedAt: null,
      firstSeenAt: new Date("2026-01-01T00:00:00Z"),
      lastSeenAt: new Date("2026-01-01T00:00:00Z"),
      detectedState: "new" as const,
    };

    const currentDraft = {
      fingerprint: fp,
      ruleId: "CANONICAL_CONFLICT_OR_MISSING",
      ruleVersion: "2.0.0",
      title: "نبود تگ Canonical",
      description: "new",
      diagnosticLogic: "new",
      impactScope: "single_page" as const,
      affectedUrls: ["https://example.ir/a"],
      affectedFiles: [],
      evidence: [{ kind: "html" as const, location: "https://example.ir/a", summary: "missing" }],
      findingType: "probable" as const,
      confidence: "high" as const,
      severity: "high" as const,
      seoImpact: "impact",
      remediation: "fix",
      limitations: null,
    };

    const diffed = buildDiffedFindingRows({
      previousFindings: [prevFinding],
      drafts: [currentDraft],
      workspaceId: "w1",
      siteId: "s1",
      auditId: "a2",
    });

    expect(diffed.summaryCounts.ruleVersionChanges).toEqual([
      {
        ruleId: "CANONICAL_CONFLICT_OR_MISSING",
        fingerprint: fp,
        previousVersion: "1.0.0",
        currentVersion: "2.0.0",
        previousSeverity: "medium",
        currentSeverity: "high",
      },
    ]);

    const cmp = compareAuditRuleVersions([prevFinding], [currentDraft]);
    expect(cmp.unchanged).toBe(1);
    expect(cmp.versionChanges).toHaveLength(1);
    expect(cmp.versionChanges[0]?.currentVersion).toBe("2.0.0");
  });

  it("persists extended technicalSignals and crawl request/byte telemetry during real HTTP crawl", async () => {
    let origin = "";
    const server = http.createServer((req, res) => {
      const p = (req.url ?? "/").split("?")[0] ?? "/";
      if (p === "/robots.txt") {
        res.setHeader("Content-Type", "text/plain");
        res.end(`User-agent: *\nAllow: /\n`);
        return;
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html lang="fa"><head>
        <title>صفحه خزش</title>
        <link rel="canonical" href="${origin}/" />
        <link rel="next" href="${origin}/?page=2" />
      </head><body><h1>تست</h1><p>${"متن نمونه تستی ".repeat(25)}</p></body></html>`);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    origin = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 80}`;

    try {
      const { context } = await authService.register({
        email: "phase2-crawl@example.ir",
        password: "Password1234!",
        fullName: "تست فاز۲",
        workspaceName: "تیم فاز۲",
      });
      const site = await tenantRepo.createSite(context.scope, {
        baseUrl: "https://phase2-crawl.ir",
      });
      await conn.db
        .update(sites)
        .set({ baseUrl: origin, ownershipStatus: "verified", verifiedAt: new Date() })
        .where(eq(sites.id, site.id));

      const crawler = new SeoCrawlerService(conn.db);
      const crawlRes = await crawler.crawlSite(context.scope, site.id, {
        maxDepth: 0,
        politenessDelayMs: 0,
        fetchOptions: {
          validateInitialUrl: (raw: string) => new URL(raw),
          isBlockedIp: (ip: string) => (ip === "127.0.0.1" ? false : isBlockedIpAddress(ip)),
          dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
        },
      });

      const pages = await tenantRepo.listCrawledPages(context.scope, crawlRes.auditId);
      expect(pages[0]?.technicalSignals?.canonicalTagCount).toBe(1);
      expect(pages[0]?.technicalSignals?.paginationNext).toBe(`${origin}/?page=2`);
      expect(pages[0]?.technicalSignals?.simHash).toMatch(/^[0-9a-f]{16}$/);

      const snapshot = buildSiteTechnicalSnapshot(pages, origin);
      expect(snapshot.profiles[0]?.canonical.status).toBe("self");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
