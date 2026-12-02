import crypto from "node:crypto";
import type {
  AuditCrawlMetadata,
  crawledPages,
} from "../db/schema.js";
import type {
  FindingDraft,
  FindingImpactScope,
} from "../domain/types.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";

export type CrawledPageRecord = typeof crawledPages.$inferSelect;

export type RuleCategory =
  | "technical"
  | "indexation"
  | "canonical"
  | "metadata"
  | "content"
  | "media"
  | "structured_data"
  | "architecture";

export interface RuleEvaluationContext {
  siteBaseUrl: string;
  siteDomain: string;
  pages: ReadonlyArray<CrawledPageRecord>;
  crawlMetadata: AuditCrawlMetadata;
  detectedTechHints: ReadonlyArray<string>;
}

export interface SeoRule {
  readonly id: string;
  readonly version: string;
  readonly category: RuleCategory;
  evaluate(context: RuleEvaluationContext): FindingDraft[];
}

export function buildFindingFingerprint(
  ruleId: string,
  discriminator: string,
): string {
  return crypto
    .createHash("sha256")
    .update(`${ruleId}::${discriminator}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

export function deriveImpactScope(urlCount: number): FindingImpactScope {
  if (urlCount <= 1) return "single_page";
  return "multi_page";
}

export function isRootPageUrl(
  normalizedUrl: string,
  siteBaseUrl: string,
): boolean {
  try {
    return normalizedUrl === normalizeUrlForComparison(siteBaseUrl);
  } catch {
    return false;
  }
}

export function isHtml200Page(page: CrawledPageRecord): boolean {
  if (page.blockedByRobots) return false;
  if (page.statusCode === null || page.statusCode < 200 || page.statusCode >= 300) {
    return false;
  }
  if (!page.contentType) return true;
  const ct = page.contentType.toLowerCase();
  return ct.includes("text/html") || ct.includes("application/xhtml+xml");
}

export function isIndexable200HtmlPage(page: CrawledPageRecord): boolean {
  return isHtml200Page(page) && page.indexability === "indexable";
}

export function buildInlinkSourceMap(
  pages: ReadonlyArray<CrawledPageRecord>,
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const page of pages) {
    for (const targetNorm of page.internalLinksOut) {
      const list = map.get(targetNorm);
      if (list) {
        if (list.length < 20 && !list.includes(page.url)) {
          list.push(page.url);
        }
      } else {
        map.set(targetNorm, [page.url]);
      }
    }
  }
  return map;
}

export function formatTechStackContextNote(
  hints: ReadonlyArray<string>,
  nextjsGuidance: string,
): string {
  if (!hints.includes("nextjs")) {
    return "";
  }
  return ` (توجه: بر اساس نشانه‌های ظاهری، احتمال استفاده از Next.js وجود دارد؛ ${nextjsGuidance})`;
}
