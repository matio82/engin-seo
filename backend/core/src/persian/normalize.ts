const DIGIT_MAP: Record<string, string> = {
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
};

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u0640]/g;

/**
 * Normalizes Persian/Arabic characters, digits, and ZWNJ spacing prior to text comparison
 * and duplicate-content detection.
 */
export function normalizePersianText(input: string): string {
  return input
    .normalize("NFC")
    .replace(/[\u064A\u06CC\u0649]/g, "ی") // Arabic Yeh / Alef Maksura -> Persian Yeh
    .replace(/\u0643/g, "ک") // Arabic Kaf -> Persian Kaf
    .replace(/[۰-۹٠-٩]/g, (ch) => DIGIT_MAP[ch] ?? ch)
    .replace(ARABIC_DIACRITICS, "")
    .replace(/\s*\u200C+\s*/g, "\u200C")
    .replace(/(^|\s)\u200C+|\u200C+(\s|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Safely decodes percent-encoded UTF-8 paths (such as Persian slugs) for consistent comparison
 * while normalizing scheme/host case and dropping hash fragments.
 */
export function normalizeUrlForComparison(rawUrl: string): string {
  const url = new URL(rawUrl);
  url.hash = "";
  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();

  if (
    (url.protocol === "http:" && url.port === "80") ||
    (url.protocol === "https:" && url.port === "443")
  ) {
    url.port = "";
  }

  let decodedPath = url.pathname;
  try {
    decodedPath = decodeURIComponent(url.pathname);
  } catch {
    // Keep original pathname if malformed percent-encoding exists
  }

  // Collapse multiple slashes and normalize trailing slash (preserve root "/")
  decodedPath = decodedPath.replace(/\/{2,}/g, "/");
  if (decodedPath.length > 1 && decodedPath.endsWith("/")) {
    decodedPath = decodedPath.slice(0, -1);
  }

  // Re-encode deterministically while keeping normalized Persian text consistent
  const normalizedSegments = decodedPath
    .split("/")
    .map((segment) => encodeURIComponent(normalizePersianText(segment)));

  url.pathname = normalizedSegments.join("/") || "/";

  // Sort query parameters deterministically for comparison
  const entries = Array.from(url.searchParams.entries()).sort(([aK, aV], [bK, bV]) =>
    aK === bK ? aV.localeCompare(bV) : aK.localeCompare(bK),
  );
  url.search = "";
  for (const [k, v] of entries) {
    url.searchParams.append(k, v);
  }

  return url.toString();
}

/**
 * Safely decodes percent-encoded UTF-8 sequences (such as Persian URL slugs) for
 * human-readable display while preserving URL structure and handling malformed escapes.
 */
export function formatDisplayUrl(rawUrl: string): string {
  if (!rawUrl || !rawUrl.includes("%")) {
    return rawUrl;
  }
  try {
    return decodeURI(rawUrl);
  } catch {
    return rawUrl.replace(/(?:%[0-9A-Fa-f]{2})+/g, (seq) => {
      try {
        return decodeURIComponent(seq);
      } catch {
        return seq;
      }
    });
  }
}
