import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  audits,
  crawledPages,
  notifications,
  sites,
  workspaces,
  type AuditCrawlMetadata,
  type AuditSummaryCounts,
  type PageIndexability,
} from "../db/schema.js";
import type { AuditTriggerType, TenantScope } from "../domain/types.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";
import { AuditAnalysisService } from "../rules/audit-diff.js";
import { RuleEngine } from "../rules/engine.js";
import { safeFetch, type SafeFetchOptions } from "../security/safe-fetch.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";
import {
  computePageIndexability,
  extractHtmlSignals,
} from "./html-extractor.js";
import { parseRobotsTxt, type ParsedRobotsTxt } from "./robots.js";
import { parseSitemapXml } from "./sitemap.js";

export interface CrawlSiteOptions {
  maxPagesOverride?: number;
  maxDepth?: number;
  politenessDelayMs?: number;
  maxDurationMs?: number;
  triggerType?: AuditTriggerType;
  fetchOptions?: SafeFetchOptions;
  existingAuditId?: string;
}

export interface CrawlAuditResult {
  auditId: string;
  siteId: string;
  pagesCrawled: number;
  robotsFound: boolean;
  sitemapUrlsFound: number;
  sitemapErrors: string[];
  detectedTechHints: string[];
  summaryCounts: AuditSummaryCounts;
}

interface QueueCandidate {
  url: string;
  normalizedUrl: string;
  depth: number;
  discoveredFrom: "seed" | "sitemap" | "internal_link";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Computes exact shortest-path BFS click depth starting from `baseUrl` across crawled
 * internal link edges (`internalLinksOut`) and redirect mappings (`requestedUrl -> normalizedUrl`).
 * Pages reachable from the homepage receive true click distance regardless of sitemap enqueue order.
 */
export function recomputeShortestClickDepths<
  T extends {
    normalizedUrl: string;
    requestedUrl?: string | undefined;
    depth?: number | undefined;
    internalLinksOut?: ReadonlyArray<string> | undefined;
  },
>(rows: T[], baseUrl: string): void {
  if (rows.length === 0) return;

  const byNorm = new Map<string, T>();
  const requestedToFinal = new Map<string, string>();
  for (const row of rows) {
    byNorm.set(row.normalizedUrl, row);
    if (row.requestedUrl) {
      try {
        const reqNorm = normalizeUrlForComparison(row.requestedUrl);
        if (reqNorm !== row.normalizedUrl) {
          requestedToFinal.set(reqNorm, row.normalizedUrl);
        }
      } catch {
        // ignore malformed requestedUrl
      }
    }
  }

  let rootNorm: string | null = null;
  try {
    const candidateRoot = normalizeUrlForComparison(baseUrl);
    rootNorm = requestedToFinal.get(candidateRoot) ?? candidateRoot;
  } catch {
    rootNorm = null;
  }

  if (!rootNorm || !byNorm.has(rootNorm)) {
    const fallbackRoot = rows.find((r) => r.depth === 0) ?? rows[0];
    rootNorm = fallbackRoot?.normalizedUrl ?? null;
  }
  if (!rootNorm) return;

  const dist = new Map<string, number>([[rootNorm, 0]]);
  const queue: string[] = [rootNorm];
  let head = 0;

  while (head < queue.length) {
    const currentNorm = queue[head++]!;
    const currentDist = dist.get(currentNorm)!;
    const currentRow = byNorm.get(currentNorm);
    if (!currentRow?.internalLinksOut) continue;

    for (const rawOut of currentRow.internalLinksOut) {
      const targetNorm = requestedToFinal.get(rawOut) ?? rawOut;
      if (!dist.has(targetNorm) && byNorm.has(targetNorm)) {
        dist.set(targetNorm, currentDist + 1);
        queue.push(targetNorm);
      }
    }
  }

  for (const row of rows) {
    const shortest = dist.get(row.normalizedUrl);
    if (shortest !== undefined) {
      row.depth = shortest;
    }
  }
}

export class SeoCrawlerService {
  private readonly tenantRepo: TenantRepository;
  private readonly analysisService: AuditAnalysisService;

  constructor(
    private readonly db: AppDatabase,
    ruleEngine: RuleEngine = new RuleEngine(),
  ) {
    this.tenantRepo = new TenantRepository(db);
    this.analysisService = new AuditAnalysisService(db, ruleEngine);
  }

