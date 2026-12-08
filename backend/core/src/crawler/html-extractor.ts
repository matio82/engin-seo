import crypto from "node:crypto";
import * as cheerio from "cheerio";
import type {
  HreflangEntry,
  PageExtendedSignals,
  PageHeadingsSummary,
  PageIndexability,
  StructuredDataIssue,
} from "../db/schema.js";
import {
  normalizePersianText,
  normalizeUrlForComparison,
} from "../persian/normalize.js";
import {
  detectJalaliDateInSchema,
  estimateSerpPixelWidth,
} from "../persian/seo-text.js";

export interface ExtractedHtmlSignals {
  title: string | null;
  titleNormalized: string | null;
  metaDescription: string | null;
  metaRobots: string | null;
  canonicalUrl: string | null;
  canonicalNormalized: string | null;
  hreflangLinks: HreflangEntry[];
  headings: PageHeadingsSummary;
  imagesTotal: number;
  imagesMissingAlt: number;
  imagesSampleMissing: string[];
  internalLinksOut: string[];
  externalLinksCount: number;
  wordCount: number;
  contentHash: string | null;
  structuredDataTypes: string[];
  structuredDataErrors: number;
  structuredDataIssues: StructuredDataIssue[];
  htmlLang: string | null;
  htmlDir: string | null;
  hasViewport: boolean;
  detectedTechHints: string[];
  technicalSignals: PageExtendedSignals;
}

/**
 * Computes a deterministic 64-bit SimHash (16-char hex) over normalized Persian/Latin tokens
 * and bigrams so near-duplicate pages can be detected without external dependencies.
 */
export function computeTextSimHash(normalizedText: string): string | null {
  const tokens = normalizedText.split(/\s+/).filter(Boolean);
  if (tokens.length < 15) return null;

  const weights = new Int32Array(64);
  const features: string[] = [...tokens];
  for (let i = 0; i < tokens.length - 1; i += 1) {
    features.push(`${tokens[i]} ${tokens[i + 1]}`);
  }

  for (const feat of features) {
    const digest = crypto.createHash("sha256").update(feat, "utf8").digest();
    for (let bit = 0; bit < 64; bit += 1) {
      const byteVal = digest[bit >> 3] ?? 0;
      const isSet = (byteVal & (1 << (bit & 7))) !== 0;
      weights[bit] = (weights[bit] ?? 0) + (isSet ? 1 : -1);
    }
  }

  let simBits = 0n;
  for (let bit = 0; bit < 64; bit += 1) {
    if ((weights[bit] ?? 0) >= 0) {
      simBits |= 1n << BigInt(bit);
    }
  }
  return simBits.toString(16).padStart(16, "0");
}

const SKIPPED_BINARY_EXTENSIONS =
  /\.(?:pdf|jpe?g|png|gif|webp|svg|ico|css|js|mjs|map|woff2?|ttf|eot|mp4|mp3|webm|zip|rar|tar|gz|exe|dmg)$/i;

function resolveSafeHttpLink(rawHref: string, baseUrl: URL): URL | null {
  const trimmed = rawHref.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:") ||
    trimmed.startsWith("javascript:") ||
    trimmed.startsWith("data:")
  ) {
    return null;
  }

  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    resolved.hash = "";
    return resolved;
  } catch {
    return null;
  }
}

function hasNonEmptySchemaValue(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === "string") return val.trim().length > 0;
  if (typeof val === "number" || typeof val === "boolean") return true;
  if (Array.isArray(val)) return val.some((item) => hasNonEmptySchemaValue(item));
  if (typeof val === "object") return Object.keys(val).length > 0;
  return false;
}

function normalizeSchemaTypeNames(typeVal: unknown): string[] {
  if (typeof typeVal === "string" && typeVal.trim()) {
    return [typeVal.trim()];
  }
  if (Array.isArray(typeVal)) {
    return typeVal
      .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      .map((t) => t.trim());
  }
  return [];
}

