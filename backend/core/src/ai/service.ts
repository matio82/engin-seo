import { and, desc, eq, gte, inArray } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  aiAnalyses,
  crawledPages,
  findings,
  gscConnections,
  type AiAnalysisRow,
  type AiTaskType,
  type FindingRow,
} from "../db/schema.js";
import {
  loadHealthyGscSearchMetrics,
  loadHealthyGscUrlInspections,
} from "../gsc/queries.js";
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
  type GscConnectionState,
} from "./guard.js";
import {
  AI_GUARD_PROMPT_VERSION,
  AiGuardError,
  DEFAULT_GEMINI_MODEL,
  estimateAiCostUsd,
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
  estimatedCostUsd: number;
}

export interface SerializedAiAnalysisRecord {
  id: string;
  auditId: string;
  siteId: string;
  taskType: AiTaskType;
  inputHash: string;
  isStale: boolean;
  modelName: string;
  modelVersion: string;
  promptVersion: string;
  status: string;
  output: AiTaskOutputMap[AiTaskType] | null;
  guardWarnings: string[];
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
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

function serializeAnalysisRow(
  row: AiAnalysisRow,
  currentInputHash?: string,
): SerializedAiAnalysisRecord {
  return {
    id: row.id,
    auditId: row.auditId,
    siteId: row.siteId,
    taskType: row.taskType,
    inputHash: row.inputHash,
    isStale:
      typeof currentInputHash === "string"
        ? row.inputHash !== currentInputHash
        : false,
    modelName: row.modelName,
    modelVersion: row.modelVersion,
    promptVersion: row.promptVersion,
    status: row.status,
    output: (row.outputJson as AiTaskOutputMap[AiTaskType] | null) ?? null,
    guardWarnings: row.guardWarnings ?? [],
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    estimatedCostUsd: estimateAiCostUsd(
      row.modelName,
      row.inputTokens,
      row.outputTokens,
    ),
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
    estimatedCostUsd: number;
  }> {
    const monthStart = getUtcMonthStart(now);
    const rows = await this.db
      .select({
        modelName: aiAnalyses.modelName,
        inputTokens: aiAnalyses.inputTokens,
        outputTokens: aiAnalyses.outputTokens,
      })
      .from(aiAnalyses)
      .where(
        and(
          eq(aiAnalyses.workspaceId, workspaceId),
          gte(aiAnalyses.createdAt, monthStart),
          inArray(aiAnalyses.status, ["completed", "rejected_by_guard"]),
        ),
      );

    let tokensUsed = 0;
    let estimatedCostUsd = 0;
    for (const r of rows) {
      tokensUsed += r.inputTokens + r.outputTokens;
      estimatedCostUsd += estimateAiCostUsd(
        r.modelName,
        r.inputTokens,
        r.outputTokens,
      );
    }

    return {
      callsUsed: rows.length,
      tokensUsed,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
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
      estimatedCostUsd: usage.estimatedCostUsd,
    };
  }

  private async loadAuditEvidenceContext(
    scope: TenantScope,
    auditId: string,
  ) {
    const audit = await this.tenantRepo.getAudit(scope, auditId);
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
        loadHealthyGscSearchMetrics(this.db, scope.workspaceId, audit.siteId, {
          limit: 450,
        }),
        loadHealthyGscUrlInspections(this.db, scope.workspaceId, audit.siteId, 50),
      ]);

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

    const connStatus = gscConnRows[0]?.status;
    const hasTelemetry = gscMetrics.length > 0 || gscInspections.length > 0;
    const gscConnectionState: GscConnectionState = hasTelemetry
      ? "connected_with_data"
      : connStatus === "pending_property_selection"
        ? "pending_property_selection"
        : connStatus === "connected"
          ? "connected_no_data"
          : "not_connected";

    const gscConnected =
      gscConnectionState === "connected_with_data" ||
      gscConnectionState === "connected_no_data";

