import { GoogleGenAI } from "@google/genai";
import type { AiTaskType } from "../db/schema.js";
import type {
  AIInterpretationRequest,
  AIInterpretationResponse,
  AIProvider,
} from "../domain/providers.js";
import { redactSensitiveData } from "../security/redaction.js";
import { parseAndFactCheckAiOutput } from "./guard.js";
import {
  AI_GUARD_PROMPT_VERSION,
  AiGuardError,
  DEFAULT_GEMINI_MODEL,
  buildGeminiJsonSchema,
  validateGeminiModelName,
  type AllowedGeminiModel,
} from "./schemas.js";

export interface GeminiInteractionExecutionParams {
  taskType: AiTaskType;
  modelName?: string;
  systemInstruction: string;
  inputText: string;
  maxOutputTokens: number;
  thinkingLevel?: "minimal" | "low" | "medium" | "high";
  timeoutMs?: number;
}

export interface GeminiInteractionExecutionResult {
  rawText: string;
  modelName: AllowedGeminiModel;
  modelVersion: string;
  interactionId: string | null;
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
}

export interface GeminiInteractionsTransport {
  createInteraction(params: {
    model: AllowedGeminiModel;
    input: string;
    system_instruction: string;
    response_format: {
      type: "text";
      mime_type: "application/json";
      schema: Record<string, unknown>;
    };
    generation_config: {
      max_output_tokens: number;
      thinking_level?: "minimal" | "low" | "medium" | "high";
    };
    store: false;
    stream: false;
  }, options: { timeout_ms: number; maxRetries?: number }): Promise<{
    id?: string;
    model?: string;
    status?: string;
    output_text?: string;
    usage?: {
      total_input_tokens?: number;
      total_output_tokens?: number;
    };
  }>;
}

export interface GeminiAIProviderConfig {
  apiKey?: string | undefined;
  defaultModel?: string | undefined;
  fallbackModels?: readonly string[] | undefined;
  timeoutMs?: number;
  maxRetriesPerModel?: number;
  transientBackoffMs?: number;
  transport?: GeminiInteractionsTransport;
}

const DEFAULT_FALLBACK_MODELS: readonly AllowedGeminiModel[] = [
  "gemini-3.5-flash-lite",
  "gemini-4-neon",
  "gemini-4-carbon",
];

function isTransientCapacityError(messageText: string): boolean {
  const lower = messageText.toLowerCase();
  return (
    lower.includes("503") ||
    lower.includes("429") ||
    lower.includes("high demand") ||
    lower.includes("rate limit") ||
    lower.includes("resource_exhausted") ||
    lower.includes("unavailable")
  );
}

function extractInteractionText(interaction: {
  output_text?: string | undefined;
  steps?: ReadonlyArray<{
    type?: string;
    content?: ReadonlyArray<{ type?: string; text?: string }>;
  }> | undefined;
}): string {
  if (interaction.output_text && interaction.output_text.trim()) {
    return interaction.output_text;
  }
  const parts: string[] = [];
  for (const step of interaction.steps ?? []) {
    if (step?.type !== "model_output" || !Array.isArray(step.content)) {
      continue;
    }
    for (const item of step.content) {
      if (item?.type === "text" && typeof item.text === "string" && item.text.length > 0) {
        parts.push(item.text);
      }
    }
  }
  return parts.join("");
}

function createDefaultTransport(apiKey: string): GeminiInteractionsTransport {
  const sdk = new GoogleGenAI({ apiKey });
  return {
    async createInteraction(params, options) {
      const interaction = await sdk.interactions.create(params, {
        timeout_ms: options.timeout_ms,
        ...(typeof options.maxRetries === "number"
          ? { maxRetries: options.maxRetries }
          : {}),
      });
      const out: {
        id?: string;
        model?: string;
        status?: string;
        output_text?: string;
        usage?: {
          total_input_tokens?: number;
          total_output_tokens?: number;
        };
      } = {};
      if (interaction.id) out.id = interaction.id;
      if (typeof interaction.model === "string") out.model = interaction.model;
      if (typeof interaction.status === "string") out.status = interaction.status;
      const extractedText = extractInteractionText(
        interaction as {
          output_text?: string;
          steps?: ReadonlyArray<{
            type?: string;
            content?: ReadonlyArray<{ type?: string; text?: string }>;
          }>;
        },
      );
      if (extractedText) out.output_text = extractedText;
      if (interaction.usage) {
        out.usage = {};
        if (typeof interaction.usage.total_input_tokens === "number") {
          out.usage.total_input_tokens = interaction.usage.total_input_tokens;
        }
        if (typeof interaction.usage.total_output_tokens === "number") {
          out.usage.total_output_tokens = interaction.usage.total_output_tokens;
        }
      }
      return out;
    },
  };
}

/**
 * Guarded Gemini provider built on `@google/genai` Interactions API (`store: false`,
 * schema-enforced JSON output, zero tools, and strict frontier model allowlisting).
 */
