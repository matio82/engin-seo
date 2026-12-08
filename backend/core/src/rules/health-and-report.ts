import type {
  AffectedFileRef,
  ConfidenceLevel,
  DetectedState,
  FindingImpactScope,
  FindingStatus,
  SeverityLevel,
} from "../domain/types.js";
import type { GscSearchMetricRow } from "../db/schema.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";

export type SeoDiagnosticLayer = "crawl" | "code_ast" | "gsc" | "cwv";

export type SeoHealthCategoryKey =
  | "technical"
  | "indexation"
  | "content"
  | "performance"
  | "gsc"
  | "code_ast";

export type SeoHealthGrade = "A" | "B" | "C" | "D" | "F";

export interface HealthScoreFindingInput {
  id: string;
  ruleId: string;
  ruleVersion: string;
  title: string;
  description: string;
  diagnosticLogic: string;
  impactScope: FindingImpactScope;
  affectedUrls: string[];
  affectedFiles: AffectedFileRef[];
  confidence: ConfidenceLevel;
  severity: SeverityLevel;
  seoImpact: string;
  remediation: string;
  limitations: string | null;
  status: FindingStatus;
  statusReason: string | null;
  detectedState: DetectedState;
}

export interface CompletedAuditLayers {
  crawl: boolean;
  codeAst: boolean;
  gsc: boolean;
  cwv?: boolean | undefined;
}

export interface AuditHealthCategoryScore {
  category: SeoHealthCategoryKey;
  labelFa: string;
  score: number | null;
  activeIssuesCount: number;
  criticalOrHighCount: number;
}

export interface AuditHealthSummary {
  score: number | null;
  grade: SeoHealthGrade | null;
  deltaFromPrevious: number | null;
  previousScore: number | null;
  activeOpenCount: number;
  resolvedOrDoneCount: number;
  ignoredCount: number;
  categories: AuditHealthCategoryScore[];
}

export interface MatchedGscPageImpact {
  url: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export type FindingEffortLevel = "low" | "medium" | "high";

export interface FindingPriorityMetadata {
  priorityScore: number;
  effortLevel: FindingEffortLevel;
  layer: SeoDiagnosticLayer;
  correlatedLayers: SeoDiagnosticLayer[];
  gscClicksAtRisk: number;
  gscImpressionsAtRisk: number;
  matchedGscPages: MatchedGscPageImpact[];
}

export interface RuleFalsePositiveSummary {
  ruleId: string;
  totalCount: number;
  ignoredCount: number;
  ignoreRatePercent: number;
  sampleReasons: string[];
}

export type PrioritizedFinding<T extends HealthScoreFindingInput> = T & {
  priority: FindingPriorityMetadata;
};

const CATEGORY_LABELS_FA: Record<SeoHealthCategoryKey, string> = {
  technical: "فنی و پایداری (HTTP / Redirects)",
  indexation: "ایندکس‌پذیری و Canonical",
  content: "محتوا، متا و ساختار فارسی",
  performance: "سرعت و Core Web Vitals",
  gsc: "عملکرد سرچ کنسول (GSC)",
  code_ast: "سلامت کد منبع (AST)",
};

const SEVERITY_HEALTH_PENALTY: Record<SeverityLevel, number> = {
  critical: 24,
  high: 12,
  medium: 5,
  low: 1.5,
};

const SCOPE_MULTIPLIER: Record<FindingImpactScope, number> = {
  shared_template: 1.35,
  multi_page: 1.15,
  single_page: 0.85,
};

const CONFIDENCE_MULTIPLIER: Record<ConfidenceLevel, number> = {
  high: 1.0,
  medium: 0.85,
  low: 0.65,
};

const PRIORITY_BASE_BY_SEVERITY: Record<SeverityLevel, number> = {
  critical: 1000,
  high: 700,
  medium: 400,
  low: 150,
};

const PRIORITY_SCOPE_BOOST: Record<FindingImpactScope, number> = {
  shared_template: 60,
  multi_page: 35,
  single_page: 0,
};

export function classifyDiagnosticLayer(ruleId: string): SeoDiagnosticLayer {
  if (ruleId.startsWith("GSC_")) return "gsc";
  if (
    ruleId.startsWith("NEXTJS_") ||
    ruleId.startsWith("WP_") ||
    ruleId.startsWith("WOO_")
  ) {
    return "code_ast";
  }
  if (ruleId.startsWith("CWV_")) return "cwv";
  return "crawl";
}

export function classifyHealthCategory(ruleId: string): SeoHealthCategoryKey {
  if (ruleId.startsWith("TECH_") || ruleId.startsWith("ARCH_")) return "technical";
  if (ruleId.startsWith("INDEX_") || ruleId.startsWith("CANONICAL_")) {
    return "indexation";
  }
  if (ruleId.startsWith("CWV_")) return "performance";
  if (ruleId.startsWith("GSC_")) return "gsc";
  if (
    ruleId.startsWith("NEXTJS_") ||
    ruleId.startsWith("WP_") ||
    ruleId.startsWith("WOO_")
  ) {
    return "code_ast";
  }
  return "content";
}

export function computeHealthGrade(score: number): SeoHealthGrade {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "F";
}

function isFindingActiveOpen(f: Pick<HealthScoreFindingInput, "status" | "detectedState">): boolean {
  return f.detectedState !== "resolved" && f.status === "open";
}

function computePenalty(f: HealthScoreFindingInput): number {
  return (
    SEVERITY_HEALTH_PENALTY[f.severity] *
    SCOPE_MULTIPLIER[f.impactScope] *
    CONFIDENCE_MULTIPLIER[f.confidence]
  );
}

function decayScore(penalty: number, scale: number): number {
  if (penalty <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round(100 * Math.exp(-penalty / scale))));
}

