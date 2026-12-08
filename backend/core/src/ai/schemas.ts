import { z } from "zod";
import type { AiTaskType } from "../db/schema.js";

/**
 * Closed allowlist of AI tasks permitted in the SEO Engine MVP.
 * Any free-form chat or arbitrary code-editing prompt is blocked by design.
 */
export const AI_TASK_TYPES = [
  "interpret_audit",
  "suggest_meta",
  "triage_review",
  "seo_strategist",
] as const satisfies readonly AiTaskType[];

export const AI_GUARD_PROMPT_VERSION = "v1.3.0-advisor-structured";

/**
 * Current Gemini frontier models supported by the `@google/genai` Interactions API.
 * Deprecated legacy families (`gemini-2.5-*`, `gemini-2.0-*`, `gemini-1.5-*`) are explicitly rejected.
 */
export const ALLOWED_GEMINI_MODELS = [
  "gemini-4-hydrogen",
  "gemini-4-neon",
  "gemini-4-carbon",
  "gemini-4-argon",
  "gemini-3.5-flash-lite",
] as const;

export type AllowedGeminiModel = (typeof ALLOWED_GEMINI_MODELS)[number];

export const DEFAULT_GEMINI_MODEL: AllowedGeminiModel = "gemini-4-hydrogen";

export const MODEL_PRICING_PER_1M_TOKENS: Record<
  AllowedGeminiModel,
  { inputUsd: number; outputUsd: number }
> = {
  "gemini-4-hydrogen": { inputUsd: 1.25, outputUsd: 5.0 },
  "gemini-4-neon": { inputUsd: 0.75, outputUsd: 3.0 },
  "gemini-4-carbon": { inputUsd: 0.3, outputUsd: 1.2 },
  "gemini-4-argon": { inputUsd: 0.15, outputUsd: 0.6 },
  "gemini-3.5-flash-lite": { inputUsd: 0.075, outputUsd: 0.3 },
};

export function estimateAiCostUsd(
  modelName: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const pricing =
    MODEL_PRICING_PER_1M_TOKENS[modelName as AllowedGeminiModel] ??
    MODEL_PRICING_PER_1M_TOKENS[DEFAULT_GEMINI_MODEL];
  const raw =
    (Math.max(0, inputTokens) / 1_000_000) * pricing.inputUsd +
    (Math.max(0, outputTokens) / 1_000_000) * pricing.outputUsd;
  return Number(raw.toFixed(6));
}

const DEPRECATED_MODEL_PREFIXES = [
  "gemini-2.5",
  "gemini-2.0",
  "gemini-1.5",
  "gemini-1.0",
];

export type AiGuardErrorCode =
  | "AI_DISABLED"
  | "AI_UNCONFIGURED"
  | "MODEL_NOT_ALLOWED"
  | "INPUT_INVALID"
  | "PROMPT_INJECTION_DETECTED"
  | "SCHEMA_VALIDATION_FAILED"
  | "EMPTY_EVIDENCE"
  | "TIMEOUT"
  | "PROVIDER_ERROR";

export class AiGuardError extends Error {
  constructor(
    message: string,
    public readonly code: AiGuardErrorCode,
    public readonly statusCode: number = 400,
    public readonly guardWarnings: string[] = [],
  ) {
    super(message);
    this.name = "AiGuardError";
  }
}

export function validateGeminiModelName(
  candidate: string | undefined,
): AllowedGeminiModel {
  const normalized = (candidate ?? DEFAULT_GEMINI_MODEL).trim();
  if (!normalized) {
    throw new AiGuardError(
      "نام مدل هوش مصنوعی نامعتبر یا خالی است.",
      "MODEL_NOT_ALLOWED",
      400,
    );
  }

  const lower = normalized.toLowerCase();
  if (DEPRECATED_MODEL_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    throw new AiGuardError(
      `مدل منسوخ‌شده (${normalized}) توسط گارد امنیتی مسدود شد؛ فقط مدل‌های مجاز Gemini 4 / 3.5 پشتیبانی می‌شوند.`,
      "MODEL_NOT_ALLOWED",
      400,
    );
  }

  if (
    !(ALLOWED_GEMINI_MODELS as readonly string[]).includes(normalized)
  ) {
    throw new AiGuardError(
      `مدل درخواستی (${normalized}) در فهرست سفید مدل‌های مجاز نیست.`,
      "MODEL_NOT_ALLOWED",
      400,
    );
  }

  return normalized as AllowedGeminiModel;
}