function isListingOrArchiveUrl(pageUrl: URL): boolean {
  const path = pageUrl.pathname.replace(/\/{2,}/g, "/");
  return /^\/(?:blog|news|articles|mag|journal|posts|category|categories|tag|tags|archive)(?:\/page\/\d+)?\/?$/i.test(
    path,
  );
}

function inspectJsonLdEntityProperties(
  record: Record<string, unknown>,
  typeName: string,
  isTopLevelEntity: boolean,
  pageUrl: URL,
): StructuredDataIssue | null {
  const shortType = typeName.includes("/")
    ? typeName.slice(typeName.lastIndexOf("/") + 1)
    : typeName;

  if (shortType === "Product" || shortType === "ProductGroup") {
    const missing: string[] = [];
    if (!hasNonEmptySchemaValue(record.name)) missing.push("name");
    if (!hasNonEmptySchemaValue(record.image)) missing.push("image");

    const hasOffers = hasNonEmptySchemaValue(record.offers);
    const hasReviews =
      hasNonEmptySchemaValue(record.review) ||
      hasNonEmptySchemaValue(record.aggregateRating);
    if (!hasOffers && !hasReviews) {
      missing.push("offers/aggregateRating");
    } else if (hasOffers) {
      const firstOffer = Array.isArray(record.offers)
        ? record.offers[0]
        : record.offers;
      if (firstOffer && typeof firstOffer === "object") {
        const offerObj = firstOffer as Record<string, unknown>;
        const offerType = String(offerObj["@type"] ?? "");
        const hasPrice =
          hasNonEmptySchemaValue(offerObj.price) ||
          hasNonEmptySchemaValue(offerObj.lowPrice) ||
          hasNonEmptySchemaValue(offerObj.priceSpecification) ||
          offerType === "AggregateOffer";
        if (!hasPrice) {
          missing.push("offers.price");
        }
      }
    }

    return missing.length > 0
      ? {
          schemaType: shortType,
          missingFields: missing,
          severity: "high",
          requirementLevel: "required",
        }
      : null;
  }

  if (
    shortType === "Article" ||
    shortType === "NewsArticle" ||
    shortType === "BlogPosting"
  ) {
    if (isTopLevelEntity && isListingOrArchiveUrl(pageUrl)) {
      return {
        schemaType: shortType,
        missingFields: [`use Blog/CollectionPage instead of ${shortType}`],
        severity: "medium",
        requirementLevel: "type_mismatch",
        note: "صفحه فهرست/آرشیو وبلاگ نباید از اسکیمای مقاله تکی (BlogPosting/Article) استفاده کند؛ از Blog یا CollectionPage استفاده کنید.",
      };
    }

    const missing: string[] = [];
    if (!hasNonEmptySchemaValue(record.headline) && !hasNonEmptySchemaValue(record.name)) {
      missing.push("headline");
    }
    if (!hasNonEmptySchemaValue(record.author)) missing.push("author");
    if (!hasNonEmptySchemaValue(record.datePublished)) {
      missing.push("datePublished");
    } else if (detectJalaliDateInSchema(record.datePublished)) {
      missing.push("datePublished (ISO-8601 required instead of Jalali)");
    }
    if (detectJalaliDateInSchema(record.dateModified)) {
      missing.push("dateModified (ISO-8601 required instead of Jalali)");
    }
    if (!hasNonEmptySchemaValue(record.image)) missing.push("image");
    return missing.length > 0
      ? {
          schemaType: shortType,
          missingFields: missing,
          severity: "medium",
          requirementLevel: "recommended",
          note: "در مستندات گوگل این فیلدها برای Article/BlogPosting توصیه‌شده (Recommended) هستند و وجودشان به درک بهتر محتوا و نمایش کارت غنی کمک می‌کند.",
        }
      : null;
  }

  if (shortType === "BreadcrumbList") {
    const list = record.itemListElement;
    if (!Array.isArray(list) || list.length === 0) {
      return {
        schemaType: "BreadcrumbList",
        missingFields: ["itemListElement"],
        severity: "medium",
        requirementLevel: "required",
      };
    }
    return null;
  }

  if (shortType === "FAQPage") {
    const items = record.mainEntity;
    if (!Array.isArray(items) || items.length === 0) {
      return {
        schemaType: "FAQPage",
        missingFields: ["mainEntity"],
        severity: "medium",
        requirementLevel: "required",
      };
    }
    const invalidQuestion = items.some((entry) => {
      if (!entry || typeof entry !== "object") return true;
      const q = entry as Record<string, unknown>;
      return (
        !hasNonEmptySchemaValue(q.name) ||
        !hasNonEmptySchemaValue(q.acceptedAnswer)
      );
    });
    if (invalidQuestion) {
      return {
        schemaType: "FAQPage",
        missingFields: ["mainEntity.acceptedAnswer"],
        severity: "medium",
        requirementLevel: "required",
      };
    }
    return null;
  }

  if (
    isTopLevelEntity &&
    (shortType === "Organization" || shortType === "LocalBusiness")
  ) {
    const missing: string[] = [];
    if (!hasNonEmptySchemaValue(record.name)) missing.push("name");
    if (!hasNonEmptySchemaValue(record.url) && !hasNonEmptySchemaValue(record["@id"])) {
      missing.push("url");
    }
    return missing.length > 0
      ? {
          schemaType: shortType,
          missingFields: missing,
          severity: "medium",
          requirementLevel: "recommended",
        }
      : null;
  }

  return null;
}

