import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AuthService,
  createDatabaseConnection,
  GscOAuthService,
  JobQueueService,
  jobs,
  resolveDefaultMigrationsFolder,
  runMigrations,
  TenantRepository,
  type DatabaseConnection,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("PostgreSQL Job Queue", () => {
  let conn: DatabaseConnection;
  let authService: AuthService;
  let tenantRepo: TenantRepository;
  let queue: JobQueueService;

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
    authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    tenantRepo = new TenantRepository(conn.db);
    queue = new JobQueueService(conn);
  });

  afterEach(async () => {
    await conn.close();
  });

  it("prevents concurrent duplicate jobs, supports retries, dead-lettering, and lease recovery", async () => {
    const { context } = await authService.register({
      email: "worker-test@example.ir",
      password: "Password1234!",
      fullName: "تست صف",
      workspaceName: "ورکر تست",
    });

    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://queue-test.ir",
    });

    const first = await queue.enqueue(context.scope, {
      siteId: site.id,
      jobType: "crawl_site",
      dedupKey: `crawl:${site.id}`,
      payload: { siteId: site.id },
      maxAttempts: 2,
    });
    expect(first.enqueued).toBe(true);

    // Duplicate active dedupKey does not create a second pending job
    const dup = await queue.enqueue(context.scope, {
      siteId: site.id,
      jobType: "crawl_site",
      dedupKey: `crawl:${site.id}`,
      payload: { siteId: site.id },
    });
    expect(dup.enqueued).toBe(false);
    expect(dup.reason).toBe("DUPLICATE_ACTIVE_JOB");
    expect(dup.job.id).toBe(first.job.id);

    // Enforces workspace maxConcurrentJobs (default 2)
    const second = await queue.enqueue(context.scope, {
      siteId: site.id,
      jobType: "analyze_zip",
      dedupKey: `zip:${site.id}`,
      payload: { snapshotId: "s1" },
    });
    expect(second.enqueued).toBe(true);

    await expect(
      queue.enqueue(context.scope, {
        siteId: site.id,
        jobType: "crawl_site",
        dedupKey: `crawl:${site.id}:extra`,
        payload: {},
      }),
    ).rejects.toMatchObject({ code: "QUOTA_EXCEEDED", statusCode: 429 });

    // Claim first job
    const claimed1 = await queue.claimNext("worker-1");
    expect(claimed1?.id).toBe(first.job.id);
    expect(claimed1?.attempts).toBe(1);

    // Fail once -> requeued
    const failOutcome1 = await queue.fail(
      claimed1!.id,
      "worker-1",
      "Temporary timeout",
      0,
    );
    expect(failOutcome1).toBe("requeued");

    // Claim second job and test expired lease recovery
    const claimed2 = await queue.claimNext("worker-2");
    expect(claimed2).not.toBeNull();
    if (claimed2!.id === second.job.id) {
      await queue.complete(claimed2!.id, "worker-2");
    }

    // Backdate locked_at on a running job to test reclaimExpiredLeases
    const claimedRetry = await queue.claimNext("worker-1");
    expect(claimedRetry).not.toBeNull();
    await conn.executeRawSql(
      `UPDATE jobs SET locked_at = NOW() - INTERVAL '300 seconds' WHERE id = $1`,
      [claimedRetry!.id],
    );
    const reclaimedCount = await queue.reclaimExpiredLeases(120);
    expect(reclaimedCount).toBe(1);

    // Complete remaining job or verify dead-letter transition
    const [reclaimedRow] = await conn.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, claimedRetry!.id));
    expect(reclaimedRow?.status).toBe("dead"); // attempts == 2 == maxAttempts
  });

  it("claims a job atomically via claimById and resolves migrations & Vercel redirect fallback", async () => {
    const migrationsDir = resolveDefaultMigrationsFolder();
    expect(migrationsDir).toMatch(/drizzle$/);

    const { context } = await authService.register({
      email: "serverless-claim@example.ir",
      password: "Password1234!",
      fullName: "تست سروری",
      workspaceName: "ورک‌اسپیس سروری",
    });

    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://claim-test.ir",
    });

    const enqueued = await queue.enqueue(context.scope, {
      siteId: site.id,
      jobType: "crawl_site",
      dedupKey: `crawl:inline:${site.id}`,
      payload: { siteId: site.id },
    });
    expect(enqueued.enqueued).toBe(true);

    const claimed = await queue.claimById(enqueued.job.id, "serverless-1");
    expect(claimed?.id).toBe(enqueued.job.id);
    expect(claimed?.locked_by).toBe("serverless-1");

    // Second claimer cannot claim the same job twice
    const raceClaim = await queue.claimById(enqueued.job.id, "worker-2");
    expect(raceClaim).toBeNull();

    await queue.complete(enqueued.job.id, "serverless-1");

    const prevAppUrl = process.env.APP_URL;
    const prevRedirect = process.env.GOOGLE_GSC_REDIRECT_URI;
    const prevVercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL;
    try {
      delete process.env.APP_URL;
      delete process.env.GOOGLE_GSC_REDIRECT_URI;
      process.env.VERCEL_PROJECT_PRODUCTION_URL = "seo-pilot.vercel.app";
      const oauth = new GscOAuthService(conn.db);
      expect(oauth.getRedirectUri()).toBe(
        "https://seo-pilot.vercel.app/api/integrations/gsc/callback",
      );
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
      if (prevRedirect === undefined) delete process.env.GOOGLE_GSC_REDIRECT_URI;
      else process.env.GOOGLE_GSC_REDIRECT_URI = prevRedirect;
      if (prevVercelProd === undefined)
        delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
      else process.env.VERCEL_PROJECT_PRODUCTION_URL = prevVercelProd;
    }
  });
});
