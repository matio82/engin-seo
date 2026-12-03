import http from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AuthService,
  CompetitorBenchmarkService,
  createDatabaseConnection,
  DomainVerificationService,
  isBlockedIpAddress,
  runMigrations,
  securityAuditLogs,
  SeoCrawlerService,
  TenantRepository,
  type DatabaseConnection,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("Stage 17: Competitor Intelligence & SERP Gap Benchmarking", () => {
  let ownServer: http.Server;
  let compServer: http.Server;
  let ownOrigin: string;
  let compOrigin: string;
  let verifyToken = "";

  let conn: DatabaseConnection;
  let authService: AuthService;
  let tenantRepo: TenantRepository;
  let verifier: DomainVerificationService;
  let crawler: SeoCrawlerService;
  let competitorService: CompetitorBenchmarkService;

  beforeAll(async () => {
    ownServer = http.createServer((req, res) => {
      const p = (req.url ?? "/").split("?")[0];
      if (p === "/.well-known/seo-engine-verify.txt") {
        res.statusCode = 200;
        res.end(verifyToken);
        return;
      }
      if (p === "/robots.txt") {
        res.statusCode = 200;
        res.end("User-agent: *\nAllow: /\n");
        return;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        `<!doctype html><html lang="fa" dir="rtl"><head><title>فروشگاه ما</title></head><body><h1>صفحه اصلی</h1><p>${"توضیح کوتاه محصول ".repeat(15)}</p></body></html>`,
      );
    });

    compServer = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html lang="fa" dir="rtl"><head>
        <title>رقیب برتر در گوگل</title>
        <meta name="description" content="توضیحات کامل رقیب برای جذب بیشترین نرخ کلیک از گوگل." />
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@graph": [
              { "@type": "Organization", "name": "رقیب پلاس", "url": "${compOrigin}" },
              { "@type": "Product", "name": "کفش کوهنوردی", "image": "${compOrigin}/img.jpg", "offers": { "@type": "Offer", "price": "2200000" } },
              { "@type": "FAQPage", "mainEntity": [{ "@type": "Question", "name": "سوال؟", "acceptedAnswer": { "@type": "Answer", "text": "پاسخ" } }] }
            ]
          }
        </script>
      </head><body>
        <h1>رقیب برتر</h1>
        <h2>مشخصات فنی</h2><h2>مقایسه کیفیت</h2><h2>راهنمای سایز</h2><h2>پرسش متداول</h2>
        <p>${"محتوای تحلیلی جامع رقیب با جزییات تخصصی فنی و کاربردی برای کاربران ".repeat(35)}</p>
        ${Array.from({ length: 8 }, (_, i) => `<a href="/cat-${i}">دسته ${i}</a>`).join("")}
      </body></html>`);
    });

    await Promise.all([
      new Promise<void>((resolve) => ownServer.listen(0, "127.0.0.1", () => resolve())),
      new Promise<void>((resolve) => compServer.listen(0, "127.0.0.1", () => resolve())),
    ]);

    ownOrigin = `http://127.0.0.1:${(ownServer.address() as AddressInfo).port}`;
    compOrigin = `http://127.0.0.1:${(compServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await Promise.all([
      new Promise<void>((resolve, reject) =>
        ownServer.close((e) => (e ? reject(e) : resolve())),
      ),
      new Promise<void>((resolve, reject) =>
        compServer.close((e) => (e ? reject(e) : resolve())),
      ),
    ]);
  });

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
    authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    tenantRepo = new TenantRepository(conn.db);
    verifier = new DomainVerificationService(conn.db);
    crawler = new SeoCrawlerService(conn.db);
    competitorService = new CompetitorBenchmarkService(conn.db);
  });

  afterEach(async () => {
    await conn.close();
  });

  it("blocks unverified sites & SSRF targets, compares crawled site against competitor HTML/Schema/headings, and isolates tenants", async () => {
    const ownerA = await authService.register({
      email: "comp-a@example.ir",
      password: "Password1234!",
      fullName: "تحلیلگر رقیب",
      workspaceName: "تیم رقیب ۱",
    });
    const ownerB = await authService.register({
      email: "comp-b@example.ir",
      password: "Password1234!",
      fullName: "کاربر دیگر",
      workspaceName: "تیم رقیب ۲",
    });

    const site = await tenantRepo.createSite(ownerA.context.scope, {
      baseUrl: "https://own-site-comp.ir",
      verificationMethod: "http_file",
    });

    // Unverified site must be refused
    await expect(
      competitorService.benchmarkCompetitor(ownerA.context.scope, site.id, {
        competitorUrl: `${compOrigin}/shop`,
      }),
    ).rejects.toMatchObject({ code: "SITE_NOT_VERIFIED", statusCode: 403 });

    // Verify ownership against ownServer
    verifyToken = site.verificationToken;
    await verifier.verifySiteOwnership(ownerA.context.scope, site.id, {
      fetchOptions: {
        validateInitialUrl: (raw) => {
          const u = new URL(raw);
          return u.hostname === "own-site-comp.ir"
            ? new URL(`${ownOrigin}${u.pathname}`)
            : u;
        },
        isBlockedIp: (ip) =>
          ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
        dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
      },
    });

    await conn.executeRawSql(`UPDATE sites SET base_url = $1 WHERE id = $2`, [
      ownOrigin,
      site.id,
    ]);

    const localFetchOpts = {
      validateInitialUrl: (raw: string) => new URL(raw),
      isBlockedIp: (ip: string) =>
        ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
    };

    // Crawl own homepage first so full baseline comparison works
    await crawler.crawlSite(ownerA.context.scope, site.id, {
      politenessDelayMs: 0,
      fetchOptions: localFetchOpts,
    });

    // SSRF default validator rejects private loopback URLs
    await expect(
      competitorService.benchmarkCompetitor(ownerA.context.scope, site.id, {
        competitorUrl: "http://127.0.0.1/secret",
      }),
    ).rejects.toMatchObject({ code: "COMPETITOR_VALIDATION", statusCode: 400 });

    // Run real HTTP benchmark against compServer using a distinct hostname mapped cleanly via validateInitialUrl
    const benchmark = await competitorService.benchmarkCompetitor(
      ownerA.context.scope,
      site.id,
      {
        competitorUrl: "https://rival-store.example/shoe-guide",
        fetchOptions: {
          validateInitialUrl: () => new URL(`${compOrigin}/shoe-guide`),
          isBlockedIp: (ip) =>
            ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
        },
      },
    );

    expect(benchmark.structuredDataTypes).toEqual(
      expect.arrayContaining(["Organization", "Product", "FAQPage"]),
    );
    expect(benchmark.comparisonSummary.missingSchemaTypes).toEqual(
      expect.arrayContaining(["Product", "FAQPage"]),
    );
    expect(
      benchmark.comparisonSummary.gaps.some((g) => g.dimension === "schema"),
    ).toBe(true);
    expect(
      benchmark.comparisonSummary.gaps.some((g) => g.dimension === "content"),
    ).toBe(true);
    expect(
      benchmark.comparisonSummary.gaps.some((g) => g.dimension === "meta"),
    ).toBe(true);
    expect(benchmark.comparisonSummary.overallParityScore).toBeLessThan(80);

    // Tenant isolation & viewer role enforcement
    await expect(
      competitorService.listBenchmarks(ownerB.context.scope, site.id),
    ).rejects.toMatchObject({ statusCode: 404 });

    const viewerScope = { ...ownerA.context.scope, role: "viewer" as const };
    await expect(
      competitorService.deleteBenchmark(viewerScope, site.id, benchmark.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    const listed = await competitorService.listBenchmarks(
      ownerA.context.scope,
      site.id,
    );
    expect(listed).toHaveLength(1);

    await competitorService.deleteBenchmark(
      ownerA.context.scope,
      site.id,
      benchmark.id,
    );
    expect(
      await competitorService.listBenchmarks(ownerA.context.scope, site.id),
    ).toHaveLength(0);

    const logs = await conn.db
      .select()
      .from(securityAuditLogs)
      .where(eq(securityAuditLogs.workspaceId, ownerA.context.workspace.id));
    expect(logs.some((l) => l.eventType === "competitor.analyzed")).toBe(true);
  });
});