/**
 * Computes a deterministic 0-100 SEO Health Score, category breakdown, and optional trend delta
 * compared against an earlier baseline finding set.
 */
export function computeAuditHealthScore(
  findings: ReadonlyArray<HealthScoreFindingInput>,
  options: {
    completedLayers?: CompletedAuditLayers | undefined;
    previousFindings?: ReadonlyArray<HealthScoreFindingInput> | undefined;
    previousComparisonLayerOnly?: SeoDiagnosticLayer | undefined;
  } = {},
): AuditHealthSummary {
  const crawlEnabled = options.completedLayers
    ? options.completedLayers.crawl
    : findings.some((f) => classifyDiagnosticLayer(f.ruleId) === "crawl");
  const codeAstEnabled = options.completedLayers
    ? options.completedLayers.codeAst
    : findings.some((f) => classifyDiagnosticLayer(f.ruleId) === "code_ast");
  const gscEnabled = options.completedLayers
    ? options.completedLayers.gsc
    : findings.some((f) => classifyDiagnosticLayer(f.ruleId) === "gsc");
  const cwvEnabled =
    options.completedLayers?.cwv ??
    findings.some((f) => classifyDiagnosticLayer(f.ruleId) === "cwv");

  const hasAnyCompletedLayer =
    crawlEnabled || codeAstEnabled || gscEnabled || cwvEnabled;

  let totalPenalty = 0;
  let activeOpenCount = 0;
  let resolvedOrDoneCount = 0;
  let ignoredCount = 0;

  const categoryState: Record<
    SeoHealthCategoryKey,
    { penalty: number; activeIssuesCount: number; criticalOrHighCount: number }
  > = {
    technical: { penalty: 0, activeIssuesCount: 0, criticalOrHighCount: 0 },
    indexation: { penalty: 0, activeIssuesCount: 0, criticalOrHighCount: 0 },
    content: { penalty: 0, activeIssuesCount: 0, criticalOrHighCount: 0 },
    performance: { penalty: 0, activeIssuesCount: 0, criticalOrHighCount: 0 },
    gsc: { penalty: 0, activeIssuesCount: 0, criticalOrHighCount: 0 },
    code_ast: { penalty: 0, activeIssuesCount: 0, criticalOrHighCount: 0 },
  };

  for (const f of findings) {
    if (f.detectedState === "resolved" || f.status === "done") {
      resolvedOrDoneCount += 1;
      continue;
    }
    if (f.status === "ignored") {
      ignoredCount += 1;
      continue;
    }

    activeOpenCount += 1;
    const penalty = computePenalty(f);
    totalPenalty += penalty;

    const category = classifyHealthCategory(f.ruleId);
    const bucket = categoryState[category];
    bucket.penalty += penalty;
    bucket.activeIssuesCount += 1;
    if (f.severity === "critical" || f.severity === "high") {
      bucket.criticalOrHighCount += 1;
    }
  }

  const score = hasAnyCompletedLayer ? decayScore(totalPenalty, 115) : null;
  const grade = score !== null ? computeHealthGrade(score) : null;

  const layerActiveByCategory: Record<SeoHealthCategoryKey, boolean> = {
    technical: crawlEnabled,
    indexation: crawlEnabled,
    content: crawlEnabled,
    performance: cwvEnabled,
    gsc: gscEnabled,
    code_ast: codeAstEnabled,
  };

  const categories: AuditHealthCategoryScore[] = (
    ["technical", "indexation", "content", "performance", "gsc", "code_ast"] as const
  ).map((category) => {
    const bucket = categoryState[category];
    const enabled = layerActiveByCategory[category] || bucket.activeIssuesCount > 0;
    return {
      category,
      labelFa: CATEGORY_LABELS_FA[category],
      score: enabled ? decayScore(bucket.penalty, 60) : null,
      activeIssuesCount: bucket.activeIssuesCount,
      criticalOrHighCount: bucket.criticalOrHighCount,
    };
  });

  let previousScore: number | null = null;
  let deltaFromPrevious: number | null = null;

  if (score !== null && options.previousFindings) {
    const layerFilter = options.previousComparisonLayerOnly;
    const prevPool = layerFilter
      ? options.previousFindings.filter(
          (f) => classifyDiagnosticLayer(f.ruleId) === layerFilter,
        )
      : options.previousFindings;
    const currPool = layerFilter
      ? findings.filter((f) => classifyDiagnosticLayer(f.ruleId) === layerFilter)
      : findings;

    const prevPenalty = prevPool
      .filter((f) => isFindingActiveOpen(f))
      .reduce((acc, f) => acc + computePenalty(f), 0);
    const currLayerPenalty = currPool
      .filter((f) => isFindingActiveOpen(f))
      .reduce((acc, f) => acc + computePenalty(f), 0);

    previousScore = decayScore(prevPenalty, 115);
    const currComparableScore = layerFilter
      ? decayScore(currLayerPenalty, 115)
      : score;
    deltaFromPrevious = currComparableScore - previousScore;
  }

  return {
    score,
    grade,
    deltaFromPrevious,
    previousScore,
    activeOpenCount,
    resolvedOrDoneCount,
    ignoredCount,
    categories,
  };
}

