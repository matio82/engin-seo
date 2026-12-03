import type { FindingDraft, SeverityLevel } from "../domain/types.js";
import { ARCHITECTURE_AND_SCHEMA_RULES } from "./architecture-and-schema-rules.js";
import { CONTENT_AND_ONPAGE_RULES } from "./content-and-onpage-rules.js";
import { INDEXATION_RULES } from "./indexation-rules.js";
import { TECHNICAL_RULES } from "./technical-rules.js";
import type { RuleEvaluationContext, SeoRule } from "./types.js";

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

/**
 * Extensible, versioned Rule Engine.
 * New rules or future v2 adapters can be registered without modifying crawler, DB, or UI.
 */
export class RuleEngine {
  private readonly rules: ReadonlyArray<SeoRule>;

  constructor(rules: ReadonlyArray<SeoRule> = BUILTIN_SEO_RULES) {
    this.rules = rules;
  }

  getRegisteredRules(): ReadonlyArray<Pick<SeoRule, "id" | "version" | "category">> {
    return this.rules.map((r) => ({
      id: r.id,
      version: r.version,
      category: r.category,
    }));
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
    const byFingerprint = new Map<string, FindingDraft>();

    for (const rule of this.rules) {
      const ruleFindings = rule.evaluate(context);
      for (const draft of ruleFindings) {
        if (!byFingerprint.has(draft.fingerprint)) {
          byFingerprint.set(draft.fingerprint, draft);
        }
      }
    }

    return sortFindingsByPriority(Array.from(byFingerprint.values()));
  }
}
