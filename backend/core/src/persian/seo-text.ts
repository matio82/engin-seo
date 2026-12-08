import { normalizePersianText } from "./normalize.js";

export const PERSIAN_SERP_TITLE_MAX_PX = 600;
export const PERSIAN_SERP_DESCRIPTION_MAX_PX = 920;

export const PERSIAN_STOPWORDS = new Set<string>([
  "از",
  "به",
  "در",
  "با",
  "برای",
  "که",
  "این",
  "آن",
  "یک",
  "را",
  "تا",
  "یا",
  "و",
  "اما",
  "ولی",
  "اگر",
  "هم",
  "بر",
  "روی",
  "زیر",
  "پیش",
  "پس",
  "بین",
  "همه",
  "هر",
  "هیچ",
  "چند",
  "بسیار",
  "خیلی",
  "فقط",
  "نیز",
  "همچنین",
  "است",
  "هست",
  "هستند",
  "بود",
  "شد",
  "شود",
  "می",
  "های",
  "ها",
  "ترین",
  "تر",
  "شما",
  "ما",
  "من",
  "او",
  "آنها",
  "خود",
  "درباره",
  "بدون",
  "توسط",
  "جهت",
  "مورد",
  "طریق",
  "صورت",
  "هنگام",
  "مانند",
  "مثل",
  "حتی",
  "شاید",
  "البته",
  "زیرا",
  "چون",
  "بنابراین",
  "دارد",
  "دارند",
  "می‌شود",
  "می‌توان",
  "توان",
  "باید",
  "نباید",
  "کند",
  "کنند",
  "کرد",
  "شده",
  "های",
  "ای",
  "اند",
  "ام",
  "ات",
  "اش",
  "the",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "are",
  "was",
  "you",
  "your",
]);

const JALALI_MONTH_REGEX =
  /(فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند)/;

/**
 * Estimates rendered pixel width on Google SERP for mixed Persian/Latin text.
 * Title renders around 20px (limit ~600px); meta description around 14px (limit ~920px).
 */
export function estimateSerpPixelWidth(
  text: string,
  fontSizePx: 14 | 20 = 20,
): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;

  let width = 0;
  for (const ch of cleaned) {
    const code = ch.charCodeAt(0);
    // Zero-width joiners and Arabic/Persian diacritics
    if (
      code === 0x200c ||
      code === 0x200d ||
      (code >= 0x064b && code <= 0x065f) ||
      code === 0x0670
    ) {
      continue;
    }
    if (/\s/.test(ch)) {
      width += fontSizePx * 0.26;
    } else if ("ilIjtf1.,:;|!/'\"`".includes(ch)) {
      width += fontSizePx * 0.34;
    } else if ("MWGOQDHmw@#%&".includes(ch)) {
      width += fontSizePx * 0.76;
    } else if ("اآأإدذرزژول".includes(ch)) {
      width += fontSizePx * 0.36;
    } else if ("شسصضطظمعغقفچجحخگک".includes(ch)) {
      width += fontSizePx * 0.56;
    } else if (code >= 0x0600 && code <= 0x06ff) {
      width += fontSizePx * 0.45;
    } else if (/[0-9۰-۹٠-٩]/.test(ch)) {
      width += fontSizePx * 0.52;
    } else if (/[A-Z]/.test(ch)) {
      width += fontSizePx * 0.64;
    } else {
      width += fontSizePx * 0.5;
    }
  }
  return Math.round(width);
}

/**
 * Detects Jalali (Solar Hijri) dates in JSON-LD `datePublished` / `dateModified`,
 * where Google requires ISO 8601 Gregorian dates (e.g. `2026-12-08`).
 */
export function detectJalaliDateInSchema(rawDate: unknown): boolean {
  if (typeof rawDate !== "string") return false;
  const normalized = normalizePersianText(rawDate).trim();
  if (!normalized) return false;
  if (JALALI_MONTH_REGEX.test(normalized)) return true;
  return /^(?:13|14)\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])/.test(
    normalized,
  );
}

/**
 * Extracts top meaningful Persian/Latin terms from text after stopword filtering.
 */
export function extractTopKeywords(text: string, limit = 8): string[] {
  const normalized = normalizePersianText(text);
  if (!normalized) return [];

  const freq = new Map<string, number>();
  for (const rawTok of normalized.split(/\s+/)) {
    const tok = rawTok.replace(/^[.,،؛:!?()[\]{}"'«»\-_/]+|[.,،؛:!?()[\]{}"'«»\-_/]+$/g, "");
    if (!tok || tok.length < 2) continue;
    if (/^\d+$/.test(tok)) continue;
    if (PERSIAN_STOPWORDS.has(tok.toLowerCase())) continue;
    freq.set(tok, (freq.get(tok) ?? 0) + 1);
  }

  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([word]) => word);
}
