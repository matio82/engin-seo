import crypto from "node:crypto";
import * as cheerio from "cheerio";
import type {
  HreflangEntry,
  PageHeadingsSummary,
  PageIndexability,
} from "../db/schema.js";
import {
  normalizePersianText,
  normalizeUrlForComparison,
} from "../persian/normalize.js";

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
  htmlLang: string | null;
  htmlDir: string | null;
  hasViewport: boolean;
  detectedTechHints: string[];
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

function collectJsonLdTypes(node: unknown, types: Set<string>): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdTypes(item, types);
    }
    return;
  }

  const record = node as Record<string, unknown>;
  const typeVal = record["@type"];
  if (typeof typeVal === "string" && typeVal.trim()) {
    types.add(typeVal.trim());
  } else if (Array.isArray(typeVal)) {
    for (const t of typeVal) {
      if (typeof t === "string" && t.trim()) {
        types.add(t.trim());
      }
    }
  }

  if (record["@graph"]) {
    collectJsonLdTypes(record["@graph"], types);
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

  const rawCanonical = $('link[rel="canonical"]').first().attr("href")?.trim();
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
  let externalLinksCount = 0;
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (!href) return;
    const resolved = resolveSafeHttpLink(href, linkResolutionBase);
    if (!resolved) return;

    if (resolved.origin === pageUrl.origin) {
      if (
        resolved.toString().length <= 2048 &&
        !SKIPPED_BINARY_EXTENSIONS.test(resolved.pathname)
      ) {
        internalSet.add(resolved.toString());
      }
    } else {
      externalLinksCount += 1;
    }
  });

  const structuredTypes = new Set<string>();
  let structuredDataErrors = 0;
  $('script[type="application/ld+json"]').each((_, el) => {
    const rawJson = $(el).html()?.trim();
    if (!rawJson) return;
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      collectJsonLdTypes(parsed, structuredTypes);
    } catch {
      structuredDataErrors += 1;
    }
  });

  const htmlLang = $("html").attr("lang")?.trim() || null;
  const htmlDir = $("html").attr("dir")?.trim() || null;
  const hasViewport = $('meta[name="viewport"]').length > 0;
  const detectedTechHints = detectTechHints(html, $);

  // Extract visible body text for word count & normalized Persian duplicate-content hashing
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
    htmlLang,
    htmlDir,
    hasViewport,
    detectedTechHints,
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