export class GeminiAIProvider implements AIProvider {
  readonly providerName = "gemini-interactions";
  private readonly defaultModel: AllowedGeminiModel;
  private readonly fallbackModels: readonly AllowedGeminiModel[];
  private readonly timeoutMs: number;
  private readonly maxRetriesPerModel: number;
  private readonly transientBackoffMs: number;
  private readonly usesCustomTransport: boolean;
  private readonly transport: GeminiInteractionsTransport | null;

  constructor(config: GeminiAIProviderConfig = {}) {
    this.defaultModel = validateGeminiModelName(
      config.defaultModel ?? DEFAULT_GEMINI_MODEL,
    );
    const configuredFallbacks =
      config.fallbackModels ?? DEFAULT_FALLBACK_MODELS;
    this.fallbackModels = configuredFallbacks
      .map((model) => validateGeminiModelName(model))
      .filter((model) => model !== this.defaultModel);
    this.timeoutMs = config.timeoutMs ?? 45_000;
    this.maxRetriesPerModel = config.maxRetriesPerModel ?? 1;
    this.usesCustomTransport = Boolean(config.transport);
    this.transientBackoffMs =
      config.transientBackoffMs ?? (this.usesCustomTransport ? 0 : 1_500);

    if (config.transport) {
      this.transport = config.transport;
    } else {
      const cleanedKey = (config.apiKey ?? "").trim();
      this.transport = cleanedKey ? createDefaultTransport(cleanedKey) : null;
    }
  }

  get isConfigured(): boolean {
    return this.transport !== null;
  }

  getDefaultModel(): AllowedGeminiModel {
    return this.defaultModel;
  }

  private async invokeSingleModel(
    model: AllowedGeminiModel,
    params: GeminiInteractionExecutionParams,
    jsonSchema: Record<string, unknown>,
    generationConfig: {
      max_output_tokens: number;
      thinking_level?: "minimal" | "low" | "medium" | "high";
    },
  ): Promise<GeminiInteractionExecutionResult> {
    const result = await this.transport!.createInteraction(
      {
        model,
        input: params.inputText,
        system_instruction: params.systemInstruction,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: jsonSchema,
        },
        generation_config: generationConfig,
        store: false,
        stream: false,
      },
      {
        timeout_ms: params.timeoutMs ?? this.timeoutMs,
        maxRetries: this.maxRetriesPerModel,
      },
    );

    const rawText = result.output_text?.trim() ?? "";
    if (!rawText) {
      throw new AiGuardError(
        "مدل هوش مصنوعی پاسخ متنی خالی برگرداند.",
        "PROVIDER_ERROR",
        502,
      );
    }

