import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { LookupAddress } from "node:dns";
import type { RedirectHop } from "../db/schema.js";
import {
  assertPublicHttpUrl,
  isBlockedIpAddress,
  SsrfPolicyError,
} from "./ssrf-policy.js";

export type DnsResolverFn = (hostname: string) => Promise<LookupAddress[]>;
export type IpBlockedFn = (ip: string) => boolean;

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  maxRetries?: number;
  method?: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string | Buffer | undefined;
  userAgent?: string;
  accept?: string;
  dnsLookup?: DnsResolverFn;
  isBlockedIp?: IpBlockedFn;
  validateInitialUrl?: (rawUrl: string) => URL;
}

export interface SafeFetchResponse {
  requestedUrl: string;
  finalUrl: string;
  statusCode: number;
  headers: Record<string, string>;
  body: Buffer;
  responseTimeMs: number;
  redirectChain: RedirectHop[];
  redirectLoopDetected: boolean;
}

const DEFAULT_USER_AGENT = "SEOEngineBot/1.0 (+https://seo-engine.local/bot)";
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

async function defaultDnsLookup(hostname: string): Promise<LookupAddress[]> {
  const bare = hostname.replace(/^\[|\]$/g, "");
  const ipVersion = net.isIP(bare);
  if (ipVersion === 4 || ipVersion === 6) {
    return [{ address: bare, family: ipVersion }];
  }
  return dns.lookup(bare, { all: true });
}

function normalizeResponseHeaders(
  rawHeaders: http.IncomingHttpHeaders,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue;
    result[key.toLowerCase()] = Array.isArray(value)
      ? value.join(", ")
      : value;
  }
  return result;
}

function performPinnedRequest(
  targetUrl: URL,
  pinnedAddress: LookupAddress,
  options: {
    timeoutMs: number;
    maxBytes: number;
    method: string;
    headers: Record<string, string>;
    body?: string | Buffer | undefined;
    userAgent: string;
    accept: string;
    isBlockedIp: IpBlockedFn;
  },
): Promise<{
  statusCode: number;
  headers: Record<string, string>;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const isHttps = targetUrl.protocol === "https:";
    const transport = isHttps ? https : http;
    const port = targetUrl.port
      ? Number.parseInt(targetUrl.port, 10)
      : isHttps
        ? 443
        : 80;

    let settled = false;
    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = transport.request(
      {
        agent: false,
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname.replace(/^\[|\]$/g, ""),
        port,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: options.method,
        servername: isHttps
          ? targetUrl.hostname.replace(/^\[|\]$/g, "")
          : undefined,
        lookup: (_hostname, lookupOpts, cb) => {
          if (
            lookupOpts &&
            typeof lookupOpts === "object" &&
            "all" in lookupOpts &&
            lookupOpts.all
          ) {
            cb(null, [pinnedAddress] as never);
            return;
          }
          cb(null, pinnedAddress.address, pinnedAddress.family);
        },
        headers: {
          "User-Agent": options.userAgent,
          Accept: options.accept,
          "Accept-Encoding": "identity",
          ...options.headers,
          ...(options.body !== undefined
            ? {
                "Content-Length": String(
                  Buffer.isBuffer(options.body)
                    ? options.body.length
                    : Buffer.byteLength(options.body, "utf8"),
                ),
              }
            : {}),
        },
        timeout: options.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on("data", (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > options.maxBytes) {
            req.destroy();
            res.destroy();
            finishError(
              new Error(
                `حجم پاسخ بیش از حد مجاز (${options.maxBytes} بایت) است.`,
              ),
            );
            return;
          }
          chunks.push(chunk);
        });

        res.on("end", () => {
          if (settled) return;
          settled = true;
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: normalizeResponseHeaders(res.headers),
            body: Buffer.concat(chunks),
          });
        });

        res.on("error", (err) => finishError(err));
      },
    );

    req.on("socket", (socket) => {
      const verifySocketIp = () => {
        if (
          socket.remoteAddress &&
          options.isBlockedIp(socket.remoteAddress)
        ) {
          req.destroy();
          finishError(
            new SsrfPolicyError(
              "اتصال سوکت به آی‌پی مسدودشده توسط سیاست SSRF متوقف شد.",
            ),
          );
        }
      };

      if (!socket.connecting && socket.remoteAddress) {
        verifySocketIp();
      } else {
        socket.once("connect", verifySocketIp);
        req.once("close", () => socket.off("connect", verifySocketIp));
      }
    });

    req.on("timeout", () => {
      req.destroy();
      finishError(new Error(`مهلت درخواست پس از ${options.timeoutMs}ms تمام شد.`));
    });

    req.on("error", (err) => finishError(err));
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveAndPinPublicIp(
  url: URL,
  dnsLookup: DnsResolverFn,
  isBlockedIp: IpBlockedFn,
): Promise<LookupAddress> {
  const bareHost = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await dnsLookup(bareHost);
  if (addresses.length === 0) {
    throw new Error(`DNS رکوردی برای دامنه ${bareHost} برنگرداند.`);
  }

  for (const entry of addresses) {
    if (isBlockedIp(entry.address)) {
      throw new SsrfPolicyError(
        `آی‌پی مقصد (${entry.address}) در محدوده خصوصی، لوکال یا metadata قرار دارد.`,
      );
    }
  }

  return addresses[0]!;
}

