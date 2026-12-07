import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AnalyzeZipService,
  createDatabaseConnection,
  GscOAuthService,
  GscSyncService,
  JobQueueService,
  loadWorkspaceEnvOnce,
  redactSensitiveData,
  runMigrations,
  SchedulerService,
  SeoCrawlerService,
  type ClaimedJob,
  type CrawlSiteOptions,
  type DatabaseConnection,
  type JobType,
  type TenantScope,
  type WorkspaceRole,
} from "@seo-engine/core";

loadWorkspaceEnvOnce();

export type JobHandler = (job: ClaimedJob) => Promise<void>;

export interface WorkerOptions {
  workerId?: string;
  pollIntervalMs?: number;
  leaseSeconds?: number;
  once?: boolean;
  connection?: DatabaseConnection;
  handlers?: Partial<Record<JobType, JobHandler>>;
}

export function createDefaultJobHandlers(
  conn: DatabaseConnection,
): Partial<Record<JobType, JobHandler>> {
  const crawler = new SeoCrawlerService(conn.db);
  const zipAnalyzer = new AnalyzeZipService(conn.db);
  const gscSync = new GscSyncService(conn.db, new GscOAuthService(conn.db));

  return {
    crawl_site: async (job) => {
      const payload = job.payload as {
        siteId?: unknown;
        auditId?: unknown;
        userId?: unknown;
        role?: unknown;
        maxDepth?: unknown;
      };

      const siteId =
        typeof payload.siteId === "string" ? payload.siteId : job.site_id;
      if (!siteId) {
        throw new Error("Missing siteId in crawl_site job payload.");
      }

      const scope: TenantScope = {
        workspaceId: job.workspace_id,
        userId: typeof payload.userId === "string" ? payload.userId : "worker",
        role:
          typeof payload.role === "string"
            ? (payload.role as WorkspaceRole)
            : "owner",
      };

      const crawlOpts: CrawlSiteOptions = {};
      if (typeof payload.auditId === "string") {
        crawlOpts.existingAuditId = payload.auditId;
      }
      if (typeof payload.maxDepth === "number") {
        crawlOpts.maxDepth = payload.maxDepth;
      }

      await crawler.crawlSite(scope, siteId, crawlOpts);
    },
    analyze_zip: async (job) => {
      const payload = job.payload as {
        siteId?: unknown;
        archivePath?: unknown;
        preferredFramework?: unknown;
        userId?: unknown;
        role?: unknown;
      };
      const siteId =
        typeof payload.siteId === "string" ? payload.siteId : job.site_id;
      if (!siteId || typeof payload.archivePath !== "string") {
        throw new Error("Missing siteId or archivePath in analyze_zip payload.");
      }
      const scope: TenantScope = {
        workspaceId: job.workspace_id,
        userId: typeof payload.userId === "string" ? payload.userId : "worker",
        role:
          typeof payload.role === "string"
            ? (payload.role as WorkspaceRole)
            : "owner",
      };
      const zipBuffer = await fs.readFile(payload.archivePath);
      const analyzeOpts: { preferredFramework?: string } = {};
      if (typeof payload.preferredFramework === "string") {
        analyzeOpts.preferredFramework = payload.preferredFramework;
      }
      await zipAnalyzer.analyzeArchiveBuffer(
        scope,
        siteId,
        zipBuffer,
        analyzeOpts,
      );
    },
    sync_gsc: async (job) => {
      const payload = job.payload as {
        siteId?: unknown;
        userId?: unknown;
        role?: unknown;
      };
      const siteId =
        typeof payload.siteId === "string" ? payload.siteId : job.site_id;
      if (!siteId) {
        throw new Error("Missing siteId in sync_gsc job payload.");
      }
      const scope: TenantScope = {
        workspaceId: job.workspace_id,
        userId: typeof payload.userId === "string" ? payload.userId : "worker",
        role:
          typeof payload.role === "string"
            ? (payload.role as WorkspaceRole)
            : "owner",
      };
      await gscSync.syncSite(scope, siteId);
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runWorker(options: WorkerOptions = {}): Promise<void> {
  const workerId =
    options.workerId ?? `${os.hostname()}-${process.pid}-${Date.now()}`;
  const pollIntervalMs =
    options.pollIntervalMs ??
    Number.parseInt(process.env.WORKER_POLL_INTERVAL_MS ?? "3000", 10);
  const leaseSeconds =
    options.leaseSeconds ??
    Number.parseInt(process.env.WORKER_JOB_LEASE_SECONDS ?? "120", 10);

  const ownsConnection = !options.connection;
  const conn = options.connection ?? (await createDatabaseConnection());
  if (ownsConnection) {
    await runMigrations(conn);
  }

  const handlers: Partial<Record<JobType, JobHandler>> = {
    ...createDefaultJobHandlers(conn),
    ...options.handlers,
  };
  const queue = new JobQueueService(conn);
  const scheduler = new SchedulerService(conn);

  let stopping = false;
  const handleSignal = (signal: string) => {
    console.log(`[worker:${workerId}] Received ${signal}, shutting down...`);
    stopping = true;
  };

  process.once("SIGINT", () => handleSignal("SIGINT"));
  process.once("SIGTERM", () => handleSignal("SIGTERM"));

  console.log(`[worker:${workerId}] Started (dialect=${conn.dialect})`);

  try {
    let ticks = 0;
    while (!stopping) {
      if (ticks % 20 === 0) {
        const dispatch = await scheduler.dispatchDueScheduledAudits();
        if (dispatch.enqueued > 0) {
          console.log(
            `[worker:${workerId}] Dispatched ${dispatch.enqueued} scheduled audit(s).`,
          );
        }
      }
      if (ticks % 10 === 0) {
        const reclaimed = await queue.reclaimExpiredLeases(leaseSeconds);
        if (reclaimed > 0) {
          console.log(
            `[worker:${workerId}] Reclaimed ${reclaimed} expired job lease(s).`,
          );
        }
      }
      ticks += 1;

      const claimToken = `${workerId}:${crypto.randomUUID()}`;
      const job = await queue.claimNext(claimToken);
      if (job) {
        const handler = handlers[job.job_type];
        if (!handler) {
          await queue.fail(
            job.id,
            claimToken,
            `No registered handler for job_type=${job.job_type}`,
            60,
          );
        } else {
          const heartbeatMs = Math.max(
            1000,
            Math.floor((Math.max(10, leaseSeconds) * 1000) / 3),
          );
          const heartbeat = setInterval(() => {
            void queue.renewLease(job.id, claimToken).catch(() => false);
          }, heartbeatMs);
          heartbeat.unref?.();

          try {
            await handler(job);
            await queue.complete(job.id, claimToken);
          } catch (err) {
            const safeErr = redactSensitiveData(err);
            const message =
              err instanceof Error ? err.message : JSON.stringify(safeErr);
            await queue.fail(job.id, claimToken, message);
          } finally {
            clearInterval(heartbeat);
          }
        }
      }

      if (options.once) {
        break;
      }

      if (!job && !stopping) {
        await sleep(pollIntervalMs);
      }
    }
  } finally {
    if (ownsConnection) {
      await conn.close();
    }
    console.log(`[worker:${workerId}] Stopped cleanly.`);
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const once = process.argv.includes("--once");
  runWorker({ once }).catch((err) => {
    console.error("Worker fatal error:", redactSensitiveData(err));
    process.exitCode = 1;
  });
}