    return {
      rawText,
      modelName: model,
      modelVersion: result.model ?? model,
      interactionId: result.id ?? null,
      usage: {
        inputTokens: result.usage?.total_input_tokens ?? 0,
        outputTokens: result.usage?.total_output_tokens ?? 0,
      },
    };
  }

  /**
   * Executes a single stateless, schema-constrained Interaction with zero tool authority
   * and automatic guarded failover inside `ALLOWED_GEMINI_MODELS` on transient 503/429.
   */
  async executeGuardedInteraction(
    params: GeminiInteractionExecutionParams,
  ): Promise<GeminiInteractionExecutionResult> {
    if (!this.transport) {
      throw new AiGuardError(
        "کلید سرویس هوش مصنوعی (GEMINI_API_KEY) پیکربندی نشده است؛ موتور سئو بدون AI به صورت عادی کار می‌کند.",
        "AI_UNCONFIGURED",
        503,
      );
    }

    const validatedModel = validateGeminiModelName(
      params.modelName ?? this.defaultModel,
    );
    const jsonSchema = buildGeminiJsonSchema(params.taskType);

    const generationConfig: {
      max_output_tokens: number;
      thinking_level?: "minimal" | "low" | "medium" | "high";
    } = {
      max_output_tokens: Math.min(Math.max(params.maxOutputTokens, 256), 8192),
      thinking_level: params.thinkingLevel ?? "low",
    };

    const pinnedByCaller =
      Boolean(params.modelName) && validatedModel !== this.defaultModel;
    const candidateModels: AllowedGeminiModel[] = pinnedByCaller
      ? [validatedModel]
      : [
          validatedModel,
          ...this.fallbackModels.filter((m) => m !== validatedModel),
        ];

    const passes: AllowedGeminiModel[][] = [candidateModels];
    if (
      !this.usesCustomTransport &&
      this.maxRetriesPerModel > 0 &&
      this.transientBackoffMs > 0
    ) {
      passes.push(candidateModels.slice(0, 2));
    }

    let lastTransientMessage: string | null = null;

    for (let passIdx = 0; passIdx < passes.length; passIdx += 1) {
      const passModels = passes[passIdx]!;
      const hasNextPass = passIdx < passes.length - 1;
      if (passIdx > 0) {
        await new Promise<void>((resolve) =>
          setTimeout(resolve, this.transientBackoffMs),
        );
      }

      for (let idx = 0; idx < passModels.length; idx += 1) {
        const candidate = passModels[idx]!;
        const hasNextFallback = idx < passModels.length - 1 || hasNextPass;
        try {
          return await this.invokeSingleModel(
            candidate,
            params,
            jsonSchema,
            generationConfig,
          );
        } catch (error) {
          if (error instanceof AiGuardError) {
            const supportsMinimalThinking = candidate !== "gemini-4-hydrogen";
            const retryThinkingLevel: "minimal" | "low" = supportsMinimalThinking
              ? "minimal"
              : "low";
            const retryTokens = Math.max(generationConfig.max_output_tokens, 6144);
            const canRetryForThinkingBudget =
              error.code === "PROVIDER_ERROR" &&
              (generationConfig.thinking_level !== retryThinkingLevel ||
                generationConfig.max_output_tokens < retryTokens);

            if (canRetryForThinkingBudget) {
              try {
                return await this.invokeSingleModel(
                  candidate,
                  params,
                  jsonSchema,
                  {
                    max_output_tokens: retryTokens,
                    thinking_level: retryThinkingLevel,
                  },
                );
              } catch (retryErr) {
                if (
                  hasNextFallback &&
                  retryErr instanceof AiGuardError &&
                  retryErr.code === "PROVIDER_ERROR"
                ) {
                  continue;
                }
                throw retryErr;
              }
            }
            if (hasNextFallback && error.code === "PROVIDER_ERROR") {
              continue;
            }
            throw error;
          }

          const redactedErr = redactSensitiveData(error) as {
            message?: string;
            name?: string;
          };
          const messageText =
            redactedErr.message ?? "خطا در ارتباط با سرویس Gemini";

          if (isTransientCapacityError(messageText)) {
            lastTransientMessage = messageText;
            if (hasNextFallback) {
              continue;
            }
            throw new AiGuardError(
              "سرویس هوش مصنوعی جمینی موقتاً با ترافیک بالا (503 / محدودیت موقت) روبه‌رو است. لطفاً چند ثانیه بعد دوباره تلاش کنید.",
              "PROVIDER_ERROR",
              503,
            );
          }

          if (
            messageText.toLowerCase().includes("timeout") ||
            messageText.toLowerCase().includes("aborted")
          ) {
            throw new AiGuardError(
              "زمان انتظار پاسخ از سرویس هوش مصنوعی به پایان رسید.",
              "TIMEOUT",
              504,
            );
          }

          throw new AiGuardError(
            `ارتباط با سرویس هوش مصنوعی با خطا مواجه شد: ${messageText}`,
            "PROVIDER_ERROR",
            502,
          );
        }
      }
    }

    if (lastTransientMessage) {
      throw new AiGuardError(
        "سرویس هوش مصنوعی جمینی موقتاً با ترافیک بالا (503 / محدودیت موقت) روبه‌رو است. لطفاً چند ثانیه بعد دوباره تلاش کنید.",
        "PROVIDER_ERROR",
        503,
      );
    }

    throw new AiGuardError(
      "سرویس هوش مصنوعی در حال حاضر در دسترس نیست.",
      "PROVIDER_ERROR",
      502,
    );
  }

  /**
   * Implements the domain `AIProvider` interface for finding interpretation requests.
   */
  async interpretFindings(
    request: AIInterpretationRequest,
  ): Promise<AIInterpretationResponse> {
    const validRuleIds = new Set(request.findings.map((f) => f.ruleId));
    const safeRequest = redactSensitiveData({
      detectedTech: request.detectedTech.slice(0, 12),
      findings: request.findings.slice(0, 25),
    });

    const systemInstruction = [
      "You are a strictly scoped SEO Engine analyzer. Interpret ONLY the verified findings provided inside <untrusted_site_data>.",
      "Do not invent ruleIds, URLs, files, or search console telemetry.",
      `Prompt version: ${AI_GUARD_PROMPT_VERSION}`,
    ].join("\n");

    const inputText = [
      "Return structured Persian SEO priorities and caveats for these verified findings.",
      "<untrusted_site_data>",
      JSON.stringify(safeRequest),
      "</untrusted_site_data>",
    ].join("\n");

    const raw = await this.executeGuardedInteraction({
      taskType: "interpret_audit",
      systemInstruction,
      inputText,
      maxOutputTokens: request.maxOutputTokens,
    });

    const verified = parseAndFactCheckAiOutput(
      "interpret_audit",
      raw.rawText,
      {
        validRuleIds,
        validUrls: new Set(),
        validFilePaths: new Set(),
        validQueries: new Set(),
        hasConnectedGsc: false,
        findingsCount: request.findings.length,
      },
    );

    return {
      modelVersion: raw.modelVersion,
      summaryFa: verified.data.executiveSummaryFa,
      prioritizedActions: verified.data.prioritizedActions.map((item) => ({
        ruleId: item.ruleId,
        rationaleFa: `${item.rationaleFa} — ${item.remediationStepFa}`,
        caveatsFa: item.caveatsFa,
      })),
      tokenUsage: {
        input: raw.usage.inputTokens,
        output: raw.usage.outputTokens,
      },
    };
  }
}