function collectJsonLdSignals(
  node: unknown,
  types: Set<string>,
  issues: StructuredDataIssue[],
  pageUrl: URL,
  isTopLevelOrGraph = true,
  seenIssueKeys = new Set<string>(),
): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdSignals(
        item,
        types,
        issues,
        pageUrl,
        isTopLevelOrGraph,
        seenIssueKeys,
      );
    }
    return;
  }

  const record = node as Record<string, unknown>;
  const nodeTypes = normalizeSchemaTypeNames(record["@type"]);
  for (const t of nodeTypes) {
    types.add(t);
    const issue = inspectJsonLdEntityProperties(
      record,
      t,
      isTopLevelOrGraph,
      pageUrl,
    );
    if (issue) {
      const key = `${issue.schemaType}:${issue.missingFields.join(",")}`;
      if (!seenIssueKeys.has(key)) {
        seenIssueKeys.add(key);
        issues.push(issue);
      }
    }
  }

  if (record["@graph"]) {
    collectJsonLdSignals(
      record["@graph"],
      types,
      issues,
      pageUrl,
      true,
      seenIssueKeys,
    );
  }

  // Recurse into direct schema sub-properties (e.g., WebPage.mainEntity -> Product) without treating nested publisher orgs as top-level entities
  for (const [k, v] of Object.entries(record)) {
    if (k === "@graph" || k === "@context" || k === "@type") continue;
    if (v && typeof v === "object") {
      collectJsonLdSignals(v, types, issues, pageUrl, false, seenIssueKeys);
    }
  }
}

function detectTechHints(html: string, $: cheerio.CheerioAPI): string[] {
  const hints = new Set<string>();
  const generator = ($('meta[name="generator"]').attr("content") ?? "").toLowerCase();

  if (html.includes("/_next/static") || $("#__NEXT_DATA__").length > 0) {
    hints.add("nextjs");
  }
  if (html.includes("/_nuxt/") || html.includes("__NUXT__")) {
    hints.add("nuxt");
  }
  if (generator.includes("wordpress") || html.includes("/wp-content/")) {
    hints.add("wordpress");
  }
  if (generator.includes("woocommerce") || html.includes("woocommerce")) {
    hints.add("woocommerce");
  }
  if (html.includes("cdn.shopify.com") || html.includes("Shopify.theme")) {
    hints.add("shopify");
  }

  return Array.from(hints);
}

