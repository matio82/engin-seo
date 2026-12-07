import { and, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  codeFixProposals,
  type CodeFixChangeType,
  type CodeFixProposalRow,
  type CodeFixStatus,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";
import {
  verifyCodeFixProposalSafety,
  type CodeFixVerificationReport,
} from "./fix-generator.js";

export interface SerializedCodeFixProposal {
  id: string;
  siteId: string;
  auditId: string;
  snapshotId: string;
  findingId: string | null;
  ruleId: string;
  title: string;
  rationale: string;
  filePath: string;
  changeType: CodeFixChangeType;
  originalContent: string | null;
  proposedContent: string;
  unifiedDiff: string;
  status: CodeFixStatus;
  rejectionReason: string | null;
  reviewedAt: string | null;
  prNumber: number | null;
  prUrl: string | null;
  prBranch: string | null;
  verification: CodeFixVerificationReport;
  createdAt: string;
}

export function serializeCodeFixProposal(
  row: CodeFixProposalRow,
): SerializedCodeFixProposal {
  const verification = verifyCodeFixProposalSafety({
    filePath: row.filePath,
    changeType: row.changeType,
    originalContent: row.originalContent,
    proposedContent: row.proposedContent,
    unifiedDiff: row.unifiedDiff,
  });

  return {
    id: row.id,
    siteId: row.siteId,
    auditId: row.auditId,
    snapshotId: row.snapshotId,
    findingId: row.findingId,
    ruleId: row.ruleId,
    title: row.title,
    rationale: row.rationale,
    filePath: row.filePath,
    changeType: row.changeType,
    originalContent: row.originalContent,
    proposedContent: row.proposedContent,
    unifiedDiff: row.unifiedDiff,
    status: row.status,
    rejectionReason: row.rejectionReason,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    prNumber: row.prNumber,
    prUrl: row.prUrl,
    prBranch: row.prBranch,
    verification,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Manages human-reviewable code fix proposals (`pending_review` -> `approved` | `rejected`)
 * with strict multi-tenant workspace isolation.
 */
export class CodeFixService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;

  constructor(private readonly db: AppDatabase) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
  }

  async listFixesForSite(
    scope: TenantScope,
    siteId: string,
    limit = 30,
  ): Promise<SerializedCodeFixProposal[]> {
    await this.tenantRepo.getSite(scope, siteId);

    const rows = await this.db
      .select()
      .from(codeFixProposals)
      .where(
        and(
          eq(codeFixProposals.workspaceId, scope.workspaceId),
          eq(codeFixProposals.siteId, siteId),
        ),
      )
      .orderBy(desc(codeFixProposals.createdAt))
      .limit(Math.min(Math.max(limit, 1), 60));

    return rows.map(serializeCodeFixProposal);
  }

  async reviewFixProposal(
    scope: TenantScope,
    siteId: string,
    fixId: string,
    input: {
      action: "approve" | "reject";
      reason?: string | undefined;
      ipAddress?: string | null | undefined;
    },
  ): Promise<SerializedCodeFixProposal> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به تأیید یا رد اصلاح کد نیست.",
        "FORBIDDEN",
        403,
      );
    }

    await this.tenantRepo.getSite(scope, siteId);

    const [existing] = await this.db
      .select()
      .from(codeFixProposals)
      .where(
        and(
          eq(codeFixProposals.id, fixId),
          eq(codeFixProposals.workspaceId, scope.workspaceId),
          eq(codeFixProposals.siteId, siteId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new TenantError("پیشنهاد اصلاح کد یافت نشد.", "NOT_FOUND", 404);
    }

    if (existing.status === "pr_created") {
      throw new TenantError(
        "برای این اصلاح قبلاً Pull Request در گیت‌هاب ایجاد شده و قابل تغییر وضعیت نیست.",
        "CONFLICT",
        409,
      );
    }

    if (input.action === "approve") {
      const safety = verifyCodeFixProposalSafety({
        filePath: existing.filePath,
        changeType: existing.changeType,
        originalContent: existing.originalContent,
        proposedContent: existing.proposedContent,
        unifiedDiff: existing.unifiedDiff,
      });
      if (!safety.verified) {
        throw new TenantError(
          `این اصلاح از بررسی ایمنی و AST عبور نکرد و قابل تأیید نیست: ${safety.sideEffectWarnings.join("؛ ")}`,
          "VALIDATION_ERROR",
          422,
        );
      }
    }

    const nextStatus: CodeFixStatus =
      input.action === "approve" ? "approved" : "rejected";
    const now = new Date();
    const cleanReason =
      input.action === "reject" ? input.reason?.trim() || "ردشده توسط کاربر" : null;

    const [updated] = await this.db
      .update(codeFixProposals)
      .set({
        status: nextStatus,
        reviewedByUserId: scope.userId,
        reviewedAt: now,
        rejectionReason: cleanReason,
        updatedAt: now,
      })
      .where(eq(codeFixProposals.id, existing.id))
      .returning();

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "code.fix_reviewed",
      targetType: "code_fix_proposal",
      targetId: existing.id,
      metadata: {
        siteId,
        ruleId: existing.ruleId,
        filePath: existing.filePath,
        nextStatus,
      },
      ipAddress: input.ipAddress ?? null,
    });

    return serializeCodeFixProposal(updated!);
  }
}
