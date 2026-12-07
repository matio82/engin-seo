import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, desc, eq, ne } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  audits,
  codeFixProposals,
  codeSnapshots,
  crawledPages,
  findings,
  notifications,
  workspaces,
  type AuditSummaryCounts,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { sortFindingsByPriority } from "../rules/engine.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { safeExtractZipBuffer } from "../security/safe-zip.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";
import {
  generateNextJsFixProposals,
  generateWordPressFixProposals,
  matchPersistedFindingsToProposals,
} from "./fix-generator.js";
import { NextJsCodeAnalyzerAdapter } from "./nextjs-adapter.js";
import { CodeAnalyzerRegistry } from "./registry.js";
import { WordPressCodeAnalyzerAdapter } from "./wordpress-adapter.js";

export function createDefaultCodeAnalyzerRegistry(): CodeAnalyzerRegistry {
  return new CodeAnalyzerRegistry([
    new NextJsCodeAnalyzerAdapter(),
    new WordPressCodeAnalyzerAdapter(),
  ]);
}

export interface AnalyzeZipArchiveResult {
  snapshotId: string;
  auditId: string;
  framework: string | null;
  detectionReason: string;
  routesCount: number;
  fixProposalsCount: number;
  warnings: string[];
  summaryCounts: AuditSummaryCounts;
  findings: Array<typeof findings.$inferSelect>;
}

