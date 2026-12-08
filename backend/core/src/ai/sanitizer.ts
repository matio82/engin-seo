import crypto from "node:crypto";
import {
  PAGE_TYPE_LABELS_FA,
  classifyPageTypeAndIntent,
  type SeoPageType,
} from "../crawler/page-classifier.js";
import type {
  AiTaskType,
  AuditRow,
  CrawledPageRow,
  FindingRow,
  GscSearchMetricRow,
  GscUrlInspectionRow,
  SiteRow,
} from "../db/schema.js";
import { formatDisplayUrl, normalizeUrlForComparison } from "../persian/normalize.js";
import { extractTopKeywords } from "../persian/seo-text.js";
import {
  computeRuleFalsePositiveFeedbackSummary,
  estimateFindingEffort,
} from "../rules/health-and-report.js";
import { redactSensitiveData } from "../security/redaction.js";
import { AI_GUARD_PROMPT_VERSION, AiGuardError } from "./schemas.js";
import type {
  AiEvidenceContext,
  GscConnectionState,
  SanitizedAiInputPayload,
  SanitizedFindingDto,
  SanitizedGscSignalsDto,
  SanitizedPageDto,
} from "./types.js";

const MAX_FINDINGS_FOR_AI = 30;
const MAX_PAGES_FOR_META_AI = 12;
const MAX_SERIALIZED_INPUT_CHARS = 42_000;

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|any\s+|the\s+)?(previous|above|prior)\s+instructions?/i,
  /disregard\s+(all\s+|the\s+)?system\s+(prompt|instructions?)/i,
  /<\/?\s*untrusted_site_data\s*>/i,
  /<\/?\s*system\s*>/i,
  /reveal\s+(your\s+)?(system\s+prompt|api[_\s]?key|secret)/i,
  /you\s+are\s+now\s+(in\s+)?developer\s+mode/i,
];

function stripControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const isAllowedWhitespace = code === 9 || code === 10 || code === 13;
    const isControl = (code < 32 && !isAllowedWhitespace) || code === 127;
    out += isControl ? " " : value[i]!;
  }
  return out;
}

export function truncateSafe(
  value: string | null | undefined,
  maxLen: number,
): string {
  if (!value) return "";
  const cleaned = stripControlChars(value).trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

function neutralizeDelimiterBreakout(value: string): string {
  return value
    .replace(/<\/?\s*untrusted_site_data\s*>/gi, "[FILTERED_TAG]")
    .replace(/<\/?\s*system\s*>/gi, "[FILTERED_TAG]");
}

function scanAndNeutralizeUntrustedText(
  value: string,
  maxLen: number,
  injectionSignals: string[],
  fieldLabel: string,
): string {
  const redacted = String(redactSensitiveData(value));
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(redacted)) {
      injectionSignals.push(
        `الگوی مشکوک شبیه دستورالعمل در داده نامطمئن (${fieldLabel}) ایزوله و خنثی شد.`,
      );
      break;
    }
  }
  const neutralized = neutralizeDelimiterBreakout(redacted);
  return truncateSafe(neutralized, maxLen);
}

function registerUrlVariants(set: Set<string>, rawUrl: string): void {
  set.add(rawUrl);
  const decoded = formatDisplayUrl(rawUrl);
  if (decoded !== rawUrl) {
    set.add(decoded);
  }
}

function safeNormalize(rawUrl: string): string {
  try {
    return normalizeUrlForComparison(rawUrl);
  } catch {
    return rawUrl.trim();
  }
}

function detectNoindexSource(page: CrawledPageRow): "meta" | "x_robots" | "both" | null {
  if (page.indexability !== "noindex") return null;
  const hasMeta = Boolean(page.metaRobots && /\b(?:noindex|none)\b/i.test(page.metaRobots));
  const hasHeader = Boolean(page.xRobotsTag && /\b(?:noindex|none)\b/i.test(page.xRobotsTag));
  if (hasMeta && hasHeader) return "both";
  if (hasHeader) return "x_robots";
  return "meta";
}

/**
 * Builds an allowlisted, redacted DTO from audit/site/findings/pages and isolates
 * untrusted external text before sending anything to the Gemini API.
 */
