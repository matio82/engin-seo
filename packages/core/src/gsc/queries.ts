import { and, desc, eq, isNull } from "drizzle-orm";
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
 * Resolves the authoritative sync batch ID for reading healthy GSC data.
 * Prefers the latest `complete` batch so a newer `partial` or `failed` sync never
 * corrupts or replaces healthy historical data; falls back to the latest `partial`
 * batch with data only if no `complete` batch exists yet.
 */
export async function resolveHealthyGscBatch(
  db: AppDatabase,
  workspaceId: string,
  siteId: string,
): Promise<GscSyncBatchRow | null> {
  const batches = await listGscSyncBatches(db, workspaceId, siteId, 20);
  const completeBatch = batches.find((b) => b.status === "complete");
  if (completeBatch) {
    return completeBatch;
  }
  return (
    batches.find(
      (b) =>
        b.status === "partial" &&
        (b.metricsCount > 0 || b.inspectionsCount > 0),
    ) ?? null
  );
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
