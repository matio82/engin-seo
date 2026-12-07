import type { AppDatabase } from "../db/client.js";
import { securityAuditLogs } from "../db/schema.js";
import { redactSensitiveData } from "./redaction.js";

export type SecurityEventType =
  | "auth.registered"
  | "auth.login_succeeded"
  | "auth.login_failed"
  | "auth.logout"
  | "auth.rate_limited"
  | "workspace.created"
  | "workspace.switched"
  | "workspace.deleted"
  | "site.registered"
  | "site.deleted"
  | "site.verification_attempted"
  | "site.schedule_updated"
  | "finding.status_updated"
  | "code.zip_analyzed"
  | "code.fix_reviewed"
  | "gsc.oauth_started"
  | "gsc.connected"
  | "gsc.disconnected"
  | "gsc.synced"
  | "github.oauth_started"
  | "github.connected"
  | "github.repo_selected"
  | "github.repo_analyzed"
  | "github.draft_pr_created"
  | "github.disconnected"
  | "cwv.measured"
  | "wp_cms.connected"
  | "wp_cms.synced"
  | "wp_cms.proposal_reviewed"
  | "wp_cms.change_applied"
  | "wp_cms.disconnected"
  | "competitor.analyzed"
  | "onboarding.invite_created"
  | "onboarding.completed"
  | "ai.analysis_executed"
  | "ai.guard_rejected"
  | "quota.exceeded"
  | "tenant.access_denied"
  | "retention.purged";

export interface RecordSecurityEventInput {
  workspaceId?: string | null;
  actorUserId?: string | null;
  eventType: SecurityEventType;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

export class SecurityAuditLogger {
  constructor(private readonly db: AppDatabase) {}

  async record(input: RecordSecurityEventInput): Promise<void> {
    const sanitizedMetadata = redactSensitiveData(
      input.metadata ?? {},
    ) as Record<string, unknown>;

    await this.db.insert(securityAuditLogs).values({
      workspaceId: input.workspaceId ?? null,
      actorUserId: input.actorUserId ?? null,
      eventType: input.eventType,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      metadata: sanitizedMetadata,
      ipAddress: input.ipAddress ?? null,
    });
  }
}