export class AnalyzeZipService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;

  constructor(
    private readonly db: AppDatabase,
    private readonly registry: CodeAnalyzerRegistry = createDefaultCodeAnalyzerRegistry(),
  ) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
  }

  async analyzeArchiveBuffer(
    scope: TenantScope,
    siteId: string,
    zipBuffer: Buffer,
    options: { preferredFramework?: string; ipAddress?: string | null } = {},
  ): Promise<AnalyzeZipArchiveResult> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به بارگذاری و تحلیل کد نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);

    const [workspace] = await this.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, scope.workspaceId))
      .limit(1);

    if (!workspace) {
      throw new TenantError("فضای کاری یافت نشد.", "NOT_FOUND", 404);
    }

    const maxArchiveBytes = workspace.maxZipSizeMb * 1024 * 1024;
    const tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "seo-engine-zip-"),
    );

    try {
      const extractResult = await safeExtractZipBuffer(zipBuffer, tempDir, {
        maxArchiveBytes,
      });

      // Collect crawled URLs from latest completed crawl audit (if any) to map code routes -> real site URLs
      const [latestCrawlAudit] = await this.db
        .select()
        .from(audits)
        .where(
          and(
            eq(audits.workspaceId, scope.workspaceId),
            eq(audits.siteId, site.id),
            eq(audits.status, "completed"),
            ne(audits.auditScope, "zip"),
          ),
        )
        .orderBy(desc(audits.finishedAt), desc(audits.createdAt))
        .limit(1);

      const crawledUrlRows = latestCrawlAudit
        ? await this.db
            .select({ url: crawledPages.url })
            .from(crawledPages)
            .where(
              and(
                eq(crawledPages.auditId, latestCrawlAudit.id),
                eq(crawledPages.workspaceId, scope.workspaceId),
              ),
            )
        : [];
      const crawledUrls = crawledUrlRows.map((r) => r.url);

      const analysis = await this.registry.detectAndAnalyze(
        {
          siteId: site.id,
          workspaceId: scope.workspaceId,
          extractedDir: tempDir,
          crawledUrls,
        },
        options.preferredFramework,
      );

      const [snapshot] = await this.db
        .insert(codeSnapshots)
        .values({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          framework: analysis.detectedFramework ?? "unsupported",
          archiveSha256: extractResult.archiveSha256,
          fileCount: extractResult.extractedFiles,
          totalUncompressedBytes: extractResult.totalUncompressedBytes,
          status: analysis.result ? "analyzed" : "unsupported_framework",
        })
        .returning();

      const [createdAudit] = await this.db
        .insert(audits)
        .values({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          triggerType: "manual",
          auditScope: "zip",
          status: "running",
          startedAt: new Date(),
        })
        .returning();

      if (!snapshot || !createdAudit) {
        throw new Error("Failed to persist code snapshot or audit record.");
      }

      // Diff against previous ZIP audit for the same site
      const [previousZipAudit] = await this.db
        .select()
        .from(audits)
        .where(
          and(
            eq(audits.workspaceId, scope.workspaceId),
            eq(audits.siteId, site.id),
            eq(audits.auditScope, "zip"),
            eq(audits.status, "completed"),
            ne(audits.id, createdAudit.id),
          ),
        )
        .orderBy(desc(audits.finishedAt), desc(audits.createdAt))
        .limit(1);

      const previousFindings = previousZipAudit
        ? await this.db
            .select()
            .from(findings)
            .where(
              and(
                eq(findings.auditId, previousZipAudit.id),
                eq(findings.workspaceId, scope.workspaceId),
              ),
            )
        : [];

      const prevActiveByFp = new Map<string, typeof findings.$inferSelect>();
      for (const prev of previousFindings) {
        if (prev.detectedState !== "resolved") {
          prevActiveByFp.set(prev.fingerprint, prev);
        }
      }

      const drafts = analysis.result?.findings ?? [];
      const now = new Date();
      const summaryCounts: AuditSummaryCounts = {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        newCount: 0,
        recurringCount: 0,
        resolvedCount: 0,
      };
      const rowsToInsert: Array<typeof findings.$inferInsert> = [];
      const seenFingerprints = new Set<string>();

      for (const draft of drafts) {
        seenFingerprints.add(draft.fingerprint);
        const prev = prevActiveByFp.get(draft.fingerprint);
        const detectedState = prev ? "recurring" : "new";
        if (detectedState === "new") summaryCounts.newCount += 1;
        else summaryCounts.recurringCount += 1;

        summaryCounts[draft.severity] += 1;

        rowsToInsert.push({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          auditId: createdAudit.id,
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
          status: prev ? prev.status : "open",
          statusReason: prev ? prev.statusReason : null,
          statusUpdatedAt: prev ? prev.statusUpdatedAt : null,
          firstSeenAt: prev ? prev.firstSeenAt : now,
          lastSeenAt: now,
          detectedState,
        });
      }

      for (const [fp, prev] of prevActiveByFp.entries()) {
        if (seenFingerprints.has(fp)) continue;
        summaryCounts.resolvedCount += 1;
        rowsToInsert.push({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          auditId: createdAudit.id,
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
          statusReason: "در تحلیل جدید کد دیگر مشاهده نشد.",
          statusUpdatedAt: now,
          firstSeenAt: prev.firstSeenAt,
          lastSeenAt: prev.lastSeenAt,
          detectedState: "resolved",
        });
      }

      const persistedFindings: Array<typeof findings.$inferSelect> = [];
      for (let i = 0; i < rowsToInsert.length; i += 50) {
        const batch = rowsToInsert.slice(i, i + 50);
        const inserted = await this.db.insert(findings).values(batch).returning();
        persistedFindings.push(...inserted);
      }

      let fixProposalsCount = 0;
      if (
        (analysis.detectedFramework === "nextjs" ||
          analysis.detectedFramework === "wordpress") &&
        persistedFindings.length > 0
      ) {
        const rawFixes =
          analysis.detectedFramework === "nextjs"
            ? await generateNextJsFixProposals({
                extractedDir: tempDir,
                findings: drafts,
                siteBaseUrl: site.baseUrl,
                discoveredRoutes: analysis.result?.routes.map(
                  (r) => r.routePattern,
                ),
              })
            : await generateWordPressFixProposals({
                extractedDir: tempDir,
                findings: drafts,
                siteBaseUrl: site.baseUrl,
              });
        const linkedFixes = matchPersistedFindingsToProposals(
          rawFixes,
          persistedFindings,
        );
        if (linkedFixes.length > 0) {
          await this.db.insert(codeFixProposals).values(
            linkedFixes.map((fix) => ({
              workspaceId: scope.workspaceId,
              siteId: site.id,
              auditId: createdAudit.id,
              snapshotId: snapshot.id,
              findingId: fix.findingId,
              ruleId: fix.ruleId,
              title: fix.title,
              rationale: fix.rationale,
              filePath: fix.filePath,
              changeType: fix.changeType,
              originalContent: fix.originalContent,
              proposedContent: fix.proposedContent,
              unifiedDiff: fix.unifiedDiff,
              baseContentSha256: fix.baseContentSha256,
              status: "pending_review" as const,
            })),
          );
          fixProposalsCount = linkedFixes.length;
        }
      }

      await this.db
        .update(audits)
        .set({
          status: "completed",
          finishedAt: new Date(),
          pagesCrawled: analysis.result?.routes.length ?? 0,
          summaryCounts,
        })
        .where(eq(audits.id, createdAudit.id));

      await this.db.insert(notifications).values({
        workspaceId: scope.workspaceId,
        userId: scope.userId,
        type: "audit_completed",
        title: `تحلیل ایستا کد برای ${site.domain} تکمیل شد`,
        body: analysis.detectedFramework
          ? `فریمورک ${analysis.detectedFramework} — ${analysis.result?.routes.length ?? 0} مسیر بررسی شد (${summaryCounts.newCount} یافته جدید).`
          : analysis.detectionReason,
        link: `/dashboard/sites/${site.id}`,
      });

      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "code.zip_analyzed",
        targetType: "code_snapshot",
        targetId: snapshot.id,
        metadata: {
          siteId: site.id,
          framework: analysis.detectedFramework,
          fileCount: extractResult.extractedFiles,
          totalUncompressedBytes: extractResult.totalUncompressedBytes,
        },
        ipAddress: options.ipAddress ?? null,
      });

      return {
        snapshotId: snapshot.id,
        auditId: createdAudit.id,
        framework: analysis.detectedFramework,
        detectionReason: analysis.detectionReason,
        routesCount: analysis.result?.routes.length ?? 0,
        fixProposalsCount,
        warnings: analysis.result?.warnings ?? [],
        summaryCounts,
        findings: sortFindingsByPriority(persistedFindings),
      };
    } finally {
      // Customer source files are never executed and always purged immediately after AST analysis
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }
}