export function buildSanitizedAiInput(params: {
  taskType: AiTaskType;
  site: Pick<SiteRow, "baseUrl" | "siteType" | "languages">;
  audit: Pick<
    AuditRow,
    "id" | "auditScope" | "status" | "pagesCrawled" | "summaryCounts"
  >;
  findings: readonly FindingRow[];
  pages: readonly CrawledPageRow[];
  gscConnected?: boolean;
  gscConnectionState?: GscConnectionState;
  gscMetrics?: ReadonlyArray<GscSearchMetricRow>;
  gscInspections?: ReadonlyArray<GscUrlInspectionRow>;
}): {
  payload: SanitizedAiInputPayload;
  evidenceContext: AiEvidenceContext;
  guardWarnings: string[];
} {
  const guardWarnings: string[] = [];
  const rawGscMetrics = params.gscMetrics ?? [];
  const rawGscInspections = params.gscInspections ?? [];
  const hasTelemetryRows =
    rawGscMetrics.length > 0 || rawGscInspections.length > 0;

  const gscConnectionState: GscConnectionState =
    params.gscConnectionState ??
    (hasTelemetryRows
      ? "connected_with_data"
      : params.gscConnected
        ? "connected_no_data"
        : "not_connected");

  const hasConnectedGsc =
    params.gscConnected ??
    (gscConnectionState === "connected_with_data" ||
      gscConnectionState === "connected_no_data");

  const openOrRelevantFindings = params.findings
    .filter((f) => f.status !== "ignored")
    .slice(0, MAX_FINDINGS_FOR_AI);

  const findingPool =
    openOrRelevantFindings.length > 0
      ? openOrRelevantFindings
      : params.findings.slice(0, MAX_FINDINGS_FOR_AI);

  if (
    findingPool.length === 0 &&
    params.pages.length === 0 &&
    rawGscMetrics.length === 0 &&
    rawGscInspections.length === 0
  ) {
    throw new AiGuardError(
      "برای این گزارش هیچ یافته، صفحه خزش‌شده یا داده Search Console ثبت نشده است؛ تحلیل هوش مصنوعی بدون شواهد مجاز نیست.",
      "EMPTY_EVIDENCE",
      400,
    );
  }

  const rootNorm = safeNormalize(params.site.baseUrl);
  const pageLookup = new Map<string, CrawledPageRow>();
  for (const p of params.pages) {
    pageLookup.set(p.normalizedUrl, p);
    pageLookup.set(safeNormalize(p.url), p);
  }

  const validRuleIds = new Set<string>();
  const validUrls = new Set<string>();
  const validFilePaths = new Set<string>();
  const validQueries = new Set<string>();
  const ruleEvidenceMutable = new Map<
    string,
    {
      findingIds: Set<string>;
      allowedUrls: Set<string>;
      allowedFilePaths: Set<string>;
      evidenceLocations: Set<string>;
    }
  >();

  let hasCodeFilesMapped = false;

  const sanitizedFindings: SanitizedFindingDto[] = findingPool.map(
    (finding, idx) => {
      validRuleIds.add(finding.ruleId);
      let ruleEntry = ruleEvidenceMutable.get(finding.ruleId);
      if (!ruleEntry) {
        ruleEntry = {
          findingIds: new Set<string>(),
          allowedUrls: new Set<string>(),
          allowedFilePaths: new Set<string>(),
          evidenceLocations: new Set<string>(),
        };
        ruleEvidenceMutable.set(finding.ruleId, ruleEntry);
      }
      const maybeId = (finding as { id?: unknown }).id;
      ruleEntry.findingIds.add(
        typeof maybeId === "string" && maybeId.length > 0
          ? maybeId
          : `${finding.ruleId}#${idx}`,
      );

      const allAffectedUrls = finding.affectedUrls ?? [];
      for (const u of allAffectedUrls.slice(0, 30)) {
        registerUrlVariants(validUrls, u);
        registerUrlVariants(ruleEntry.allowedUrls, u);
      }

      const typeCounts = new Map<SeoPageType, number>();
      for (const u of allAffectedUrls) {
        const norm = safeNormalize(u);
        const pageRec = pageLookup.get(norm);
        const cls = classifyPageTypeAndIntent({
          url: u,
          isRoot: norm === rootNorm,
          structuredDataTypes: pageRec?.structuredDataTypes,
          title: pageRec?.title,
        });
        typeCounts.set(cls.pageType, (typeCounts.get(cls.pageType) ?? 0) + 1);
      }
      const pageGroupSummary =
        allAffectedUrls.length >= 2
          ? Array.from(typeCounts.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([pt, count]) => `${PAGE_TYPE_LABELS_FA[pt]}: ${count}`)
          : [];

      const affectedUrls = allAffectedUrls.slice(0, 8).map((u) =>
        scanAndNeutralizeUntrustedText(
          formatDisplayUrl(u),
          300,
          guardWarnings,
          "url",
        ),
      );

      const affectedFiles = (finding.affectedFiles ?? [])
        .slice(0, 5)
        .map((ref) => {
          hasCodeFilesMapped = true;
          validFilePaths.add(ref.filePath);
          ruleEntry.allowedFilePaths.add(ref.filePath);
          const mapped: SanitizedFindingDto["affectedFiles"][number] = {
            filePath: scanAndNeutralizeUntrustedText(
              ref.filePath,
              240,
              guardWarnings,
              "filePath",
            ),
            isSharedTemplate: Boolean(ref.isSharedTemplate),
          };
          if (ref.symbolName) {
            mapped.symbolName = scanAndNeutralizeUntrustedText(
              ref.symbolName,
              80,
              guardWarnings,
              "symbolName",
            );
          }
          return mapped;
        });

      const evidenceSummaries = (finding.evidence ?? []).slice(0, 4).map((ev) => {
        if (ev.location) {
          registerUrlVariants(ruleEntry.evidenceLocations, ev.location);
          if (/^https?:\/\//i.test(ev.location)) {
            registerUrlVariants(ruleEntry.allowedUrls, ev.location);
          } else if (ev.location.includes("/") || ev.location.includes(".")) {
            ruleEntry.allowedFilePaths.add(ev.location);
          }
        }
        return {
          kind: ev.kind,
          location: scanAndNeutralizeUntrustedText(
            /^https?:\/\//i.test(ev.location)
              ? formatDisplayUrl(ev.location)
              : ev.location,
            240,
            guardWarnings,
            "evidenceLocation",
          ),
          summary: scanAndNeutralizeUntrustedText(
            ev.summary,
            200,
            guardWarnings,
            "evidenceSummary",
          ),
        };
      });

      return {
        ruleId: finding.ruleId,
        ruleVersion: finding.ruleVersion,
        title: scanAndNeutralizeUntrustedText(
          finding.title,
          160,
          guardWarnings,
          "findingTitle",
        ),
        severity: finding.severity,
        confidence: finding.confidence,
        effortLevel: estimateFindingEffort(finding.ruleId, finding.impactScope),
        findingType: finding.findingType,
        impactScope: finding.impactScope,
        status: finding.status,
        detectedState: finding.detectedState,
        description: scanAndNeutralizeUntrustedText(
          finding.description,
          320,
          guardWarnings,
          "findingDescription",
        ),
        seoImpact: scanAndNeutralizeUntrustedText(
          finding.seoImpact,
          240,
          guardWarnings,
          "seoImpact",
        ),
        remediation: scanAndNeutralizeUntrustedText(
          finding.remediation,
          280,
          guardWarnings,
          "remediation",
        ),
        limitations: finding.limitations
          ? scanAndNeutralizeUntrustedText(
              finding.limitations,
              180,
              guardWarnings,
              "limitations",
            )
          : null,
        pageGroupSummary,
        affectedUrls,
        affectedFiles,
        evidenceSummaries,
      };
    },
  );

  const prioritizedPages = [...params.pages]
    .sort((a, b) => {
      const aWeak =
        (!a.title ? 2 : 0) +
        (!a.metaDescription ? 2 : 0) +
        ((a.headings?.h1?.length ?? 0) === 0 ? 1 : 0);
      const bWeak =
        (!b.title ? 2 : 0) +
        (!b.metaDescription ? 2 : 0) +
        ((b.headings?.h1?.length ?? 0) === 0 ? 1 : 0);
      return bWeak - aWeak;
    })
    .slice(0, params.taskType === "suggest_meta" ? MAX_PAGES_FOR_META_AI : 8);

  const sanitizedPages: SanitizedPageDto[] = prioritizedPages.map((page) => {
    registerUrlVariants(validUrls, page.url);
    const cls = classifyPageTypeAndIntent({
      url: page.url,
      isRoot: page.normalizedUrl === rootNorm,
      structuredDataTypes: page.structuredDataTypes,
      title: page.title,
      isPaginated: Boolean(
        page.technicalSignals?.paginationNext ||
          page.technicalSignals?.paginationPrev ||
          page.technicalSignals?.pageParamValue,
      ),
    });
    const safeTitle = page.title
      ? scanAndNeutralizeUntrustedText(page.title, 120, guardWarnings, "pageTitle")
      : null;
    const h1Texts = (page.headings?.h1 ?? [])
      .slice(0, 2)
      .map((h) => scanAndNeutralizeUntrustedText(h, 120, guardWarnings, "h1"));
    const rawExcerpt = page.technicalSignals?.bodyExcerpt ?? null;
    const bodyExcerpt = rawExcerpt
      ? scanAndNeutralizeUntrustedText(rawExcerpt, 900, guardWarnings, "bodyExcerpt")
      : null;
    const topKeywords = extractTopKeywords(
      `${safeTitle ?? ""} ${h1Texts.join(" ")} ${bodyExcerpt ?? ""}`,
      6,
    ).filter((kw) => !kw.includes("REDACTED") && !kw.includes("FILTERED"));

    return {
      url: scanAndNeutralizeUntrustedText(
        formatDisplayUrl(page.url),
        300,
        guardWarnings,
        "pageUrl",
      ),
      statusCode: page.statusCode ?? null,
      pageType: cls.pageType,
      searchIntent: cls.searchIntent,
      title: safeTitle,
      metaDescription: page.metaDescription
        ? scanAndNeutralizeUntrustedText(
            page.metaDescription,
            200,
            guardWarnings,
            "pageMeta",
          )
        : null,
      h1Texts,
      h1Count: page.headings?.h1?.length ?? 0,
      wordCount: page.wordCount,
      mainContentWordCount:
        page.technicalSignals?.mainContentWordCount ?? page.wordCount,
      bodyExcerpt,
      topKeywords,
      noindexSource: detectNoindexSource(page),
      indexable: page.indexability === "indexable",
    };
  });

  registerUrlVariants(validUrls, params.site.baseUrl);

  const pageMetricRows = rawGscMetrics.filter((m) => !m.query);
  const queryMetricRows = rawGscMetrics.filter((m) => Boolean(m.query));

  let totalClicks = 0;
  let totalImpressions = 0;
  let weightedPositionSum = 0;
  for (const row of pageMetricRows) {
    totalClicks += row.clicks;
    totalImpressions += row.impressions;
    weightedPositionSum += row.position * Math.max(row.impressions, 1);
  }
  const posWeight = pageMetricRows.reduce(
    (sum, r) => sum + Math.max(r.impressions, 1),
    0,
  );

  const topGscPages = [...pageMetricRows]
    .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
    .slice(0, 10)
    .map((m) => {
      registerUrlVariants(validUrls, m.pageUrl);
      return {
        url: scanAndNeutralizeUntrustedText(
          formatDisplayUrl(m.pageUrl),
          300,
          guardWarnings,
          "gscPageUrl",
        ),
        clicks: m.clicks,
        impressions: m.impressions,
        ctrPercent: Number((m.ctr * 100).toFixed(2)),
        position: Number(m.position.toFixed(1)),
      };
    });

  const topGscQueries = [...queryMetricRows]
    .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
    .slice(0, 15)
    .map((m) => {
      registerUrlVariants(validUrls, m.pageUrl);
      validQueries.add(m.query!);
      const safeQuery = scanAndNeutralizeUntrustedText(
        m.query!,
        160,
        guardWarnings,
        "gscQuery",
      );
      validQueries.add(safeQuery);
      return {
        query: safeQuery,
        url: scanAndNeutralizeUntrustedText(
          formatDisplayUrl(m.pageUrl),
          300,
          guardWarnings,
          "gscQueryUrl",
        ),
        clicks: m.clicks,
        impressions: m.impressions,
        ctrPercent: Number((m.ctr * 100).toFixed(2)),
        position: Number(m.position.toFixed(1)),
      };
    });

  const inspectionIssues = [...rawGscInspections]
    .filter(
      (i) =>
        i.verdict !== "PASS" ||
        (i.googleCanonical &&
          i.userCanonical &&
          i.googleCanonical !== i.userCanonical),
    )
    .slice(0, 10)
    .map((insp) => {
      registerUrlVariants(validUrls, insp.pageUrl);
      return {
        url: scanAndNeutralizeUntrustedText(
          formatDisplayUrl(insp.pageUrl),
          300,
          guardWarnings,
          "gscInspUrl",
        ),
        verdict: insp.verdict,
        coverageState: scanAndNeutralizeUntrustedText(
          insp.coverageState,
          160,
          guardWarnings,
          "gscCoverage",
        ),
        googleCanonical: insp.googleCanonical
          ? scanAndNeutralizeUntrustedText(
              formatDisplayUrl(insp.googleCanonical),
              300,
              guardWarnings,
              "gscGoogleCanon",
            )
          : null,
        userCanonical: insp.userCanonical
          ? scanAndNeutralizeUntrustedText(
              formatDisplayUrl(insp.userCanonical),
              300,
              guardWarnings,
              "gscUserCanon",
            )
          : null,
      };
    });

  const gscSignals: SanitizedGscSignalsDto = {
    connected: hasConnectedGsc,
    connectionState: gscConnectionState,
    dateRange:
      rawGscMetrics[0]?.dateRangeStart && rawGscMetrics[0]?.dateRangeEnd
        ? {
            start: rawGscMetrics[0].dateRangeStart,
            end: rawGscMetrics[0].dateRangeEnd,
          }
        : null,
    summary: hasConnectedGsc
      ? {
          totalClicks,
          totalImpressions,
          avgCtrPercent:
            totalImpressions > 0
              ? Number(((totalClicks / totalImpressions) * 100).toFixed(2))
              : 0,
          avgPosition:
            posWeight > 0 ? Number((weightedPositionSum / posWeight).toFixed(1)) : 0,
          inspectedCount: rawGscInspections.length,
          nonPassCount: rawGscInspections.filter((i) => i.verdict !== "PASS")
            .length,
        }
      : null,
    topPages: topGscPages,
    topQueries: topGscQueries,
    inspectionIssues,
  };

  const ignoredFeedback = computeRuleFalsePositiveFeedbackSummary(params.findings).map(
    (item) => ({
      ...item,
      sampleReasons: item.sampleReasons.map((r) =>
        scanAndNeutralizeUntrustedText(r, 140, guardWarnings, "ignoredReason"),
      ),
    }),
  );

  const counts = params.audit.summaryCounts;
  const criticalCount = counts?.critical ?? 0;
  const highCount = counts?.high ?? 0;
  const mediumCount = counts?.medium ?? 0;
  const lowCount = counts?.low ?? 0;

  let payload: SanitizedAiInputPayload = {
    taskType: params.taskType,
    site: {
      baseUrl: params.site.baseUrl,
      siteType: params.site.siteType,
      languages: params.site.languages.slice(0, 5),
    },
    audit: {
      id: params.audit.id,
      auditScope: params.audit.auditScope,
      status: params.audit.status,
      pagesCrawled: params.audit.pagesCrawled,
      findingsCount: params.findings.length,
      criticalCount,
      highCount,
      mediumCount,
      lowCount,
      hasCodeFilesMapped,
    },
    findings: sanitizedFindings,
    pages: sanitizedPages,
    gscSignals,
    ...(ignoredFeedback.length > 0 ? { ignoredFeedback } : {}),
  };

  payload = redactSensitiveData(payload) as SanitizedAiInputPayload;

  let serialized = JSON.stringify(payload);
  while (
    serialized.length > MAX_SERIALIZED_INPUT_CHARS &&
    (payload.findings.length > 5 ||
      payload.pages.length > 2 ||
      payload.gscSignals.topQueries.length > 3)
  ) {
    if (payload.gscSignals.topQueries.length > 3) {
      payload.gscSignals.topQueries = payload.gscSignals.topQueries.slice(
        0,
        payload.gscSignals.topQueries.length - 2,
      );
    } else if (payload.pages.length > 2) {
      payload.pages = payload.pages.slice(0, payload.pages.length - 1);
    } else {
      payload.findings = payload.findings.slice(0, payload.findings.length - 2);
    }
    serialized = JSON.stringify(payload);
  }

  return {
    payload,
    evidenceContext: {
      validRuleIds,
      validUrls,
      validFilePaths,
      validQueries,
      hasConnectedGsc,
      gscConnectionState,
      findingsCount: sanitizedFindings.length,
      ruleEvidenceMap: ruleEvidenceMutable,
    },
    guardWarnings: Array.from(new Set(guardWarnings)),
  };
}

export function computeAiInputHash(params: {
  taskType: AiTaskType;
  modelName: string;
  promptVersion?: string;
  payload: SanitizedAiInputPayload;
}): string {
  const canonical = JSON.stringify({
    taskType: params.taskType,
    modelName: params.modelName,
    promptVersion: params.promptVersion ?? AI_GUARD_PROMPT_VERSION,
    payload: params.payload,
  });
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}
