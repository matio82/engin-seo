import { XMLParser } from "fast-xml-parser";
import { normalizeUrlForComparison } from "../persian/normalize.js";

export interface SitemapParseResult {
  kind: "urlset" | "sitemapindex" | "invalid";
  urls: string[];
  childSitemaps: string[];
  errors: string[];
}

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  processEntities: false,
  trimValues: true,
  isArray: (tagName) => tagName === "url" || tagName === "sitemap",
});

function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

export function parseSitemapXml(
  xmlText: string,
  expectedOrigin: string,
  maxEntries = 5000,
): SitemapParseResult {
  const cleaned = xmlText.replace(/^\uFEFF/, "").trim();
  if (!cleaned || !cleaned.includes("<")) {
    return {
      kind: "invalid",
      urls: [],
      childSitemaps: [],
      errors: ["محتوای sitemap ساختار XML معتبر ندارد."],
    };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(cleaned) as Record<string, unknown>;
  } catch (err) {
    return {
      kind: "invalid",
      urls: [],
      childSitemaps: [],
      errors: [
        `خطا در تجزیه XML سایت‌مپ: ${err instanceof Error ? err.message : "نامشخص"}`,
      ],
    };
  }

  const errors: string[] = [];

  if (parsed && typeof parsed.sitemapindex === "object" && parsed.sitemapindex) {
    const idxObj = parsed.sitemapindex as { sitemap?: Array<{ loc?: unknown }> };
    const entries = toArray(idxObj.sitemap);
    const childSitemaps: string[] = [];

    for (const entry of entries.slice(0, 50)) {
      if (typeof entry?.loc !== "string") continue;
      try {
        const u = new URL(entry.loc.trim());
        if (u.origin === expectedOrigin) {
          childSitemaps.push(u.toString());
        } else {
          errors.push(`آدرس sitemap زیرمجموعه خارج از دامنه است: ${entry.loc}`);
        }
      } catch {
        errors.push(`آدرس نامعتبر در sitemapindex: ${String(entry.loc)}`);
      }
    }

    return {
      kind: "sitemapindex",
      urls: [],
      childSitemaps,
      errors,
    };
  }

  if (parsed && typeof parsed.urlset === "object" && parsed.urlset) {
    const urlsetObj = parsed.urlset as { url?: Array<{ loc?: unknown }> };
    const entries = toArray(urlsetObj.url);
    const urls: string[] = [];
    const seen = new Set<string>();

    for (const entry of entries) {
      if (urls.length >= maxEntries) break;
      if (typeof entry?.loc !== "string") continue;

      const rawLoc = entry.loc.trim();
      try {
        const u = new URL(rawLoc);
        if (u.origin !== expectedOrigin) {
          errors.push(`آدرس خارج از دامنه در sitemap: ${rawLoc}`);
          continue;
        }
        const normalized = normalizeUrlForComparison(u.toString());
        if (!seen.has(normalized)) {
          seen.add(normalized);
          urls.push(u.toString());
        }
      } catch {
        errors.push(`آدرس نامعتبر در sitemap: ${rawLoc}`);
      }
    }

    return {
      kind: "urlset",
      urls,
      childSitemaps: [],
      errors,
    };
  }

  return {
    kind: "invalid",
    urls: [],
    childSitemaps: [],
    errors: ["ریشه XML باید urlset یا sitemapindex باشد."],
  };
}
