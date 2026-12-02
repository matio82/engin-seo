import { and, desc, eq, sql } from "drizzle-orm";
import type { DatabaseConnection } from "../db/client.js";
import { jobs, workspaces } from "../db/schema.js";
import type { JobStatus, JobType, TenantScope } from "../domain/types.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { TenantError } from "../tenants/repository.js";

export interface EnqueueJobInput {
  siteId?: string | null;
  jobType: JobType;
  dedupKey: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  runAfter?: Date;
}

export interface EnqueueJobResult {
  enqueued: boolean;
  reason?: "DUPLICATE_ACTIVE_JOB";
  job: {
    id: string;
    workspaceId: string;
    siteId: string | null;
    jobType: JobType;
    dedupKey: string;
    status: JobStatus;
    attempts: number;
    maxAttempts: number;
  };
}

export type ClaimedJob = {
  id: string;
  workspace_id: string;
  site_id: string | null;
  job_type: JobType;
  dedup_key: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  run_after: string | Date;
  locked_at: string | Date | null;
  locked_by: string | null;
  last_error: string | null;
};

export class JobQueueService {
  private readonly auditLogger: SecurityAuditLogger;

  constructor(private readonly conn: DatabaseConnection) {
    this.auditLogger = new SecurityAuditLogger(conn.db);
  }

