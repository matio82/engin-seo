import type { AiTaskType } from "../db/schema.js";
import { formatDisplayUrl } from "../persian/normalize.js";
import {
  PERSIAN_SERP_DESCRIPTION_MAX_PX,
  PERSIAN_SERP_TITLE_MAX_PX,
  estimateSerpPixelWidth,
} from "../persian/seo-text.js";
import { truncateSafe } from "./sanitizer.js";
import {
  AI_TASK_OUTPUT_SCHEMAS,
  AiGuardError,
  type AiTaskOutputMap,
  type InterpretAuditOutput,
  type SeoStrategistOutput,
  type SuggestMetaOutput,
  type TriageReviewOutput,
} from "./schemas.js";
import type { AiEvidenceContext } from "./types.js";

const UNVERIFIED_SEARCH_CONSOLE_CLAIM_PATTERNS: RegExp[] = [
  /در\s+گوگل\s+سرچ\s+کنسول\s+ثبت\s+شده/i,
  /تعداد\s+کلیک\s*(ها)?\s*(در|از)\s*(سرچ\s+کنسول|GSC)\s*\d+/i,
  /ایمپرشن\s*(ها)?\s*\d+/i,
  /رتبه\s+فعلی\s+گوگل\s+\d+/i,
];

const FORBIDDEN_PROMISE_OR_MYTH_PATTERNS: Array<{
  pattern: RegExp;
  warning: string;
}> = [
  {
    pattern: /(?:افزایش|رشد|بیشتر\s+شدن)\s+[۰-۹0-9]+\s*(?:درصد|٪)\s*(?:ترافیک|کلیک|بازدید)/i,
    warning:
      "گارد دقت سئو: وعده عددی/درصدی رشد ترافیک بدون مبنای داده‌ای شناسایی شد؛ اعداد پیش‌بینی‌شده تضمینی نیستند.",
  },
  {
    pattern: /تضمین\s+(?:نمایش|دریافت)\s*(?:کارت\s+غنی|ریچ\s+ریزالت|ری?ت?چ\s+اسنیپت|Rich\s*(?:Results?|Snippets?))/i,
    warning:
      "گارد دقت سئو: گوگل نمایش Rich Results را تضمین نمی‌کند و صرفاً واجدشرایط‌شدن را ارزیابی می‌کند.",
  },
  {
    pattern: /(?:فیلد|فیلدهای)\s+(?:اجباری|الزامی)\s+(?:در\s+)?(?:Article|BlogPosting)/i,
    warning:
      "گارد دقت سئو: در مستندات گوگل اسکیمای Article/BlogPosting فیلد اجباری مطلق ندارد و فیلدها توصیه‌شده (Recommended) هستند.",
  },
];

function stripOptionalJsonCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  if (trimmed.startsWith("```")) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
  }
  return trimmed;
}

function scanOutputForFabricatedTelemetry(
  text: string,
  warnings: string[],
  hasConnectedGsc: boolean,
): void {
  if (!hasConnectedGsc) {
    for (const pattern of UNVERIFIED_SEARCH_CONSOLE_CLAIM_PATTERNS) {
      if (pattern.test(text)) {
        warnings.push(
          "گارد خروجی: عبارت مشکوک به ادعای آمار سرچ کنسول/رتبه شناسایی شد؛ این سامانه به Google Search Console متصل نیست.",
        );
        break;
      }
    }
  }

  for (const item of FORBIDDEN_PROMISE_OR_MYTH_PATTERNS) {
    if (item.pattern.test(text)) {
      warnings.push(item.warning);
    }
  }
}

function validateEmbeddedJsonLdArtifact(
  readyArtifactFa: string | null | undefined,
  warnings: string[],
): void {
  if (!readyArtifactFa) return;
  if (!readyArtifactFa.includes("@context") && !readyArtifactFa.includes("@type")) {
    return;
  }
  const firstBrace = readyArtifactFa.indexOf("{");
  const lastBrace = readyArtifactFa.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    return;
  }
  const candidate = readyArtifactFa.slice(firstBrace, lastBrace + 1);
  try {
    JSON.parse(candidate);
  } catch {
    warnings.push(
      "گارد کیفیت خروجی آماده: بلوک JSON-LD پیشنهادی دارای خطای نحوی است و پیش از اعمال باید اصلاح شود.",
    );
  }
}

function isHighRiskDirective(text: string): boolean {
  return /(?:noindex|robots\.txt|disallow|canonical|301|redirect|حذف\s+صفحه|مسدودسازی)/i.test(
    text,
  );
}

