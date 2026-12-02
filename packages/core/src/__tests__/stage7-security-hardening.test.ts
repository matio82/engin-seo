import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  compareWithReferenceCsv,
  isBlockedIpAddress,
  MVP_CAPABILITY_FLAGS,
  runFieldEvaluation,
} from "@seo-engine/core";

describe("Stage 7: MVP Read-Only Guarantees & Field Evaluation Tooling", () => {
  let server: http.Server;
  let origin: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/robots.txt") {
        res.statusCode = 200;
        res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
        return;
      }
      if (req.url === "/sitemap.xml") {
        res.statusCode = 200;
        res.end(`<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/about</loc></url></urlset>`);
        return;
      }
      if (req.url === "/about") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(`<html><head><title>درباره ما</title></head><body><h1>درباره</h1></body></html>`);
        return;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<html><head><title>خانه</title></head><body><h1>خانه</h1><a href="/about">درباره</a></body></html>`);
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

  it("enforces read-only MVP capability flags with zero active mutation/publish paths", () => {
    expect(MVP_CAPABILITY_FLAGS.controlledCodeEdits).toBe(false);
    expect(MVP_CAPABILITY_FLAGS.githubIntegration).toBe(false);
    expect(MVP_CAPABILITY_FLAGS.cmsIntegration).toBe(false);
    expect(MVP_CAPABILITY_FLAGS.headlessRendering).toBe(false);
    expect(MVP_CAPABILITY_FLAGS.googleSearchConsole).toBe(true);
    expect(MVP_CAPABILITY_FLAGS.aiAnalysis).toBe(true);
  });

  it("measures elapsed time-to-first-report and compares crawled URLs against reference CSV", async () => {
    const evalRes = await runFieldEvaluation(`${origin}/`, {
      maxPages: 10,
      fetchOptions: {
        validateInitialUrl: (raw) => new URL(raw),
        isBlockedIp: (ip) =>
          ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
      },
    });

    expect(evalRes.pagesCrawled).toBe(2);
    expect(evalRes.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(evalRes.findings.length).toBeGreaterThan(0);

    const mockScreamingFrogCsv = [
      "Address,Status Code",
      `${origin}/,200`,
      `${origin}/about,200`,
      `${origin}/missing-in-engine,404`,
    ].join("\n");

    const comparison = compareWithReferenceCsv(evalRes, mockScreamingFrogCsv);
    expect(comparison.matchedUrls).toBe(2);
    expect(comparison.statusMismatches).toHaveLength(0);
    expect(comparison.onlyInReference).toEqual([`${origin}/missing-in-engine`]);
  });
});
