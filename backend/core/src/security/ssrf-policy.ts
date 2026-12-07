import net from "node:net";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
  "169.254.169.254",
]);

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map((segment) => Number.parseInt(segment, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return -1;
  }
  return (
    ((parts[0]! << 24) >>> 0) +
    ((parts[1]! << 16) >>> 0) +
    ((parts[2]! << 8) >>> 0) +
    (parts[3]! >>> 0)
  );
}

function isBlockedIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n < 0) return true;

  const first = (n >>> 24) & 0xff;
  const second = (n >>> 16) & 0xff;

  if (first === 0) return true; // 0.0.0.0/8 ("this network")
  if (first === 10) return true; // 10.0.0.0/8 RFC1918
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 CGNAT
  if (first === 127) return true; // 127.0.0.0/8 loopback
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12 RFC1918
  if (first === 192 && second === 0 && ((n >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (first === 192 && second === 0 && ((n >>> 8) & 0xff) === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (first === 192 && second === 168) return true; // 192.168.0.0/16 RFC1918
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15 benchmark
  if (first === 198 && second === 51 && ((n >>> 8) & 0xff) === 100) return true; // 198.51.100.0/24
  if (first === 203 && second === 0 && ((n >>> 8) & 0xff) === 113) return true; // 203.0.113.0/24
  if (first >= 224) return true; // Multicast & reserved (224.0.0.0/4+)

  return false;
}

function extractMappedIpv4FromIpv6(normalized: string): string | null {
  if (!normalized.startsWith("::ffff:")) {
    return null;
  }
  const rest = normalized.slice("::ffff:".length);
  if (net.isIPv4(rest)) {
    return rest;
  }
  const hexGroups = rest.split(":");
  if (hexGroups.length === 2) {
    const high = Number.parseInt(hexGroups[0]!, 16);
    const low = Number.parseInt(hexGroups[1]!, 16);
    if (!Number.isNaN(high) && !Number.isNaN(low)) {
      return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
    }
  }
  return null;
}

function isBlockedIpv6(ip: string): boolean {
  const withoutZone = ip.split("%")[0]!.toLowerCase();
  if (withoutZone === "::" || withoutZone === "::1" || withoutZone === "0:0:0:0:0:0:0:1") {
    return true;
  }

  const mappedIpv4 = extractMappedIpv4FromIpv6(withoutZone);
  if (mappedIpv4) {
    return isBlockedIpv4(mappedIpv4);
  }

  // Expand compressed :: safely to check leading hextet
  const firstHextet = withoutZone.split(":")[0] ?? "";
  const firstVal = Number.parseInt(firstHextet || "0", 16);
  if (Number.isNaN(firstVal)) return true;

  if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 Unique Local Address
  if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-local
  if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 Multicast

  return false;
}

/**
 * Checks whether an IP address belongs to loopback, private, link-local,
 * cloud metadata, or non-routable ranges that must never be fetched by the crawler.
 */
export function isBlockedIpAddress(rawIp: string): boolean {
  const trimmed = rawIp.trim().replace(/^\[|\]$/g, "");
  const ipVersion = net.isIP(trimmed);
  if (ipVersion === 4) {
    return isBlockedIpv4(trimmed);
  }
  if (ipVersion === 6) {
    return isBlockedIpv6(trimmed);
  }
  return true;
}

export class SsrfPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfPolicyError";
  }
}

/**
 * Validates that a URL targets a public HTTP(S) host without embedded credentials
 * or literal private/internal hostnames. DNS-level IP validation is also enforced per-hop on fetch.
 */
export function assertPublicHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfPolicyError("آدرس URL معتبر نیست.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrfPolicyError("فقط پروتکل‌های HTTP و HTTPS مجاز هستند.");
  }

  if (parsed.username || parsed.password) {
    throw new SsrfPolicyError("وجود نام کاربری یا رمز در URL مجاز نیست.");
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname) {
    throw new SsrfPolicyError("نام دامنه در URL مشخص نیست.");
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".arpa")
  ) {
    throw new SsrfPolicyError("دسترسی به دامنه‌های داخلی یا محلی مسدود است.");
  }

  const bareHost = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(bareHost) !== 0 && isBlockedIpAddress(bareHost)) {
    throw new SsrfPolicyError("دسترسی به IP خصوصی، لوکال یا metadata مجاز نیست.");
  }

  return parsed;
}