function safeNormalizePathKey(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const normalized = normalizeUrlForComparison(trimmed);
    const u = new URL(normalized);
    return u.pathname || "/";
  } catch {
    if (trimmed.startsWith("/")) {
      const cleaned = trimmed.replace(/\/{2,}/g, "/");
      return cleaned.length > 1 && cleaned.endsWith("/")
        ? cleaned.slice(0, -1)
        : cleaned;
    }
    return null;
  }
}

function safeNormalizeFullKey(rawUrl: string): string | null {
  try {
    return normalizeUrlForComparison(rawUrl);
  } catch {
    return null;
  }
}

/**
 * Extracts Next.js App Router or Pages Router URL route patterns from source file paths.
 * Global config/layout files (`layout.tsx`, `robots.ts`, `sitemap.ts`) return null so they
 * are not wrongly attributed to single page traffic totals.
 */
export function extractRoutePatternFromSourceFile(filePath: string): string | null {
  const norm = filePath.replace(/\\/g, "/");

  const appMatch = norm.match(
    /(?:^|\/)(?:src\/)?app((?:\/[^/]+)*)\/page\.(?:tsx|ts|jsx|js)$/,
  );
  if (appMatch) {
    const segments = (appMatch[1] ?? "")
      .split("/")
      .filter(Boolean)
      .filter((seg) => !(seg.startsWith("(") && seg.endsWith(")")));
    return segments.length > 0 ? `/${segments.join("/")}` : "/";
  }

  const pagesMatch = norm.match(
    /(?:^|\/)(?:src\/)?pages((?:\/[^/]+)*)\.(?:tsx|ts|jsx|js)$/,
  );
  if (pagesMatch) {
    const rawRoute = pagesMatch[1] ?? "";
    if (
      rawRoute.startsWith("/api/") ||
      rawRoute === "/api" ||
      rawRoute.startsWith("/_")
    ) {
      return null;
    }
    const stripped = rawRoute.replace(/\/index$/, "");
    return stripped || "/";
  }

  // WordPress / WooCommerce template mappings
  const lower = norm.toLowerCase();
  if (lower.endsWith("/front-page.php") || lower === "front-page.php") {
    return "/";
  }
  if (lower.endsWith("woocommerce/archive-product.php")) {
    return "/shop";
  }
  const wpPageMatch = lower.match(/(?:^|\/)page-([a-z0-9_-]+)\.php$/);
  if (wpPageMatch?.[1]) {
    return `/${wpPageMatch[1]}`;
  }

  return null;
}