    return {
      audit,
      site,
      mergedFindings,
      effectivePages,
      gscConnected,
      gscConnectionState,
      gscMetrics,
      gscInspections,
    };
  }

  async listAnalysesForAudit(scope: TenantScope, auditId: string): Promise<{
    analyses: SerializedAiAnalysisRecord[];
    quota: GuardedAiQuotaStatus;
  }> {
    const [rows, quota, liveEvidence] = await Promise.all([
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
      this.loadAuditEvidenceContext(scope, auditId),
    ]);

    const currentHashes = new Map<string, string>();
    const serialized = rows.map((row) => {
      const cacheKey = `${row.taskType}::${row.modelName}`;
      let liveHash = currentHashes.get(cacheKey);
      if (!liveHash) {
        const { payload } = buildSanitizedAiInput({
          taskType: row.taskType,
          site: liveEvidence.site,
          audit: liveEvidence.audit,
          findings: liveEvidence.mergedFindings,
          pages: liveEvidence.effectivePages,
          gscConnected: liveEvidence.gscConnected,
          gscConnectionState: liveEvidence.gscConnectionState,
          gscMetrics: liveEvidence.gscMetrics,
          gscInspections: liveEvidence.gscInspections,
        });
        liveHash = computeAiInputHash({
          taskType: row.taskType,
          modelName: row.modelName,
          promptVersion: AI_GUARD_PROMPT_VERSION,
          payload,
        });
        currentHashes.set(cacheKey, liveHash);
      }
      return serializeAnalysisRow(row, liveHash);
    });

    return {
      analyses: serialized,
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

    const liveEvidence = await this.loadAuditEvidenceContext(scope, auditId);
    const {
      audit,
      site,
      mergedFindings,
      effectivePages,
      gscConnected,
      gscConnectionState,
      gscMetrics,
      gscInspections,
    } = liveEvidence;
    if (audit.status !== "completed") {
      throw new TenantError(
        "تحلیل هوش مصنوعی فقط پس از تکمیل بررسی سئو قابل اجرا است.",
        "VALIDATION_ERROR",
        400,
      );
    }

    const { payload, evidenceContext, guardWarnings: inputWarnings } =
      buildSanitizedAiInput({
        taskType,
        site,
        audit,
        findings: mergedFindings,
        pages: effectivePages,
        gscConnected,
        gscConnectionState,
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

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let lastModelName = targetModel as string;
    let lastModelVersion = targetModel as string;

    const maxAttempts = 2;
    let verified: ReturnType<typeof parseAndFactCheckAiOutput> | null = null;
    let lastGuardErr: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const attemptPrompt =
        attempt === 1
          ? inputText
          : `${inputText}\n\n[تذکر اصلاحی گارد]: پاسخ قبلی ساختار JSON معتبر مطابق Schema نداشت. لطفاً فقط یک JSON معتبر بدون هیچ متن اضافی تولید کنید.`;

      let interactionResult: Awaited<
        ReturnType<GeminiAIProvider["executeGuardedInteraction"]>
      >;
      try {
        interactionResult = await this.provider.executeGuardedInteraction({
          taskType,
          modelName: targetModel,
          systemInstruction,
          inputText: attemptPrompt,
          maxOutputTokens:
            taskType === "seo_strategist" || taskType === "interpret_audit"
              ? 4096
              : 3072,
          thinkingLevel: "low",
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
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          errorMessage: safeError.message ?? "AI provider invocation failed",
        });
        throw providerErr;
      }

      totalInputTokens += interactionResult.usage.inputTokens;
      totalOutputTokens += interactionResult.usage.outputTokens;
      lastModelName = interactionResult.modelName;
      lastModelVersion = interactionResult.modelVersion;

      try {
        verified = parseAndFactCheckAiOutput(
          taskType,
          interactionResult.rawText,
          evidenceContext,
          attempt > 1
            ? [...inputWarnings, "گارد: خروجی در تلاش اول نامعتبر بود و در تلاش دوم اصلاح شد."]
            : inputWarnings,
        );
        lastGuardErr = null;
        break;
      } catch (guardErr) {
        lastGuardErr = guardErr;
        if (
          guardErr instanceof AiGuardError &&
          guardErr.code === "SCHEMA_VALIDATION_FAILED" &&
          attempt < maxAttempts
        ) {
          continue;
        }
        break;
      }
    }

    if (!verified || lastGuardErr) {
      const guardErr = lastGuardErr ?? new AiGuardError("Rejected by AI Guard", "SCHEMA_VALIDATION_FAILED", 502);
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
        modelName: lastModelName,
        modelVersion: lastModelVersion,
        promptVersion: AI_GUARD_PROMPT_VERSION,
        status: "rejected_by_guard",
        outputJson: null,
        guardWarnings: warnings,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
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
          modelName: lastModelName,
          modelVersion: lastModelVersion,
          inputHash,
          reason: safeError.message ?? "Guard rejection",
          warningsCount: warnings.length,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          estimatedCostUsd: estimateAiCostUsd(
            lastModelName,
            totalInputTokens,
            totalOutputTokens,
          ),
        },
      });

      throw guardErr;
    }

    const [inserted] = await this.db
      .insert(aiAnalyses)
      .values({
        workspaceId: scope.workspaceId,
        siteId: audit.siteId,
        auditId: audit.id,
        taskType,
        inputHash,
        modelName: lastModelName,
        modelVersion: lastModelVersion,
        promptVersion: AI_GUARD_PROMPT_VERSION,
        status: "completed",
        outputJson: verified.data as unknown as Record<string, unknown>,
        guardWarnings: verified.guardWarnings,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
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
        modelName: lastModelName,
        modelVersion: lastModelVersion,
        promptVersion: AI_GUARD_PROMPT_VERSION,
        inputHash,
        warningsCount: verified.guardWarnings.length,
        contradictionsCount: verified.contradictions.length,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        estimatedCostUsd: estimateAiCostUsd(
          lastModelName,
          totalInputTokens,
          totalOutputTokens,
        ),
      },
    });

    const quota = await this.getQuotaStatus(scope);
    return {
      analysis: serializeAnalysisRow(inserted, inputHash),
      cached: false,
      quota,
    };
  }
}