export const RunAiAnalysisRequestSchema = z.object({
  taskType: z.enum(AI_TASK_TYPES),
});

export const AiConfidenceSchema = z.enum(["high", "medium", "low"]);
export const AiEffortSchema = z.enum(["low", "medium", "high"]);
export const AiRiskSchema = z.enum(["low", "medium", "high"]);

export const InterpretAuditActionSchema = z.object({
  ruleId: z.string().trim().min(1).max(100),
  priorityRank: z.number().int().min(1).max(10),
  rationaleFa: z.string().trim().min(5).max(500),
  remediationStepFa: z.string().trim().min(5).max(500),
  caveatsFa: z.string().trim().min(1).max(400),
  targetPathOrUrl: z.string().trim().max(500).nullable(),
  observedFactsFa: z.string().trim().max(400).optional(),
  aiInferenceFa: z.string().trim().max(400).optional(),
  effortLevel: AiEffortSchema.optional(),
  riskLevel: AiRiskSchema.optional(),
  successMetricFa: z.string().trim().max(300).optional(),
  readyArtifactFa: z.string().trim().max(1200).nullable().optional(),
  confidence: AiConfidenceSchema.optional(),
  confidenceReasonFa: z.string().trim().max(300).optional(),
  requiresHumanApproval: z.boolean().optional(),
});

export const InterpretAuditOutputSchema = z.object({
  executiveSummaryFa: z.string().trim().min(10).max(1200),
  prioritizedActions: z.array(InterpretAuditActionSchema).min(0).max(10),
  riskHighlightsFa: z.array(z.string().trim().min(3).max(300)).min(0).max(5),
  groundingNoticeFa: z.string().trim().min(5).max(300),
});

export const MetaSuggestionItemSchema = z.object({
  targetUrl: z.string().trim().min(1).max(500),
  currentTitle: z.string().trim().max(300).nullable(),
  suggestedTitleFa: z.string().trim().min(8).max(75),
  suggestedMetaDescriptionFa: z.string().trim().min(30).max(170),
  suggestedH1Fa: z.string().trim().min(4).max(100),
  rationaleFa: z.string().trim().min(5).max(400),
  relatedRuleIds: z.array(z.string().trim().min(1).max(100)).min(0).max(5),
  titlePixelWidth: z.number().int().min(0).max(2000).optional(),
  metaPixelWidth: z.number().int().min(0).max(4000).optional(),
  confidence: AiConfidenceSchema.optional(),
  confidenceReasonFa: z.string().trim().max(300).optional(),
  requiresHumanApproval: z.boolean().optional(),
});

export const SuggestMetaOutputSchema = z.object({
  summaryFa: z.string().trim().min(5).max(600),
  suggestions: z.array(MetaSuggestionItemSchema).min(0).max(10),
});

export const TriageDecisionItemSchema = z.object({
  ruleId: z.string().trim().min(1).max(100),
  recommendedAction: z.enum([
    "fix_now",
    "schedule_sprint",
    "verify_manually",
    "likely_low_impact",
  ]),
  confidenceAssessment: z.enum([
    "confirmed_technical",
    "probable_signal",
    "needs_human_context",
  ]),
  reasoningFa: z.string().trim().min(5).max(500),
  verificationChecklistFa: z
    .array(z.string().trim().min(3).max(250))
    .min(1)
    .max(4),
  confidence: AiConfidenceSchema.optional(),
  confidenceReasonFa: z.string().trim().max(300).optional(),
  requiresHumanApproval: z.boolean().optional(),
});

export const TriageReviewOutputSchema = z.object({
  summaryFa: z.string().trim().min(5).max(600),
  triageDecisions: z.array(TriageDecisionItemSchema).min(0).max(15),
});

