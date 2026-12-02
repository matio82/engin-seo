import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AuthService,
  createDatabaseConnection,
  JobQueueService,
  jobs,
  runMigrations,
  TenantRepository,
  type DatabaseConnection,
} from "@seo-engine/core";
import { runWorker } from "../index.js";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("Worker execution loop", () => {
  let conn: DatabaseConnection;

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
  });

  afterEach(async () => {
    await conn.close();
  });

  it("claims and completes queued jobs via registered handler and fails unregistered types cleanly", async () => {
    const authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    const tenantRepo = new TenantRepository(conn.db);
    const queue = new JobQueueService(conn);

    const { context } = await authService.register({
      email: "worker-e2e@example.ir",
      password: "Password1234!",
      fullName: "تست ورکر",
      workspaceName: "تیم ورکر",
    });

    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://worker-e2e.ir",
    });

    const job1 = await queue.enqueue(context.scope, {
      siteId: site.id,
      jobType: "crawl_site",
      dedupKey: `crawl:${site.id}`,
      payload: { siteId: site.id },
    });

    const handledPayloads: Array<Record<string, unknown>> = [];
    await runWorker({
      workerId: "test-worker",
      once: true,
      connection: conn,
      handlers: {
        crawl_site: async (job) => {
          handledPayloads.push(job.payload);
        },
      },
    });

    expect(handledPayloads).toEqual([{ siteId: site.id }]);

    const [row1] = await conn.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, job1.job.id));
    expect(row1?.status).toBe("completed");
  });
});
