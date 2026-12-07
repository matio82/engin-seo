import crypto from "node:crypto";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import {
  audits,
  codeSnapshots,
  crawledPages,
  findings,
  jobs,
  notifications,
  securityAuditLogs,
  sites,
  workspaceMembers,
  workspaces,
  type AuditRow,
  type FindingRow,
} from "../db/schema.js";
import { loadHealthyGscSearchMetrics } from "../gsc/queries.js";
import {
  FINDING_STATUSES,
  SCHEDULE_INTERVALS,
  VERIFICATION_METHODS,
  type AuditTriggerType,
  type FindingStatus,
  type ScheduleInterval,
  type TenantScope,
  type VerificationMethod,
} from "../domain/types.js";
import { computeNextScheduledRunAt } from "../jobs/scheduler.js";
import { sortFindingsByPriority } from "../rules/engine.js";
import {
  computeAuditHealthScore,
  prioritizeFindingsWithTrafficCorrelation,
  type AuditHealthSummary,
  type PrioritizedFinding,
  type SeoDiagnosticLayer,
} from "../rules/health-and-report.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { assertPublicHttpUrl, SsrfPolicyError } from "../security/ssrf-policy.js";

export class TenantError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "FORBIDDEN"
      | "NOT_FOUND"
      | "QUOTA_EXCEEDED"
      | "CONFLICT"
      | "VALIDATION_ERROR",
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "TenantError";
  }
}

export const CreateSiteSchema = z.object({
  baseUrl: z.string().trim().min(4).max(500),
  verificationMethod: z.enum(VERIFICATION_METHODS).default("dns_txt"),
  languages: z.array(z.string().trim().min(2).max(16)).min(1).max(10).default(["fa"]),
  siteType: z.string().trim().min(2).max(40).default("general"),
});

export const UpdateFindingStatusSchema = z.object({
  status: z.enum(FINDING_STATUSES),
  statusReason: z.string().trim().max(500).optional(),
});

export const UpdateSiteScheduleSchema = z.object({
  scheduleInterval: z.enum(SCHEDULE_INTERVALS),
});

function assertCanWrite(scope: TenantScope): void {
  if (scope.role === "viewer") {
    throw new TenantError(
      "کاربر با نقش مشاهده‌گر امکان ایجاد یا تغییر ندارد.",
      "FORBIDDEN",
      403,
    );
  }
}

function assertIsAdminOrOwner(scope: TenantScope): void {
  if (scope.role !== "owner" && scope.role !== "admin") {
    throw new TenantError(
      "فقط مالک یا مدیر فضای کاری به این بخش دسترسی دارد.",
      "FORBIDDEN",
      403,
    );
  }
}

export class TenantRepository {
  private readonly auditLogger: SecurityAuditLogger;

  constructor(private readonly db: AppDatabase) {
    this.auditLogger = new SecurityAuditLogger(db);
  }

