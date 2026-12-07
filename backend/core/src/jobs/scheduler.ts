import { and, eq, isNotNull, lte, ne } from "drizzle-orm";
import type { DatabaseConnection } from "../db/client.js";
import { audits, sites } from "../db/schema.js";
import type { ScheduleInterval, TenantScope } from "../domain/types.js";
import { JobQueueService } from "./queue.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export function computeNextScheduledRunAt(
  interval: ScheduleInterval,
  fromDate = new Date(),
): Date | null {
  if (interval === "manual") {
    return null;
  }
  const offsetMs = interval === "daily" ? DAY_MS : 7 * DAY_MS;
  return new Date(fromDate.getTime() + offsetMs);
}

export interface DispatchScheduledResult {
  checked: number;
  enqueued: number;
  skippedDuplicateOrQuota: number;
}

export class SchedulerService {
  private readonly queue: JobQueueService;

  constructor(private readonly conn: DatabaseConnection) {
    this.queue = new JobQueueService(conn);
  }

  async dispatchDueScheduledAudits(
    now = new Date(),
  ): Promise<DispatchScheduledResult> {
    const dueSites = await this.conn.db
      .select()
      .from(sites)
      .where(
        and(
          eq(sites.ownershipStatus, "verified"),
          ne(sites.scheduleInterval, "manual"),
          isNotNull(sites.nextScheduledRunAt),
          lte(sites.nextScheduledRunAt, now),
        ),
      )
      .limit(50);

    let enqueued = 0;
    let skippedDuplicateOrQuota = 0;

    for (const site of dueSites) {
      const prevNextRunAt = site.nextScheduledRunAt;
      if (!prevNextRunAt) continue;

      const nextRunAt = computeNextScheduledRunAt(site.scheduleInterval, now);
      // Optimistic compare-and-swap on next_scheduled_run_at so concurrent workers never double-dispatch
      const claimedRows = await this.conn.db
        .update(sites)
        .set({
          nextScheduledRunAt: nextRunAt,
          updatedAt: now,
        })
        .where(
          and(
            eq(sites.id, site.id),
            eq(sites.nextScheduledRunAt, prevNextRunAt),
          ),
        )
        .returning({ id: sites.id });

      if (claimedRows.length === 0) {
        continue;
      }

      const [createdAudit] = await this.conn.db
        .insert(audits)
        .values({
          workspaceId: site.workspaceId,
          siteId: site.id,
          triggerType: "scheduled",
          auditScope: "crawl",
          status: "queued",
        })
        .returning();

      if (!createdAudit) continue;

      const schedulerScope: TenantScope = {
        workspaceId: site.workspaceId,
        userId: "scheduler",
        role: "owner",
      };

      try {
        const enqueueRes = await this.queue.enqueue(schedulerScope, {
          siteId: site.id,
          jobType: "crawl_site",
          dedupKey: `crawl:${site.id}`,
          payload: {
            auditId: createdAudit.id,
            siteId: site.id,
            userId: "scheduler",
            role: "owner",
            triggerType: "scheduled",
          },
        });

        if (enqueueRes.enqueued) {
          enqueued += 1;
        } else {
          skippedDuplicateOrQuota += 1;
          await this.conn.db
            .delete(audits)
            .where(
              and(eq(audits.id, createdAudit.id), eq(audits.status, "queued")),
            );
        }
      } catch {
        skippedDuplicateOrQuota += 1;
        await this.conn.db
          .delete(audits)
          .where(
            and(eq(audits.id, createdAudit.id), eq(audits.status, "queued")),
          );
      }
    }

    return {
      checked: dueSites.length,
      enqueued,
      skippedDuplicateOrQuota,
    };
  }
}
