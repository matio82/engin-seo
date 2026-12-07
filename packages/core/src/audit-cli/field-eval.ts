import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AuditCrawlMetadata } from "../db/schema.js";
import { recomputeShortestClickDepths } from "../crawler/crawl-service.js";
import {
  computePageIndexability,
  extractHtmlSignals,
} from "../crawler/html-extractor.js";
import { parseRobotsTxt, type ParsedRobotsTxt } from "../crawler/robots.js";
import { parseSitemapXml } from "../crawler/sitemap.js";
import type { FindingDraft } from "../domain/types.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";
import { RuleEngine } from "../rules/engine.js";
import type { CrawledPageRecord } from "../rules/types.js";
import { safeFetch, type SafeFetchOptions } from "../security/safe-fetch.js";

export interface FieldEvalResult {
  targetUrl: string;
  elapsedMs: number;
  pagesCrawled: number;
  robotsFound: boolean;
  sitemapUrlsFound: number;
  findings: FindingDraft[];
  crawledUrls: Array<{
    url: string;
    normalizedUrl: string;
    statusCode: number | null;
    indexability: string;
    title: string | null;
  }>;
}

export interface ReferenceComparisonSummary {
  engineUrlCount: number;
  referenceUrlCount: number;
  matchedUrls: number;
  onlyInEngine: string[];
  onlyInReference: string[];
  statusMismatches: Array<{
    url: string;
    engineStatus: number | null;
    referenceStatus: number;
  }>;
}

function parseSimpleCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function compareWithReferenceCsv(
  evalResult: FieldEvalResult,
  csvText: string,
): ReferenceComparisonSummary {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    return {
      engineUrlCount: evalResult.crawledUrls.length,
      referenceUrlCount: 0,
      matchedUrls: 0,
      onlyInEngine: evalResult.crawledUrls.map((u) => u.url),
      onlyInReference: [],
      statusMismatches: [],
    };
  }

  const headers = parseSimpleCsvLine(lines[0]!).map((h) => h.toLowerCase());
  const addrIdx = headers.findIndex((h) => h === "address" || h === "url");
  const statusIdx = headers.findIndex(
    (h) => h === "status code" || h === "status",
  );

  const refMap = new Map<string, { rawUrl: string; status: number }>();
  for (const rowLine of lines.slice(1)) {
    const cols = parseSimpleCsvLine(rowLine);
    const rawAddr = addrIdx >= 0 ? cols[addrIdx] : undefined;
    if (!rawAddr) continue;
    try {
      const norm = normalizeUrlForComparison(rawAddr);
      const status =
        statusIdx >= 0 ? Number.parseInt(cols[statusIdx] ?? "0", 10) : 0;
      refMap.set(norm, { rawUrl: rawAddr, status });
    } catch {
      // skip invalid URL
    }
  }

  const engineMap = new Map(
    evalResult.crawledUrls.map((u) => [u.normalizedUrl, u]),
  );

  const onlyInEngine: string[] = [];
  const onlyInReference: string[] = [];
  const statusMismatches: ReferenceComparisonSummary["statusMismatches"] = [];
  let matchedUrls = 0;

  for (const [norm, eng] of engineMap.entries()) {
    const ref = refMap.get(norm);
    if (!ref) {
      onlyInEngine.push(eng.url);
    } else {
      matchedUrls += 1;
      if (ref.status > 0 && eng.statusCode !== ref.status) {
        statusMismatches.push({
          url: eng.url,
          engineStatus: eng.statusCode,
          referenceStatus: ref.status,
        });
      }
    }
  }

  for (const [norm, ref] of refMap.entries()) {
    if (!engineMap.has(norm)) {
      onlyInReference.push(ref.rawUrl);
    }
  }

  return {
    engineUrlCount: engineMap.size,
    referenceUrlCount: refMap.size,
    matchedUrls,
    onlyInEngine: onlyInEngine.slice(0, 50),
    onlyInReference: onlyInReference.slice(0, 50),
    statusMismatches: statusMismatches.slice(0, 50),
  };
}

