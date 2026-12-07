import http from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AuthService,
  createDatabaseConnection,
  DomainVerificationService,
  isBlockedIpAddress,
  JobQueueService,
  notifications,
  runMigrations,
  SeoCrawlerService,
  TenantRepository,
  type DatabaseConnection,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("Domain Verification and End-to-End SEO Crawler", () => {
  let server: http.Server;
  let origin: string;
  let verifyTokenForHttpServer = "";

  let conn: DatabaseConnection;
  let authService: AuthService;
  let tenantRepo: TenantRepository;
  let verifier: DomainVerificationService;
  let crawler: SeoCrawlerService;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]!);

      if (urlPath === "/.well-known/seo-engine-verify.txt") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/plain");
        res.end(verifyTokenForHttpServer);
        return;
      }

      if (urlPath === "/robots.txt") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/plain");
        res.end(
          `User-agent: *\nDisallow: /blocked\nSitemap: ${origin}/sitemap.xml\n`,
        );
        return;
      }

      if (urlPath === "/sitemap.xml") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/xml");
        res.end(`<?xml version="1.0" encoding="UTF-8"?>
          <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
            <url><loc>${origin}/</loc></url>
            <url><loc>${origin}/${encodeURIComponent("محصولات")}/${encodeURIComponent("کفش-چرم")}</loc></url>
            <url><loc>${origin}/blocked</loc></url>
          </urlset>`);
        return;
      }

      if (urlPath === "/") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(`<!doctype html><html lang="fa" dir="rtl"><head>
          <title>صفحه اصلی فروشگاه</title>
          <meta name="description" content="توضیحات اصلی" />
          <link rel="canonical" href="${origin}/" />
        </head><body>
          <h1>فروشگاه تست</h1>
          <a href="/redirect-old">مسیر قدیمی</a>
          <a href="/broken-404">لینک خراب</a>
          <a href="/noindex-page">صفحه بدون ایندکس</a>
          <script src="/_next/static/chunk.js"></script>
        </body></html>`);
        return;
      }

      if (urlPath === "/محصولات/کفش-چرم") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(`<!doctype html><html lang="fa"><head>
          <title>کفش چرم طبیعی</title>
          <link rel="canonical" href="${origin}/${encodeURIComponent("محصولات")}/${encodeURIComponent("کفش-چرم")}" />
        </head><body><h1>کفش چرم</h1><p>متن محصول فارسی برای تست خزش کامل</p></body></html>`);
        return;
      }

      if (urlPath === "/redirect-old") {
        res.statusCode = 301;
        res.setHeader("Location", "/target");
        res.end();
        return;
      }

      if (urlPath === "/target") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(`<html><head><title>مقصد ریدایرکت</title></head><body><h1>مقصد</h1></body></html>`);
        return;
      }

      if (urlPath === "/noindex-page") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("X-Robots-Tag", "noindex");
        res.end(`<html><head><title>بدون ایندکس</title></head><body><p>خصوصی</p></body></html>`);
        return;
      }

      res.statusCode = 404;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end("<html><head><title>یافت نشد</title></head><body>404</body></html>");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    origin = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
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
  });

  afterEach(async () => {
    await conn.close();
  });

  it("verifies ownership via DNS TXT and blocks crawl until verified", async () => {
    const { context } = await authService.register({
      email: "dns-verify@example.ir",
      password: "Password1234!",
      fullName: "تست DNS",
      workspaceName: "تیم DNS",
    });

    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://shop-dns.ir",
      verificationMethod: "dns_txt",
    });

    // Crawl refused prior to ownership verification
    await expect(
      crawler.crawlSite(context.scope, site.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    // Failed DNS check updates status to failed
    const failRes = await verifier.verifySiteOwnership(context.scope, site.id, {
      resolveTxt: async () => [["wrong-token"]],
    });
    expect(failRes.verified).toBe(false);
    expect(failRes.site.ownershipStatus).toBe("failed");

    // Matching TXT record verifies domain
    const okRes = await verifier.verifySiteOwnership(context.scope, site.id, {
      resolveTxt: async (host) =>
        host === `_seo-engine-verify.shop-dns.ir`
          ? [[site.verificationToken]]
          : [],
    });
    expect(okRes.verified).toBe(true);
    expect(okRes.site.ownershipStatus).toBe("verified");
  });

  it("verifies via HTTP file and crawls real local test server respecting robots, sitemaps, Persian URLs, redirects, and 404s", async () => {
    const { context } = await authService.register({
      email: "crawler@example.ir",
      password: "Password1234!",
      fullName: "تست خزنده",
      workspaceName: "تیم خزنده",
    });

    // Bypass initial URL check strictly for local test server port while preserving non-loopback SSRF blocks
    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://local-test-site.ir",
      verificationMethod: "http_file",
    });

    // Point baseUrl to local test server for test fetch
    const testFetchOptions = {
      validateInitialUrl: (raw: string) => {
        const u = new URL(raw);
        if (u.hostname === "local-test-site.ir") {
          return new URL(`${origin}${u.pathname}${u.search}`);
        }
        return u;
      },
      isBlockedIp: (ip: string) =>
        ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
      dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
    };

    verifyTokenForHttpServer = site.verificationToken;
    const verifyRes = await verifier.verifySiteOwnership(
      context.scope,
      site.id,
      { fetchOptions: testFetchOptions },
    );
    expect(verifyRes.verified).toBe(true);

    // Override site baseUrl in DB to local test server origin for end-to-end crawl
    await conn.executeRawSql(`UPDATE sites SET base_url = $1 WHERE id = $2`, [
      origin,
      site.id,
    ]);

    const result = await crawler.crawlSite(context.scope, site.id, {
      politenessDelayMs: 0,
      fetchOptions: {
        validateInitialUrl: (raw: string) => new URL(raw),
        isBlockedIp: (ip: string) =>
          ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
      },
    });

    expect(result.robotsFound).toBe(true);
    expect(result.sitemapUrlsFound).toBe(3);
    expect(result.detectedTechHints).toContain("nextjs");
    expect(result.pagesCrawled).toBeGreaterThanOrEqual(6);

    const pages = await tenantRepo.listCrawledPages(
      context.scope,
      result.auditId,
    );

    const blockedPage = pages.find((p) => p.url.endsWith("/blocked"));
    expect(blockedPage?.indexability).toBe("blocked_by_robots");
    expect(blockedPage?.statusCode).toBeNull();

    const noindexPage = pages.find((p) => p.url.endsWith("/noindex-page"));
    expect(noindexPage?.indexability).toBe("noindex");
    expect(noindexPage?.inlinksCount).toBe(1);

    const brokenPage = pages.find((p) => p.url.endsWith("/broken-404"));
    expect(brokenPage?.statusCode).toBe(404);
    expect(brokenPage?.indexability).toBe("non_200");

    const redirectPage = pages.find((p) =>
      p.requestedUrl.endsWith("/redirect-old"),
    );
    expect(redirectPage?.statusCode).toBe(200);
    expect(redirectPage?.redirectChain).toHaveLength(1);
    expect(redirectPage?.url.endsWith("/target")).toBe(true);

    const persianPage = pages.find((p) =>
      p.titleNormalized?.includes("کفش چرم"),
    );
    expect(persianPage?.inSitemap).toBe(true);

    const notifs = await conn.db
      .select()
      .from(notifications)
      .where(eq(notifications.workspaceId, context.workspace.id));
    expect(notifs.some((n) => n.type === "audit_completed")).toBe(true);

    // Ensure duplicate crawl job queue API works cleanly too
    const queue = new JobQueueService(conn);
    const queued = await queue.enqueue(context.scope, {
      siteId: site.id,
      jobType: "crawl_site",
      dedupKey: `crawl:${site.id}`,
      payload: { siteId: site.id },
    });
    expect(queued.enqueued).toBe(true);
  });
});