function isKnownUrl(
  candidate: string,
  validUrls: ReadonlySet<string>,
): boolean {
  return validUrls.has(candidate) || validUrls.has(formatDisplayUrl(candidate));
}

function detectContradictionsInSuggestions(
  taskType: AiTaskType,
  data: unknown,
  warnings: string[],
): string[] {
  const contradictions: string[] = [];

  if (taskType === "suggest_meta") {
    const out = data as SuggestMetaOutput;
    const seenTitles = new Map<string, string>();
    const seenUrls = new Set<string>();
    for (const s of out.suggestions) {
      if (seenUrls.has(s.targetUrl)) {
        contradictions.push(
          `تعارض خروجی: برای آدرس ${s.targetUrl} بیش از یک پیشنهاد متای مجزا ارائه شده است.`,
        );
      }
      seenUrls.add(s.targetUrl);
      const normTitle = s.suggestedTitleFa.trim().toLowerCase();
      const prevUrl = seenTitles.get(normTitle);
      if (prevUrl && prevUrl !== s.targetUrl) {
        contradictions.push(
          `تعارض سئو: عنوان پیشنهادی یکسان «${s.suggestedTitleFa}» هم‌زمان برای ${prevUrl} و ${s.targetUrl} تولید شده است.`,
        );
      } else {
        seenTitles.set(normTitle, s.targetUrl);
      }
    }
  } else if (taskType === "triage_review") {
    const out = data as TriageReviewOutput;
    const byRule = new Map<string, string>();
    for (const d of out.triageDecisions) {
      const prevAction = byRule.get(d.ruleId);
      if (prevAction && prevAction !== d.recommendedAction) {
        contradictions.push(
          `تعارض تصمیم تریاژ: برای قانون ${d.ruleId} هم‌زمان دو اقدام متناقض (${prevAction} و ${d.recommendedAction}) پیشنهاد شده است.`,
        );
      } else {
        byRule.set(d.ruleId, d.recommendedAction);
      }
    }
  } else if (taskType === "interpret_audit") {
    const out = data as InterpretAuditOutput;
    const directivesByTarget = new Map<string, string[]>();
    for (const a of out.prioritizedActions) {
      if (!a.targetPathOrUrl) continue;
      const list = directivesByTarget.get(a.targetPathOrUrl) ?? [];
      list.push(`${a.remediationStepFa} ${a.rationaleFa}`);
      directivesByTarget.set(a.targetPathOrUrl, list);
    }
    for (const [target, texts] of directivesByTarget.entries()) {
      const combined = texts.join(" ");
      if (
        /\bnoindex\b/i.test(combined) &&
        /\b(?:index|canonical|sitemap)\b/i.test(combined)
      ) {
        contradictions.push(
          `تعارض رهنمود روی ${target}: پیشنهاد هم‌زمان noindex و بهینه‌سازی ایندکس/سایت‌مپ.`,
        );
      }
    }
  } else if (taskType === "seo_strategist") {
    const out = data as SeoStrategistOutput;
    const movesByTarget = new Map<string, SeoStrategistOutput["strategicMoves"]>();
    for (const m of out.strategicMoves) {
      const list = movesByTarget.get(m.targetUrlOrFile) ?? [];
      list.push(m);
      movesByTarget.set(m.targetUrlOrFile, list);
    }
    for (const [target, moves] of movesByTarget.entries()) {
      if (moves.length >= 2) {
        const cats = new Set(moves.map((m) => m.leverageCategory));
        if (cats.has("indexation_blocker") && cats.has("quick_win_ctr")) {
          contradictions.push(
            `تعارض استراتژیک روی ${target}: هم‌زمان به عنوان مانع ایندکس و فرصت CTR معرفی شده است.`,
          );
        }
      }
    }
  }

  for (const c of contradictions) {
    warnings.push(c);
  }
  return contradictions;
}

function isTargetBoundToRule(
  ruleId: string,
  target: string,
  evidenceContext: AiEvidenceContext,
): boolean {
  const entry = evidenceContext.ruleEvidenceMap?.get(ruleId);
  if (!entry) {
    return true;
  }
  const hasScopedTargets =
    entry.allowedUrls.size > 0 ||
    entry.allowedFilePaths.size > 0 ||
    entry.evidenceLocations.size > 0;
  if (!hasScopedTargets) {
    return true;
  }
  const decoded = formatDisplayUrl(target);
  return (
    entry.allowedUrls.has(target) ||
    entry.allowedUrls.has(decoded) ||
    entry.allowedFilePaths.has(target) ||
    entry.evidenceLocations.has(target) ||
    entry.evidenceLocations.has(decoded)
  );
}