export const StrategicMoveSchema = z.object({
  moveTitleFa: z.string().trim().min(5).max(140),
  leverageCategory: z.enum([
    "quick_win_ctr",
    "striking_distance_rank",
    "indexation_blocker",
    "technical_architecture",
    "cannibalization_fix",
    "content_meta_gap",
  ]),
  relatedRuleId: z.string().trim().min(1).max(100).nullable(),
  targetUrlOrFile: z.string().trim().min(1).max(500),
  targetQuery: z.string().trim().min(1).max(200).nullable(),
  rootCauseFa: z.string().trim().min(5).max(500),
  exactExecutionPlanFa: z.string().trim().min(5).max(650),
  expectedImpactFa: z.string().trim().min(5).max(320),
  observedFactsFa: z.string().trim().max(400).optional(),
  aiInferenceFa: z.string().trim().max(400).optional(),
  effortLevel: AiEffortSchema.optional(),
  riskLevel: AiRiskSchema.optional(),
  successMetricFa: z.string().trim().max(300).optional(),
  readyArtifactFa: z.string().trim().max(1200).nullable().optional(),
  confidence: AiConfidenceSchema.optional(),
  confidenceReasonFa: z.string().trim().max(300).optional(),
  requiresHumanApproval: z.boolean().optional(),
});

export const SeoStrategistOutputSchema = z.object({
  diagnosisSummaryFa: z.string().trim().min(10).max(1400),
  strategicMoves: z.array(StrategicMoveSchema).min(0).max(10),
  stopDoingOrWatchoutsFa: z
    .array(z.string().trim().min(3).max(300))
    .min(0)
    .max(6),
  evidenceBoundaryNoticeFa: z.string().trim().min(5).max(350),
});

export type InterpretAuditOutput = z.infer<typeof InterpretAuditOutputSchema>;
export type SuggestMetaOutput = z.infer<typeof SuggestMetaOutputSchema>;
export type TriageReviewOutput = z.infer<typeof TriageReviewOutputSchema>;
export type SeoStrategistOutput = z.infer<typeof SeoStrategistOutputSchema>;

export interface AiTaskOutputMap {
  interpret_audit: InterpretAuditOutput;
  suggest_meta: SuggestMetaOutput;
  triage_review: TriageReviewOutput;
  seo_strategist: SeoStrategistOutput;
}

export type AnyAiTaskOutput = AiTaskOutputMap[AiTaskType];

export const AI_TASK_OUTPUT_SCHEMAS: {
  [K in AiTaskType]: z.ZodType<AiTaskOutputMap[K]>;
} = {
  interpret_audit: InterpretAuditOutputSchema,
  suggest_meta: SuggestMetaOutputSchema,
  triage_review: TriageReviewOutputSchema,
  seo_strategist: SeoStrategistOutputSchema,
};

const IGNORED_GEMINI_JSON_SCHEMA_KEYS = new Set([
  "$schema",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "minimum",
  "maximum",
  "minProperties",
  "maxProperties",
  "uniqueItems",
  "contains",
  "minContains",
  "maxContains",
]);

const SERVER_ENRICHED_OMITTED_SCHEMA_FIELDS = new Set([
  "confidenceReasonFa",
  "requiresHumanApproval",
  "titlePixelWidth",
  "metaPixelWidth",
]);

function simplifyObjectForGeminiFsm(obj: Record<string, unknown>): Record<string, unknown> {
  if (obj.type !== "object" || !obj.properties || typeof obj.properties !== "object") {
    return obj;
  }

  const rawProps = obj.properties as Record<string, unknown>;
  const filteredProps: Record<string, unknown> = {};
  for (const [propKey, propSchema] of Object.entries(rawProps)) {
    if (SERVER_ENRICHED_OMITTED_SCHEMA_FIELDS.has(propKey)) {
      continue;
    }
    filteredProps[propKey] = propSchema;
  }

  return {
    ...obj,
    properties: filteredProps,
    // Making all remaining declared properties required eliminates 2^k optional subset states
    // in Gemini's guided-decoding FSM while Zod still accepts partial mock objects in tests.
    required: Object.keys(filteredProps),
  };
}

function stripUnsupportedJsonSchemaKeywords(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => stripUnsupportedJsonSchemaKeywords(item));
  }
  if (!node || typeof node !== "object") {
    return node;
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (IGNORED_GEMINI_JSON_SCHEMA_KEYS.has(key)) {
      continue;
    }
    out[key] = stripUnsupportedJsonSchemaKeywords(value);
  }
  return simplifyObjectForGeminiFsm(out);
}

/**
 * Generates a Gemini Interactions API compatible JSON Schema from the strict Zod schema.
 */
export function buildGeminiJsonSchema(
  taskType: AiTaskType,
): Record<string, unknown> {
  const raw = z.toJSONSchema(AI_TASK_OUTPUT_SCHEMAS[taskType]);
  return stripUnsupportedJsonSchemaKeywords(raw) as Record<string, unknown>;
}