function doesRoutePatternMatchPath(pattern: string, targetPath: string): boolean {
  if (pattern === targetPath) return true;
  if (!pattern.includes("[")) return false;

  const patternSegments = pattern.split("/").filter(Boolean);
  const targetSegments = targetPath.split("/").filter(Boolean);

  for (let i = 0; i < patternSegments.length; i += 1) {
    const pSeg = patternSegments[i]!;
    if (pSeg.startsWith("[[...") && pSeg.endsWith("]]")) {
      return true;
    }
    if (pSeg.startsWith("[...") && pSeg.endsWith("]")) {
      return targetSegments.length >= i + 1;
    }
    if (i >= targetSegments.length) {
      return false;
    }
    if (pSeg.startsWith("[") && pSeg.endsWith("]")) {
      continue;
    }
    if (decodeURIComponentSafe(pSeg) !== decodeURIComponentSafe(targetSegments[i]!)) {
      return false;
    }
  }

  return patternSegments.length === targetSegments.length;
}

function decodeURIComponentSafe(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

interface NormalizedGscPageEntry {
  url: string;
  normalizedUrl: string;
  pathKey: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export function estimateFindingEffort(
  ruleId: string,
  impactScope: FindingImpactScope,
): FindingEffortLevel {
  if (
    ruleId.startsWith("META_") ||
    ruleId === "GSC_HIGH_IMPRESSION_LOW_CTR" ||
    ruleId === "SCHEMA_MISSING_HOMEPAGE_ENTITY" ||
    ruleId === "INDEX_NOINDEX_ON_PAGES" ||
    (ruleId === "CANONICAL_CONFLICT_OR_MISSING" && impactScope === "single_page")
  ) {
    return "low";
  }
  if (
    ruleId === "CONTENT_DUPLICATE_PERSIAN" ||
    ruleId === "CONTENT_THIN_HTML" ||
    ruleId === "CWV_POOR_LCP" ||
    ruleId === "CWV_SLOW_INP_OR_TBT" ||
    ruleId === "ARCH_DEEP_CLICK_DEPTH" ||
    (ruleId === "MEDIA_IMAGES_MISSING_ALT" && impactScope !== "single_page")
  ) {
    return "high";
  }
  return "medium";
}

const EFFORT_DIVISOR: Record<FindingEffortLevel, number> = {
  low: 0.85,
  medium: 1.0,
  high: 1.25,
};

export function computeRuleFalsePositiveFeedbackSummary(
  findingsList: ReadonlyArray<
    Pick<HealthScoreFindingInput, "ruleId" | "status" | "statusReason">
  >,
): RuleFalsePositiveSummary[] {
  const byRule = new Map<
    string,
    { total: number; ignored: number; reasons: Set<string> }
  >();
  for (const f of findingsList) {
    const bucket = byRule.get(f.ruleId) ?? {
      total: 0,
      ignored: 0,
      reasons: new Set<string>(),
    };
    bucket.total += 1;
    if (f.status === "ignored") {
      bucket.ignored += 1;
      if (f.statusReason && f.statusReason.trim()) {
        bucket.reasons.add(f.statusReason.trim());
      }
    }
    byRule.set(f.ruleId, bucket);
  }

  return Array.from(byRule.entries())
    .filter(([, b]) => b.ignored > 0)
    .map(([ruleId, b]) => ({
      ruleId,
      totalCount: b.total,
      ignoredCount: b.ignored,
      ignoreRatePercent: Math.round((b.ignored / b.total) * 100),
      sampleReasons: Array.from(b.reasons).slice(0, 5),
    }))
    .sort(
      (a, b) =>
        b.ignoreRatePercent - a.ignoreRatePercent || b.ignoredCount - a.ignoredCount,
    );
}

/**
 * Enriches findings across crawl, source AST, and GSC layers with deterministic
 * cross-layer correlation and Impact × Confidence ÷ Effort prioritization.
 */
export function prioritizeFindingsWithTrafficCorrelation<
  T extends HealthScoreFindingInput,
>(params: {
  findings: ReadonlyArray<T>;
  gscPageMetrics?: ReadonlyArray<GscSearchMetricRow> | undefined;
}): Array<PrioritizedFinding<T>> {
  const gscEntries: NormalizedGscPageEntry[] = [];
  const gscByNormalizedUrl = new Map<string, NormalizedGscPageEntry>();
  const gscByPathKey = new Map<string, NormalizedGscPageEntry[]>();

  for (const row of params.gscPageMetrics ?? []) {
    if (row.query) continue;
    const normUrl = safeNormalizeFullKey(row.pageUrl) ?? row.normalizedUrl;
    const pathKey = safeNormalizePathKey(row.pageUrl) ?? "/";
    const existing = gscByNormalizedUrl.get(normUrl);
    if (existing) {
      if (row.impressions > existing.impressions) {
        existing.clicks = row.clicks;
        existing.impressions = row.impressions;
        existing.ctr = row.ctr;
        existing.position = row.position;
      }
      continue;
    }
    const entry: NormalizedGscPageEntry = {
      url: row.pageUrl,
      normalizedUrl: normUrl,
      pathKey,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
    };
    gscEntries.push(entry);
    gscByNormalizedUrl.set(normUrl, entry);
    const list = gscByPathKey.get(pathKey) ?? [];
    list.push(entry);
    gscByPathKey.set(pathKey, list);
  }

  const layersByPath = new Map<string, Set<SeoDiagnosticLayer>>();
  const extractedPathSets = params.findings.map((finding) => {
    const layer = classifyDiagnosticLayer(finding.ruleId);
    const paths = new Set<string>();
    for (const url of finding.affectedUrls) {
      const p = safeNormalizePathKey(url);
      if (p) paths.add(p);
    }
    for (const fileRef of finding.affectedFiles) {
      const route = extractRoutePatternFromSourceFile(fileRef.filePath);
      if (route) {
        if (!route.includes("[")) {
          paths.add(route);
        } else {
          for (const gscEntry of gscEntries) {
            if (doesRoutePatternMatchPath(route, gscEntry.pathKey)) {
              paths.add(gscEntry.pathKey);
            }
          }
        }
      }
    }

    for (const p of paths) {
      const set = layersByPath.get(p) ?? new Set<SeoDiagnosticLayer>();
      set.add(layer);
      layersByPath.set(p, set);
    }

    return { layer, paths };
  });

  const enriched = params.findings.map((finding, idx) => {
    const { layer, paths } = extractedPathSets[idx]!;
    const correlatedSet = new Set<SeoDiagnosticLayer>([layer]);
    for (const p of paths) {
      const others = layersByPath.get(p);
      if (others) {
        for (const l of others) correlatedSet.add(l);
      }
    }

    // Match concrete affected URLs & non-dynamic/dynamic Next.js routes to GSC page metrics
    const matchedGscMap = new Map<string, NormalizedGscPageEntry>();
    for (const url of finding.affectedUrls) {
      const fullKey = safeNormalizeFullKey(url);
      if (fullKey && gscByNormalizedUrl.has(fullKey)) {
        const hit = gscByNormalizedUrl.get(fullKey)!;
        matchedGscMap.set(hit.normalizedUrl, hit);
        continue;
      }
      const pathKey = safeNormalizePathKey(url);
      if (pathKey && gscByPathKey.has(pathKey)) {
        for (const hit of gscByPathKey.get(pathKey)!) {
          matchedGscMap.set(hit.normalizedUrl, hit);
        }
      }
    }

    for (const fileRef of finding.affectedFiles) {
      const route = extractRoutePatternFromSourceFile(fileRef.filePath);
      if (!route) continue;
      for (const entry of gscEntries) {
        if (doesRoutePatternMatchPath(route, entry.pathKey)) {
          matchedGscMap.set(entry.normalizedUrl, entry);
        }
      }
    }

    const matchedEntries = Array.from(matchedGscMap.values()).sort(
      (a, b) => b.clicks - a.clicks || b.impressions - a.impressions,
    );

    const gscClicksAtRisk = matchedEntries.reduce((s, e) => s + e.clicks, 0);
    const gscImpressionsAtRisk = matchedEntries.reduce(
      (s, e) => s + e.impressions,
      0,
    );

    const correlatedLayers = Array.from(correlatedSet).sort();
    const isResolved = finding.detectedState === "resolved";
    const effortLevel = estimateFindingEffort(
      finding.ruleId,
      finding.impactScope,
    );
    const baseScore = isResolved ? 0 : PRIORITY_BASE_BY_SEVERITY[finding.severity];
    const scopeBoost = isResolved ? 0 : PRIORITY_SCOPE_BOOST[finding.impactScope];
    const crossBoost = isResolved
      ? 0
      : Math.max(0, correlatedLayers.length - 1) * 40;
    const trafficBoost = isResolved
      ? 0
      : Math.min(
          150,
          Math.round(
            Math.log10(1 + gscClicksAtRisk * 10 + gscImpressionsAtRisk) * 28,
          ),
        );

    const impactScore = baseScore + scopeBoost + crossBoost + trafficBoost;
    const confidenceWeight = CONFIDENCE_MULTIPLIER[finding.confidence];
    const priorityScore = isResolved
      ? 0
      : Math.round((impactScore * confidenceWeight) / EFFORT_DIVISOR[effortLevel]);

    return {
      ...finding,
      priority: {
        priorityScore,
        effortLevel,
        layer,
        correlatedLayers,
        gscClicksAtRisk,
        gscImpressionsAtRisk,
        matchedGscPages: matchedEntries.slice(0, 3).map((e) => ({
          url: e.url,
          clicks: e.clicks,
          impressions: e.impressions,
          ctr: e.ctr,
          position: e.position,
        })),
      },
    };
  });

  return enriched.sort((a, b) => {
    const aBucket =
      a.detectedState === "resolved" ? 2 : a.status === "open" ? 0 : 1;
    const bBucket =
      b.detectedState === "resolved" ? 2 : b.status === "open" ? 0 : 1;
    if (aBucket !== bBucket) return aBucket - bBucket;
    if (b.priority.priorityScore !== a.priority.priorityScore) {
      return b.priority.priorityScore - a.priority.priorityScore;
    }
    return a.ruleId.localeCompare(b.ruleId);
  });
}

export interface SiteReportExportInput<T extends HealthScoreFindingInput> {
  domain: string;
  baseUrl: string;
  generatedAt: Date;
  health: AuditHealthSummary;
  findings: ReadonlyArray<PrioritizedFinding<T>>;
  pagesCrawledCount: number;
  gscSummary?:
    | {
        connected: boolean;
        propertyUrl: string | null;
        totalClicks: number;
        totalImpressions: number;
        avgCtr: number;
        avgPosition: number;
      }
    | undefined;
  cwvSummary?:
    | {
        mobilePerformanceScore: number | null;
        worstLcpMs: number | null;
        worstCls: number | null;
        worstInpOrTbtMs: number | null;
        worstTtfbMs: number | null;
      }
    | undefined;
}

const LAYER_LABEL_FA: Record<SeoDiagnosticLayer, string> = {
  crawl: "خزش زنده",
  code_ast: "کد منبع AST",
  gsc: "سرچ کنسول",
  cwv: "PageSpeed / CWV",
};

const SEVERITY_LABEL_FA: Record<SeverityLevel, string> = {
  critical: "بحرانی",
  high: "بالا",
  medium: "متوسط",
  low: "پایین",
};

export function formatSiteReportMarkdown<T extends HealthScoreFindingInput>(
  input: SiteReportExportInput<T>,
): string {
  const lines: string[] = [];
  lines.push(`# گزارش فنی و سلامت سئو — ${input.domain}`);
  lines.push("");
  lines.push(`- **نشانی سایت:** ${input.baseUrl}`);
  lines.push(`- **تاریخ تولید گزارش:** ${input.generatedAt.toISOString()}`);
  lines.push(`- **صفحات خزش‌شده آخرین بررسی:** ${input.pagesCrawledCount}`);

  if (input.health.score !== null) {
    const deltaStr =
      input.health.deltaFromPrevious === null
        ? "اولین ارزیابی"
        : input.health.deltaFromPrevious > 0
          ? `+${input.health.deltaFromPrevious} نسبت به بررسی قبل`
          : `${input.health.deltaFromPrevious} نسبت به بررسی قبل`;
    lines.push(
      `- **امتیاز سلامت سئو:** ${input.health.score}/100 (گرید ${input.health.grade}) — ${deltaStr}`,
    );
  } else {
    lines.push(`- **امتیاز سلامت سئو:** هنوز بررسی کاملی ثبت نشده است`);
  }

  lines.push(
    `- **جمع‌بندی وضعیت یافته‌ها:** ${input.health.activeOpenCount} مورد باز، ${input.health.resolvedOrDoneCount} رفع/انجام‌شده، ${input.health.ignoredCount} نادیده‌گرفته‌شده`,
  );

  if (input.gscSummary?.connected) {
    lines.push(
      `- **Google Search Console (${input.gscSummary.propertyUrl ?? "-"}):** ${input.gscSummary.totalClicks} کلیک · ${input.gscSummary.totalImpressions} ایمپرشن · CTR ${(input.gscSummary.avgCtr * 100).toFixed(1)}% · رتبه میانگین ${input.gscSummary.avgPosition.toFixed(1)}`,
    );
  }
  if (input.cwvSummary) {
    const parts: string[] = [];
    if (input.cwvSummary.mobilePerformanceScore !== null) {
      parts.push(`عملکرد موبایل ${input.cwvSummary.mobilePerformanceScore}/100`);
    }
    if (input.cwvSummary.worstLcpMs !== null) {
      parts.push(`LCP ${(input.cwvSummary.worstLcpMs / 1000).toFixed(2)}s`);
    }
    if (input.cwvSummary.worstCls !== null) {
      parts.push(`CLS ${input.cwvSummary.worstCls.toFixed(3)}`);
    }
    if (input.cwvSummary.worstInpOrTbtMs !== null) {
      parts.push(`INP/TBT ${Math.round(input.cwvSummary.worstInpOrTbtMs)}ms`);
    }
    if (parts.length > 0) {
      lines.push(`- **Core Web Vitals / PageSpeed:** ${parts.join(" · ")}`);
    }
  }

  lines.push("");
  lines.push("## تفکیک امتیاز دسته‌بندی‌ها");
  lines.push("");
  lines.push("| بخش | امتیاز | موارد باز | بحرانی/بالا |");
  lines.push("|---|---:|---:|---:|");
  for (const cat of input.health.categories) {
    lines.push(
      `| ${cat.labelFa} | ${cat.score !== null ? `${cat.score}/100` : "اجرا نشده"} | ${cat.activeIssuesCount} | ${cat.criticalOrHighCount} |`,
    );
  }

  lines.push("");
  lines.push("## فهرست اولویت‌بندی‌شده یافته‌ها (شدت + ترافیک + تطبیق لایه‌ها)");
  lines.push("");

  if (input.findings.length === 0) {
    lines.push("هیچ یافته فعالی ثبت نشده است.");
  } else {
    input.findings.forEach((f, idx) => {
      const layerTags = f.priority.correlatedLayers
        .map((l) => LAYER_LABEL_FA[l])
        .join(" + ");
      lines.push(
        `### ${idx + 1}. [${SEVERITY_LABEL_FA[f.severity]}] ${f.title} (\`${f.ruleId}\`)`,
      );
      lines.push(
        `- **اولویت عددی:** ${f.priority.priorityScore} | **لایه:** ${LAYER_LABEL_FA[f.priority.layer]} | **وضعیت:** ${f.status} (${f.detectedState})`,
      );
      if (f.priority.correlatedLayers.length > 1) {
        lines.push(`- **تطبیق چندلایه:** ${layerTags}`);
      }
      if (f.priority.gscImpressionsAtRisk > 0 || f.priority.gscClicksAtRisk > 0) {
        lines.push(
          `- **ترافیک در معرض ریسک (GSC):** ${f.priority.gscClicksAtRisk} کلیک · ${f.priority.gscImpressionsAtRisk} ایمپرشن`,
        );
      }
      lines.push(`- **شرح:** ${f.description}`);
      lines.push(`- **پیشنهاد اصلاح:** ${f.remediation}`);
      if (f.affectedFiles.length > 0) {
        lines.push(
          `- **فایل‌های کد:** ${f.affectedFiles.map((af) => `\`${af.filePath}\``).join("، ")}`,
        );
      }
      if (f.affectedUrls.length > 0) {
        lines.push(
          `- **نمونه نشانی‌ها (${f.affectedUrls.length}):** ${f.affectedUrls.slice(0, 5).join(" ، ")}`,
        );
      }
      lines.push("");
    });
  }

  return lines.join("\n");
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = raw === null || raw === undefined ? "" : String(raw);
  const formulaSafe = /^[=+\-@\t\r]/.test(str.trimStart()) ? `'${str}` : str;
  return `"${formulaSafe.replaceAll('"', '""')}"`;
}

/**
 * Generates an Excel-friendly UTF-8 BOM CSV with CSV formula-injection protection.
 */
export function formatSiteReportCsv<T extends HealthScoreFindingInput>(
  input: SiteReportExportInput<T>,
): string {
  const headers = [
    "رتبه اولویت",
    "امتیاز اولویت",
    "شدت",
    "وضعیت پیگیری",
    "وضعیت تغییر",
    "لایه تشخیص",
    "لایه های هم زمان",
    "کلیک GSC در ریسک",
    "ایمپرشن GSC در ریسک",
    "شناسه قانون",
    "عنوان",
    "محدوده اثر",
    "نشانی ها",
    "فایل های کد",
    "منطق تشخیص",
    "تأثیر بر سئو",
    "پیشنهاد اصلاح",
  ];

  const rows = [headers.map(escapeCsvCell).join(",")];
  input.findings.forEach((f, idx) => {
    const row = [
      idx + 1,
      f.priority.priorityScore,
      SEVERITY_LABEL_FA[f.severity],
      f.status,
      f.detectedState,
      LAYER_LABEL_FA[f.priority.layer],
      f.priority.correlatedLayers.map((l) => LAYER_LABEL_FA[l]).join(" + "),
      f.priority.gscClicksAtRisk,
      f.priority.gscImpressionsAtRisk,
      f.ruleId,
      f.title,
      f.impactScope,
      f.affectedUrls.slice(0, 10).join(" | "),
      f.affectedFiles.map((af) => af.filePath).join(" | "),
      f.diagnosticLogic,
      f.seoImpact,
      f.remediation,
    ];
    rows.push(row.map(escapeCsvCell).join(","));
  });

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
