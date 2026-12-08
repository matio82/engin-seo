import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AuthService,
  classifyHealthCategory,
  createDatabaseConnection,
  DomainVerificationService,
  extractHtmlSignals,
  isBlockedIpAddress,
  runMigrations,
  SeoCrawlerService,
  TenantRepository,
  type DatabaseConnection,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("Stage 15: Deep Link Architecture, Click Depth & Schema.org Validation", () => {
  it("validates Product, Article, BreadcrumbList, FAQPage, and Organization JSON-LD deeply without false positives", () => {
    const incompleteHtml = `
      <!doctype html><html lang="fa" dir="rtl"><head>
        <title>صفحه محصول ناقص</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "Product",
                "name": "کفش چرمی",
                "offers": { "@type": "Offer", "priceCurrency": "IRR" }
              },
              {
                "@type": "Article",
                "headline": "راهنمای انتخاب کفش"
              },
              {
                "@type": "BreadcrumbList",
                "itemListElement": []
              },
              {
                "@type": "FAQPage",
                "mainEntity": [{ "@type": "Question", "name": "ارسال چقدر طول می‌کشد؟" }]
              }
            ]
          }
        </script>
      </head><body><h1>محصول</h1></body></html>
    `;

    const brokenSignals = extractHtmlSignals(
      incompleteHtml,
      "https://shop-schema.ir/product/shoes",
    );
    expect(brokenSignals.structuredDataErrors).toBe(0);
    expect(brokenSignals.structuredDataTypes).toEqual(
      expect.arrayContaining(["Product", "Article", "BreadcrumbList", "FAQPage"]),
    );

    const byType = new Map(
      brokenSignals.structuredDataIssues.map((i) => [i.schemaType, i]),
    );
    expect(byType.get("Product")?.severity).toBe("high");
    expect(byType.get("Product")?.missingFields).toEqual(
      expect.arrayContaining(["image", "offers.price"]),
    );
    expect(byType.get("Product")?.requirementLevel).toBe("required");
    expect(byType.get("Article")?.requirementLevel).toBe("recommended");
    expect(byType.get("Article")?.missingFields).toEqual(
      expect.arrayContaining(["author", "datePublished", "image"]),
    );
    expect(byType.get("BreadcrumbList")?.missingFields).toEqual(["itemListElement"]);
    expect(byType.get("FAQPage")?.missingFields).toEqual([
      "mainEntity.acceptedAnswer",
    ]);

    // BlogPosting placed on a /blog/ listing page must flag type_mismatch rather than missing article properties
    const blogListingHtml = `
      <!doctype html><html lang="fa" dir="rtl"><head>
        <title>بلاگ</title>
        <script type="application/ld+json">
          { "@context": "https://schema.org", "@type": "BlogPosting", "headline": "وبلاگ" }
        </script>
      </head><body><h1>وبلاگ</h1></body></html>
    `;
    const listingSignals = extractHtmlSignals(
      blogListingHtml,
      "https://shop-schema.ir/blog/",
    );
    expect(listingSignals.structuredDataIssues[0]?.requirementLevel).toBe("type_mismatch");
    expect(listingSignals.structuredDataIssues[0]?.missingFields[0]).toContain("Blog/CollectionPage");

    // Valid graph including nested Organization publisher must yield zero issues
    const validHtml = `
      <!doctype html><html lang="fa" dir="rtl"><head>
        <title>مقاله کامل</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "Organization",
                "name": "فروشگاه نمونه",
                "url": "https://shop-schema.ir"
              },
              {
                "@type": "Product",
                "name": "کفش ورزشی",
                "image": "https://shop-schema.ir/img/shoe.jpg",
                "offers": { "@type": "Offer", "price": "1950000", "priceCurrency": "IRR" }
              },
              {
                "@type": "Article",
                "headline": "راهنمای کامل",
                "author": { "@type": "Person", "name": "سارا" },
                "datePublished": "2026-10-01",
                "image": "https://shop-schema.ir/img/art.jpg",
                "publisher": { "@type": "Organization", "name": "تحریریه" }
              },
              {
                "@type": "BreadcrumbList",
                "itemListElement": [{ "@type": "ListItem", "position": 1, "name": "خانه" }]
              },
              {
                "@type": "FAQPage",
                "mainEntity": [{
                  "@type": "Question",
                  "name": "آیا ضمانت دارد؟",
                  "acceptedAnswer": { "@type": "Answer", "text": "بله، ۱ سال" }
                }]
              }
            ]
          }
        </script>
      </head><body><h1>مقاله</h1></body></html>
    `;

    const cleanSignals = extractHtmlSignals(
      validHtml,
      "https://shop-schema.ir/blog/guide",
    );
    expect(cleanSignals.structuredDataErrors).toBe(0);
    expect(cleanSignals.structuredDataIssues).toHaveLength(0);
  });

  describe("End-to-End Crawl Link Graph, Shortest Click Depth & Architecture Rules", () => {
    let server: http.Server;
    let origin: string;
    let verifyToken = "";

    let conn: DatabaseConnection;
    let authService: AuthService;
    let tenantRepo: TenantRepository;
    let verifier: DomainVerificationService;
    let crawler: SeoCrawlerService;

    beforeAll(async () => {
      server = http.createServer((req, res) => {
        const urlObj = new URL(req.url ?? "/", "http://127.0.0.1");
        const pathname = urlObj.pathname;

        if (pathname === "/.well-known/seo-engine-verify.txt") {
          res.statusCode = 200;
          res.end(verifyToken);
          return;
        }
        if (pathname === "/robots.txt") {
          res.statusCode = 200;
          res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
          return;
        }
        if (pathname === "/sitemap.xml") {
          res.statusCode = 200;
          res.end(`<?xml version="1.0" encoding="UTF-8"?>
            <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
              <url><loc>${origin}/</loc></url>
              <url><loc>${origin}/lvl1</loc></url>
              <url><loc>${origin}/lvl2</loc></url>
              <url><loc>${origin}/lvl3</loc></url>
              <url><loc>${origin}/deep-lvl4</loc></url>
              <url><loc>${origin}/bottleneck-page</loc></url>
              <url><loc>${origin}/target-canon</loc></url>
            </urlset>`);
          return;
        }

        const pageShell = (
          title: string,
          body: string,
          extraHead = "",
          canonicalPath = pathname,
        ) => `<!doctype html><html lang="fa" dir="rtl"><head>
          <title>${title}</title>
          <meta name="description" content="توضیحات یکتا برای صفحه ${title}" />
          <link rel="canonical" href="${origin}${canonicalPath}" />
          ${extraHead}
        </head><body><h1>${title}</h1>${body}<p>${"محتوای تستی ارزشمند برای عبور از حد نصاب تعداد کلمات صفحه در خزنده سئو ".repeat(12)}</p></body></html>`;

        res.setHeader("Content-Type", "text/html; charset=utf-8");

        if (pathname === "/") {
          res.statusCode = 200;
          res.end(
            pageShell(
              "صفحه اصلی فروشگاه",
              `<a href="/lvl1">سطح ۱</a>
               <a href="/bottleneck-page">صفحه تک‌لینک</a>
               <a href="/target-canon">صفحه اصلی هدف</a>`,
            ),
          );
          return;
        }

        if (pathname === "/lvl1") {
          res.statusCode = 200;
          res.end(
            pageShell(
              "دسته‌بندی سطح ۱",
              `<a href="/lvl2">سطح ۲</a>
               <a href="/target-canon">هدف کانونیکال</a>
               <a href="/variant-canon">نسخه غیرکانونیکال</a>
               <a href="/lvl1?utm_source=home_banner&utm_medium=cta">بنر داخلی با UTM</a>
               <a href="/lvl1?filter_color=blue">فیلتر آبی</a>
               <a href="/lvl1?sort=price_asc">مرتب‌سازی قیمت</a>
               <a href="/lvl1?orderby=rating">مرتب‌سازی امتیاز</a>`,
            ),
          );
          return;
        }

        if (pathname === "/lvl2") {
          res.statusCode = 200;
          res.end(
            pageShell(
              "زیردسته سطح ۲",
              `<a href="/lvl3">سطح ۳</a><a href="/target-canon">هدف کانونیکال</a>`,
            ),
          );
          return;
        }

        if (pathname === "/lvl3") {
          res.statusCode = 200;
          res.end(
            pageShell(
              "صفحه سطح ۳",
              `<a href="/deep-lvl4">صفحه عمیق سطح ۴</a><a href="/target-canon">هدف کانونیکال</a>`,
            ),
          );
          return;
        }

        if (pathname === "/deep-lvl4") {
          res.statusCode = 200;
          res.end(
            pageShell(
              "محصول عمیق با اسکیمای ناقص",
              `<a href="/target-canon">هدف کانونیکال</a>`,
              `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"محصول بدون قیمت و عکس"}</script>`,
            ),
          );
          return;
        }

        if (pathname === "/bottleneck-page") {
          res.statusCode = 200;
          res.end(pageShell("صفحه گلوگاه با یک لینک ورودی", `<a href="/">خانه</a>`));
          return;
        }

        if (pathname === "/target-canon" || pathname === "/variant-canon") {
          res.statusCode = 200;
          res.end(
            pageShell(
              "صفحه هدف واریانت",
              `<a href="/">بازگشت</a>`,
              "",
              "/target-canon",
            ),
          );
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

    it("recomputes shortest click depth even when listed in sitemap.xml and triggers all ARCH_* and SCHEMA_* rules", async () => {
      const { context } = await authService.register({
        email: "arch-test@example.ir",
        password: "Password1234!",
        fullName: "تست معماری",
        workspaceName: "تیم معماری",
      });

      const site = await tenantRepo.createSite(context.scope, {
        baseUrl: "https://arch-demo.ir",
        verificationMethod: "http_file",
      });

      verifyToken = site.verificationToken;
      await verifier.verifySiteOwnership(context.scope, site.id, {
        fetchOptions: {
          validateInitialUrl: (raw) => {
            const u = new URL(raw);
            return u.hostname === "arch-demo.ir"
              ? new URL(`${origin}${u.pathname}${u.search}`)
              : u;
          },
          isBlockedIp: (ip) =>
            ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
          dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
        },
      });

      await conn.executeRawSql(`UPDATE sites SET base_url = $1 WHERE id = $2`, [
        origin,
        site.id,
      ]);

      const crawlRes = await crawler.crawlSite(context.scope, site.id, {
        politenessDelayMs: 0,
        maxDepth: 6,
        fetchOptions: {
          validateInitialUrl: (raw) => new URL(raw),
          isBlockedIp: (ip) =>
            ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
        },
      });

      const pages = await tenantRepo.listCrawledPages(
        context.scope,
        crawlRes.auditId,
      );
      const deepPage = pages.find((p) => p.url.endsWith("/deep-lvl4"));
      expect(deepPage?.inSitemap).toBe(true);
      expect(deepPage?.depth).toBe(4);
      expect(deepPage?.structuredDataTypes).toContain("Product");
      expect(deepPage?.structuredDataIssues.length).toBe(1);

      const auditFindings = await tenantRepo.listFindingsForAudit(
        context.scope,
        crawlRes.auditId,
      );
      const byRule = new Map(auditFindings.map((f) => [f.ruleId, f]));

      expect(byRule.has("ARCH_DEEP_CLICK_DEPTH")).toBe(true);
      expect(byRule.get("ARCH_DEEP_CLICK_DEPTH")?.affectedUrls).toContain(
        `${origin}/deep-lvl4`,
      );

      expect(byRule.has("ARCH_LOW_INTERNAL_INLINKS_BOTTLENECK")).toBe(true);
      expect(
        byRule.get("ARCH_LOW_INTERNAL_INLINKS_BOTTLENECK")?.affectedUrls,
      ).toContain(`${origin}/bottleneck-page`);

      expect(byRule.has("ARCH_PARAMETERIZED_CRAWL_BUDGET_WASTE")).toBe(true);
      expect(byRule.get("ARCH_PARAMETERIZED_CRAWL_BUDGET_WASTE")?.severity).toBe(
        "high",
      );

      expect(byRule.has("ARCH_NON_CANONICAL_INTERNAL_LINKS")).toBe(true);

      expect(byRule.has("SCHEMA_INCOMPLETE_RICH_RESULT_PROPERTIES")).toBe(true);
      expect(
        byRule.get("SCHEMA_INCOMPLETE_RICH_RESULT_PROPERTIES")?.severity,
      ).toBe("high");

      expect(byRule.has("SCHEMA_MISSING_HOMEPAGE_ENTITY")).toBe(true);

      expect(classifyHealthCategory("ARCH_DEEP_CLICK_DEPTH")).toBe("technical");
      expect(
        classifyHealthCategory("SCHEMA_INCOMPLETE_RICH_RESULT_PROPERTIES"),
      ).toBe("content");
    });
  });
});