  async enqueue(
    scope: TenantScope,
    input: EnqueueJobInput,
  ): Promise<EnqueueJobResult> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر اجازه ثبت کار پس‌زمینه را ندارد.",
        "FORBIDDEN",
        403,
      );
    }

    const [ws] = await this.conn.db
      .select({ maxConcurrentJobs: workspaces.maxConcurrentJobs })
      .from(workspaces)
      .where(eq(workspaces.id, scope.workspaceId))
      .limit(1);

    if (!ws) {
      throw new TenantError("فضای کاری یافت نشد.", "NOT_FOUND", 404);
    }

    // Check active duplicate first so duplicate calls return cleanly instead of failing on quota
    const [existingActive] = await this.conn.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.dedupKey, input.dedupKey),
          sql`${jobs.status} IN ('pending', 'running')`,
        ),
      )
      .limit(1);

    if (existingActive) {
      return {
        enqueued: false,
        reason: "DUPLICATE_ACTIVE_JOB",
        job: {
          id: existingActive.id,
          workspaceId: existingActive.workspaceId,
          siteId: existingActive.siteId,
          jobType: existingActive.jobType,
          dedupKey: existingActive.dedupKey,
          status: existingActive.status,
          attempts: existingActive.attempts,
          maxAttempts: existingActive.maxAttempts,
        },
      };
    }

    const [activeCountRow] = await this.conn.db
      .select({ count: sql<number>`count(*)::int` })
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, scope.workspaceId),
          sql`${jobs.status} IN ('pending', 'running')`,
        ),
      );

    const activeCount = activeCountRow?.count ?? 0;
    if (activeCount >= ws.maxConcurrentJobs) {
      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "quota.exceeded",
        targetType: "job",
        metadata: {
          quota: "maxConcurrentJobs",
          limit: ws.maxConcurrentJobs,
          current: activeCount,
        },
      });
      throw new TenantError(
        `سقف کارهای هم‌زمان فضای کاری (${ws.maxConcurrentJobs}) پر است.`,
        "QUOTA_EXCEEDED",
        429,
      );
    }

    const maxAttempts = Math.min(Math.max(input.maxAttempts ?? 3, 1), 5);
    const runAfter = input.runAfter ?? new Date();

    const inserted = await this.conn.db
      .insert(jobs)
      .values({
        workspaceId: scope.workspaceId,
        siteId: input.siteId ?? null,
        jobType: input.jobType,
        dedupKey: input.dedupKey,
        payload: input.payload,
        status: "pending",
        attempts: 0,
        maxAttempts,
        runAfter,
      })
      .onConflictDoNothing()
      .returning();

    if (inserted.length === 0) {
      const [racedActive] = await this.conn.db
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.dedupKey, input.dedupKey),
            sql`${jobs.status} IN ('pending', 'running')`,
          ),
        )
        .limit(1);

      if (!racedActive) {
        throw new Error("Unexpected job deduplication race condition.");
      }

      return {
        enqueued: false,
        reason: "DUPLICATE_ACTIVE_JOB",
        job: {
          id: racedActive.id,
          workspaceId: racedActive.workspaceId,
          siteId: racedActive.siteId,
          jobType: racedActive.jobType,
          dedupKey: racedActive.dedupKey,
          status: racedActive.status,
          attempts: racedActive.attempts,
          maxAttempts: racedActive.maxAttempts,
        },
      };
    }

    const row = inserted[0]!;
    return {
      enqueued: true,
      job: {
        id: row.id,
        workspaceId: row.workspaceId,
        siteId: row.siteId,
        jobType: row.jobType,
        dedupKey: row.dedupKey,
        status: row.status,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
      },
    };
  }

  async claimNext(workerId: string): Promise<ClaimedJob | null> {
    const rows = await this.conn.executeRawSql<ClaimedJob>(
      `
      WITH next_job AS (
        SELECT id
        FROM jobs
        WHERE status = 'pending' AND run_after <= NOW()
        ORDER BY run_after ASC, created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE jobs
      SET status = 'running',
          locked_at = NOW(),
          locked_by = $1,
          attempts = attempts + 1,
          updated_at = NOW()
      FROM next_job
      WHERE jobs.id = next_job.id
      RETURNING jobs.*
      `,
      [workerId],
    );

    return rows[0] ?? null;
  }

  /**
   * Atomically claims a specific pending job by ID so a serverless `after()`
   * fallback never competes with an external polling worker.
   */
  async claimById(jobId: string, workerId: string): Promise<ClaimedJob | null> {
    const rows = await this.conn.executeRawSql<ClaimedJob>(
      `
      UPDATE jobs
      SET status = 'running',
          locked_at = NOW(),
          locked_by = $2,
          attempts = attempts + 1,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'pending'
      RETURNING jobs.*
      `,
      [jobId, workerId],
    );

    return rows[0] ?? null;
  }

  async complete(jobId: string, workerId: string): Promise<void> {
    await this.conn.db
      .update(jobs)
      .set({
        status: "completed",
        lockedAt: null,
        lockedBy: null,
        updatedAt: new Date(),
      })
      .where(and(eq(jobs.id, jobId), eq(jobs.lockedBy, workerId)));
  }

  async fail(
    jobId: string,
    workerId: string,
    errorMessage: string,
    retryDelaySeconds?: number,
  ): Promise<"requeued" | "dead"> {
    const [current] = await this.conn.db
      .select({
        attempts: jobs.attempts,
        maxAttempts: jobs.maxAttempts,
      })
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.lockedBy, workerId)))
      .limit(1);

    if (!current) {
      return "dead";
    }

    if (current.attempts < current.maxAttempts) {
      const backoffSec =
        retryDelaySeconds ?? Math.min(300, Math.pow(2, current.attempts) * 5);
      const nextRunAt = new Date(Date.now() + backoffSec * 1000);
      await this.conn.db
        .update(jobs)
        .set({
          status: "pending",
          runAfter: nextRunAt,
          lockedAt: null,
          lockedBy: null,
          lastError: errorMessage.slice(0, 1000),
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, jobId));
      return "requeued";
    }

    await this.conn.db
      .update(jobs)
      .set({
        status: "dead",
        lockedAt: null,
        lockedBy: null,
        lastError: errorMessage.slice(0, 1000),
        updatedAt: new Date(),
      })
      .where(eq(jobs.id, jobId));

    return "dead";
  }

  async reclaimExpiredLeases(leaseSeconds = 120): Promise<number> {
    const safeLease = Math.max(10, Math.floor(leaseSeconds));
    const rows = await this.conn.executeRawSql<{ id: string }>(
      `
      UPDATE jobs
      SET status = CASE WHEN attempts < max_attempts THEN 'pending' ELSE 'dead' END,
          locked_at = NULL,
          locked_by = NULL,
          last_error = COALESCE(last_error, 'Worker lease expired'),
          updated_at = NOW()
      WHERE status = 'running'
        AND locked_at < NOW() - ($1::int * INTERVAL '1 second')
      RETURNING id
      `,
      [safeLease],
    );
    return rows.length;
  }

  async listWorkspaceJobs(scope: TenantScope, limit = 50) {
    return this.conn.db
      .select()
      .from(jobs)
      .where(eq(jobs.workspaceId, scope.workspaceId))
      .orderBy(desc(jobs.createdAt))
      .limit(Math.min(Math.max(limit, 1), 100));
  }
}