export function extractHtmlSignals(
  html: string,
  pageUrlStr: string,
): ExtractedHtmlSignals {
  const $ = cheerio.load(html);
  const pageUrl = new URL(pageUrlStr);

  const baseHref = $("base[href]").first().attr("href");
  let linkResolutionBase = pageUrl;
  if (baseHref) {
    const resolvedBase = resolveSafeHttpLink(baseHref, pageUrl);
    if (resolvedBase && resolvedBase.origin === pageUrl.origin) {
      linkResolutionBase = resolvedBase;
    }
  }

  const rawTitle = $("title").first().text().trim();
  const title = rawTitle ? rawTitle : null;
  const titleNormalized = title ? normalizePersianText(title) : null;

  const rawDesc =
    $('meta[name="description"]').first().attr("content")?.trim() ?? "";
  const metaDescription = rawDesc ? rawDesc : null;

  const robotsContents: string[] = [];
  $('meta[name="robots"], meta[name="googlebot"]').each((_, el) => {
    const c = $(el).attr("content")?.trim();
    if (c) robotsContents.push(c.toLowerCase());
  });
  const metaRobots = robotsContents.length > 0 ? robotsContents.join(", ") : null;

  const canonicalDeclarations: string[] = [];
  $('link[rel="canonical"]').each((_, el) => {
    const raw = $(el).attr("href")?.trim();
    if (!raw) return;
    const resolved = resolveSafeHttpLink(raw, linkResolutionBase);
    canonicalDeclarations.push(resolved ? resolved.toString() : raw);
  });
  const rawCanonical = canonicalDeclarations[0];
  let canonicalUrl: string | null = null;
  let canonicalNormalized: string | null = null;
  if (rawCanonical) {
    const resolvedCanon = resolveSafeHttpLink(rawCanonical, linkResolutionBase);
    if (resolvedCanon) {
      canonicalUrl = resolvedCanon.toString();
      canonicalNormalized = normalizeUrlForComparison(canonicalUrl);
    } else {
      canonicalUrl = rawCanonical;
    }
  }

  const rawRelNext = $('link[rel="next"]').first().attr("href")?.trim();
  const rawRelPrev = $('link[rel="prev"]').first().attr("href")?.trim();
  const paginationNext = rawRelNext
    ? (resolveSafeHttpLink(rawRelNext, linkResolutionBase)?.toString() ?? rawRelNext)
    : null;
  const paginationPrev = rawRelPrev
    ? (resolveSafeHttpLink(rawRelPrev, linkResolutionBase)?.toString() ?? rawRelPrev)
    : null;
  const pathPageMatch = pageUrl.pathname.match(/\/page\/(\d+)\/?$/i);
  const pageParamValue =
    pageUrl.searchParams.get("page") ??
    pageUrl.searchParams.get("p") ??
    pageUrl.searchParams.get("paged") ??
    (pathPageMatch ? pathPageMatch[1]! : null);

  const hreflangLinks: HreflangEntry[] = [];
  $('link[rel="alternate"][hreflang]').each((_, el) => {
    const hreflang = $(el).attr("hreflang")?.trim();
    const hrefRaw = $(el).attr("href")?.trim();
    if (!hreflang || !hrefRaw) return;
    const resolved = resolveSafeHttpLink(hrefRaw, linkResolutionBase);
    if (resolved) {
      hreflangLinks.push({ hreflang, href: resolved.toString() });
    }
  });

  const h1 = $("h1")
    .map((_, el) => $(el).text().replace(/\s+/g, " ").trim())
    .get()
    .filter(Boolean);
  const h2 = $("h2")
    .map((_, el) => $(el).text().replace(/\s+/g, " ").trim())
    .get()
    .filter(Boolean);
  const h3Count = $("h3").length;

  let imagesTotal = 0;
  let imagesMissingAlt = 0;
  const imagesSampleMissing: string[] = [];
  $("img").each((_, el) => {
    imagesTotal += 1;
    const alt = $(el).attr("alt");
    if (alt === undefined || alt.trim() === "") {
      imagesMissingAlt += 1;
      const src = $(el).attr("src")?.trim();
      if (src && imagesSampleMissing.length < 10) {
        imagesSampleMissing.push(src);
      }
    }
  });

  const internalSet = new Set<string>();
  const externalSet = new Set<string>();
  const invalidExternalSet = new Set<string>();
  let externalLinksCount = 0;
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href")?.trim();
    if (!href) return;
    if (
      href.startsWith("#") ||
      href.startsWith("mailto:") ||
      href.startsWith("tel:") ||
      href.startsWith("javascript:") ||
      href.startsWith("data:")
    ) {
      return;
    }
    const resolved = resolveSafeHttpLink(href, linkResolutionBase);
    if (!resolved) {
      if (/^(?:https?:|\/\/)/i.test(href) && invalidExternalSet.size < 15) {
        invalidExternalSet.add(href.slice(0, 300));
      }
      return;
    }

    if (resolved.origin === pageUrl.origin) {
      if (
        resolved.toString().length <= 2048 &&
        !SKIPPED_BINARY_EXTENSIONS.test(resolved.pathname)
      ) {
        internalSet.add(resolved.toString());
      }
    } else {
      externalLinksCount += 1;
      if (externalSet.size < 15) {
        externalSet.add(resolved.toString());
      }
    }
  });

  const structuredTypes = new Set<string>();
  const structuredDataIssues: StructuredDataIssue[] = [];
  const seenIssueKeys = new Set<string>();
  let structuredDataErrors = 0;
  $('script[type="application/ld+json"]').each((_, el) => {
    const rawJson = $(el).html()?.trim();
    if (!rawJson) return;
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      collectJsonLdSignals(
        parsed,
        structuredTypes,
        structuredDataIssues,
        pageUrl,
        true,
        seenIssueKeys,
      );
    } catch {
      structuredDataErrors += 1;
    }
  });

  const htmlLang = $("html").attr("lang")?.trim() || null;
  const htmlDir = $("html").attr("dir")?.trim() || null;
  const hasViewport = $('meta[name="viewport"]').length > 0;
  const detectedTechHints = detectTechHints(html, $);

  // Extract visible body text for word count and strip boilerplate (header/nav/footer/aside)
  // before computing SimHash so shared chrome does not create false near-duplicate clusters.
  const bodyClone = $("body").clone();
  bodyClone.find("script, style, noscript, template, svg").remove();
  const normalizedBodyText = normalizePersianText(bodyClone.text());
  const words = normalizedBodyText
    ? normalizedBodyText.split(/\s+/).filter(Boolean)
    : [];
  const wordCount = words.length;
  const contentHash =
    wordCount > 0
      ? crypto.createHash("sha256").update(normalizedBodyText, "utf8").digest("hex")
      : null;

  const BOILERPLATE_SELECTOR =
    'script, style, noscript, template, svg, header, nav, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], [aria-modal="true"]';
  const BOILERPLATE_CLASS_OR_ID_TOKEN =
    /(?:^|[\s_-])(?:header|site-header|main-header|navbar|nav-menu|mega-menu|megamenu|footer|site-footer|main-footer|sidebar|cookie-banner|drawer-menu)(?:$|[\s_-])/i;

  const stripBoilerplateNodes = (root: ReturnType<cheerio.CheerioAPI>): void => {
    root.find(BOILERPLATE_SELECTOR).remove();
    root.find("div, section, ul").each((_, el) => {
      const node = $(el);
      const tagId = node.attr("id") ?? "";
      const tagClass = node.attr("class") ?? "";
      if (
        (tagId && BOILERPLATE_CLASS_OR_ID_TOKEN.test(tagId)) ||
        (tagClass && BOILERPLATE_CLASS_OR_ID_TOKEN.test(tagClass))
      ) {
        node.remove();
      }
    });
  };

  const mainCandidate = $("main").first();
  const articleCandidate = $("article").first();
  const primaryContainer =
    mainCandidate.length > 0
      ? mainCandidate.clone()
      : articleCandidate.length > 0
        ? articleCandidate.clone()
        : bodyClone.clone();
  stripBoilerplateNodes(primaryContainer);
  let mainText = normalizePersianText(primaryContainer.text());
  let mainWords = mainText ? mainText.split(/\s+/).filter(Boolean) : [];
  if (mainWords.length < 15 && primaryContainer !== bodyClone) {
    const strippedBody = bodyClone.clone();
    stripBoilerplateNodes(strippedBody);
    const fallbackText = normalizePersianText(strippedBody.text());
    const fallbackWords = fallbackText
      ? fallbackText.split(/\s+/).filter(Boolean)
      : [];
    if (fallbackWords.length > mainWords.length) {
      mainText = fallbackText;
      mainWords = fallbackWords;
    }
  }
  const mainContentWordCount = mainWords.length;
  const bodyExcerpt =
    mainWords.length > 0 ? mainWords.slice(0, 200).join(" ").slice(0, 1200) : undefined;

  const mainTextChunks: string[] = [];
  const seenChunkKeys = new Set<string>();
  const chunkSource =
    mainCandidate.length > 0
      ? primaryContainer
      : (() => {
          const fallback = bodyClone.clone();
          stripBoilerplateNodes(fallback);
          return fallback;
        })();
  chunkSource.find("p, li, h1, h2, h3, h4, td, figcaption, span").each((_, el) => {
    if (mainTextChunks.length >= 40) return false;
    const txt = normalizePersianText($(el).text());
    if (txt.length >= 16 && txt.length <= 220 && !seenChunkKeys.has(txt)) {
      seenChunkKeys.add(txt);
      mainTextChunks.push(txt);
    }
    return undefined;
  });

  const scriptTagsCount = $("script").length;
  const simHash = computeTextSimHash(mainText);
  const hasClientShellOnly =
    wordCount < 35 &&
    scriptTagsCount >= 2 &&
    ($("#__next").length > 0 ||
      $("#root").length > 0 ||
      $("#app").length > 0 ||
      html.includes("__NEXT_DATA__") ||
      html.includes("__NUXT__"));

  const technicalSignals: PageExtendedSignals = {
    canonicalTagCount: canonicalDeclarations.length,
    canonicalDeclarations: canonicalDeclarations.slice(0, 10),
    paginationNext,
    paginationPrev,
    pageParamValue,
    simHash,
    mainContentWordCount,
    ...(bodyExcerpt ? { bodyExcerpt } : {}),
    ...(mainTextChunks.length > 0 ? { mainTextChunks } : {}),
    ...(title ? { titlePixelWidth: estimateSerpPixelWidth(title, 20) } : {}),
    ...(metaDescription
      ? { metaDescriptionPixelWidth: estimateSerpPixelWidth(metaDescription, 14) }
      : {}),
    externalLinksSample: Array.from(externalSet),
    invalidExternalLinks: Array.from(invalidExternalSet),
    scriptTagsCount,
    hasClientShellOnly,
  };

  return {
    title,
    titleNormalized,
    metaDescription,
    metaRobots,
    canonicalUrl,
    canonicalNormalized,
    hreflangLinks,
    headings: { h1, h2, h3Count },
    imagesTotal,
    imagesMissingAlt,
    imagesSampleMissing,
    internalLinksOut: Array.from(internalSet),
    externalLinksCount,
    wordCount,
    contentHash,
    structuredDataTypes: Array.from(structuredTypes),
    structuredDataErrors,
    structuredDataIssues,
    htmlLang,
    htmlDir,
    hasViewport,
    detectedTechHints,
    technicalSignals,
  };
}

export function computePageIndexability(params: {
  blockedByRobots: boolean;
  statusCode: number | null;
  xRobotsTag: string | null;
  metaRobots: string | null;
  canonicalNormalized: string | null;
  pageNormalizedUrl: string;
}): PageIndexability {
  if (params.blockedByRobots) {
    return "blocked_by_robots";
  }
  if (params.statusCode === null) {
    return "fetch_error";
  }
  if (params.statusCode < 200 || params.statusCode >= 300) {
    return "non_200";
  }

  const combinedDirectives = `${params.xRobotsTag ?? ""} ${params.metaRobots ?? ""}`.toLowerCase();
  if (
    combinedDirectives.includes("noindex") ||
    combinedDirectives.includes("none")
  ) {
    return "noindex";
  }

  if (
    params.canonicalNormalized &&
    params.canonicalNormalized !== params.pageNormalizedUrl
  ) {
    return "canonicalized";
  }

  return "indexable";
}
