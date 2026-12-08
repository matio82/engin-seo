import type { AuditCrawlMetadata, CrawledPageRow } from "../db/schema.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";
import { computeTextSimHash } from "./html-extractor.js";
import {
  areSearchIntentsCompatible,
  classifyPageTypeAndIntent,
  type PageClassification,
} from "./page-classifier.js";

export type CanonicalResolutionStatus =
  | "self"
  | "missing"
  | "multiple"
  | "external"
  | "loop"
  | "chain"
  | "points_to_broken"
  | "points_to_redirect"
  | "points_to_noindex"
  | "points_to_other";

export interface CanonicalProfile {
  declaredUrl: string | null;
  declaredNormalized: string | null;
  expectedSelfUrl: string;
  expectedSelfNormalized: string;
  canonicalTagCount: number;
  canonicalDeclarations: string[];
  hasMultipleCanonicals: boolean;
  status: CanonicalResolutionStatus;
  chain: string[];
  resolvedTargetUrl: string | null;
  reason: string;
}

export interface PageTechnicalProfile {
  page: CrawledPageRow;
  isRoot: boolean;
  isHtml200: boolean;
  isIndexable: boolean;
  classification: PageClassification;
  canonical: CanonicalProfile;
  pagination: {
    isPaginated: boolean;
    relNext: string | null;
    relPrev: string | null;
    pageParamValue: string | null;
    canonicalMismatchOnPaginated: boolean;
  };
  content: {
    wordCount: number;
    mainContentWordCount: number;
    contentHash: string | null;
    simHash: string | null;
    isThin: boolean;
    hasClientShellOnly: boolean;
  };
  links: {
    inlinksCount: number;
    inlinkSources: string[];
    outInternalCount: number;
    outExternalCount: number;
    externalLinksSample: string[];
    invalidExternalLinks: string[];
  };
  performance: {
    statusCode: number | null;
    responseTimeMs: number | null;
    contentLengthBytes: number;
    fetchError: string | null;
    redirectHops: number;
    isRedirectLoop: boolean;
  };
}

export interface SiteTechnicalSnapshot {
  profiles: ReadonlyArray<PageTechnicalProfile>;
  byNormalizedUrl: ReadonlyMap<string, PageTechnicalProfile>;
  inlinkSources: ReadonlyMap<string, string[]>;
  exactDuplicateClusters: ReadonlyArray<{
    hash: string;
    pages: PageTechnicalProfile[];
  }>;
  nearDuplicateClusters: ReadonlyArray<{
    anchorHash: string;
    maxDistance: number;
    pages: PageTechnicalProfile[];
  }>;
}

export function computeSimHashHammingDistance(
  hexA: string,
  hexB: string,
): number {
  if (!hexA || !hexB || hexA.length !== hexB.length) return 64;
  let xor = BigInt(`0x${hexA}`) ^ BigInt(`0x${hexB}`);
  let dist = 0;
  while (xor > 0n) {
    xor &= xor - 1n;
    dist += 1;
  }
  return dist;
}

function isPageHtml200(page: CrawledPageRow): boolean {
  if (page.blockedByRobots) return false;
  if (page.statusCode === null || page.statusCode < 200 || page.statusCode >= 300) {
    return false;
  }
  if (!page.contentType) return true;
  const ct = page.contentType.toLowerCase();
  return ct.includes("text/html") || ct.includes("application/xhtml+xml");
}

function safeNormalize(raw: string): string {
  try {
    return normalizeUrlForComparison(raw);
  } catch {
    return raw.trim();
  }
}

function isUtilityOrLegalPath(rawUrl: string): boolean {
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    return /^\/(?:privacy(?:-policy)?|terms(?:-of-service|-and-conditions)?|contact(?:-us)?|account|my-account|login|register|signup|signin|auth|cart|checkout|wishlist)(?:\/|$)/.test(
      pathname,
    );
  } catch {
    return false;
  }
}