  async getWorkspaceOverview(scope: TenantScope) {
    const [workspace] = await this.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, scope.workspaceId))
      .limit(1);

    if (!workspace) {
      throw new TenantError("فضای کاری یافت نشد.", "NOT_FOUND", 404);
    }

    const [siteCountRow] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(sites)
      .where(eq(sites.workspaceId, scope.workspaceId));

    const [activeJobCountRow] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, scope.workspaceId),
          sql`${jobs.status} IN ('pending', 'running')`,
        ),
      );

    const [unreadNotificationRow] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(
        and(
          eq(notifications.workspaceId, scope.workspaceId),
          sql`${notifications.readAt} IS NULL`,
        ),
      );

    return {
      workspace,
      usage: {
        sitesCount: siteCountRow?.count ?? 0,
        activeJobsCount: activeJobCountRow?.count ?? 0,
        unreadNotificationsCount: unreadNotificationRow?.count ?? 0,
      },
    };
  }

  async listUserWorkspaces(userId: string) {
    return this.db
      .select({
        workspaceId: workspaces.id,
        name: workspaces.name,
        slug: workspaces.slug,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(eq(workspaceMembers.userId, userId));
  }

  async createSite(
    scope: TenantScope,
    rawInput: z.input<typeof CreateSiteSchema>,
    ipAddress?: string | null,
  ) {
    assertCanWrite(scope);

    const parsed = CreateSiteSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new TenantError(
        parsed.error.issues[0]?.message ?? "اطلاعات سایت معتبر نیست.",
        "VALIDATION_ERROR",
        400,
      );
    }

    let normalizedUrl: URL;
    try {
      normalizedUrl = assertPublicHttpUrl(parsed.data.baseUrl);
    } catch (err) {
      if (err instanceof SsrfPolicyError) {
        throw new TenantError(err.message, "VALIDATION_ERROR", 400);
      }
      throw err;
    }

    const domain = normalizedUrl.hostname.toLowerCase();
    const baseUrl = `${normalizedUrl.protocol}//${normalizedUrl.host}`;
    const verificationToken = `seo-engine-verify=${crypto.randomBytes(16).toString("hex")}`;

    let quotaExceededInfo: { limit: number; current: number } | null = null;
    let created;
    try {
      created = await this.db.transaction(async (tx) => {
        const [ws] = await tx
          .select()
          .from(workspaces)
          .where(eq(workspaces.id, scope.workspaceId))
          .limit(1);

        if (!ws) {
          throw new TenantError("فضای کاری یافت نشد.", "NOT_FOUND", 404);
        }

        const [existingDomain] = await tx
          .select({ id: sites.id })
          .from(sites)
          .where(
            and(
              eq(sites.workspaceId, scope.workspaceId),
              eq(sites.domain, domain),
            ),
          )
          .limit(1);

        if (existingDomain) {
          throw new TenantError(
            "این دامنه قبلاً در فضای کاری شما ثبت شده است.",
            "CONFLICT",
            409,
          );
        }

        const [countRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(sites)
          .where(eq(sites.workspaceId, scope.workspaceId));

        const currentCount = countRow?.count ?? 0;
        if (currentCount >= ws.maxSites) {
          quotaExceededInfo = { limit: ws.maxSites, current: currentCount };
          throw new TenantError(
            `سقف تعداد سایت‌های مجاز فضای کاری (${ws.maxSites}) تکمیل شده است.`,
            "QUOTA_EXCEEDED",
            403,
          );
        }

        const [inserted] = await tx
          .insert(sites)
          .values({
            workspaceId: scope.workspaceId,
            domain,
            baseUrl,
            ownershipStatus: "pending",
            verificationMethod: parsed.data.verificationMethod as VerificationMethod,
            verificationToken,
            languages: parsed.data.languages,
            siteType: parsed.data.siteType,
          })
          .returning();

        if (!inserted) {
          throw new Error("Failed to insert site.");
        }
        return inserted;
      });
    } catch (err) {
      if (quotaExceededInfo !== null) {
        const info = quotaExceededInfo as { limit: number; current: number };
        await this.auditLogger.record({
          workspaceId: scope.workspaceId,
          actorUserId: scope.userId,
          eventType: "quota.exceeded",
          targetType: "site",
          metadata: {
            quota: "maxSites",
            limit: info.limit,
            current: info.current,
          },
          ipAddress: ipAddress ?? null,
        });
      }
      throw err;
    }

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "site.registered",
      targetType: "site",
      targetId: created.id,
      metadata: { domain: created.domain },
      ipAddress: ipAddress ?? null,
    });

    return created;
  }

  async listSites(scope: TenantScope) {
    return this.db
      .select()
      .from(sites)
      .where(eq(sites.workspaceId, scope.workspaceId))
      .orderBy(desc(sites.createdAt));
  }

  async getSite(scope: TenantScope, siteId: string) {
    const [site] = await this.db
      .select()
      .from(sites)
      .where(
        and(eq(sites.id, siteId), eq(sites.workspaceId, scope.workspaceId)),
      )
      .limit(1);

    if (!site) {
      throw new TenantError("سایت مورد نظر در فضای کاری شما یافت نشد.", "NOT_FOUND", 404);
    }

    return site;
  }

  async deleteSite(
    scope: TenantScope,
    siteId: string,
    ipAddress?: string | null,
  ): Promise<void> {
    assertCanWrite(scope);
    const deleted = await this.db
      .delete(sites)
      .where(
        and(eq(sites.id, siteId), eq(sites.workspaceId, scope.workspaceId)),
      )
      .returning({ id: sites.id, domain: sites.domain });

    if (deleted.length === 0) {
      throw new TenantError("سایت مورد نظر در فضای کاری شما یافت نشد.", "NOT_FOUND", 404);
    }

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "site.deleted",
      targetType: "site",
      targetId: siteId,
      metadata: { domain: deleted[0]?.domain },
      ipAddress: ipAddress ?? null,
    });
  }

  async listAuditsForSite(scope: TenantScope, siteId: string) {
    await this.getSite(scope, siteId);
    return this.db
      .select()
      .from(audits)
      .where(
        and(
          eq(audits.workspaceId, scope.workspaceId),
          eq(audits.siteId, siteId),
        ),
      )
      .orderBy(desc(audits.createdAt));
  }

  async listCodeSnapshotsForSite(scope: TenantScope, siteId: string) {
    await this.getSite(scope, siteId);
    return this.db
      .select()
      .from(codeSnapshots)
      .where(
        and(
          eq(codeSnapshots.workspaceId, scope.workspaceId),
          eq(codeSnapshots.siteId, siteId),
        ),
      )
      .orderBy(desc(codeSnapshots.createdAt))
      .limit(20);
  }

  async listFindingsForAudit(scope: TenantScope, auditId: string) {
    await this.getAudit(scope, auditId);
    const rows = await this.db
      .select()
      .from(findings)
      .where(
        and(
          eq(findings.workspaceId, scope.workspaceId),
          eq(findings.auditId, auditId),
        ),
      );
    return sortFindingsByPriority(rows);
  }

  async getAudit(scope: TenantScope, auditId: string) {
    const [audit] = await this.db
      .select()
      .from(audits)
      .where(
        and(
          eq(audits.id, auditId),
          eq(audits.workspaceId, scope.workspaceId),
        ),
      )
      .limit(1);

    if (!audit) {
      throw new TenantError("گزارش بررسی مورد نظر یافت نشد.", "NOT_FOUND", 404);
    }

    return audit;
  }

  async listCrawledPages(scope: TenantScope, auditId: string, limit = 500) {
    await this.getAudit(scope, auditId);
    return this.db
      .select()
      .from(crawledPages)
      .where(
        and(
          eq(crawledPages.workspaceId, scope.workspaceId),
          eq(crawledPages.auditId, auditId),
        ),
      )
      .limit(Math.min(Math.max(limit, 1), 1000));
  }

  async listSiteGscPageMetrics(scope: TenantScope, siteId: string, limit = 300) {
    await this.getSite(scope, siteId);
    return loadHealthyGscSearchMetrics(this.db, scope.workspaceId, siteId, {
      pageOnly: true,
      orderByImpressions: true,
      limit: Math.min(Math.max(limit, 1), 600),
    });
  }

  /**
   * Builds the unified cross-layer site audit report (Crawl + Code AST + GSC),
   * computing the 0-100 SEO Health Score, trend delta, and traffic-prioritized findings.
   */
  async getSiteUnifiedReport(scope: TenantScope, siteId: string): Promise<{
    site: typeof sites.$inferSelect;
    auditList: AuditRow[];
    snapshots: Array<typeof codeSnapshots.$inferSelect>;
    latestCrawlAudit: AuditRow | null;
    latestZipAudit: AuditRow | null;
    latestGscAudit: AuditRow | null;
    latestCwvAudit: AuditRow | null;
    primarySummaryAudit: AuditRow | null;
    crawledPageRows: Array<typeof crawledPages.$inferSelect>;
    health: AuditHealthSummary;
    prioritizedFindings: Array<PrioritizedFinding<FindingRow>>;
  }> {
    const site = await this.getSite(scope, siteId);
    const [auditList, snapshots, gscPageMetrics] = await Promise.all([
      this.db
        .select()
        .from(audits)
        .where(
          and(
            eq(audits.workspaceId, scope.workspaceId),
            eq(audits.siteId, site.id),
          ),
        )
        .orderBy(desc(audits.createdAt))
        .limit(20),
      this.db
        .select()
        .from(codeSnapshots)
        .where(
          and(
            eq(codeSnapshots.workspaceId, scope.workspaceId),
            eq(codeSnapshots.siteId, site.id),
          ),
        )
        .orderBy(desc(codeSnapshots.createdAt))
        .limit(20),
      loadHealthyGscSearchMetrics(this.db, scope.workspaceId, site.id, {
        pageOnly: true,
        orderByImpressions: true,
        limit: 300,
      }),
    ]);

    const completedCrawlAudits = auditList.filter(
      (a) => a.status === "completed" && a.auditScope === "crawl",
    );
    const completedZipAudits = auditList.filter(
      (a) => a.status === "completed" && a.auditScope === "zip",
    );
    const completedGscAudits = auditList.filter(
      (a) => a.status === "completed" && a.auditScope === "gsc",
    );
    const completedCwvAudits = auditList.filter(
      (a) => a.status === "completed" && a.auditScope === "cwv",
    );

    const latestCrawlAudit = completedCrawlAudits[0] ?? null;
    const latestZipAudit = completedZipAudits[0] ?? null;
    const latestGscAudit = completedGscAudits[0] ?? null;
    const latestCwvAudit = completedCwvAudits[0] ?? null;
    const primarySummaryAudit =
      latestCrawlAudit ?? latestGscAudit ?? latestCwvAudit ?? latestZipAudit;

    let previousBaselineAudit: AuditRow | null = null;
    let previousComparisonLayer: SeoDiagnosticLayer | undefined;
    if (completedCrawlAudits.length >= 2) {
      previousBaselineAudit = completedCrawlAudits[1] ?? null;
      previousComparisonLayer = "crawl";
    } else if (completedZipAudits.length >= 2) {
      previousBaselineAudit = completedZipAudits[1] ?? null;
      previousComparisonLayer = "code_ast";
    } else if (completedGscAudits.length >= 2) {
      previousBaselineAudit = completedGscAudits[1] ?? null;
      previousComparisonLayer = "gsc";
    } else if (completedCwvAudits.length >= 2) {
      previousBaselineAudit = completedCwvAudits[1] ?? null;
      previousComparisonLayer = "cwv";
    }

    const targetAuditIds = Array.from(
      new Set(
        [
          latestCrawlAudit?.id,
          latestZipAudit?.id,
          latestGscAudit?.id,
          latestCwvAudit?.id,
          previousBaselineAudit?.id,
        ].filter((id): id is string => Boolean(id)),
      ),
    );

    const [crawledPageRows, batchedFindings] = await Promise.all([
      latestCrawlAudit
        ? this.db
            .select()
            .from(crawledPages)
            .where(
              and(
                eq(crawledPages.workspaceId, scope.workspaceId),
                eq(crawledPages.auditId, latestCrawlAudit.id),
              ),
            )
            .orderBy(desc(crawledPages.inlinksCount), crawledPages.depth)
            .limit(200)
        : Promise.resolve([]),
      targetAuditIds.length > 0
        ? this.db
            .select()
            .from(findings)
            .where(
              and(
                eq(findings.workspaceId, scope.workspaceId),
                inArray(findings.auditId, targetAuditIds),
              ),
            )
        : Promise.resolve([]),
    ]);

    const findingsByAuditId = new Map<string, FindingRow[]>();
    for (const row of batchedFindings) {
      const bucket = findingsByAuditId.get(row.auditId);
      if (bucket) bucket.push(row);
      else findingsByAuditId.set(row.auditId, [row]);
    }
    const crawlFindings = latestCrawlAudit
      ? (findingsByAuditId.get(latestCrawlAudit.id) ?? [])
      : [];
    const zipFindings = latestZipAudit
      ? (findingsByAuditId.get(latestZipAudit.id) ?? [])
      : [];
    const gscFindings = latestGscAudit
      ? (findingsByAuditId.get(latestGscAudit.id) ?? [])
      : [];
    const cwvFindings = latestCwvAudit
      ? (findingsByAuditId.get(latestCwvAudit.id) ?? [])
      : [];
    const previousBaselineFindings = previousBaselineAudit
      ? (findingsByAuditId.get(previousBaselineAudit.id) ?? [])
      : [];

    const mergedRaw = [
      ...gscFindings,
      ...cwvFindings,
      ...zipFindings,
      ...crawlFindings,
    ];
    const prioritizedFindings = prioritizeFindingsWithTrafficCorrelation({
      findings: mergedRaw,
      gscPageMetrics,
    });

    const health = computeAuditHealthScore(mergedRaw, {
      completedLayers: {
        crawl: latestCrawlAudit !== null,
        codeAst: latestZipAudit !== null,
        gsc: latestGscAudit !== null,
        cwv: latestCwvAudit !== null,
      },
      previousFindings: previousBaselineAudit ? previousBaselineFindings : undefined,
      previousComparisonLayerOnly: previousComparisonLayer,
    });

    return {
      site,
      auditList,
      snapshots,
      latestCrawlAudit,
      latestZipAudit,
      latestGscAudit,
      latestCwvAudit,
      primarySummaryAudit,
      crawledPageRows,
      health,
      prioritizedFindings,
    };
  }

  async createQueuedAudit(
    scope: TenantScope,
    siteId: string,
    triggerType: AuditTriggerType = "manual",
  ) {
    assertCanWrite(scope);
    const site = await this.getSite(scope, siteId);
    if (site.ownershipStatus !== "verified") {
      throw new TenantError(
        "پیش از اجرای خزش، ابتدا باید مالکیت دامنه تأیید شود.",
        "FORBIDDEN",
        403,
      );
    }

    const [created] = await this.db
      .insert(audits)
      .values({
        workspaceId: scope.workspaceId,
        siteId: site.id,
        triggerType,
        auditScope: "crawl",
        status: "queued",
      })
      .returning();

    if (!created) {
      throw new Error("Failed to create audit record.");
    }
    return created;
  }

  async listNotifications(scope: TenantScope, limit = 50) {
    return this.db
      .select()
      .from(notifications)
      .where(eq(notifications.workspaceId, scope.workspaceId))
      .orderBy(desc(notifications.createdAt))
      .limit(Math.min(Math.max(limit, 1), 100));
  }

  async getNotificationSummary(scope: TenantScope, limit = 20) {
    const items = await this.listNotifications(scope, limit);
    const [unreadRow] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(
        and(
          eq(notifications.workspaceId, scope.workspaceId),
          sql`${notifications.readAt} IS NULL`,
        ),
      );
    return {
      items,
      unreadCount: unreadRow?.count ?? 0,
    };
  }

  async markNotificationRead(scope: TenantScope, notificationId: string) {
    const updated = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.workspaceId, scope.workspaceId),
        ),
      )
      .returning();

    if (updated.length === 0) {
      throw new TenantError("اعلان مورد نظر یافت نشد.", "NOT_FOUND", 404);
    }
    return updated[0]!;
  }

  async markAllNotificationsRead(scope: TenantScope): Promise<number> {
    const updated = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.workspaceId, scope.workspaceId),
          sql`${notifications.readAt} IS NULL`,
        ),
      )
      .returning({ id: notifications.id });
    return updated.length;
  }

  async updateFindingStatus(
    scope: TenantScope,
    findingId: string,
    rawInput: z.input<typeof UpdateFindingStatusSchema>,
    ipAddress?: string | null,
  ) {
    assertCanWrite(scope);
    const parsed = UpdateFindingStatusSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new TenantError(
        parsed.error.issues[0]?.message ?? "وضعیت پیشنهادی معتبر نیست.",
        "VALIDATION_ERROR",
        400,
      );
    }

    const nextStatus = parsed.data.status as FindingStatus;
    const cleanedReason = parsed.data.statusReason?.trim() ?? "";

    if (nextStatus === "ignored" && cleanedReason.length < 3) {
      throw new TenantError(
        "برای نادیده‌گرفتن یک یافته، ثبت دلیل (حداقل ۳ کاراکتر) الزامی است.",
        "VALIDATION_ERROR",
        400,
      );
    }

    const [existing] = await this.db
      .select()
      .from(findings)
      .where(
        and(
          eq(findings.id, findingId),
          eq(findings.workspaceId, scope.workspaceId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new TenantError("یافته مورد نظر در فضای کاری شما یافت نشد.", "NOT_FOUND", 404);
    }

    if (existing.detectedState === "resolved") {
      throw new TenantError(
        "یافته رفع‌شده قابل تغییر وضعیت دستی نیست.",
        "VALIDATION_ERROR",
        400,
      );
    }

    const finalReason =
      nextStatus === "open"
        ? null
        : cleanedReason.length > 0
          ? cleanedReason
          : null;

    const [updated] = await this.db
      .update(findings)
      .set({
        status: nextStatus,
        statusReason: finalReason,
        statusUpdatedAt: new Date(),
      })
      .where(
        and(
          eq(findings.id, findingId),
          eq(findings.workspaceId, scope.workspaceId),
        ),
      )
      .returning();

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "finding.status_updated",
      targetType: "finding",
      targetId: findingId,
      metadata: {
        ruleId: existing.ruleId,
        previousStatus: existing.status,
        nextStatus,
      },
      ipAddress: ipAddress ?? null,
    });

    return updated!;
  }

  async updateSiteSchedule(
    scope: TenantScope,
    siteId: string,
    rawInput: z.input<typeof UpdateSiteScheduleSchema>,
    ipAddress?: string | null,
  ) {
    assertCanWrite(scope);
    const parsed = UpdateSiteScheduleSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new TenantError(
        "بازه زمان‌بندی معتبر نیست.",
        "VALIDATION_ERROR",
        400,
      );
    }

    await this.getSite(scope, siteId);
    const interval = parsed.data.scheduleInterval as ScheduleInterval;
    const now = new Date();
    const nextRunAt = computeNextScheduledRunAt(interval, now);

    const [updated] = await this.db
      .update(sites)
      .set({
        scheduleInterval: interval,
        nextScheduledRunAt: nextRunAt,
        updatedAt: now,
      })
      .where(
        and(eq(sites.id, siteId), eq(sites.workspaceId, scope.workspaceId)),
      )
      .returning();

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "site.schedule_updated",
      targetType: "site",
      targetId: siteId,
      metadata: { scheduleInterval: interval },
      ipAddress: ipAddress ?? null,
    });

    return updated!;
  }

  async listSecurityAuditLogs(scope: TenantScope, limit = 50) {
    assertIsAdminOrOwner(scope);
    return this.db
      .select()
      .from(securityAuditLogs)
      .where(eq(securityAuditLogs.workspaceId, scope.workspaceId))
      .orderBy(desc(securityAuditLogs.createdAt))
      .limit(Math.min(Math.max(limit, 1), 100));
  }

  async purgeExpiredAuditData(
    scope: TenantScope,
    referenceNow = new Date(),
  ): Promise<{ deletedAudits: number; deletedNotifications: number }> {
    assertIsAdminOrOwner(scope);

    const [ws] = await this.db
      .select({ retentionDays: workspaces.retentionDays })
      .from(workspaces)
      .where(eq(workspaces.id, scope.workspaceId))
      .limit(1);

    if (!ws) {
      throw new TenantError("فضای کاری یافت نشد.", "NOT_FOUND", 404);
    }

    const cutoff = new Date(
      referenceNow.getTime() - ws.retentionDays * 24 * 60 * 60 * 1000,
    );

    const deletedAudits = await this.db
      .delete(audits)
      .where(
        and(
          eq(audits.workspaceId, scope.workspaceId),
          lt(audits.createdAt, cutoff),
        ),
      )
      .returning({ id: audits.id });

    const deletedNotifications = await this.db
      .delete(notifications)
      .where(
        and(
          eq(notifications.workspaceId, scope.workspaceId),
          lt(notifications.createdAt, cutoff),
        ),
      )
      .returning({ id: notifications.id });

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "retention.purged",
      targetType: "workspace",
      targetId: scope.workspaceId,
      metadata: {
        retentionDays: ws.retentionDays,
        deletedAuditsCount: deletedAudits.length,
        deletedNotificationsCount: deletedNotifications.length,
      },
    });

    return {
      deletedAudits: deletedAudits.length,
      deletedNotifications: deletedNotifications.length,
    };
  }

  async deleteWorkspace(
    scope: TenantScope,
    ipAddress?: string | null,
  ): Promise<void> {
    if (scope.role !== "owner") {
      throw new TenantError(
        "فقط مالک فضای کاری می‌تواند کل فضای کاری و داده‌های مشتری را حذف کند.",
        "FORBIDDEN",
        403,
      );
    }

    const deleted = await this.db
      .delete(workspaces)
      .where(eq(workspaces.id, scope.workspaceId))
      .returning({ id: workspaces.id, slug: workspaces.slug });

    if (deleted.length === 0) {
      throw new TenantError("فضای کاری یافت نشد.", "NOT_FOUND", 404);
    }

    await this.auditLogger.record({
      workspaceId: null,
      actorUserId: scope.userId,
      eventType: "workspace.deleted",
      targetType: "workspace",
      targetId: scope.workspaceId,
      metadata: { slug: deleted[0]?.slug },
      ipAddress: ipAddress ?? null,
    });
  }
}