/**
 * Standalone field evaluator for measuring time-to-first-report and comparing
 * against reference tools (e.g. Screaming Frog) on real sites without DB setup.
 */
export async function runFieldEvaluation(
  targetUrl: string,
  options: { maxPages?: number; fetchOptions?: SafeFetchOptions } = {},
): Promise<FieldEvalResult> {
  const startedAt = Date.now();
  const maxPages = Math.min(Math.max(options.maxPages ?? 50, 1), 500);
  const origin = new URL(targetUrl).origin;
  const domain = new URL(targetUrl).hostname;
  const fetchOpts: SafeFetchOptions = {
    timeoutMs: 10_000,
    maxBytes: 5 * 1024 * 1024,
    maxRedirects: 8,
    ...options.fetchOptions,
  };

  let robots: ParsedRobotsTxt | null = null;
  let robotsFound = false;
  let robotsFetchError: string | null = null;
  try {
    const res = await safeFetch(`${origin}/robots.txt`, {
      ...fetchOpts,
      maxBytes: 512 * 1024,
    });
    if (res.statusCode >= 200 && res.statusCode < 300) {
      robots = parseRobotsTxt(res.body.toString("utf8"));
      robotsFound = true;
    } else {
      robotsFetchError = `HTTP ${res.statusCode}`;
    }
  } catch (err) {
    robotsFetchError =
      err instanceof Error ? err.message : "robots fetch error";
  }

  const sitemapUrls: string[] = [];
  const sitemapSet = new Set<string>();
  const sitemapErrors: string[] = [];
  const sitemapSeeds =
    robots && robots.sitemaps.length > 0
      ? robots.sitemaps.filter((u) => u.startsWith(origin))
      : [`${origin}/sitemap.xml`];

  for (const smUrl of sitemapSeeds.slice(0, 5)) {
    try {
      const res = await safeFetch(smUrl, fetchOpts);
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const parsed = parseSitemapXml(res.body.toString("utf8"), origin);
        sitemapErrors.push(...parsed.errors);
        for (const u of parsed.urls) {
          const norm = normalizeUrlForComparison(u);
          if (!sitemapSet.has(norm)) {
            sitemapSet.add(norm);
            sitemapUrls.push(u);
          }
        }
      }
    } catch {
      // ignore missing sitemap
    }
  }

  const queue: Array<{ url: string; norm: string; depth: number }> = [
    { url: targetUrl, norm: normalizeUrlForComparison(targetUrl), depth: 0 },
  ];
  const sitemapFallback = sitemapUrls.map((u) => ({
    url: u,
    norm: normalizeUrlForComparison(u),
    depth: 1,
  }));
  const seen = new Set<string>();
  const pages: CrawledPageRecord[] = [];
  const inlinks = new Map<string, number>();

  while ((queue.length > 0 || sitemapFallback.length > 0) && pages.length < maxPages) {
    const item = queue.length > 0 ? queue.shift()! : sitemapFallback.shift()!;
    if (seen.has(item.norm)) continue;
    seen.add(item.norm);

    const parsedTarget = new URL(item.url);
    const robotsCheck = robots
      ? robots.isAllowed(`${parsedTarget.pathname}${parsedTarget.search}`)
      : { allowed: true, matchedRule: null };

    if (!robotsCheck.allowed) {
      pages.push(
        makeEvalPageRecord({
          url: item.url,
          normalizedUrl: item.norm,
          requestedUrl: item.url,
          depth: item.depth,
          inSitemap: sitemapSet.has(item.norm),
          blockedByRobots: true,
          robotsMatchedRule: robotsCheck.matchedRule,
          indexability: "blocked_by_robots",
        }),
      );
      continue;
    }

    try {
      const res = await safeFetch(item.url, fetchOpts);
      const finalNorm = normalizeUrlForComparison(res.finalUrl);
      seen.add(finalNorm);
      const ct = res.headers["content-type"] ?? null;
      const xRobots = res.headers["x-robots-tag"] ?? null;
      const isHtml =
        !ct || ct.toLowerCase().includes("text/html") || ct.toLowerCase().includes("xhtml");

      if (!isHtml) {
        pages.push(
          makeEvalPageRecord({
            url: res.finalUrl,
            normalizedUrl: finalNorm,
            requestedUrl: item.url,
            depth: item.depth,
            inSitemap: sitemapSet.has(finalNorm),
            statusCode: res.statusCode,
            contentType: ct,
            responseTimeMs: res.responseTimeMs,
            contentLengthBytes: res.body.length,
            redirectChain: res.redirectChain,
            xRobotsTag: xRobots,
            indexability:
              res.statusCode >= 200 && res.statusCode < 300
                ? "indexable"
                : "non_200",
          }),
        );
        continue;
      }

      const extracted = extractHtmlSignals(res.body.toString("utf8"), res.finalUrl);
      const internalOut: string[] = [];
      for (const link of extracted.internalLinksOut) {
        const lNorm = normalizeUrlForComparison(link);
        internalOut.push(lNorm);
        inlinks.set(lNorm, (inlinks.get(lNorm) ?? 0) + 1);
        if (item.depth + 1 <= 4 && !seen.has(lNorm)) {
          queue.push({ url: link, norm: lNorm, depth: item.depth + 1 });
        }
      }

      pages.push(
        makeEvalPageRecord({
          url: res.finalUrl,
          normalizedUrl: finalNorm,
          requestedUrl: item.url,
          depth: item.depth,
          inSitemap: sitemapSet.has(finalNorm),
          statusCode: res.statusCode,
          contentType: ct,
          responseTimeMs: res.responseTimeMs,
          contentLengthBytes: res.body.length,
          redirectChain: res.redirectChain,
          xRobotsTag: xRobots,
          metaRobots: extracted.metaRobots,
          indexability: computePageIndexability({
            blockedByRobots: false,
            statusCode: res.statusCode,
            xRobotsTag: xRobots,
            metaRobots: extracted.metaRobots,
            canonicalNormalized: extracted.canonicalNormalized,
            pageNormalizedUrl: finalNorm,
          }),
          title: extracted.title,
          titleNormalized: extracted.titleNormalized,
          metaDescription: extracted.metaDescription,
          canonicalUrl: extracted.canonicalUrl,
          canonicalNormalized: extracted.canonicalNormalized,
          hreflangLinks: extracted.hreflangLinks,
          headings: extracted.headings,
          imagesTotal: extracted.imagesTotal,
          imagesMissingAlt: extracted.imagesMissingAlt,
          imagesSampleMissing: extracted.imagesSampleMissing,
          internalLinksOut: internalOut,
          externalLinksCount: extracted.externalLinksCount,
          wordCount: extracted.wordCount,
          contentHash: extracted.contentHash,
          structuredDataTypes: extracted.structuredDataTypes,
          structuredDataErrors: extracted.structuredDataErrors,
          structuredDataIssues: extracted.structuredDataIssues,
          htmlLang: extracted.htmlLang,
          htmlDir: extracted.htmlDir,
          hasViewport: extracted.hasViewport,
          detectedTechHints: extracted.detectedTechHints,
        }),
      );
    } catch (err) {
      pages.push(
        makeEvalPageRecord({
          url: item.url,
          normalizedUrl: item.norm,
          requestedUrl: item.url,
          depth: item.depth,
          inSitemap: sitemapSet.has(item.norm),
          fetchError: err instanceof Error ? err.message : "fetch error",
          indexability: "fetch_error",
        }),
      );
    }
  }

  recomputeShortestClickDepths(pages, origin);
  for (const p of pages) {
    p.inlinksCount = inlinks.get(p.normalizedUrl) ?? 0;
  }

  const crawlMetadata: AuditCrawlMetadata = {
    robotsFound,
    robotsFetchError,
    sitemapUrlsFound: sitemapSet.size,
    sitemapErrors,
    detectedTechHints: Array.from(
      new Set(pages.flatMap((p) => p.detectedTechHints)),
    ),
    crawlTruncated: queue.length > 0 || sitemapFallback.length > 0,
  };

  const engine = new RuleEngine();
  const findings = engine.evaluate({
    siteBaseUrl: origin,
    siteDomain: domain,
    pages,
    crawlMetadata,
    detectedTechHints: crawlMetadata.detectedTechHints,
  });

  return {
    targetUrl,
    elapsedMs: Date.now() - startedAt,
    pagesCrawled: pages.length,
    robotsFound,
    sitemapUrlsFound: sitemapSet.size,
    findings,
    crawledUrls: pages.map((p) => ({
      url: p.url,
      normalizedUrl: p.normalizedUrl,
      statusCode: p.statusCode,
      indexability: p.indexability,
      title: p.title,
    })),
  };
}