function safeOrigin(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function resolveCanonicalProfile(
  page: CrawledPageRow,
  siteOrigin: string | null,
  byNorm: Map<string, CrawledPageRow>,
): CanonicalProfile {
  const sig = page.technicalSignals;
  const declarations =
    sig?.canonicalDeclarations && sig.canonicalDeclarations.length > 0
      ? sig.canonicalDeclarations
      : page.canonicalUrl
        ? [page.canonicalUrl]
        : [];
  const tagCount = sig?.canonicalTagCount ?? declarations.length;
  const distinctNorms = new Set(declarations.map(safeNormalize));
  const hasMultiple = tagCount > 1 && distinctNorms.size > 1;
  const declaredUrl = page.canonicalUrl ?? declarations[0] ?? null;
  const declaredNormalized =
    page.canonicalNormalized ?? (declaredUrl ? safeNormalize(declaredUrl) : null);

  if (hasMultiple) {
    return {
      declaredUrl,
      declaredNormalized,
      expectedSelfUrl: page.url,
      expectedSelfNormalized: page.normalizedUrl,
      canonicalTagCount: tagCount,
      canonicalDeclarations: declarations,
      hasMultipleCanonicals: true,
      status: "multiple",
      chain: [page.url, ...declarations],
      resolvedTargetUrl: declaredUrl,
      reason: `تعداد ${tagCount} تگ canonical متعارض در صفحه اعلام شده است (${declarations.join(" ، ")}).`,
    };
  }

  if (!declaredUrl || !declaredNormalized) {
    return {
      declaredUrl: null,
      declaredNormalized: null,
      expectedSelfUrl: page.url,
      expectedSelfNormalized: page.normalizedUrl,
      canonicalTagCount: tagCount,
      canonicalDeclarations: declarations,
      hasMultipleCanonicals: false,
      status: "missing",
      chain: [],
      resolvedTargetUrl: null,
      reason: "تگ link[rel=canonical] در <head> صفحه وجود ندارد.",
    };
  }

  if (declaredNormalized === page.normalizedUrl) {
    return {
      declaredUrl,
      declaredNormalized,
      expectedSelfUrl: page.url,
      expectedSelfNormalized: page.normalizedUrl,
      canonicalTagCount: tagCount,
      canonicalDeclarations: declarations,
      hasMultipleCanonicals: false,
      status: "self",
      chain: [page.url],
      resolvedTargetUrl: page.url,
      reason: "تگ canonical به‌درستی به خود صفحه اشاره دارد.",
    };
  }

  const declaredOrigin = safeOrigin(declaredUrl);
  if (siteOrigin && declaredOrigin && declaredOrigin !== siteOrigin) {
    return {
      declaredUrl,
      declaredNormalized,
      expectedSelfUrl: page.url,
      expectedSelfNormalized: page.normalizedUrl,
      canonicalTagCount: tagCount,
      canonicalDeclarations: declarations,
      hasMultipleCanonicals: false,
      status: "external",
      chain: [page.url, declaredUrl],
      resolvedTargetUrl: declaredUrl,
      reason: `تگ canonical به دامنه خارجی (${declaredOrigin}) اشاره می‌کند.`,
    };
  }

  // Trace canonical chain across crawled pages to detect chains and loops
  const chain: string[] = [page.url];
  const visited = new Set<string>([page.normalizedUrl]);
  let currentTargetNorm: string | null = declaredNormalized;
  let currentTargetUrl: string | null = declaredUrl;
  let steps = 0;

  while (currentTargetNorm && steps < 8) {
    if (visited.has(currentTargetNorm)) {
      chain.push(currentTargetUrl ?? currentTargetNorm);
      return {
        declaredUrl,
        declaredNormalized,
        expectedSelfUrl: page.url,
        expectedSelfNormalized: page.normalizedUrl,
        canonicalTagCount: tagCount,
        canonicalDeclarations: declarations,
        hasMultipleCanonicals: false,
        status: "loop",
        chain,
        resolvedTargetUrl: currentTargetUrl,
        reason: `حلقه canonical شناسایی شد: ${chain.join(" -> ")}`,
      };
    }

    visited.add(currentTargetNorm);
    const targetPage = byNorm.get(currentTargetNorm);
    chain.push(targetPage?.url ?? currentTargetUrl ?? currentTargetNorm);
    steps += 1;

    if (!targetPage) {
      break;
    }

    if (
      targetPage.blockedByRobots ||
      targetPage.statusCode === null ||
      targetPage.statusCode >= 400
    ) {
      return {
        declaredUrl,
        declaredNormalized,
        expectedSelfUrl: page.url,
        expectedSelfNormalized: page.normalizedUrl,
        canonicalTagCount: tagCount,
        canonicalDeclarations: declarations,
        hasMultipleCanonicals: false,
        status: "points_to_broken",
        chain,
        resolvedTargetUrl: targetPage.url,
        reason: `canonical به صفحه ناسالم اشاره دارد (وضعیت: ${targetPage.blockedByRobots ? "مسدود در robots" : targetPage.statusCode ?? "خطای دریافت"}).`,
      };
    }

    if (targetPage.statusCode >= 300 || targetPage.redirectChain.length > 0) {
      return {
        declaredUrl,
        declaredNormalized,
        expectedSelfUrl: page.url,
        expectedSelfNormalized: page.normalizedUrl,
        canonicalTagCount: tagCount,
        canonicalDeclarations: declarations,
        hasMultipleCanonicals: false,
        status: "points_to_redirect",
        chain,
        resolvedTargetUrl: targetPage.url,
        reason: `canonical به آدرس ریدایرکت‌شونده اشاره دارد (${targetPage.requestedUrl} -> ${targetPage.url}).`,
      };
    }

    if (targetPage.indexability === "noindex") {
      return {
        declaredUrl,
        declaredNormalized,
        expectedSelfUrl: page.url,
        expectedSelfNormalized: page.normalizedUrl,
        canonicalTagCount: tagCount,
        canonicalDeclarations: declarations,
        hasMultipleCanonicals: false,
        status: "points_to_noindex",
        chain,
        resolvedTargetUrl: targetPage.url,
        reason: "canonical به صفحه‌ای اشاره می‌کند که دارای دستور noindex است.",
      };
    }

    if (
      targetPage.canonicalNormalized &&
      targetPage.canonicalNormalized !== targetPage.normalizedUrl
    ) {
      currentTargetNorm = targetPage.canonicalNormalized;
      currentTargetUrl = targetPage.canonicalUrl ?? targetPage.canonicalNormalized;
      continue;
    }

    break;
  }

  if (steps >= 2) {
    return {
      declaredUrl,
      declaredNormalized,
      expectedSelfUrl: chain[chain.length - 1] ?? page.url,
      expectedSelfNormalized: safeNormalize(chain[chain.length - 1] ?? page.url),
      canonicalTagCount: tagCount,
      canonicalDeclarations: declarations,
      hasMultipleCanonicals: false,
      status: "chain",
      chain,
      resolvedTargetUrl: chain[chain.length - 1] ?? declaredUrl,
      reason: `زنجیره canonical (${steps} گام): ${chain.join(" -> ")}`,
    };
  }

  return {
    declaredUrl,
    declaredNormalized,
    expectedSelfUrl: page.url,
    expectedSelfNormalized: page.normalizedUrl,
    canonicalTagCount: tagCount,
    canonicalDeclarations: declarations,
    hasMultipleCanonicals: false,
    status: "points_to_other",
    chain,
    resolvedTargetUrl: declaredUrl,
    reason: `صفحه به جای خودارجاعی، canonical را به ${declaredUrl} تنظیم کرده است.`,
  };
}

/**
 * Builds one unified technical profile per crawled page and precomputes shared
 * site-wide link/canonical/duplicate structures once before running SEO rules.
 */
export function buildSiteTechnicalSnapshot(
  pages: ReadonlyArray<CrawledPageRow>,
  siteBaseUrl: string,
  _crawlMetadata?: AuditCrawlMetadata,
): SiteTechnicalSnapshot {
  const rootNorm = safeNormalize(siteBaseUrl);
  const siteOrigin = safeOrigin(siteBaseUrl);
  const byNormRaw = new Map<string, CrawledPageRow>();
  const inlinkSources = new Map<string, string[]>();

  for (const page of pages) {
    byNormRaw.set(page.normalizedUrl, page);
    for (const targetNorm of page.internalLinksOut) {
      const list = inlinkSources.get(targetNorm);
      if (list) {
        if (list.length < 25 && !list.includes(page.url)) {
          list.push(page.url);
        }
      } else {
        inlinkSources.set(targetNorm, [page.url]);
      }
    }
  }

  const profiles: PageTechnicalProfile[] = [];
  const byNormalizedUrl = new Map<string, PageTechnicalProfile>();

  for (const page of pages) {
    const isHtml200 = isPageHtml200(page);
    const isIndexable = isHtml200 && page.indexability === "indexable";
    const isRoot = page.normalizedUrl === rootNorm;
    const sig = page.technicalSignals;
    const canonical = resolveCanonicalProfile(page, siteOrigin, byNormRaw);
    const pageParamValue = sig?.pageParamValue ?? null;
    const isPaginated = Boolean(
      sig?.paginationNext || sig?.paginationPrev || pageParamValue,
    );
    const canonicalMismatchOnPaginated =
      isPaginated &&
      Boolean(canonical.declaredNormalized) &&
      canonical.declaredNormalized !== page.normalizedUrl;

    const mainContentWordCount = sig?.mainContentWordCount ?? page.wordCount;
    const isUtilityPage = isUtilityOrLegalPath(page.normalizedUrl);
    const classification = classifyPageTypeAndIntent({
      url: page.url,
      isRoot,
      structuredDataTypes: page.structuredDataTypes,
      title: page.title,
      isPaginated,
    });

    const profile: PageTechnicalProfile = {
      page,
      isRoot,
      isHtml200,
      isIndexable,
      classification,
      canonical,
      pagination: {
        isPaginated,
        relNext: sig?.paginationNext ?? null,
        relPrev: sig?.paginationPrev ?? null,
        pageParamValue,
        canonicalMismatchOnPaginated,
      },
      content: {
        wordCount: page.wordCount,
        mainContentWordCount,
        contentHash: page.contentHash,
        simHash: sig?.simHash ?? null,
        isThin: isIndexable && !isRoot && !isUtilityPage && mainContentWordCount < 150,
        hasClientShellOnly: sig?.hasClientShellOnly ?? false,
      },
      links: {
        inlinksCount: page.inlinksCount,
        inlinkSources: inlinkSources.get(page.normalizedUrl) ?? [],
        outInternalCount: page.internalLinksOut.length,
        outExternalCount: page.externalLinksCount,
        externalLinksSample: sig?.externalLinksSample ?? [],
        invalidExternalLinks: sig?.invalidExternalLinks ?? [],
      },
      performance: {
        statusCode: page.statusCode,
        responseTimeMs: page.responseTimeMs,
        contentLengthBytes: page.contentLengthBytes,
        fetchError: page.fetchError,
        redirectHops: page.redirectChain.length,
        isRedirectLoop: page.statusCode === 310,
      },
    };
    profiles.push(profile);
    byNormalizedUrl.set(page.normalizedUrl, profile);
  }

  // Exact content duplicates among indexable pages (>= 30 words)
  const hashGroups = new Map<string, PageTechnicalProfile[]>();
  for (const prof of profiles) {
    if (!prof.isIndexable || !prof.content.contentHash || prof.content.wordCount < 30) {
      continue;
    }
    const arr = hashGroups.get(prof.content.contentHash);
    if (arr) arr.push(prof);
    else hashGroups.set(prof.content.contentHash, [prof]);
  }
  const exactDuplicateClusters = Array.from(hashGroups.entries())
    .filter(([, group]) => group.length >= 2)
    .map(([hash, group]) => ({ hash, pages: group }));

  // Cross-page repeated boilerplate subtraction + Near-duplicate clusters via SimHash Hamming distance <= 4
  const chunkDocFreq = new Map<string, number>();
  const pagesWithChunks = profiles.filter(
    (p) => (p.page.technicalSignals?.mainTextChunks?.length ?? 0) > 0,
  );
  if (pagesWithChunks.length >= 3) {
    for (const p of pagesWithChunks) {
      const uniquePageChunks = new Set(p.page.technicalSignals?.mainTextChunks ?? []);
      for (const ch of uniquePageChunks) {
        chunkDocFreq.set(ch, (chunkDocFreq.get(ch) ?? 0) + 1);
      }
    }
  }
  const boilerplateThreshold = Math.max(3, Math.ceil(pagesWithChunks.length * 0.5));

  const effectiveSimProfile = new Map<
    string,
    { simHash: string | null; uniqueWordCount: number }
  >();
  for (const p of profiles) {
    const chunks = p.page.technicalSignals?.mainTextChunks;
    if (pagesWithChunks.length >= 3 && chunks && chunks.length > 0) {
      const uniqueChunks = chunks.filter(
        (ch) => (chunkDocFreq.get(ch) ?? 0) < boilerplateThreshold,
      );
      const uniqueText = uniqueChunks.join(" ");
      const uniqueWords = uniqueText ? uniqueText.split(/\s+/).filter(Boolean).length : 0;
      const recomputedSim = computeTextSimHash(uniqueText);
      effectiveSimProfile.set(p.page.normalizedUrl, {
        simHash: recomputedSim,
        uniqueWordCount: uniqueWords,
      });
    } else {
      effectiveSimProfile.set(p.page.normalizedUrl, {
        simHash: p.content.simHash,
        uniqueWordCount: p.content.mainContentWordCount,
      });
    }
  }

  const simCandidates = profiles.filter((p) => {
    if (!p.isIndexable || p.classification.pageType === "utility" || isUtilityOrLegalPath(p.page.normalizedUrl)) {
      return false;
    }
    const eff = effectiveSimProfile.get(p.page.normalizedUrl);
    return Boolean(eff?.simHash && eff.uniqueWordCount >= 60);
  });
  const visitedSim = new Set<string>();
  const nearDuplicateClusters: Array<{
    anchorHash: string;
    maxDistance: number;
    pages: PageTechnicalProfile[];
  }> = [];

  for (let i = 0; i < simCandidates.length; i += 1) {
    const a = simCandidates[i]!;
    if (visitedSim.has(a.page.normalizedUrl)) continue;
    const simA = effectiveSimProfile.get(a.page.normalizedUrl)?.simHash;
    if (!simA) continue;
    const cluster: PageTechnicalProfile[] = [a];
    let maxDist = 0;

    for (let j = i + 1; j < simCandidates.length; j += 1) {
      const b = simCandidates[j]!;
      if (visitedSim.has(b.page.normalizedUrl)) continue;
      if (a.content.contentHash && a.content.contentHash === b.content.contentHash) {
        continue;
      }
      if (
        a.classification.pageType !== b.classification.pageType &&
        !areSearchIntentsCompatible(
          a.classification.searchIntent,
          b.classification.searchIntent,
        )
      ) {
        continue;
      }
      const simB = effectiveSimProfile.get(b.page.normalizedUrl)?.simHash;
      if (!simB) continue;
      const dist = computeSimHashHammingDistance(simA, simB);
      if (dist <= 4) {
        cluster.push(b);
        if (dist > maxDist) maxDist = dist;
        visitedSim.add(b.page.normalizedUrl);
      }
    }

    if (cluster.length >= 2) {
      visitedSim.add(a.page.normalizedUrl);
      nearDuplicateClusters.push({
        anchorHash: simA,
        maxDistance: maxDist,
        pages: cluster,
      });
    }
  }

  return {
    profiles,
    byNormalizedUrl,
    inlinkSources,
    exactDuplicateClusters,
    nearDuplicateClusters,
  };
}
