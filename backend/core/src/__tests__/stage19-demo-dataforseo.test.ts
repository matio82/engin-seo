import http from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createDatabaseConnection,
  DataForSeoDemoService,
  isBlockedIpAddress,
  runMigrations,
  type DatabaseConnection,
  type DataForSeoTransport,
} from "@seo-engine/core";

describe("Stage 19: No-Login Instant Demo & DataForSEO v3 Live Analyzer", () => {
  let conn: DatabaseConnection;

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
  });

  afterEach(async () => {
    await conn.close();
  });

  it("blocks SSRF private/loopback targets and enforces atomic IP rate limits", async () => {
    const service = new DataForSeoDemoService(conn.db, {
      rateLimitMaxPerWindow: 1,
      rateLimitWindowSeconds: 60,
    });

    await expect(
      service.analyzeInstantDemo({
        targetUrl: "http://169.254.169.254/latest/meta-data/",
        ipAddress: "203.0.113.10",
      }),
    ).rejects.toMatchObject({ code: "SSRF_BLOCKED", statusCode: 400 });

    // Second request from the same IP hits the rate limit (1 per 60s)
    await expect(
      service.analyzeInstantDemo({
        targetUrl: "https://example.com",
        ipAddress: "203.0.113.10",
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", statusCode: 429 });
  });

  it("runs instant multi-page technical quick audit + DataForSEO On-Page & Labs endpoints", async () => {
    let origin = "";
    const server = http.createServer((req, res) => {
      const path = (req.url ?? "/").split("?")[0] ?? "/";
      if (path === "/robots.txt") {
        res.setHeader("Content-Type", "text/plain");
        res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
        return;
      }
      if (path === "/sitemap.xml") {
        res.setHeader("Content-Type", "application/xml");
        res.end(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url></urlset>`);
        return;
      }
      if (path === "/coin") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(`<!doctype html><html lang="fa"><head><title>سکه طلا</title><meta name="robots" content="noindex" /></head><body><h1>سکه</h1><p>${"خرید سکه پارسیان ".repeat(40)}</p></body></html>`);
        return;
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html lang="fa"><head>
        <title>گالری طلا | صفحه اصلی</title>
        <meta name="description" content="خرید آنلاین طلای ظریف کودک و سکه پارسیان با فاکتور رسمی و ارسال بیمه‌شده به سراسر ایران." />
        <link rel="canonical" href="${origin}/" />
      </head><body>
        <h1>گالری طلا</h1>
        <a href="/coin">سکه</a>
        <p>${"فروشگاه آنلاین طلای کودک و سکه هدیه ".repeat(40)}</p>
      </body></html>`);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    origin = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 80}`;

    const calls: string[] = [];
    const transport: DataForSeoTransport = {
      async post(endpointPath) {
        calls.push(endpointPath);
        if (endpointPath.includes("instant_pages")) {
          return {
            status_code: 20000,
            cost: 0.002,
            tasks: [
              {
                status_code: 20000,
                result: [
                  {
                    items: [
                      {
                        url: origin,
                        status_code: 200,
                        onpage_score: 88.5,
                        page_timing: {
                          time_to_interactive: 1450,
                          dom_complete: 900,
                          largest_contentful_paint: 1850,
                        },
                        meta: {
                          title: "گالری طلا | صفحه اصلی",
                          description: "خرید آنلاین طلای ظریف",
                          content: { plain_text_word_count: 260 },
                        },
                        checks: { no_image_alt: true, title_missing: false },
                        lighthouse: {
                          performance: 0.84,
                          accessibility: 0.92,
                          best_practices: 0.96,
                          seo: 0.91,
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          };
        }
        if (endpointPath.includes("domain_rank_overview")) {
          return {
            status_code: 20000,
            cost: 0.01,
            tasks: [
              {
                status_code: 20000,
                result: [
                  {
                    items: [
                      {
                        metrics: {
                          organic: {
                            etv: 4250.5,
                            count: 380,
                            pos_1: 5,
                            pos_2_3: 14,
                            pos_4_10: 52,
                            pos_11_20: 88,
                            pos_21_50: 140,
                            pos_51_100: 81,
                            is_new: 12,
                            is_up: 94,
                            is_down: 41,
                            is_lost: 8,
                            estimated_paid_traffic_cost: 620.2,
                          },
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          };
        }
        return {
          status_code: 20000,
          cost: 0.012,
          tasks: [
            {
              status_code: 20000,
              result: [
                {
                  items: [
                    {
                      keyword_data: {
                        keyword: "خرید طلای کودک",
                        keyword_info: { search_volume: 2400, cpc: 0.45 },
                      },
                      ranked_serp_element: {
                        serp_item: {
                          rank_absolute: 4,
                          etv: 210.4,
                          url: `${origin}/coin`,
                          is_up: true,
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        };
      },
    };

    try {
      const service = new DataForSeoDemoService(conn.db, {
        login: "demo-user",
        password: "demo-password",
        transport,
        fetchOptions: {
          validateInitialUrl: (raw) => new URL(raw),
          isBlockedIp: (ip) => (ip === "127.0.0.1" ? false : isBlockedIpAddress(ip)),
          dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
        },
      });

      const res = await service.analyzeInstantDemo({
        targetUrl: origin,
        locationCode: 2784,
        ipAddress: "198.51.100.22",
      });

      expect(res.crawlSummary.pagesSampled).toBe(2);
      expect(res.crawlSummary.robotsFound).toBe(true);
      expect(res.crawlSummary.sitemapFound).toBe(true);
      expect(res.crawlSummary.findings.some((f) => f.ruleId === "INDEX_NOINDEX_ON_PAGES")).toBe(true);

      expect(res.dataForSeo.configured).toBe(true);
      expect(res.dataForSeo.status).toBe("ok");
      expect(res.dataForSeo.onPage?.onpageScore).toBe(88.5);
      expect(res.dataForSeo.onPage?.failedChecks).toEqual(["no_image_alt"]);
      expect(res.dataForSeo.domainOverview?.etv).toBe(4250.5);
      expect(res.dataForSeo.rankedKeywords[0]?.keyword).toBe("خرید طلای کودک");
      expect(calls).toHaveLength(3);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("works cleanly without DataForSEO credentials configured", async () => {
    let origin = "";
    const server = http.createServer((_req, res) => {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end("<html><head><title>دمو</title></head><body><h1>سلام</h1></body></html>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    origin = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 80}`;

    try {
      const service = new DataForSeoDemoService(conn.db, {
        login: "",
        password: "",
        base64Token: "",
        fetchOptions: {
          validateInitialUrl: (raw) => new URL(raw),
          isBlockedIp: (ip) => (ip === "127.0.0.1" ? false : isBlockedIpAddress(ip)),
          dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
        },
      });
      expect(service.isConfigured).toBe(false);

      const res = await service.analyzeInstantDemo({
        targetUrl: origin,
        ipAddress: "198.51.100.77",
      });
      expect(res.dataForSeo.configured).toBe(false);
      expect(res.dataForSeo.status).toBe("not_configured");
      expect(res.dataForSeo.notices).toEqual([]);
      expect(res.crawlSummary.pagesSampled).toBe(1);
      expect(res.engineIntelligence.onPageScore).toBeGreaterThanOrEqual(15);
      expect(res.engineIntelligence.onPageScore).toBeLessThanOrEqual(100);
      expect(res.engineIntelligence.checks.length).toBeGreaterThanOrEqual(8);
      expect(res.engineIntelligence.topicKeywords.length).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