/**
 * Fetches an HTTP(S) resource with per-hop SSRF validation, DNS IP pinning
 * (preventing DNS rebinding), redirect loop detection, and response byte caps.
 */
export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResponse> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 10;
  const maxRetries = options.maxRetries ?? 1;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const accept =
    options.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  const isBlockedIp = options.isBlockedIp ?? isBlockedIpAddress;
  const validateUrl = options.validateInitialUrl ?? assertPublicHttpUrl;
  const requestMethod = options.method ?? "GET";
  const initialHeaders = options.headers ?? {};

  const startedAt = Date.now();
  const redirectChain: RedirectHop[] = [];
  const seenHops = new Set<string>();

  let currentUrl = validateUrl(rawUrl);
  const initialOrigin = currentUrl.origin;
  let redirectLoopDetected = false;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const hopKey = currentUrl.toString();
    if (seenHops.has(hopKey)) {
      redirectLoopDetected = true;
      break;
    }
    seenHops.add(hopKey);

    const pinned = await resolveAndPinPublicIp(
      currentUrl,
      dnsLookup,
      isBlockedIp,
    );

    const safeHopHeaders: Record<string, string> = {};
    const sameOriginAsInitial = currentUrl.origin === initialOrigin;
    for (const [k, v] of Object.entries(initialHeaders)) {
      const lowerKey = k.toLowerCase();
      if (!sameOriginAsInitial && (lowerKey === "authorization" || lowerKey === "cookie")) {
        continue;
      }
      safeHopHeaders[k] = v;
    }

    let response:
      | { statusCode: number; headers: Record<string, string>; body: Buffer }
      | undefined;
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        response = await performPinnedRequest(currentUrl, pinned, {
          timeoutMs,
          maxBytes,
          method: hop === 0 ? requestMethod : "GET",
          headers: safeHopHeaders,
          body: hop === 0 ? options.body : undefined,
          userAgent,
          accept,
          isBlockedIp,
        });
        if (
          (response.statusCode === 429 || response.statusCode === 503) &&
          attempt < maxRetries
        ) {
          await sleep(250 * (attempt + 1));
          continue;
        }
        break;
      } catch (err) {
        if (err instanceof SsrfPolicyError) {
          throw err;
        }
        lastError = err;
        if (attempt < maxRetries) {
          await sleep(200 * (attempt + 1));
        }
      }
    }

    if (!response) {
      throw lastError instanceof Error
        ? lastError
        : new Error("درخواست HTTP ناموفق بود.");
    }

    if (
      REDIRECT_STATUS_CODES.has(response.statusCode) &&
      response.headers.location
    ) {
      let nextUrlStr: string;
      try {
        nextUrlStr = new URL(
          response.headers.location,
          currentUrl,
        ).toString();
      } catch {
        return {
          requestedUrl: rawUrl,
          finalUrl: currentUrl.toString(),
          statusCode: response.statusCode,
          headers: response.headers,
          body: response.body,
          responseTimeMs: Date.now() - startedAt,
          redirectChain,
          redirectLoopDetected: false,
        };
      }

      redirectChain.push({
        url: currentUrl.toString(),
        statusCode: response.statusCode,
        location: nextUrlStr,
      });

      if (seenHops.has(nextUrlStr)) {
        redirectLoopDetected = true;
        return {
          requestedUrl: rawUrl,
          finalUrl: nextUrlStr,
          statusCode: response.statusCode,
          headers: response.headers,
          body: response.body,
          responseTimeMs: Date.now() - startedAt,
          redirectChain,
          redirectLoopDetected: true,
        };
      }

      if (hop === maxRedirects) {
        return {
          requestedUrl: rawUrl,
          finalUrl: nextUrlStr,
          statusCode: response.statusCode,
          headers: response.headers,
          body: response.body,
          responseTimeMs: Date.now() - startedAt,
          redirectChain,
          redirectLoopDetected: false,
        };
      }

      // Re-validate the redirect target through full SSRF URL policy before next hop
      currentUrl = validateUrl(nextUrlStr);
      continue;
    }

    return {
      requestedUrl: rawUrl,
      finalUrl: currentUrl.toString(),
      statusCode: response.statusCode,
      headers: response.headers,
      body: response.body,
      responseTimeMs: Date.now() - startedAt,
      redirectChain,
      redirectLoopDetected,
    };
  }

  return {
    requestedUrl: rawUrl,
    finalUrl: currentUrl.toString(),
    statusCode: 310,
    headers: {},
    body: Buffer.alloc(0),
    responseTimeMs: Date.now() - startedAt,
    redirectChain,
    redirectLoopDetected,
  };
}
