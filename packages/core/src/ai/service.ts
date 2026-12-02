import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  aiAnalyses,
  crawledPages,
  findings,
  gscConnections,
  gscSearchMetrics,
  gscUrlInspections,
  type AiAnalysisRow,
  type AiTaskType,
  type FindingRow,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { sortFindingsByPriority } from "../rules/engine.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { redactSensitiveData } from "../security/redaction.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";
import { GeminiAIProvider } from "./gemini-provider.js";
import {
  buildGuardedInteractionPrompt,
  buildSanitizedAiInput,
  computeAiInputHash,
  parseAndFactCheckAiOutput,
} from "./guard.js";
import {
  AI_GUARD_PROMPT_VERSION,
  AiGuardError,
  DEFAULT_GEMINI_MODEL,
  RunAiAnalysisRequestSchema,
  validateGeminiModelName,
  type AiTaskOutputMap,
  type AllowedGeminiModel,
} from "./schemas.js";

export interface GuardedAiQuotaStatus {
  enabled: boolean;
  configured: boolean;
  defaultModel: AllowedGeminiModel;
  callsUsed: number;
  maxAiCallsPerMonth: number;
  tokensUsed: number;
  aiMonthlyTokenCap: number;
}

export interface SerializedAiAnalysisRecord {
  id: string;
  auditId: string;
  siteId: string;
  taskType: AiTaskType;
  modelName: string;
  modelVersion: string;
  promptVersion: string;
  status: string;
  output: AiTaskOutputMap[AiTaskType] | null;
  guardWarnings: string[];
  inputTokens: number;
  outputTokens: number;
  createdAt: string;
}

export interface GuardedAiServiceOptions {
  provider?: GeminiAIProvider;
  guardEnabled?: boolean;
}

function getUtcMonthStart(referenceDate = new Date()): Date {
  return new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 1),
  );
}

