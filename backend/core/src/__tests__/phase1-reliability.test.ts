import http from "node:http";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AuthService,
  CompetitorBenchmarkService,
  createDatabaseConnection,
  gscSearchMetrics,
  gscSyncBatches,
  gscUrlInspections,
  GscOAuthService,
  GscSyncService,
  hashRateLimitKey,
  isBlockedIpAddress,
  JobQueueService,
  jobs,
  PostgresRateLimiter,
  rateLimits,
  resolveHealthyGscBatch,
  runMigrations,
  SeoCrawlerService,
  sites,
  TenantRepository,
  workspaces,
  type DatabaseConnection,
  type GscApiTransport,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("Phase 1 Reliability Fixes (Rate Limiter, Job Queue, GSC History, Crawler Depth, Competitor Sub-Scores)", () => {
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

  it("enforces atomic PostgreSQL rate limiting across concurrent workers, separates IP vs account limits, and cleans up expired windows", async () => {
    const workerA = new PostgresRateLimiter(conn.db, 4, 60_000, { cleanupEveryCalls: 0 });
    const workerB = new PostgresRateLimiter(conn.db, 4, 60_000, { cleanupEveryCalls: 0 });

    // Fire 10 concurrent requests across two independent rate limiter instances
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        (idx % 2 === 0 ? workerA : workerB).consume("concurrent:key"),
      ),
    );

    const allowedCount = results.filter((r) => r.allowed).length;
    const deniedCount = results.filter((r) => !r.allowed).length;
    expect(allowedCount).toBe(4);
    expect(deniedCount).toBe(6);

    // Expired DB window resets atomically using PostgreSQL NOW() and cleanupExpired purges stale rows
    await workerA.consume("expiring:key");
    await conn.executeRawSql(
      `UPDATE rate_limits SET reset_at = NOW() - INTERVAL '5 seconds' WHERE key = $1`,
      ["expiring:key"],
    );
    const cleaned = await workerB.cleanupExpired();
    expect(cleaned).toBeGreaterThanOrEqual(1);
    const remainingRows = await conn.db
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.key, "expiring:key"));
    expect(remainingRows).toHaveLength(0);

    // AuthService enforces separate IP and Account limits in PostgreSQL
    await authService.register({
      email: "target@example.ir",
      password: "StrongPassword123!",
      fullName: "کاربر هدف",
      workspaceName: "تیم امن",
    });

    const strictAuth = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
      ipRateLimiter: new PostgresRateLimiter(conn.db, 20, 60_000),
      accountRateLimiter: new PostgresRateLimiter(conn.db, 3, 60_000),
    });

    // 3 failed logins from 3 different IPs still lock the account independently of IP
    for (let i = 1; i <= 3; i += 1) {
      await expect(
        strictAuth.login(
          { email: "target@example.ir", password: "WrongPassword!" },
          { ipAddress: `198.51.100.${i}` },
        ),
      ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", statusCode: 401 });
    }

    await expect(
      strictAuth.login(
        { email: "target@example.ir", password: "StrongPassword123!" },
        { ipAddress: "198.51.100.99" },
      ),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", statusCode: 429 });

    // Rate-limit keys in DB must be HMAC-hashed (no raw email or IP PII stored)
    const storedLimitRows = await conn.db.select().from(rateLimits);
    for (const r of storedLimitRows) {
      expect(r.key).not.toContain("target@example.ir");
      expect(r.key).not.toContain("198.51.100.");
    }

    // Successful login resets ONLY the account limiter, preserving the shared IP limiter
    await authService.register({
      email: "shared-nat@example.ir",
      password: "StrongPassword123!",
      fullName: "کاربر نات",
      workspaceName: "تیم نات",
    });
    const sharedIp = "203.0.113.55";
    await expect(
      strictAuth.login(
        { email: "nonexistent-probe@example.ir", password: "Bad" },
        { ipAddress: sharedIp },
      ),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", statusCode: 401 });

    await strictAuth.login(
      { email: "shared-nat@example.ir", password: "StrongPassword123!" },
      { ipAddress: sharedIp },
    );

    const hashedIpKey = hashRateLimitKey("login:ip", sharedIp, TEST_SECRET);
    const [ipRowAfterSuccess] = await conn.db
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.key, hashedIpKey));
    expect(ipRowAfterSuccess?.count).toBeGreaterThanOrEqual(2);
  });

  it("enforces atomic enqueue workspace quota, renews active job leases, and resolves healthy GSC batch past 20 failed syncs", async () => {
    const { context } = await authService.register({
      email: "atomic-cap@example.ir",
      password: "Password1234!",
      fullName: "تست ظرفیت اتمیک",
      workspaceName: "تیم ظرفیت",
    });
    await conn.db
      .update(workspaces)
      .set({ maxConcurrentJobs: 2 })
      .where(eq(workspaces.id, context.scope.workspaceId));

    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://atomic-cap.ir",
    });

    const queue = new JobQueueService(conn);
    const enqueueAttempts = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        queue.enqueue(context.scope, {
          siteId: site.id,
          jobType: "crawl_site",
          dedupKey: `cap-test:${site.id}:${i}`,
          payload: { siteId: site.id },
        }),
      ),
    );
    const succeeded = enqueueAttempts.filter((r) => r.status === "fulfilled");
    const quotaRejected = enqueueAttempts.filter((r) => r.status === "rejected");
    expect(succeeded).toHaveLength(2);
    expect(quotaRejected).toHaveLength(3);

    // Lease renewal prevents reclaimExpiredLeases from stealing a live job
    const claimed = await queue.claimNext("worker-live:lease-1");
    expect(claimed).not.toBeNull();
    await conn.executeRawSql(
      `UPDATE jobs SET locked_at = NOW() - INTERVAL '90 seconds' WHERE id = $1`,
      [claimed!.id],
    );
    const renewed = await queue.renewLease(claimed!.id, "worker-live:lease-1");
    expect(renewed).toBe(true);
    const reclaimed = await queue.reclaimExpiredLeases(60);
    expect(reclaimed).toBe(0);

    // resolveHealthyGscBatch locates the latest complete batch even after 25 failed/partial syncs
    const [healthyComplete] = await conn.db
      .insert(gscSyncBatches)
      .values({
        workspaceId: context.scope.workspaceId,
        siteId: site.id,
        dateRangeStart: "2026-11-01",
        dateRangeEnd: "2026-11-30",
        status: "complete",
        metricsCount: 15,
        inspectionsCount: 5,
        fetchedAt: new Date(Date.now() - 3600_000),
      })
      .returning();

    for (let i = 0; i < 25; i += 1) {
      await conn.db.insert(gscSyncBatches).values({
        workspaceId: context.scope.workspaceId,
        siteId: site.id,
        dateRangeStart: "2026-11-01",
        dateRangeEnd: "2026-11-30",
        status: i % 2 === 0 ? "failed" : "partial",
        metricsCount: i % 2 === 0 ? 0 : 2,
        inspectionsCount: 0,
        fetchedAt: new Date(Date.now() - (25 - i) * 60_000),
      });
    }

    const resolved = await resolveHealthyGscBatch(
      conn.db,
      context.scope.workspaceId,
      site.id,
    );
    expect(resolved?.id).toBe(healthyComplete!.id);
  });

  it("prevents stale worker from completing or failing a job whose lease was reclaimed by another worker", async () => {
    const { context } = await authService.register({
      email: "queue-atomic@example.ir",
      password: "Password1234!",
      fullName: "تست صف اتمیک",
      workspaceName: "تیم صف",
    });
    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://atomic-queue.ir",
    });

    const queue = new JobQueueService(conn);
    const enq = await queue.enqueue(context.scope, {
      siteId: site.id,
      jobType: "crawl_site",
      dedupKey: `atomic:${site.id}`,
      payload: { siteId: site.id },
      maxAttempts: 3,
    });

    const c1 = await queue.claimById(enq.job.id, "worker-1");
    expect(c1?.locked_by).toBe("worker-1");

    // Expire worker-1 lease and reclaim + re-claim by worker-2
    await conn.executeRawSql(
      `UPDATE jobs SET locked_at = NOW() - INTERVAL '300 seconds' WHERE id = $1`,
      [enq.job.id],
    );
    expect(await queue.reclaimExpiredLeases(120)).toBe(1);

    const c2 = await queue.claimById(enq.job.id, "worker-2");
    expect(c2?.locked_by).toBe("worker-2");

    // Stale worker-1 cannot complete or fail worker-2's active job
    expect(await queue.complete(enq.job.id, "worker-1")).toBe(false);
    expect(await queue.fail(enq.job.id, "worker-1", "stale error")).toBe("lost_lock");
    expect(await queue.releaseLease(enq.job.id, "worker-1")).toBe(false);

    const [activeRow] = await conn.db.select().from(jobs).where(eq(jobs.id, enq.job.id));
    expect(activeRow?.status).toBe("running");
    expect(activeRow?.lockedBy).toBe("worker-2");

    // Active owner worker-2 completes atomically
    expect(await queue.complete(enq.job.id, "worker-2")).toBe(true);
  });

  it("preserves historical GSC sync batches and keeps healthy data intact when subsequent syncs are partial or failed", async () => {
    const { context } = await authService.register({
      email: "gsc-history@example.ir",
      password: "Password1234!",
      fullName: "تست تاریخچه",
      workspaceName: "تیم سرچ کنسول",
    });
    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://gsc-hist.ir",
    });

    let mode: "complete" | "partial" | "failed" = "complete";
    const mockTransport: GscApiTransport = {
      async exchangeCode() {
        return {
          access_token: "tok-1",
          refresh_token: "ref-1",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/webmasters.readonly",
        };
      },
      async refreshAccessToken() {
        return { access_token: "tok-1", expires_in: 3600 };
      },
      async fetchUserEmail() {
        return "owner@gsc-hist.ir";
      },
      async listSites() {
        return [{ siteUrl: "sc-domain:gsc-hist.ir", permissionLevel: "siteOwner" }];
      },
      async querySearchAnalytics(_tok, _prop, body) {
        if (mode === "failed") {
          throw new Error("GSC 503 Service Unavailable");
        }
        if (body.dimensions.length === 1 && body.dimensions[0] === "page") {
          return [
            {
              keys: [mode === "complete" ? "https://gsc-hist.ir/healthy" : "https://gsc-hist.ir/partial-only"],
              clicks: mode === "complete" ? 120 : 10,
              impressions: mode === "complete" ? 2000 : 100,
              ctr: 0.06,
              position: 4.2,
            },
          ];
        }
        return [
          {
            keys: ["کفش چرم", mode === "complete" ? "https://gsc-hist.ir/healthy" : "https://gsc-hist.ir/partial-only"],
            clicks: 40,
            impressions: 500,
            ctr: 0.08,
            position: 6.1,
          },
        ];
      },
      async inspectUrl(_tok, _prop, inspectionUrl) {
        if (mode === "partial") {
          throw new Error("Inspection quota exceeded");
        }
        return {
          inspectionResult: {
            indexStatusResult: {
              verdict: "PASS",
              coverageState: "Submitted and indexed",
              indexingState: "INDEXING_ALLOWED",
              googleCanonical: inspectionUrl,
              userCanonical: inspectionUrl,
            },
          },
        };
      },
    };

    const oauth = new GscOAuthService(conn.db, {
      clientId: "cid",
      clientSecret: "csec",
      redirectUri: "http://localhost:3000/api/integrations/gsc/callback",
      stateSecret: TEST_SECRET,
      tokenEncryptionKey: TEST_SECRET,
      transport: mockTransport,
    });
    const { authUrl, nonce } = await oauth.createAuthorizationUrl(context.scope, site.id);
    const stateToken = new URL(authUrl).searchParams.get("state")!;
    await oauth.completeCallback({ code: "auth-code", stateToken, expectedNonce: nonce });

    const syncSvc = new GscSyncService(conn.db, oauth, mockTransport);

    // 1. Healthy complete sync
    const res1 = await syncSvc.syncSite(context.scope, site.id, { inspectLimit: 2 });
    expect(res1.syncStatus).toBe("complete");
    expect(res1.overview.totals.clicks).toBe(120);

    // 2. Partial sync (inspection fails) -> healthy batch 1 data stays active & old rows are preserved
    mode = "partial";
    const res2 = await syncSvc.syncSite(context.scope, site.id, { inspectLimit: 2 });
    expect(res2.syncStatus).toBe("partial");
    expect(res2.overview.totals.clicks).toBe(120); // Still serves complete batch 1!
    expect(res2.overview.topPages[0]?.url).toBe("https://gsc-hist.ir/healthy");

    // 3. Failed sync (analytics fails) -> throws, records failed batch, preserves previous data
    mode = "failed";
    await expect(
      syncSvc.syncSite(context.scope, site.id, { inspectLimit: 2 }),
    ).rejects.toThrow("GSC 503");

    const overviewAfterFailure = await syncSvc.getSiteGscOverview(context.scope, site.id);
    expect(overviewAfterFailure.totals.clicks).toBe(120);
    expect(overviewAfterFailure.syncHistory?.map((b) => b.status)).toEqual([
      "failed",
      "partial",
      "complete",
    ]);

    const allStoredMetrics = await conn.db
      .select()
      .from(gscSearchMetrics)
      .where(eq(gscSearchMetrics.siteId, site.id));
    expect(allStoredMetrics.length).toBe(4); // 2 batches x (1 page + 1 query) — zero deletion
    const allBatches = await conn.db
      .select()
      .from(gscSyncBatches)
      .where(eq(gscSyncBatches.siteId, site.id));
    expect(allBatches).toHaveLength(3);
    const allInspections = await conn.db
      .select()
      .from(gscUrlInspections)
      .where(eq(gscUrlInspections.siteId, site.id));
    expect(allInspections.length).toBeGreaterThanOrEqual(1);
  });

  it("enforces crawler maxDepth uniformly across both internal links and sitemap URLs, and computes decomposed competitor sub-scores", async () => {
    let origin = "";
    const server = http.createServer((req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
      if (urlPath === "/robots.txt") {
        res.setHeader("Content-Type", "text/plain");
        res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
        return;
      }
      if (urlPath === "/sitemap.xml") {
        res.setHeader("Content-Type", "application/xml");
        res.end(`<?xml version="1.0" encoding="UTF-8"?>
          <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
            <url><loc>${origin}/</loc></url>
            <url><loc>${origin}/lvl1</loc></url>
            <url><loc>${origin}/lvl2</loc></url>
            <url><loc>${origin}/orphan</loc></url>
          </urlset>`);
        return;
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      if (urlPath === "/") {
        res.end(`<html><head><title>Home</title><meta name="description" content="Home description text for testing SEO"/></head><body><h1>Home</h1><a href="/lvl1">L1</a></body></html>`);
        return;
      }
      if (urlPath === "/lvl1") {
        res.end(`<html><head><title>Level 1</title></head><body><h1>L1</h1><a href="/lvl2">L2</a></body></html>`);
        return;
      }
      if (urlPath === "/lvl2") {
        res.end(`<html><head><title>Level 2</title></head><body><h1>L2</h1></body></html>`);
        return;
      }
      res.end(`<html><head><title>Orphan</title></head><body><h1>Orphan</h1></body></html>`);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    origin = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 80}`;

    try {
      const { context } = await authService.register({
        email: "depth-comp@example.ir",
        password: "Password1234!",
        fullName: "تست عمق",
        workspaceName: "تیم عمق",
      });
      const site = await tenantRepo.createSite(context.scope, {
        baseUrl: "https://depth-demo.ir",
      });
      await conn.db
        .update(sites)
        .set({
          baseUrl: origin,
          ownershipStatus: "verified",
          verifiedAt: new Date(),
        })
        .where(eq(sites.id, site.id));

      const crawler = new SeoCrawlerService(conn.db);
      const localFetch = {
        validateInitialUrl: (raw: string) => new URL(raw),
        isBlockedIp: (ip: string) => (ip === "127.0.0.1" ? false : isBlockedIpAddress(ip)),
        dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
      };

      // maxDepth = 0 must crawl ONLY "/" (not /lvl1, /lvl2, or /orphan from sitemap.xml)
      const crawl0 = await crawler.crawlSite(context.scope, site.id, {
        maxDepth: 0,
        politenessDelayMs: 0,
        fetchOptions: localFetch,
      });
      const pages0 = await tenantRepo.listCrawledPages(context.scope, crawl0.auditId);
      expect(pages0.map((p) => new URL(p.url).pathname)).toEqual(["/"]);

      // maxDepth = 1 must NOT crawl /lvl2 even though /lvl2 is listed in sitemap.xml
      const crawl1 = await crawler.crawlSite(context.scope, site.id, {
        maxDepth: 1,
        politenessDelayMs: 0,
        fetchOptions: localFetch,
      });
      const pages1 = await tenantRepo.listCrawledPages(context.scope, crawl1.auditId);
      const paths1 = pages1.map((p) => new URL(p.url).pathname);
      expect(paths1).toContain("/");
      expect(paths1).toContain("/lvl1");
      expect(paths1).not.toContain("/lvl2");

      // Competitor Benchmark produces decomposed explainable subScores
      const compSvc = new CompetitorBenchmarkService(conn.db);
      const bench = await compSvc.benchmarkCompetitor(context.scope, site.id, {
        competitorUrl: "https://rival-depth.example/lvl1",
        fetchOptions: {
          validateInitialUrl: () => new URL(`${origin}/lvl1`),
          isBlockedIp: (ip: string) => (ip === "127.0.0.1" ? false : isBlockedIpAddress(ip)),
          dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
        },
      });
      expect(bench.comparisonSummary.scoringModelVersion).toBe(2);
      expect(bench.comparisonSummary.subScores).toHaveLength(6);
      const weightSum = (bench.comparisonSummary.subScores ?? []).reduce(
        (sum, s) => sum + s.weight,
        0,
      );
      expect(weightSum).toBeCloseTo(1, 5);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
