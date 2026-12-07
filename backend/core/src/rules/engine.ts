import { buildSiteTechnicalSnapshot } from "../crawler/technical-profile.js";
import type { FindingDraft, SeverityLevel } from "../domain/types.js";
import { ARCHITECTURE_AND_SCHEMA_RULES } from "./architecture-and-schema-rules.js";
import { CONTENT_AND_ONPAGE_RULES } from "./content-and-onpage-rules.js";
import { INDEXATION_RULES } from "./indexation-rules.js";
import { TECHNICAL_RULES } from "./technical-rules.js";
import type {
  NormalizedRuleDefinition,
  RuleEvaluationContext,
  SeoRule,
} from "./types.js";

export const BUILTIN_SEO_RULES: ReadonlyArray<SeoRule> = [
  ...TECHNICAL_RULES,
  ...INDEXATION_RULES,
  ...CONTENT_AND_ONPAGE_RULES,
  ...ARCHITECTURE_AND_SCHEMA_RULES,
];

const SEVERITY_ORDER: Record<SeverityLevel, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function sortFindingsByPriority<
  T extends { severity: SeverityLevel; detectedState?: string },
>(items: ReadonlyArray<T>): T[] {
  return [...items].sort((a, b) => {
    const aResolved = a.detectedState === "resolved" ? 1 : 0;
    const bResolved = b.detectedState === "resolved" ? 1 : 0;
    if (aResolved !== bResolved) {
      return aResolved - bResolved;
    }
    return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
  });
}

export function normalizeRuleDefinition(
  rule: SeoRule,
): NormalizedRuleDefinition {
  return {
    id: rule.id,
    version: rule.version,
    category: rule.category,
    description: rule.description ?? `قانون سئو ${rule.id} در دسته ${rule.category}`,
    preconditions: [...(rule.preconditions ?? [])],
    detectionLogic: rule.detectionLogic ?? "ارزیابی قطعی بر اساس داده‌های خزش‌شده صفحه",
    severity: rule.severity ?? "medium",
    confidence: rule.confidence ?? "high",
    impactScope: rule.impactScope ?? "single_page",
    remediation: rule.remediation ?? "بررسی و اصلاح سیگنال‌های فنی گزارش‌شده در شواهد.",
    falsePositiveConditions: [...(rule.falsePositiveConditions ?? [])],
  };
}

/**
 * Extensible, versioned Rule Engine operating over a unified SiteTechnicalSnapshot
 * with standardized rule metadata, evidence guarantees, and false-positive annotations.
 */
export class RuleEngine {
  private readonly rules: ReadonlyArray<SeoRule>;

  constructor(rules: ReadonlyArray<SeoRule> = BUILTIN_SEO_RULES) {
    this.rules = rules;
  }

  getRegisteredRules(): ReadonlyArray<NormalizedRuleDefinition> {
    return this.rules.map(normalizeRuleDefinition);
  }

  withExtraRules(extraRules: ReadonlyArray<SeoRule>): RuleEngine {
    const byId = new Map<string, SeoRule>();
    for (const r of this.rules) {
      byId.set(r.id, r);
    }
    for (const r of extraRules) {
      byId.set(r.id, r);
    }
    return new RuleEngine(Array.from(byId.values()));
  }

  evaluate(context: RuleEvaluationContext): FindingDraft[] {
    const snapshot =
      context.snapshot ??
      buildSiteTechnicalSnapshot(
        context.pages,
        context.siteBaseUrl,
        context.crawlMetadata,
      );
    const enrichedContext: RuleEvaluationContext = {
      ...context,
      snapshot,
    };

    const byFingerprint = new Map<string, FindingDraft>();

    for (const rule of this.rules) {
      const def = normalizeRuleDefinition(rule);
      const ruleFindings = rule.evaluate(enrichedContext);
      for (const draft of ruleFindings) {
        if (!byFingerprint.has(draft.fingerprint)) {
          const fpNotes =
            draft.falsePositiveNotes ??
            (def.falsePositiveConditions.length > 0
              ? def.falsePositiveConditions
              : undefined);
          const normalizedDraft: FindingDraft = {
            ...draft,
            ruleVersion: draft.ruleVersion || def.version,
            confidenceReason:
              draft.confidenceReason ??
              `سطح اطمینان ${draft.confidence} بر مبنای شواهد استخراج‌شده و شرایط پیش‌فرض قانون ${rule.id}.`,
            ...(fpNotes ? { falsePositiveNotes: fpNotes } : {}),
          };
          byFingerprint.set(draft.fingerprint, normalizedDraft);
        }
      }
    }

    return sortFindingsByPriority(Array.from(byFingerprint.values()));
  }
}
