import { describe, expect, it } from "vitest";
import {
  computePageIndexability,
  extractHtmlSignals,
  parseRobotsTxt,
  parseSitemapXml,
} from "@seo-engine/core";

describe("Robots.txt, Sitemap XML, and HTML Extractor", () => {
  it("evaluates RFC 9309 robots.txt rules with agent specificity and longest-match precedence", () => {
    const robots = parseRobotsTxt(`
      User-agent: *
      Disallow: /admin/
      Allow: /admin/public
      Crawl-delay: 2

      User-agent: SEOEngineBot
      Disallow: /private/*?secret=
      Allow: /private/open$
      Sitemap: https://shop.ir/sitemap.xml
    `);

    expect(robots.matchedGroupAgent).toBe("seoenginebot");
    expect(robots.sitemaps).toEqual(["https://shop.ir/sitemap.xml"]);

    expect(robots.isAllowed("/private/page?secret=1").allowed).toBe(false);
    expect(robots.isAllowed("/private/open").allowed).toBe(true);
    expect(robots.isAllowed("/products/1").allowed).toBe(true);

    // Fallback to wildcard `*` when specific bot not present
    const wildcardRobots = parseRobotsTxt(`
      User-agent: *
      Disallow: /checkout
      Allow: /checkout/help
    `);
    expect(wildcardRobots.isAllowed("/checkout/step1").allowed).toBe(false);
    expect(wildcardRobots.isAllowed("/checkout/help").allowed).toBe(true);
  });

  it("parses urlset and sitemapindex while rejecting cross-origin URLs", () => {
    const indexResult = parseSitemapXml(
      `<?xml version="1.0" encoding="UTF-8"?>
      <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sitemap><loc>https://example.ir/sitemap-products.xml</loc></sitemap>
        <sitemap><loc>https://other-site.ir/sitemap.xml</loc></sitemap>
      </sitemapindex>`,
      "https://example.ir",
    );
    expect(indexResult.kind).toBe("sitemapindex");
    expect(indexResult.childSitemaps).toEqual([
      "https://example.ir/sitemap-products.xml",
    ]);
    expect(indexResult.errors.length).toBe(1);

    const urlsetResult = parseSitemapXml(
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://example.ir/محصول/کفش</loc></url>
        <url><loc>https://example.ir/%D9%85%D8%AD%D8%B5%D9%88%D9%84/%D9%83%D9%81%D8%B4/</loc></url>
      </urlset>`,
      "https://example.ir",
    );
    expect(urlsetResult.kind).toBe("urlset");
    expect(urlsetResult.urls).toHaveLength(1);
  });

  it("extracts SEO tags, Persian normalized word count, JSON-LD, and indexability", () => {
    const html = `
      <!doctype html>
      <html lang="fa" dir="rtl">
        <head>
          <title>فروشگاه كتاب و لوازم تحرير ۱۲۳</title>
          <meta name="description" content="خرید آنلاین کتاب با ارسال سریع" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <link rel="canonical" href="/books" />
          <link rel="alternate" hreflang="fa" href="https://shop.ir/books" />
          <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Book"}</script>
          <script type="application/ld+json">{bad json</script>
        </head>
        <body>
          <h1>فروشگاه کتاب</h1>
          <h2>جدیدترین کتاب‌ها</h2>
          <p>متن نمونه برای بررسی تعداد کلمات صفحه در موتور سئو.</p>
          <img src="/a.jpg" alt="جلد کتاب" />
          <img src="/b.jpg" />
          <a href="/about">درباره ما</a>
          <a href="https://external.example/blog">وبلاگ</a>
        </body>
      </html>
    `;

    const signals = extractHtmlSignals(html, "https://shop.ir/books");
    expect(signals.titleNormalized).toBe("فروشگاه کتاب و لوازم تحریر 123");
    expect(signals.canonicalNormalized).toBe("https://shop.ir/books");
    expect(signals.headings.h1).toEqual(["فروشگاه کتاب"]);
    expect(signals.imagesTotal).toBe(2);
    expect(signals.imagesMissingAlt).toBe(1);
    expect(signals.imagesSampleMissing).toEqual(["/b.jpg"]);
    expect(signals.internalLinksOut).toEqual(["https://shop.ir/about"]);
    expect(signals.externalLinksCount).toBe(1);
    expect(signals.structuredDataTypes).toEqual(["Product"]);
    expect(signals.structuredDataErrors).toBe(1);
    expect(signals.wordCount).toBeGreaterThan(5);
    expect(signals.contentHash).toBeTruthy();
    expect(signals.htmlLang).toBe("fa");
    expect(signals.htmlDir).toBe("rtl");
    expect(signals.hasViewport).toBe(true);

    expect(
      computePageIndexability({
        blockedByRobots: false,
        statusCode: 200,
        xRobotsTag: null,
        metaRobots: "noindex, follow",
        canonicalNormalized: "https://shop.ir/books",
        pageNormalizedUrl: "https://shop.ir/books",
      }),
    ).toBe("noindex");
  });
});