function serializeAnalysisRow(row: AiAnalysisRow): SerializedAiAnalysisRecord {
  return {
    id: row.id,
    auditId: row.auditId,
    siteId: row.siteId,
    taskType: row.taskType,
    modelName: row.modelName,
    modelVersion: row.modelVersion,
    promptVersion: row.promptVersion,
    status: row.status,
    output: (row.outputJson as AiTaskOutputMap[AiTaskType] | null) ?? null,
    guardWarnings: row.guardWarnings ?? [],
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Orchestrates guarded, evidence-backed Gemini AI tasks with SHA-256 input caching,
 * monthly workspace call/token quotas, tenant isolation, and security audit logging.
 */
export class GuardedAiService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;
  private readonly provider: GeminiAIProvider | null;
  private readonly startupConfigError: AiGuardError | null;
  private readonly guardEnabled: boolean;

  constructor(
    private readonly db: AppDatabase,
    options: GuardedAiServiceOptions = {},
  ) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
    this.guardEnabled =
      options.guardEnabled ??
      process.env.AI_GUARD_ENABLED?.trim().toLowerCase() !== "false";

    if (options.provider) {
      this.provider = options.provider;
      this.startupConfigError = null;
    } else {
      try {
        const envModel = process.env.GEMINI_MODEL?.trim();
        this.provider = new GeminiAIProvider({
          apiKey: process.env.GEMINI_API_KEY,
          defaultModel: envModel || DEFAULT_GEMINI_MODEL,
        });
        this.startupConfigError = null;
      } catch (err) {
        this.provider = null;
        this.startupConfigError =
          err instanceof AiGuardError
            ? err
            : new AiGuardError(
                "پیکربندی مدل هوش مصنوعی معتبر نیست.",
                "MODEL_NOT_ALLOWED",
                400,
              );
      }
    }
  }

  async getMonthlyUsage(workspaceId: string, now = new Date()): Promise<{
    callsUsed: number;
    tokensUsed: number;
  }> {
    const monthStart = getUtcMonthStart(now);
    const [row] = await this.db
      .select({
        callsUsed: sql<number>`count(*)::int`,
        tokensUsed: sql<number>`coalesce(sum(${aiAnalyses.inputTokens} + ${aiAnalyses.outputTokens}), 0)::int`,
      })
      .from(aiAnalyses)
      .where(
        and(
          eq(aiAnalyses.workspaceId, workspaceId),
          gte(aiAnalyses.createdAt, monthStart),
          inArray(aiAnalyses.status, ["completed", "rejected_by_guard"]),
        ),
      );

    return {
      callsUsed: row?.callsUsed ?? 0,
      tokensUsed: row?.tokensUsed ?? 0,
    };
  }

  async getQuotaStatus(scope: TenantScope): Promise<GuardedAiQuotaStatus> {
    const [{ workspace }, usage] = await Promise.all([
      this.tenantRepo.getWorkspaceOverview(scope),
      this.getMonthlyUsage(scope.workspaceId),
    ]);

    return {
      enabled: this.guardEnabled,
      configured: Boolean(this.provider?.isConfigured),
      defaultModel: this.provider?.getDefaultModel() ?? DEFAULT_GEMINI_MODEL,
      callsUsed: usage.callsUsed,
      maxAiCallsPerMonth: workspace.maxAiCallsPerMonth,
      tokensUsed: usage.tokensUsed,
      aiMonthlyTokenCap: workspace.aiMonthlyTokenCap,
    };
  }

  async listAnalysesForAudit(scope: TenantScope, auditId: string): Promise<{
    analyses: SerializedAiAnalysisRecord[];
    quota: GuardedAiQuotaStatus;
  }> {
    // Enforces tenant membership + 404 on cross-tenant audit IDs
    await this.tenantRepo.getAudit(scope, auditId);

    const [rows, quota] = await Promise.all([
      this.db
        .select()
        .from(aiAnalyses)
        .where(
          and(
            eq(aiAnalyses.workspaceId, scope.workspaceId),
            eq(aiAnalyses.auditId, auditId),
            eq(aiAnalyses.status, "completed"),
          ),
        )
        .orderBy(desc(aiAnalyses.createdAt))
        .limit(15),
      this.getQuotaStatus(scope),
    ]);

    return {
      analyses: rows.map(serializeAnalysisRow),
      quota,
    };
  }

  async runTask(
    scope: TenantScope,
    auditId: string,
    rawTaskType: string,
    options?: {
      ipAddress?: string | null;
      forceRefresh?: boolean;
      modelName?: string;
    },
  ): Promise<{
    analysis: SerializedAiAnalysisRecord;
    cached: boolean;
    quota: GuardedAiQuotaStatus;
  }> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر با نقش مشاهده‌گر مجاز به اجرای تحلیل هوش مصنوعی نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const parsedTask = RunAiAnalysisRequestSchema.safeParse({
      taskType: rawTaskType,
    });
    if (!parsedTask.success) {
      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "ai.guard_rejected",
        targetType: "audit",
        targetId: auditId,
        ipAddress: options?.ipAddress ?? null,
        metadata: {
          stage: "task_allowlist",
          requestedTaskType: String(rawTaskType).slice(0, 64),
          reason: "Disallowed AI task type",
        },
      });
      throw new AiGuardError(
        "نوع عملیات هوش مصنوعی درخواستی در فهرست سفید مجاز قرار ندارد.",
        "INPUT_INVALID",
        400,
      );
    }
    const taskType = parsedTask.data.taskType;

    if (!this.guardEnabled) {
      throw new AiGuardError(
        "ماژول هوش مصنوعی توسط تنظیمات محیط غیرفعال شده است (AI_GUARD_ENABLED=false).",
        "AI_DISABLED",
        503,
      );
    }

    if (this.startupConfigError || !this.provider) {
      throw (
        this.startupConfigError ??
        new AiGuardError(
          "پیکربندی ارائه‌دهنده هوش مصنوعی معتبر نیست.",
          "AI_UNCONFIGURED",
          503,
        )
      );
    }

    let targetModel: AllowedGeminiModel;
    try {
      targetModel = validateGeminiModelName(
        options?.modelName ?? this.provider.getDefaultModel(),
      );
    } catch (modelErr) {
      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "ai.guard_rejected",
        targetType: "audit",
        targetId: auditId,
        ipAddress: options?.ipAddress ?? null,
        metadata: {
          stage: "model_allowlist",
          taskType,
          requestedModel: String(options?.modelName ?? "").slice(0, 64),
          reason:
            modelErr instanceof Error ? modelErr.message : "Invalid AI model",
        },
      });
      throw modelErr;
    }

    const audit = await this.tenantRepo.getAudit(scope, auditId);
    if (audit.status !== "completed") {
      throw new TenantError(
        "تحلیل هوش مصنوعی فقط پس از تکمیل بررسی سئو قابل اجرا است.",
        "VALIDATION_ERROR",
        400,
      );
    }

    const [site, primaryFindings, primaryPages, siteAudits, gscConnRows, gscMetrics, gscInspections] =
      await Promise.all([
        this.tenantRepo.getSite(scope, audit.siteId),
        this.tenantRepo.listFindingsForAudit(scope, auditId),
        this.tenantRepo.listCrawledPages(scope, auditId, 100),
        this.tenantRepo.listAuditsForSite(scope, audit.siteId),
        this.db
          .select({ status: gscConnections.status })
          .from(gscConnections)
          .where(
            and(
              eq(gscConnections.workspaceId, scope.workspaceId),
              eq(gscConnections.siteId, audit.siteId),
            ),
          )
          .limit(1),
        this.db
          .select()
          .from(gscSearchMetrics)
          .where(
            and(
              eq(gscSearchMetrics.workspaceId, scope.workspaceId),
              eq(gscSearchMetrics.siteId, audit.siteId),
            ),
          )
          .limit(450),
        this.db
          .select()
          .from(gscUrlInspections)
          .where(
            and(
              eq(gscUrlInspections.workspaceId, scope.workspaceId),
              eq(gscUrlInspections.siteId, audit.siteId),
            ),
          )
          .limit(50),
      ]);

    // Correlate latest completed crawl + zip + gsc audits for holistic root-cause analysis
    const latestSiblingAuditIds: string[] = [];
    for (const scopeKind of ["crawl", "zip", "gsc"] as const) {
      const sibling = siteAudits.find(
        (a) =>
          a.id !== audit.id &&
          a.status === "completed" &&
          a.auditScope === scopeKind,
      );
      if (sibling) {
        latestSiblingAuditIds.push(sibling.id);
      }
    }

    const siblingFindingsList =
      latestSiblingAuditIds.length > 0
        ? await this.db
            .select()
            .from(findings)
            .where(
              and(
                eq(findings.workspaceId, scope.workspaceId),
                inArray(findings.auditId, latestSiblingAuditIds),
              ),
            )
        : [];

    const mergedFindingsMap = new Map<string, FindingRow>();
    for (const item of [...primaryFindings, ...siblingFindingsList]) {
      if (!mergedFindingsMap.has(item.fingerprint)) {
        mergedFindingsMap.set(item.fingerprint, item);
      }
    }
    const mergedFindings = sortFindingsByPriority(
      Array.from(mergedFindingsMap.values()),
    );

    const latestCrawlAudit = siteAudits.find(
      (a) => a.status === "completed" && a.auditScope === "crawl",
    );
    const effectivePages =
      primaryPages.length > 0
        ? primaryPages
        : latestCrawlAudit
          ? await this.db
              .select()
              .from(crawledPages)
              .where(
                and(
                  eq(crawledPages.workspaceId, scope.workspaceId),
                  eq(crawledPages.auditId, latestCrawlAudit.id),
                ),
              )
              .limit(100)
          : [];

    const gscConnected =
      gscConnRows[0]?.status === "connected" ||
      gscMetrics.length > 0 ||
      gscInspections.length > 0;

    const { payload, evidenceContext, guardWarnings: inputWarnings } =
      buildSanitizedAiInput({
        taskType,
        site,
        audit,
        findings: mergedFindings,
        pages: effectivePages,
        gscConnected,
        gscMetrics,
        gscInspections,
      });

    const inputHash = computeAiInputHash({
      taskType,
      modelName: targetModel,
      promptVersion: AI_GUARD_PROMPT_VERSION,
      payload,
    });

    if (!options?.forceRefresh) {
      const [cachedRow] = await this.db
        .select()
        .from(aiAnalyses)
        .where(
          and(
            eq(aiAnalyses.workspaceId, scope.workspaceId),
            eq(aiAnalyses.auditId, auditId),
            eq(aiAnalyses.taskType, taskType),
            eq(aiAnalyses.inputHash, inputHash),
            eq(aiAnalyses.status, "completed"),
          ),
        )
        .orderBy(desc(aiAnalyses.createdAt))
        .limit(1);

      if (cachedRow) {
        const quota = await this.getQuotaStatus(scope);
        return {
          analysis: serializeAnalysisRow(cachedRow),
          cached: true,
          quota,
        };
      }
    }

    if (!this.provider.isConfigured) {
      throw new AiGuardError(
        "کلید سرویس هوش مصنوعی (GEMINI_API_KEY) در سرور تنظیم نشده است. سایر بخش‌های موتور بدون محدودیت فعال هستند.",
        "AI_UNCONFIGURED",
        503,
      );
    }

    const [{ workspace }, currentUsage] = await Promise.all([
      this.tenantRepo.getWorkspaceOverview(scope),
      this.getMonthlyUsage(scope.workspaceId),
    ]);

    if (
      currentUsage.callsUsed >= workspace.maxAiCallsPerMonth ||
      currentUsage.tokensUsed >= workspace.aiMonthlyTokenCap
    ) {
      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "quota.exceeded",
        targetType: "audit",
        targetId: auditId,
        ipAddress: options?.ipAddress ?? null,
        metadata: {
          quotaType: "ai_monthly",
          taskType,
          callsUsed: currentUsage.callsUsed,
          maxAiCallsPerMonth: workspace.maxAiCallsPerMonth,
          tokensUsed: currentUsage.tokensUsed,
          aiMonthlyTokenCap: workspace.aiMonthlyTokenCap,
        },
      });
      throw new TenantError(
        "سقف ماهانه تعداد فراخوانی یا توکن هوش مصنوعی برای این فضای کاری به پایان رسیده است.",
        "QUOTA_EXCEEDED",
        429,
      );
    }

    const { systemInstruction, inputText } = buildGuardedInteractionPrompt(
      taskType,
      payload,
    );

    let interactionResult: Awaited<
      ReturnType<GeminiAIProvider["executeGuardedInteraction"]>
    >;
    try {
      interactionResult = await this.provider.executeGuardedInteraction({
        taskType,
        modelName: targetModel,
        systemInstruction,
        inputText,
        maxOutputTokens: taskType === "interpret_audit" ? 2048 : 1536,
      });
    } catch (providerErr) {
      const safeError = redactSensitiveData(providerErr) as { message?: string };
      await this.db.insert(aiAnalyses).values({
        workspaceId: scope.workspaceId,
        siteId: audit.siteId,
        auditId: audit.id,
        taskType,
        inputHash,
        modelName: targetModel,
        modelVersion: targetModel,
        promptVersion: AI_GUARD_PROMPT_VERSION,
        status: "failed",
        outputJson: null,
        guardWarnings: inputWarnings,
        inputTokens: 0,
        outputTokens: 0,
        errorMessage: safeError.message ?? "AI provider invocation failed",
      });
      throw providerErr;
    }

    try {
      const verified = parseAndFactCheckAiOutput(
        taskType,
        interactionResult.rawText,
        evidenceContext,
        inputWarnings,
      );

      const [inserted] = await this.db
        .insert(aiAnalyses)
        .values({
          workspaceId: scope.workspaceId,
          siteId: audit.siteId,
          auditId: audit.id,
          taskType,
          inputHash,
          modelName: interactionResult.modelName,
          modelVersion: interactionResult.modelVersion,
          promptVersion: AI_GUARD_PROMPT_VERSION,
          status: "completed",
          outputJson: verified.data as unknown as Record<string, unknown>,
          guardWarnings: verified.guardWarnings,
          inputTokens: interactionResult.usage.inputTokens,
          outputTokens: interactionResult.usage.outputTokens,
          errorMessage: null,
        })
        .returning();

      if (!inserted) {
        throw new Error("Failed to persist completed AI analysis.");
      }

      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "ai.analysis_executed",
        targetType: "audit",
        targetId: audit.id,
        ipAddress: options?.ipAddress ?? null,
        metadata: {
          analysisId: inserted.id,
          taskType,
          modelName: interactionResult.modelName,
          modelVersion: interactionResult.modelVersion,
          promptVersion: AI_GUARD_PROMPT_VERSION,
          inputHash,
          warningsCount: verified.guardWarnings.length,
          inputTokens: interactionResult.usage.inputTokens,
          outputTokens: interactionResult.usage.outputTokens,
        },
      });

      const quota = await this.getQuotaStatus(scope);
      return {
        analysis: serializeAnalysisRow(inserted),
        cached: false,
        quota,
      };
    } catch (guardErr) {
      const warnings =
        guardErr instanceof AiGuardError
          ? guardErr.guardWarnings
          : inputWarnings;
      const safeError = redactSensitiveData(guardErr) as { message?: string };

      await this.db.insert(aiAnalyses).values({
        workspaceId: scope.workspaceId,
        siteId: audit.siteId,
        auditId: audit.id,
        taskType,
        inputHash,
        modelName: interactionResult.modelName,
        modelVersion: interactionResult.modelVersion,
        promptVersion: AI_GUARD_PROMPT_VERSION,
        status: "rejected_by_guard",
        outputJson: null,
        guardWarnings: warnings,
        inputTokens: interactionResult.usage.inputTokens,
        outputTokens: interactionResult.usage.outputTokens,
        errorMessage: safeError.message ?? "Rejected by AI Guard",
      });

      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "ai.guard_rejected",
        targetType: "audit",
        targetId: audit.id,
        ipAddress: options?.ipAddress ?? null,
        metadata: {
          taskType,
          modelName: interactionResult.modelName,
          modelVersion: interactionResult.modelVersion,
          inputHash,
          reason: safeError.message ?? "Guard rejection",
          warningsCount: warnings.length,
          inputTokens: interactionResult.usage.inputTokens,
          outputTokens: interactionResult.usage.outputTokens,
        },
      });

      throw guardErr;
    }
  }
}
