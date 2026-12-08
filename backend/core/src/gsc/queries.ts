import { and, desc, eq, gt, isNull, ne, or } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  gscSearchMetrics,
  gscSyncBatches,
  gscUrlInspections,
  type GscSearchMetricRow,
  type GscSyncBatchRow,
  type GscUrlInspectionRow,
} from "../db/schema.js";

/**
 * Lists recent GSC sync batches for a site in reverse chronological order.
 */
export async function listGscSyncBatches(
  db: AppDatabase,
  workspaceId: string,
  siteId: string,
  limit = 10,
): Promise<GscSyncBatchRow[]> {
  return db
    .select()
    .from(gscSyncBatches)
    .where(
      and(
        eq(gscSyncBatches.workspaceId, workspaceId),
        eq(gscSyncBatches.siteId, siteId),
      ),
    )
    .orderBy(desc(gscSyncBatches.fetchedAt))
    .limit(Math.min(Math.max(limit, 1), 50));
}

/**
 * Resolves the authoritative sync batch ID for reading healthy GSC data directly
 * from the database (without any N-batch lookup cap).
 * Prefers the latest `complete` batch so even >20 consecutive `partial` or `failed`
 * syncs never replace healthy historical data; falls back to the latest `partial`
 * batch with data only if no `complete` batch exists yet.
 * Note: each batch stores a 30-day rolling snapshot (capped at 200 pages / 250 queries).
 */
export async function resolveHealthyGscBatch(
  db: AppDatabase,
  workspaceId: string,
  siteId: string,
): Promise<GscSyncBatchRow | null> {
  const [completeBatch] = await db
    .select()
    .from(gscSyncBatches)
    .where(
      and(
        eq(gscSyncBatches.workspaceId, workspaceId),
        eq(gscSyncBatches.siteId, siteId),
        eq(gscSyncBatches.status, "complete"),
      ),
    )
    .orderBy(desc(gscSyncBatches.fetchedAt))
    .limit(1);

  if (completeBatch) {
    return completeBatch;
  }

  const [partialBatch] = await db
    .select()
    .from(gscSyncBatches)
    .where(
      and(
        eq(gscSyncBatches.workspaceId, workspaceId),
        eq(gscSyncBatches.siteId, siteId),
        eq(gscSyncBatches.status, "partial"),
        or(
          gt(gscSyncBatches.metricsCount, 0),
          gt(gscSyncBatches.inspectionsCount, 0),
        ),
      ),
    )
    .orderBy(desc(gscSyncBatches.fetchedAt))
    .limit(1);

  return partialBatch ?? null;
}

/**
 * Loads authoritative GSC search metrics for a site without double-counting
 * across historical sync batches. Falls back to latest raw rows when no batch
 * metadata exists (e.g., direct test fixture inserts).
 */
export async function loadHealthyGscSearchMetrics(
  db: AppDatabase,
  workspaceId: string,
  siteId: string,
  options?: { pageOnly?: boolean; limit?: number; orderByImpressions?: boolean },
): Promise<GscSearchMetricRow[]> {
  const limit = Math.min(Math.max(options?.limit ?? 600, 1), 1000);
  const healthyBatch = await resolveHealthyGscBatch(db, workspaceId, siteId);

  const conditions = [
    eq(gscSearchMetrics.workspaceId, workspaceId),
    eq(gscSearchMetrics.siteId, siteId),
  ];
  if (healthyBatch) {
    conditions.push(eq(gscSearchMetrics.syncBatchId, healthyBatch.id));
  }
  if (options?.pageOnly) {
    conditions.push(isNull(gscSearchMetrics.query));
  }

  const baseQuery = db
    .select()
    .from(gscSearchMetrics)
    .where(and(...conditions));

  const rows = options?.orderByImpressions
    ? await baseQuery.orderBy(desc(gscSearchMetrics.impressions)).limit(limit)
    : await baseQuery.orderBy(desc(gscSearchMetrics.syncedAt)).limit(limit);

  if (!healthyBatch && rows.length > 0) {
    const latestBatchId = rows[0]!.syncBatchId;
    return rows.filter((r) => r.syncBatchId === latestBatchId);
  }

  return rows;
}

/**
 * Loads page-level metrics from the most recent healthy GSC batch prior to
 * `excludeBatchId` for Content Decay comparisons across sync cycles.
 */
export async function loadPreviousHealthyGscPageMetrics(
  db: AppDatabase,
  workspaceId: string,
  siteId: string,
  excludeBatchId: string | null,
): Promise<GscSearchMetricRow[]> {
  const conditions = [
    eq(gscSyncBatches.workspaceId, workspaceId),
    eq(gscSyncBatches.siteId, siteId),
    eq(gscSyncBatches.status, "complete"),
    gt(gscSyncBatches.metricsCount, 0),
  ];
  if (excludeBatchId) {
    conditions.push(ne(gscSyncBatches.id, excludeBatchId));
  }

  const [previousBatch] = await db
    .select()
    .from(gscSyncBatches)
    .where(and(...conditions))
    .orderBy(desc(gscSyncBatches.fetchedAt))
    .limit(1);

  if (!previousBatch) return [];

  return db
    .select()
    .from(gscSearchMetrics)
    .where(
      and(
        eq(gscSearchMetrics.workspaceId, workspaceId),
        eq(gscSearchMetrics.siteId, siteId),
        eq(gscSearchMetrics.syncBatchId, previousBatch.id),
        isNull(gscSearchMetrics.query),
      ),
    )
    .orderBy(desc(gscSearchMetrics.impressions))
    .limit(400);
}

/**
 * Loads authoritative GSC URL inspection rows from the latest healthy batch
 * (with fallback to latest rows by URL when legacy rows lack batch metadata).
 */
export async function loadHealthyGscUrlInspections(
  db: AppDatabase,
  workspaceId: string,
  siteId: string,
  limit = 100,
): Promise<GscUrlInspectionRow[]> {
  const safeLimit = Math.min(Math.max(limit, 1), 500);
  const batches = await listGscSyncBatches(db, workspaceId, siteId, 20);
  const inspectionBatch =
    batches.find((b) => b.status === "complete" && b.inspectionsCount > 0) ??
    batches.find((b) => b.status === "partial" && b.inspectionsCount > 0) ??
    null;

  if (inspectionBatch) {
    return db
      .select()
      .from(gscUrlInspections)
      .where(
        and(
          eq(gscUrlInspections.workspaceId, workspaceId),
          eq(gscUrlInspections.siteId, siteId),
          eq(gscUrlInspections.syncBatchId, inspectionBatch.id),
        ),
      )
      .limit(safeLimit);
  }

  const rows = await db
    .select()
    .from(gscUrlInspections)
    .where(
      and(
        eq(gscUrlInspections.workspaceId, workspaceId),
        eq(gscUrlInspections.siteId, siteId),
      ),
    )
    .orderBy(desc(gscUrlInspections.inspectedAt))
    .limit(safeLimit);

  const byNorm = new Map<string, GscUrlInspectionRow>();
  for (const row of rows) {
    if (!byNorm.has(row.normalizedUrl)) {
      byNorm.set(row.normalizedUrl, row);
    }
  }
  return Array.from(byNorm.values());
}