  async crawlSite(
    scope: TenantScope,
    siteId: string,
    options: CrawlSiteOptions = {},
  ): Promise<CrawlAuditResult> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به اجرای خزش نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    if (site.ownershipStatus !== "verified") {
      throw new TenantError(
        "پیش از خزش وب‌سایت، ابتدا باید مالکیت دامنه تأیید شود.",
        "FORBIDDEN",
        403,
      );
    }

    const [workspace] = await this.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, scope.workspaceId))
      .limit(1);

    if (!workspace) {
      throw new TenantError("فضای کاری یافت نشد.", "NOT_FOUND", 404);
    }

    const maxPages = Math.min(
      options.maxPagesOverride ?? workspace.maxPagesPerCrawl,
      workspace.maxPagesPerCrawl,
    );
    const maxDepth = Math.min(Math.max(options.maxDepth ?? 5, 0), 10);
    const origin = new URL(site.baseUrl).origin;

    let auditId = options.existingAuditId;
    if (auditId) {
      await this.db
        .update(audits)
        .set({ status: "running", startedAt: new Date(), errorMessage: null })
        .where(
          and(
            eq(audits.id, auditId),
            eq(audits.workspaceId, scope.workspaceId),
          ),
        );
    } else {
      const [createdAudit] = await this.db
        .insert(audits)
        .values({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          triggerType: options.triggerType ?? "manual",
          auditScope: "crawl",
          status: "running",
          startedAt: new Date(),
        })
        .returning();
      auditId = createdAudit!.id;
    }

    await this.db
      .update(sites)
      .set({
        lastAuditId: auditId,
        lastAuditStatus: "running",
        updatedAt: new Date(),
      })
      .where(eq(sites.id, site.id));

    try {
      const fetchOpts: SafeFetchOptions = {
        timeoutMs: 10_000,
        maxBytes: 5 * 1024 * 1024,
        maxRedirects: 8,
        ...options.fetchOptions,
      };

      // 1. Fetch & parse robots.txt
      let robots: ParsedRobotsTxt | null = null;
      let robotsFound = false;
      let robotsFetchError: string | null = null;
      try {
        const robotsUrl = new URL("/robots.txt", origin).toString();
        const robotsRes = await safeFetch(robotsUrl, {
          ...fetchOpts,
          maxBytes: 512 * 1024,
          accept: "text/plain,*/*;q=0.1",
        });
        if (robotsRes.statusCode >= 200 && robotsRes.statusCode < 300) {
          robots = parseRobotsTxt(robotsRes.body.toString("utf8"));
          robotsFound = true;
        } else {
          robotsFetchError = `HTTP ${robotsRes.statusCode}`;
        }
      } catch (err) {
        robots = null;
        robotsFetchError =
          err instanceof Error ? err.message.slice(0, 200) : "خطای دریافت";
      }

      // 2. Discover & parse XML sitemaps (from robots.txt or default /sitemap.xml)
      const sitemapCandidates =
        robots && robots.sitemaps.length > 0
          ? robots.sitemaps.filter((s) => {
              try {
                return new URL(s).origin === origin;
              } catch {
                return false;
              }
            })
          : [new URL("/sitemap.xml", origin).toString()];

      const sitemapNormalizedSet = new Set<string>();
      const sitemapRawUrls: string[] = [];
      const sitemapErrors: string[] = [];
      const fetchedSitemaps = new Set<string>();

      const queueSitemaps = [...sitemapCandidates];
      let sitemapFetchCount = 0;
      while (queueSitemaps.length > 0 && sitemapFetchCount < 10) {
        const smUrl = queueSitemaps.shift()!;
        if (fetchedSitemaps.has(smUrl)) continue;
        fetchedSitemaps.add(smUrl);
        sitemapFetchCount += 1;

        try {
          const smRes = await safeFetch(smUrl, {
            ...fetchOpts,
            maxBytes: 10 * 1024 * 1024,
            accept: "application/xml,text/xml,*/*;q=0.5",
          });
          if (smRes.statusCode >= 200 && smRes.statusCode < 300) {
            const parsedSm = parseSitemapXml(
              smRes.body.toString("utf8"),
              origin,
            );
            sitemapErrors.push(...parsedSm.errors);
            for (const child of parsedSm.childSitemaps) {
              if (!fetchedSitemaps.has(child)) {
                queueSitemaps.push(child);
              }
            }
            for (const u of parsedSm.urls) {
              const norm = normalizeUrlForComparison(u);
              if (!sitemapNormalizedSet.has(norm)) {
                sitemapNormalizedSet.add(norm);
                sitemapRawUrls.push(u);
              }
            }
          }
        } catch {
          // Missing or unreachable sitemap is captured safely without aborting crawl
        }
      }

      // 3. Breadth-first crawl queue seeded with root baseUrl first, prioritizing internal nav links
      // before falling back to remaining sitemap URLs so capped crawls cover primary navigation.
      const bfsQueue: QueueCandidate[] = [];
      const sitemapFallbackQueue: QueueCandidate[] = [];
      const visitedNormalized = new Set<string>();
      const queuedNormalized = new Set<string>();
      const excludedByDepthNorms = new Set<string>();

      const enqueueCandidate = (candidate: QueueCandidate) => {
        if (candidate.depth > maxDepth) {
          excludedByDepthNorms.add(candidate.normalizedUrl);
          return;
        }
        if (
          visitedNormalized.has(candidate.normalizedUrl) ||
          queuedNormalized.has(candidate.normalizedUrl)
        ) {
          return;
        }
        queuedNormalized.add(candidate.normalizedUrl);
        if (candidate.discoveredFrom === "sitemap") {
          sitemapFallbackQueue.push(candidate);
        } else {
          bfsQueue.push(candidate);
        }
      };

      enqueueCandidate({
        url: site.baseUrl,
        normalizedUrl: normalizeUrlForComparison(site.baseUrl),
        depth: 0,
        discoveredFrom: "seed",
      });

      for (const smUrl of sitemapRawUrls) {
        enqueueCandidate({
          url: smUrl,
          normalizedUrl: normalizeUrlForComparison(smUrl),
          depth: 1,
          discoveredFrom: "sitemap",
        });
      }

      const delayMs =
        options.politenessDelayMs ??
        Math.max(100, Math.round((robots?.crawlDelaySeconds ?? 0) * 1000));
      const crawlDeadlineMs =
        typeof options.maxDurationMs === "number" && options.maxDurationMs > 0
          ? Date.now() + options.maxDurationMs
          : null;

      const pageRows: Array<typeof crawledPages.$inferInsert> = [];
      const inboundCountMap = new Map<string, number>();
      const techHintsAggregate = new Set<string>();
      let totalRequestsMade = 0;
      let failedRequestsCount = 0;
      let totalBytesTransferred = 0;

      while (
        (bfsQueue.length > 0 || sitemapFallbackQueue.length > 0) &&
        pageRows.length < maxPages
      ) {
        if (crawlDeadlineMs !== null && Date.now() >= crawlDeadlineMs) {
          break;
        }
        const candidate =
          bfsQueue.length > 0
            ? bfsQueue.shift()!
            : sitemapFallbackQueue.shift()!;
        if (
          candidate.depth > maxDepth ||
          visitedNormalized.has(candidate.normalizedUrl) ||
          (candidate.discoveredFrom === "sitemap" &&
            excludedByDepthNorms.has(candidate.normalizedUrl))
        ) {
          continue;
        }
        visitedNormalized.add(candidate.normalizedUrl);

        const parsedTarget = new URL(candidate.url);
        const pathAndSearch = `${parsedTarget.pathname}${parsedTarget.search}`;
        const robotsCheck = robots
          ? robots.isAllowed(pathAndSearch)
          : { allowed: true, matchedRule: null };
        const inSitemap = sitemapNormalizedSet.has(candidate.normalizedUrl);

        if (!robotsCheck.allowed) {
          pageRows.push({
            workspaceId: scope.workspaceId,
            siteId: site.id,
            auditId,
            url: candidate.url,
            normalizedUrl: candidate.normalizedUrl,
            requestedUrl: candidate.url,
            depth: candidate.depth,
            discoveredFrom: candidate.discoveredFrom,
            inSitemap,
            blockedByRobots: true,
            robotsMatchedRule: robotsCheck.matchedRule,
            statusCode: null,
            indexability: "blocked_by_robots",
          });
          continue;
        }

        if (pageRows.length > 0 && delayMs > 0) {
          await sleep(delayMs);
        }

        try {
          totalRequestsMade += 1;
          const res = await safeFetch(candidate.url, fetchOpts);
          totalBytesTransferred += res.body.length;
          if (res.statusCode >= 500 || res.statusCode === 310) {
            failedRequestsCount += 1;
          }
          const finalNorm = normalizeUrlForComparison(res.finalUrl);
          visitedNormalized.add(finalNorm);
          const contentType = res.headers["content-type"] ?? null;
          const xRobotsTag = res.headers["x-robots-tag"] ?? null;
          const isHtml =
            !contentType ||
            contentType.toLowerCase().includes("text/html") ||
            contentType.toLowerCase().includes("application/xhtml+xml");

          if (!isHtml) {
            pageRows.push({
              workspaceId: scope.workspaceId,
              siteId: site.id,
              auditId,
              url: res.finalUrl,
              normalizedUrl: finalNorm,
              requestedUrl: candidate.url,
              depth: candidate.depth,
              discoveredFrom: candidate.discoveredFrom,
              inSitemap: inSitemap || sitemapNormalizedSet.has(finalNorm),
              blockedByRobots: false,
              statusCode: res.statusCode,
              contentType,
              responseTimeMs: res.responseTimeMs,
              contentLengthBytes: res.body.length,
              redirectChain: res.redirectChain,
              xRobotsTag,
              indexability:
                res.statusCode >= 200 && res.statusCode < 300
                  ? "indexable"
                  : "non_200",
            });
            continue;
          }

          const html = res.body.toString("utf8");
          const extracted = extractHtmlSignals(html, res.finalUrl);
          for (const hint of extracted.detectedTechHints) {
            techHintsAggregate.add(hint);
          }

          const internalNormalizedOut: string[] = [];
          const targetOutSeen = new Set<string>();
          for (const outUrl of extracted.internalLinksOut) {
            const outNorm = normalizeUrlForComparison(outUrl);
            if (!targetOutSeen.has(outNorm)) {
              targetOutSeen.add(outNorm);
              internalNormalizedOut.push(outNorm);
              inboundCountMap.set(
                outNorm,
                (inboundCountMap.get(outNorm) ?? 0) + 1,
              );
            }
            if (candidate.depth + 1 <= maxDepth) {
              enqueueCandidate({
                url: outUrl,
                normalizedUrl: outNorm,
                depth: candidate.depth + 1,
                discoveredFrom: "internal_link",
              });
            } else {
              excludedByDepthNorms.add(outNorm);
            }
          }

          // Respect nofollow directive for crawling? We do NOT bypass auth; private 401/403 pages aren't retried
          const indexability: PageIndexability = computePageIndexability({
            blockedByRobots: false,
            statusCode: res.statusCode,
            xRobotsTag,
            metaRobots: extracted.metaRobots,
            canonicalNormalized: extracted.canonicalNormalized,
            pageNormalizedUrl: finalNorm,
          });

          pageRows.push({
            workspaceId: scope.workspaceId,
            siteId: site.id,
            auditId,
            url: res.finalUrl,
            normalizedUrl: finalNorm,
            requestedUrl: candidate.url,
            depth: candidate.depth,
            discoveredFrom: candidate.discoveredFrom,
            inSitemap: inSitemap || sitemapNormalizedSet.has(finalNorm),
            blockedByRobots: false,
            statusCode: res.statusCode,
            contentType,
            responseTimeMs: res.responseTimeMs,
            contentLengthBytes: res.body.length,
            redirectChain: res.redirectChain,
            xRobotsTag,
            metaRobots: extracted.metaRobots,
            indexability,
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
            internalLinksOut: internalNormalizedOut,
            externalLinksCount: extracted.externalLinksCount,
            inlinksCount: 0,
            wordCount: extracted.wordCount,
            contentHash: extracted.contentHash,
            structuredDataTypes: extracted.structuredDataTypes,
            structuredDataErrors: extracted.structuredDataErrors,
            structuredDataIssues: extracted.structuredDataIssues,
            htmlLang: extracted.htmlLang,
            htmlDir: extracted.htmlDir,
            hasViewport: extracted.hasViewport,
            detectedTechHints: extracted.detectedTechHints,
            technicalSignals: extracted.technicalSignals,
          });
        } catch (err) {
          failedRequestsCount += 1;
          pageRows.push({
            workspaceId: scope.workspaceId,
            siteId: site.id,
            auditId,
            url: candidate.url,
            normalizedUrl: candidate.normalizedUrl,
            requestedUrl: candidate.url,
            depth: candidate.depth,
            discoveredFrom: candidate.discoveredFrom,
            inSitemap,
            blockedByRobots: false,
            statusCode: null,
            fetchError:
              err instanceof Error ? err.message.slice(0, 500) : "خطای دریافت",
            indexability: "fetch_error",
          });
        }
      }

      recomputeShortestClickDepths(pageRows, site.baseUrl);
      for (const row of pageRows) {
        row.inlinksCount = inboundCountMap.get(row.normalizedUrl) ?? 0;
      }

      for (let i = 0; i < pageRows.length; i += 100) {
        const batch = pageRows.slice(i, i + 100);
        await this.db.insert(crawledPages).values(batch);
      }

      const detectedTechHints = Array.from(techHintsAggregate);
      const crawlTruncated =
        bfsQueue.length > 0 || sitemapFallbackQueue.length > 0;
      const crawlMetadata: AuditCrawlMetadata = {
        robotsFound,
        robotsFetchError,
        sitemapUrlsFound: sitemapNormalizedSet.size,
        sitemapErrors,
        detectedTechHints,
        crawlTruncated,
        totalRequestsMade,
        failedRequestsCount,
        totalBytesTransferred,
      };

      const analysis = await this.analysisService.evaluateAndPersistAudit(
        scope,
        auditId,
        crawlMetadata,
      );

      await this.db
        .update(audits)
        .set({
          status: "completed",
          finishedAt: new Date(),
          pagesCrawled: pageRows.length,
          crawlMetadata,
          summaryCounts: analysis.summaryCounts,
        })
        .where(eq(audits.id, auditId));

      await this.db
        .update(sites)
        .set({
          lastAuditId: auditId,
          lastAuditStatus: "completed",
          detectedTech: detectedTechHints,
          updatedAt: new Date(),
        })
        .where(eq(sites.id, site.id));

      const notificationRows: Array<typeof notifications.$inferInsert> = [
        {
          workspaceId: scope.workspaceId,
          userId: scope.userId,
          type: "audit_completed",
          title: `بررسی سایت ${site.domain} تکمیل شد`,
          body: `${pageRows.length} صفحه خزش شد · ${analysis.summaryCounts.newCount} یافته جدید، ${analysis.summaryCounts.critical} بحرانی، ${analysis.summaryCounts.resolvedCount} رفع‌شده.`,
          link: `/dashboard/sites/${site.id}`,
        },
      ];

      const hasNewCritical = analysis.findings.some(
        (f) => f.severity === "critical" && f.detectedState === "new",
      );
      if (hasNewCritical) {
        notificationRows.push({
          workspaceId: scope.workspaceId,
          userId: scope.userId,
          type: "new_critical_findings",
          title: `هشدار بحرانی جدید در ${site.domain}`,
          body: `تعداد ${analysis.summaryCounts.critical} خطای بحرانی نیازمند رسیدگی فوری شناسایی شد.`,
          link: `/dashboard/sites/${site.id}`,
        });
      }

      await this.db.insert(notifications).values(notificationRows);

      return {
        auditId,
        siteId: site.id,
        pagesCrawled: pageRows.length,
        robotsFound,
        sitemapUrlsFound: sitemapNormalizedSet.size,
        sitemapErrors,
        detectedTechHints,
        summaryCounts: analysis.summaryCounts,
      };
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message.slice(0, 500) : "خطا در اجرای خزش";
      await this.db
        .update(audits)
        .set({
          status: "failed",
          finishedAt: new Date(),
          errorMessage,
        })
        .where(eq(audits.id, auditId));

      await this.db
        .update(sites)
        .set({
          lastAuditId: auditId,
          lastAuditStatus: "failed",
          updatedAt: new Date(),
        })
        .where(eq(sites.id, site.id));

      await this.db.insert(notifications).values({
        workspaceId: scope.workspaceId,
        userId: scope.userId,
        type: "audit_failed",
        title: `خزش سایت ${site.domain} ناموفق بود`,
        body: errorMessage,
        link: `/dashboard/sites/${site.id}`,
      });

      throw err;
    }
  }
}