function makeEvalPageRecord(
  partial: Partial<CrawledPageRecord> & {
    url: string;
    normalizedUrl: string;
    requestedUrl: string;
  },
): CrawledPageRecord {
  return {
    id: "eval",
    workspaceId: "eval",
    siteId: "eval",
    auditId: "eval",
    depth: 0,
    discoveredFrom: "seed",
    inSitemap: false,
    blockedByRobots: false,
    robotsMatchedRule: null,
    statusCode: null,
    fetchError: null,
    contentType: null,
    responseTimeMs: null,
    contentLengthBytes: 0,
    redirectChain: [],
    xRobotsTag: null,
    metaRobots: null,
    indexability: "indexable",
    title: null,
    titleNormalized: null,
    metaDescription: null,
    canonicalUrl: null,
    canonicalNormalized: null,
    hreflangLinks: [],
    headings: { h1: [], h2: [], h3Count: 0 },
    imagesTotal: 0,
    imagesMissingAlt: 0,
    imagesSampleMissing: [],
    internalLinksOut: [],
    externalLinksCount: 0,
    inlinksCount: 0,
    wordCount: 0,
    contentHash: null,
    structuredDataTypes: [],
    structuredDataErrors: 0,
    structuredDataIssues: [],
    htmlLang: null,
    htmlDir: null,
    hasViewport: false,
    detectedTechHints: [],
    technicalSignals: null,
    createdAt: new Date(),
    ...partial,
  };
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  const urlIdx = args.indexOf("--url");
  const targetUrl = urlIdx >= 0 ? args[urlIdx + 1] : undefined;
  if (!targetUrl) {
    console.error(
      "Usage: tsx packages/core/src/audit-cli/field-eval.ts --url https://example.com [--max-pages 50] [--screaming-frog path.csv]",
    );
    process.exitCode = 1;
    return;
  }

  const maxIdx = args.indexOf("--max-pages");
  const maxPages =
    maxIdx >= 0 && args[maxIdx + 1]
      ? Number.parseInt(args[maxIdx + 1]!, 10)
      : 50;

  const result = await runFieldEvaluation(targetUrl, { maxPages });
  const sfIdx = args.indexOf("--screaming-frog");
  const sfPath = sfIdx >= 0 ? args[sfIdx + 1] : undefined;

  let comparison: ReferenceComparisonSummary | null = null;
  if (sfPath) {
    const csvText = await fs.readFile(path.resolve(sfPath), "utf8");
    comparison = compareWithReferenceCsv(result, csvText);
  }

  console.log(
    JSON.stringify(
      {
        targetUrl: result.targetUrl,
        elapsedMs: result.elapsedMs,
        pagesCrawled: result.pagesCrawled,
        robotsFound: result.robotsFound,
        sitemapUrlsFound: result.sitemapUrlsFound,
        findingsCount: result.findings.length,
        findingsSummary: result.findings.map((f) => ({
          ruleId: f.ruleId,
          severity: f.severity,
          findingType: f.findingType,
          affectedCount: f.affectedUrls.length,
        })),
        comparison,
      },
      null,
      2,
    ),
  );
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runCli().catch((err) => {
    console.error("Field evaluation failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