/**
 * Validates raw JSON against the strict Zod contract and runs post-generation
 * evidence verification so hallucinated ruleIds, URLs, or file paths are stripped.
 */
export function parseAndFactCheckAiOutput<T extends AiTaskType>(
  taskType: T,
  rawText: string,
  evidenceContext: AiEvidenceContext,
  initialWarnings: string[] = [],
): {
  data: AiTaskOutputMap[T];
  guardWarnings: string[];
  contradictions: string[];
} {
  const warnings = [...initialWarnings];
  const cleaned = stripOptionalJsonCodeFence(rawText);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch {
    throw new AiGuardError(
      "خروجی هوش مصنوعی قالب JSON معتبر ندارد و توسط گارد رد شد.",
      "SCHEMA_VALIDATION_FAILED",
      502,
      warnings,
    );
  }

  const schemaResult = AI_TASK_OUTPUT_SCHEMAS[taskType].safeParse(parsedJson);
  if (!schemaResult.success) {
    throw new AiGuardError(
      `خروجی هوش مصنوعی با اسکیمای سخت‌گیرانه (${taskType}) مطابقت ندارد.`,
      "SCHEMA_VALIDATION_FAILED",
      502,
      warnings,
    );
  }

  const gscActiveForCheck =
    evidenceContext.hasConnectedGsc &&
    evidenceContext.gscConnectionState !== "pending_property_selection";

  if (taskType === "interpret_audit") {
    const out = schemaResult.data as InterpretAuditOutput;
    scanOutputForFabricatedTelemetry(
      out.executiveSummaryFa,
      warnings,
      gscActiveForCheck,
    );

    const verifiedActions = out.prioritizedActions
      .filter((action) => {
        if (!evidenceContext.validRuleIds.has(action.ruleId)) {
          warnings.push(
            `گارد شواهد: شناسه قاعده نامعتبر «${action.ruleId}» از خروجی حذف شد.`,
          );
          return false;
        }
        return true;
      })
      .map((action) => {
        scanOutputForFabricatedTelemetry(
          `${action.rationaleFa} ${action.remediationStepFa} ${action.aiInferenceFa ?? ""}`,
          warnings,
          gscActiveForCheck,
        );
        validateEmbeddedJsonLdArtifact(action.readyArtifactFa, warnings);
        let verifiedTarget = action.targetPathOrUrl;
        if (
          verifiedTarget &&
          !isKnownUrl(verifiedTarget, evidenceContext.validUrls) &&
          !evidenceContext.validFilePaths.has(verifiedTarget)
        ) {
          warnings.push(
            `گارد شواهد: مسیر/آدرس ناموجود «${truncateSafe(verifiedTarget, 60)}» حذف شد.`,
          );
          verifiedTarget = null;
        } else if (
          verifiedTarget &&
          !isTargetBoundToRule(action.ruleId, verifiedTarget, evidenceContext)
        ) {
          warnings.push(
            `گارد رابطه شواهد: مسیر/آدرس «${truncateSafe(verifiedTarget, 60)}» متعلق به قاعده «${action.ruleId}» نیست و حذف شد.`,
          );
          verifiedTarget = null;
        }
        return {
          ...action,
          targetPathOrUrl: verifiedTarget,
          confidence: action.confidence ?? (verifiedTarget ? "high" : "medium"),
          confidenceReasonFa:
            action.confidenceReasonFa ??
            `متصل به قاعده تاییدشده ${action.ruleId}${verifiedTarget ? ` و مسیر/آدرس ${verifiedTarget}` : ""}.`,
          requiresHumanApproval:
            action.requiresHumanApproval ??
            isHighRiskDirective(`${action.remediationStepFa} ${action.ruleId}`),
        };
      });

    if (
      evidenceContext.findingsCount > 0 &&
      out.prioritizedActions.length > 0 &&
      verifiedActions.length === 0
    ) {
      throw new AiGuardError(
        "تمام پیشنهادهای تولیدشده به ruleIdهای ناموجود اشاره داشتند و توسط گارد رد شدند.",
        "SCHEMA_VALIDATION_FAILED",
        502,
        warnings,
      );
    }

    const enriched = { ...out, prioritizedActions: verifiedActions };
    const contradictions = detectContradictionsInSuggestions(
      taskType,
      enriched,
      warnings,
    );

    return {
      data: enriched as AiTaskOutputMap[T],
      guardWarnings: Array.from(new Set(warnings)),
      contradictions,
    };
  }

  if (taskType === "suggest_meta") {
    const out = schemaResult.data as SuggestMetaOutput;
    scanOutputForFabricatedTelemetry(
      out.summaryFa,
      warnings,
      gscActiveForCheck,
    );

    const verifiedSuggestions = out.suggestions
      .filter((item) => {
        if (!isKnownUrl(item.targetUrl, evidenceContext.validUrls)) {
          warnings.push(
            `گارد شواهد: پیشنهاد متا برای URL ناموجود «${truncateSafe(item.targetUrl, 60)}» حذف شد.`,
          );
          return false;
        }
        return true;
      })
      .map((item) => {
        const titlePixelWidth = estimateSerpPixelWidth(item.suggestedTitleFa, 20);
        const metaPixelWidth = estimateSerpPixelWidth(
          item.suggestedMetaDescriptionFa,
          14,
        );
        if (titlePixelWidth > PERSIAN_SERP_TITLE_MAX_PX) {
          warnings.push(
            `گارد کیفیت متا: عرض پیکسلی Title پیشنهادی برای ${truncateSafe(item.targetUrl, 50)} حدود ${titlePixelWidth}px است (بالاتر از سقف ~${PERSIAN_SERP_TITLE_MAX_PX}px).`,
          );
        }
        if (metaPixelWidth > PERSIAN_SERP_DESCRIPTION_MAX_PX) {
          warnings.push(
            `گارد کیفیت متا: عرض پیکسلی Meta Description پیشنهادی برای ${truncateSafe(item.targetUrl, 50)} حدود ${metaPixelWidth}px است (بالاتر از سقف ~${PERSIAN_SERP_DESCRIPTION_MAX_PX}px).`,
          );
        }
        const verifiedRelatedRules = item.relatedRuleIds.filter((ruleId) => {
          if (!evidenceContext.validRuleIds.has(ruleId)) {
            warnings.push(
              `گارد شواهد: ارجاع نامعتبر «${ruleId}» در پیشنهاد متا حذف شد.`,
            );
            return false;
          }
          if (!isTargetBoundToRule(ruleId, item.targetUrl, evidenceContext)) {
            warnings.push(
              `گارد رابطه شواهد: قاعده «${ruleId}» به آدرس «${truncateSafe(item.targetUrl, 60)}» متصل نیست و حذف شد.`,
            );
            return false;
          }
          return true;
        });
        return {
          ...item,
          titlePixelWidth,
          metaPixelWidth,
          relatedRuleIds: verifiedRelatedRules,
          confidence:
            item.confidence ?? (verifiedRelatedRules.length > 0 ? "high" : "medium"),
          confidenceReasonFa:
            item.confidenceReasonFa ??
            `پیشنهاد متا مستند به URL واقعی ${item.targetUrl}${verifiedRelatedRules.length ? ` و قوانین ${verifiedRelatedRules.join(", ")}` : ""}.`,
          requiresHumanApproval: item.requiresHumanApproval ?? true,
        };
      });

    if (out.suggestions.length > 0 && verifiedSuggestions.length === 0) {
      throw new AiGuardError(
        "تمام پیشنهادهای متا به آدرس‌های ناموجود اشاره داشتند و توسط گارد رد شدند.",
        "SCHEMA_VALIDATION_FAILED",
        502,
        warnings,
      );
    }

    const enriched = { ...out, suggestions: verifiedSuggestions };
    const contradictions = detectContradictionsInSuggestions(
      taskType,
      enriched,
      warnings,
    );

    return {
      data: enriched as AiTaskOutputMap[T],
      guardWarnings: Array.from(new Set(warnings)),
      contradictions,
    };
  }

  if (taskType === "seo_strategist") {
    const out = schemaResult.data as SeoStrategistOutput;
    scanOutputForFabricatedTelemetry(
      out.diagnosisSummaryFa,
      warnings,
      gscActiveForCheck,
    );

    const verifiedMoves = out.strategicMoves
      .filter((move) => {
        if (
          !isKnownUrl(move.targetUrlOrFile, evidenceContext.validUrls) &&
          !evidenceContext.validFilePaths.has(move.targetUrlOrFile)
        ) {
          warnings.push(
            `گارد شواهد: اقدام استراتژیک برای هدف ناموجود «${truncateSafe(move.targetUrlOrFile, 60)}» حذف شد.`,
          );
          return false;
        }
        return true;
      })
      .map((move) => {
        scanOutputForFabricatedTelemetry(
          `${move.rootCauseFa} ${move.exactExecutionPlanFa} ${move.expectedImpactFa} ${move.aiInferenceFa ?? ""}`,
          warnings,
          gscActiveForCheck,
        );
        validateEmbeddedJsonLdArtifact(move.readyArtifactFa, warnings);
        let verifiedRuleId = move.relatedRuleId;
        if (verifiedRuleId && !evidenceContext.validRuleIds.has(verifiedRuleId)) {
          warnings.push(
            `گارد شواهد: ارجاع قاعده نامعتبر «${verifiedRuleId}» در اقدام استراتژیک حذف شد.`,
          );
          verifiedRuleId = null;
        } else if (
          verifiedRuleId &&
          !isTargetBoundToRule(verifiedRuleId, move.targetUrlOrFile, evidenceContext)
        ) {
          warnings.push(
            `گارد رابطه شواهد: قاعده «${verifiedRuleId}» به هدف «${truncateSafe(move.targetUrlOrFile, 60)}» متصل نیست و ارجاع آن حذف شد.`,
          );
          verifiedRuleId = null;
        }
        let verifiedQuery = move.targetQuery;
        if (verifiedQuery && !evidenceContext.validQueries.has(verifiedQuery)) {
          warnings.push(
            `گارد شواهد: کوئری ناموجود «${truncateSafe(verifiedQuery, 40)}» حذف شد.`,
          );
          verifiedQuery = null;
        }
        return {
          ...move,
          relatedRuleId: verifiedRuleId,
          targetQuery: verifiedQuery,
          confidence: move.confidence ?? (verifiedRuleId ? "high" : "medium"),
          confidenceReasonFa:
            move.confidenceReasonFa ??
            `مستند به هدف تاییدشده ${move.targetUrlOrFile}${verifiedRuleId ? ` و یافته ${verifiedRuleId}` : ""}.`,
          requiresHumanApproval:
            move.requiresHumanApproval ??
            (move.leverageCategory === "indexation_blocker" ||
              move.leverageCategory === "technical_architecture" ||
              isHighRiskDirective(move.exactExecutionPlanFa)),
        };
      });

    if (out.strategicMoves.length > 0 && verifiedMoves.length === 0) {
      throw new AiGuardError(
        "تمام اقدامات استراتژیک به مسیرها یا آدرس‌های ناموجود اشاره داشتند و توسط گارد رد شدند.",
        "SCHEMA_VALIDATION_FAILED",
        502,
        warnings,
      );
    }

    const enriched = { ...out, strategicMoves: verifiedMoves };
    const contradictions = detectContradictionsInSuggestions(
      taskType,
      enriched,
      warnings,
    );

    return {
      data: enriched as AiTaskOutputMap[T],
      guardWarnings: Array.from(new Set(warnings)),
      contradictions,
    };
  }

  const out = schemaResult.data as TriageReviewOutput;
  scanOutputForFabricatedTelemetry(
    out.summaryFa,
    warnings,
    gscActiveForCheck,
  );

  const verifiedDecisions = out.triageDecisions
    .filter((decision) => {
      if (!evidenceContext.validRuleIds.has(decision.ruleId)) {
        warnings.push(
          `گارد شواهد: تصمیم تریاژ با شناسه قاعده نامعتبر «${decision.ruleId}» حذف شد.`,
        );
        return false;
      }
      scanOutputForFabricatedTelemetry(
        decision.reasoningFa,
        warnings,
        gscActiveForCheck,
      );
      return true;
    })
    .map((decision) => ({
      ...decision,
      confidence:
        decision.confidence ??
        (decision.confidenceAssessment === "confirmed_technical"
          ? "high"
          : decision.confidenceAssessment === "probable_signal"
            ? "medium"
            : "low"),
      confidenceReasonFa:
        decision.confidenceReasonFa ??
        `ارزیابی تریاژ (${decision.confidenceAssessment}) بر اساس یافته واقعی ${decision.ruleId}.`,
      requiresHumanApproval:
        decision.requiresHumanApproval ??
        (decision.recommendedAction === "verify_manually" ||
          decision.confidenceAssessment === "needs_human_context"),
    }));

  if (
    evidenceContext.findingsCount > 0 &&
    out.triageDecisions.length > 0 &&
    verifiedDecisions.length === 0
  ) {
    throw new AiGuardError(
      "تمام تصمیم‌های تریاژ به ruleIdهای ناموجود اشاره داشتند و توسط گارد رد شدند.",
      "SCHEMA_VALIDATION_FAILED",
      502,
      warnings,
    );
  }

  const enriched = { ...out, triageDecisions: verifiedDecisions };
  const contradictions = detectContradictionsInSuggestions(
    taskType,
    enriched,
    warnings,
  );

  return {
    data: enriched as AiTaskOutputMap[T],
    guardWarnings: Array.from(new Set(warnings)),
    contradictions,
  };
}
