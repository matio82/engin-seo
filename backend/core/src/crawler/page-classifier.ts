import { normalizePersianText } from "../persian/normalize.js";

export type SeoPageType =
  | "home"
  | "category"
  | "product"
  | "article"
  | "brand"
  | "utility"
  | "other";

export type SearchIntentType =
  | "transactional"
  | "commercial"
  | "informational"
  | "navigational"
  | "utility";

export interface PageClassification {
  pageType: SeoPageType;
  searchIntent: SearchIntentType;
  templateGroup: string;
}

export const PAGE_TYPE_LABELS_FA: Record<SeoPageType, string> = {
  home: "صفحه اصلی",
  category: "دسته‌بندی / فهرست",
  product: "محصول",
  article: "مقاله / وبلاگ",
  brand: "برند",
  utility: "کاربردی / قانونی",
  other: "سایر صفحات",
};

export const SEARCH_INTENT_LABELS_FA: Record<SearchIntentType, string> = {
  transactional: "خرید / تراکنشی",
  commercial: "مقایسه / تجاری",
  informational: "اطلاعاتی / آموزشی",
  navigational: "ناوبری / برند",
  utility: "ساختاری / کاربری",
};

const UTILITY_PATH_REGEX =
  /^\/(?:privacy(?:-policy)?|terms(?:-of-service|-and-conditions)?|rules|faq|contact(?:-us)?|about(?:-us)?|account|my-account|profile|dashboard|login|register|signup|signin|auth|cart|checkout|wishlist|search|404)(?:\/|$)/i;

const TRANSACTIONAL_QUERY_REGEX =
  /(خرید|قیمت|سفارش|فروش|تخفیف|ارزان|اقساط|فروشگاه|آنلاین|\bbuy\b|\bprice\b|\border\b|\bshop\b)/i;

const INFORMATIONAL_QUERY_REGEX =
  /(چگونه|چطور|چیست|کیست|نحوه|آموزش|تفاوت|مقاله|راهنما|تشخیص|خواص|تاریخچه|\bhow\b|\bwhat\b|\bwhy\b|\bguide\b)/i;

const COMMERCIAL_QUERY_REGEX =
  /(بهترین|مقایسه|بررسی|مدل|انواع|لیست|گالری|برند|ست|کادو|هدیه|\bbest\b|\breview\b|\bvs\b)/i;

function safePathname(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname.replace(/\/{2,}/g, "/") || "/";
  } catch {
    return "/";
  }
}

export function deriveTemplateGroup(rawUrl: string): string {
  const path = safePathname(rawUrl);
  if (path === "/") return "/";
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return "/";
  if (UTILITY_PATH_REGEX.test(path)) {
    return `/${segments[0]!.toLowerCase()}`;
  }
  if (segments.length === 1) {
    return `/${decodeSafe(segments[0]!)}`;
  }
  return `/${decodeSafe(segments[0]!)}/*`;
}

function decodeSafe(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function classifyPageTypeAndIntent(params: {
  url: string;
  isRoot: boolean;
  structuredDataTypes?: readonly string[] | undefined;
  title?: string | null | undefined;
  isPaginated?: boolean | undefined;
}): PageClassification {
  const path = safePathname(params.url);
  const lowerPath = path.toLowerCase();
  const templateGroup = deriveTemplateGroup(params.url);

  if (params.isRoot || path === "/") {
    return {
      pageType: "home",
      searchIntent: "navigational",
      templateGroup: "/",
    };
  }

  if (UTILITY_PATH_REGEX.test(lowerPath) || /(?:\?|&)(?:filter_|sort=|order=|orderby=|min_price=|max_price=|s=|q=)/i.test(params.url)) {
    return {
      pageType: "utility",
      searchIntent: "utility",
      templateGroup,
    };
  }

  const shortSchemas = new Set(
    (params.structuredDataTypes ?? []).map((t) =>
      t.includes("/") ? t.slice(t.lastIndexOf("/") + 1) : t,
    ),
  );

  if (shortSchemas.has("Product") || shortSchemas.has("ProductGroup")) {
    return {
      pageType: "product",
      searchIntent: "transactional",
      templateGroup,
    };
  }

  if (
    /^\/(?:product|products|p|item|goods|shop\/[^/]+)\/[^/]+/i.test(lowerPath)
  ) {
    return {
      pageType: "product",
      searchIntent: "transactional",
      templateGroup,
    };
  }

  if (
    /^\/(?:blog|news|articles|mag|journal|posts)(?:\/page\/\d+)?\/?$/i.test(
      lowerPath,
    ) ||
    shortSchemas.has("CollectionPage") ||
    shortSchemas.has("Blog")
  ) {
    return {
      pageType: "category",
      searchIntent: "informational",
      templateGroup,
    };
  }

  if (
    shortSchemas.has("Article") ||
    shortSchemas.has("BlogPosting") ||
    shortSchemas.has("NewsArticle") ||
    /^\/(?:blog|news|articles|mag|journal|posts)\/[^/]+/i.test(lowerPath)
  ) {
    return {
      pageType: "article",
      searchIntent: "informational",
      templateGroup,
    };
  }

  if (/^\/(?:brand|brands|manufacturer)(?:\/|$)/i.test(lowerPath)) {
    return {
      pageType: "brand",
      searchIntent: "commercial",
      templateGroup,
    };
  }

  if (
    params.isPaginated ||
    /^\/(?:category|categories|collection|collections|shop|store|tag|tags|coin|gold|gift|jewelry|kids-gold|light-kids-gold)(?:\/|$)/i.test(
      lowerPath,
    )
  ) {
    const normTitle = normalizePersianText(params.title ?? "");
    const intent: SearchIntentType = TRANSACTIONAL_QUERY_REGEX.test(normTitle)
      ? "transactional"
      : "commercial";
    return {
      pageType: "category",
      searchIntent: intent,
      templateGroup,
    };
  }

  const normTitle = normalizePersianText(params.title ?? "");
  if (INFORMATIONAL_QUERY_REGEX.test(normTitle)) {
    return {
      pageType: "article",
      searchIntent: "informational",
      templateGroup,
    };
  }
  if (TRANSACTIONAL_QUERY_REGEX.test(normTitle)) {
    return {
      pageType: "product",
      searchIntent: "transactional",
      templateGroup,
    };
  }

  return {
    pageType: "other",
    searchIntent: "commercial",
    templateGroup,
  };
}

export function classifyQueryIntent(query: string): SearchIntentType {
  const norm = normalizePersianText(query);
  if (!norm) return "informational";
  if (INFORMATIONAL_QUERY_REGEX.test(norm)) return "informational";
  if (TRANSACTIONAL_QUERY_REGEX.test(norm)) return "transactional";
  if (COMMERCIAL_QUERY_REGEX.test(norm)) return "commercial";
  return "commercial";
}

export function areSearchIntentsCompatible(
  pageIntent: SearchIntentType,
  queryIntent: SearchIntentType,
): boolean {
  if (pageIntent === queryIntent) return true;
  if (
    (pageIntent === "transactional" || pageIntent === "commercial") &&
    (queryIntent === "transactional" || queryIntent === "commercial")
  ) {
    return true;
  }
  if (pageIntent === "navigational" && queryIntent === "commercial") {
    return true;
  }
  return false;
}
