import { and, desc, eq, ne } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  audits,
  crawledPages,
  findings,
  sites,
  type AuditCrawlMetadata,
  type AuditSummaryCounts,
  type RuleVersionChange,
} from "../db/schema.js";
import type { FindingDraft, TenantScope } from "../domain/types.js";
import { TenantError } from "../tenants/repository.js";
import { RuleEngine, sortFindingsByPriority } from "./engine.js";

export interface AuditAnalysisResult {
  auditId: string;
  summaryCounts: AuditSummaryCounts;
  findings: Array<typeof findings.$inferSelect>;
}

export function emptyAuditSummaryCounts(): AuditSummaryCounts {
  return {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    newCount: 0,
    recurringCount: 0,
    resolvedCount: 0,
  };
}

/**
 * Computes `new` / `recurring` / `resolved` diff rows and preserves `done` / `ignored` state
 * against the immediately preceding completed audit.
 */
export function buildDiffedFindingRows(params: {
  previousFindings: ReadonlyArray<typeof findings.$inferSelect>;
  drafts: ReadonlyArray<FindingDraft>;
  workspaceId: string;
  siteId: string;
  auditId: string;
  resolvedReason?: string;
  now?: Date;
}): {
  summaryCounts: AuditSummaryCounts;
  rowsToInsert: Array<typeof findings.$inferInsert>;
} {
  const now = params.now ?? new Date();
  const prevActiveByFingerprint = new Map<
    string,
    typeof findings.$inferSelect
  >();
  for (const prev of params.previousFindings) {
    if (prev.detectedState !== "resolved") {
      prevActiveByFingerprint.set(prev.fingerprint, prev);
    }
  }

  const summaryCounts = emptyAuditSummaryCounts();
  const versionChanges: RuleVersionChange[] = [];
  const rowsToInsert: Array<typeof findings.$inferInsert> = [];
  const currentFingerprints = new Set<string>();

  for (const draft of params.drafts) {
    currentFingerprints.add(draft.fingerprint);
    const prevMatch = prevActiveByFingerprint.get(draft.fingerprint);

    if (prevMatch && prevMatch.ruleVersion !== draft.ruleVersion) {
      versionChanges.push({
        ruleId: draft.ruleId,
        fingerprint: draft.fingerprint,
        previousVersion: prevMatch.ruleVersion,
        currentVersion: draft.ruleVersion,
        previousSeverity: prevMatch.severity,
        currentSeverity: draft.severity,
      });
    }

    const detectedState = prevMatch ? "recurring" : "new";
    if (detectedState === "new") {
      summaryCounts.newCount += 1;
    } else {
      summaryCounts.recurringCount += 1;
    }

    summaryCounts[draft.severity] += 1;

    rowsToInsert.push({
      workspaceId: params.workspaceId,
      siteId: params.siteId,
      auditId: params.auditId,
      fingerprint: draft.fingerprint,
      ruleId: draft.ruleId,
      ruleVersion: draft.ruleVersion,
      title: draft.title,
      description: draft.description,
      diagnosticLogic: draft.diagnosticLogic,
      impactScope: draft.impactScope,
      affectedUrls: draft.affectedUrls,
      affectedFiles: draft.affectedFiles,
      evidence: draft.evidence,
      findingType: draft.findingType,
      confidence: draft.confidence,
      severity: draft.severity,
      seoImpact: draft.seoImpact,
      remediation: draft.remediation,
      limitations: draft.limitations,
      status: prevMatch ? prevMatch.status : "open",
      statusReason: prevMatch ? prevMatch.statusReason : null,
      statusUpdatedAt: prevMatch ? prevMatch.statusUpdatedAt : null,
      firstSeenAt: prevMatch ? prevMatch.firstSeenAt : now,
      lastSeenAt: now,
      detectedState,
    });
  }

  for (const [, prev] of prevActiveByFingerprint.entries()) {
    if (currentFingerprints.has(prev.fingerprint)) continue;
    summaryCounts.resolvedCount += 1;
    rowsToInsert.push({
      workspaceId: params.workspaceId,
      siteId: params.siteId,
      auditId: params.auditId,
      fingerprint: prev.fingerprint,
      ruleId: prev.ruleId,
      ruleVersion: prev.ruleVersion,
      title: prev.title,
      description: prev.description,
      diagnosticLogic: prev.diagnosticLogic,
      impactScope: prev.impactScope,
      affectedUrls: prev.affectedUrls,
      affectedFiles: prev.affectedFiles,
      evidence: prev.evidence,
      findingType: prev.findingType,
      confidence: prev.confidence,
      severity: prev.severity,
      seoImpact: prev.seoImpact,
      remediation: prev.remediation,
      limitations: prev.limitations,
      status: "done",
      statusReason:
        params.resolvedReason ?? "در بررسی جدید دیگر مشاهده نشد.",
      statusUpdatedAt: now,
      firstSeenAt: prev.firstSeenAt,
      lastSeenAt: prev.lastSeenAt,
      detectedState: "resolved",
    });
  }

  if (versionChanges.length > 0) {
    summaryCounts.ruleVersionChanges = versionChanges;
  }

  return { summaryCounts, rowsToInsert };
}

/**
 * Compares findings between two audits while explicitly distinguishing
 * changes caused by rule version upgrades vs actual site changes.
 */
export function compareAuditRuleVersions(
  previousFindings: ReadonlyArray<{
    fingerprint: string;
    ruleId: string;
    ruleVersion: string;
    severity: FindingDraft["severity"];
  }>,
  currentFindings: ReadonlyArray<{
    fingerprint: string;
    ruleId: string;
    ruleVersion: string;
    severity: FindingDraft["severity"];
  }>,
): {
  unchanged: number;
  added: number;
  resolved: number;
  versionChanges: RuleVersionChange[];
} {
  const prevMap = new Map(previousFindings.map((f) => [f.fingerprint, f]));
  const curMap = new Map(currentFindings.map((f) => [f.fingerprint, f]));
  const versionChanges: RuleVersionChange[] = [];
  let unchanged = 0;
  let added = 0;
  let resolved = 0;

  for (const cur of currentFindings) {
    const prev = prevMap.get(cur.fingerprint);
    if (!prev) {
      added += 1;
      continue;
    }
    unchanged += 1;
    if (prev.ruleVersion !== cur.ruleVersion) {
      versionChanges.push({
        ruleId: cur.ruleId,
        fingerprint: cur.fingerprint,
        previousVersion: prev.ruleVersion,
        currentVersion: cur.ruleVersion,
        previousSeverity: prev.severity,
        currentSeverity: cur.severity,
      });
    }
  }
  for (const prev of previousFindings) {
    if (!curMap.has(prev.fingerprint)) resolved += 1;
  }
  return { unchanged, added, resolved, versionChanges };
}

export class AuditAnalysisService {
  constructor(
    private readonly db: AppDatabase,
    private readonly ruleEngine: RuleEngine = new RuleEngine(),
  ) {}

  async evaluateAndPersistAudit(
    scope: TenantScope,
    auditId: string,
    overrideMetadata?: AuditCrawlMetadata,
  ): Promise<AuditAnalysisResult> {
    const [audit] = await this.db
      .select()
      .from(audits)
      .where(
        and(eq(audits.id, auditId), eq(audits.workspaceId, scope.workspaceId)),
      )
      .limit(1);

    if (!audit) {
      throw new TenantError("گزارش بررسی یافت نشد.", "NOT_FOUND", 404);
    }

    const [site] = await this.db
      .select()
      .from(sites)
      .where(
        and(eq(sites.id, audit.siteId), eq(sites.workspaceId, scope.workspaceId)),
      )
      .limit(1);

    if (!site) {
      throw new TenantError("سایت مرتبط یافت نشد.", "NOT_FOUND", 404);
    }

    const pages = await this.db
      .select()
      .from(crawledPages)
      .where(
        and(
          eq(crawledPages.auditId, audit.id),
          eq(crawledPages.workspaceId, scope.workspaceId),
        ),
      );

    const crawlMetadata: AuditCrawlMetadata = overrideMetadata ??
      audit.crawlMetadata ?? {
        robotsFound: false,
        robotsFetchError: null,
        sitemapUrlsFound: 0,
        sitemapErrors: [],
        detectedTechHints: site.detectedTech,
      };

    const drafts: FindingDraft[] = this.ruleEngine.evaluate({
      siteBaseUrl: site.baseUrl,
      siteDomain: site.domain,
      pages,
      crawlMetadata,
      detectedTechHints: crawlMetadata.detectedTechHints,
    });

    // Find immediately preceding completed audit for diffing new/recurring/resolved
    const prevAudits = await this.db
      .select()
      .from(audits)
      .where(
        and(
          eq(audits.workspaceId, scope.workspaceId),
          eq(audits.siteId, site.id),
          eq(audits.status, "completed"),
          ne(audits.id, audit.id),
        ),
      )
      .orderBy(desc(audits.finishedAt), desc(audits.createdAt))
      .limit(5);

    const referenceTime = audit.createdAt;
    const previousAudit =
      prevAudits.find((a) => a.createdAt <= referenceTime) ?? prevAudits[0] ?? null;

    const previousFindings = previousAudit
      ? await this.db
          .select()
          .from(findings)
          .where(
            and(
              eq(findings.auditId, previousAudit.id),
              eq(findings.workspaceId, scope.workspaceId),
            ),
          )
      : [];

    const { summaryCounts, rowsToInsert } = buildDiffedFindingRows({
      previousFindings,
      drafts,
      workspaceId: scope.workspaceId,
      siteId: site.id,
      auditId: audit.id,
    });

    const insertedFindings = await this.db.transaction(async (tx) => {
      await tx
        .delete(findings)
        .where(
          and(
            eq(findings.auditId, audit.id),
            eq(findings.workspaceId, scope.workspaceId),
          ),
        );

      const saved: Array<typeof findings.$inferSelect> = [];
      for (let i = 0; i < rowsToInsert.length; i += 50) {
        const batch = rowsToInsert.slice(i, i + 50);
        const insertedBatch = await tx.insert(findings).values(batch).returning();
        saved.push(...insertedBatch);
      }

      await tx
        .update(audits)
        .set({
          summaryCounts,
          crawlMetadata,
        })
        .where(eq(audits.id, audit.id));

      return saved;
    });

    return {
      auditId: audit.id,
      summaryCounts,
      findings: sortFindingsByPriority(insertedFindings),
    };
  }
}
