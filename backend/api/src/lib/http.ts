import { NextResponse, type NextRequest } from "./next-compat.js";
import {
  AiGuardError,
  AuthError,
  CompetitorError,
  DemoAnalysisError,
  GitHubError,
  GscError,
  PageSpeedError,
  SafeZipError,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  TenantError,
  WordPressCmsError,
  type AuthenticatedSessionContext,
} from "@seo-engine/core";
import { getServices } from "./runtime.js";

export async function getServerSession(
  request?: NextRequest,
): Promise<AuthenticatedSessionContext | null> {
  const rawToken = await getRawSessionToken(request);
  if (!rawToken) {
    return null;
  }
  const { authService } = await getServices();
  return authService.authenticate(rawToken);
}

export function extractRequestMeta(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  const ipAddress = forwarded
    ? (forwarded.split(",")[0]?.trim() ?? null)
    : request.headers.get("x-real-ip");
  const userAgent = request.headers.get("user-agent");
  return { ipAddress, userAgent };
}

export function getAllowedOrigins(request?: NextRequest): Set<string> {
  const allowedOrigins = new Set<string>();
  if (request) {
    allowedOrigins.add(request.nextUrl.origin);
  }
  for (const envUrl of [
    process.env.FRONTEND_ORIGIN,
    process.env.NEXT_PUBLIC_FRONTEND_URL,
    process.env.APP_URL,
  ]) {
    const trimmed = envUrl?.trim();
    if (trimmed) {
      try {
        allowedOrigins.add(new URL(trimmed).origin);
      } catch {
        // ignore malformed URL
      }
    }
  }
  if (process.env.CORS_ALLOWED_ORIGINS?.trim()) {
    for (const part of process.env.CORS_ALLOWED_ORIGINS.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      try {
        allowedOrigins.add(new URL(trimmed).origin);
      } catch {
        // ignore malformed origin
      }
    }
  }
  for (const hostVar of [
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ]) {
    const cleanHost = hostVar?.trim();
    if (cleanHost) {
      allowedOrigins.add(`https://${cleanHost}`);
    }
  }
  if (process.env.NODE_ENV !== "production") {
    allowedOrigins.add("http://localhost:3000");
    allowedOrigins.add("http://127.0.0.1:3000");
  }
  return allowedOrigins;
}

export function verifySameOrigin(request: NextRequest): boolean {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return true;
  }

  const origin = request.headers.get("origin");
  if (!origin) {
    const secFetchSite = request.headers.get("sec-fetch-site");
    if (
      secFetchSite &&
      secFetchSite !== "same-origin" &&
      secFetchSite !== "same-site" &&
      secFetchSite !== "none"
    ) {
      return false;
    }
    return true;
  }

  const allowedOrigins = getAllowedOrigins(request);
  try {
    return allowedOrigins.has(new URL(origin).origin);
  } catch {
    return false;
  }
}

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AuthError("فرمت JSON بدنه درخواست معتبر نیست.", "VALIDATION_ERROR", 400);
  }
}

/**
 * Determines whether cookies should carry the `Secure` attribute based on
 * the incoming request protocol or reverse-proxy headers.
 */
export function shouldUseSecureCookies(request?: NextRequest): boolean {
  if (!request) {
    return process.env.NODE_ENV === "production";
  }
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto) {
    return forwardedProto === "https";
  }
  return request.nextUrl.protocol === "https:";
}

function resolveCookieSameSite(secure: boolean): "lax" | "none" {
  if (process.env.SESSION_COOKIE_SAMESITE?.trim().toLowerCase() === "none" && secure) {
    return "none";
  }
  if (
    secure &&
    process.env.FRONTEND_ORIGIN?.trim() &&
    process.env.CROSS_ORIGIN_API === "true"
  ) {
    return "none";
  }
  return "lax";
}

export function attachSessionCookie(
  response: NextResponse,
  rawToken: string,
  request?: NextRequest,
): void {
  const secure = shouldUseSecureCookies(request);
  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: resolveCookieSameSite(secure),
    secure,
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(
  response: NextResponse,
  request?: NextRequest,
): void {
  const secure = shouldUseSecureCookies(request);
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: resolveCookieSameSite(secure),
    secure,
    path: "/",
    maxAge: 0,
  });
}

export function errorResponse(err: unknown): NextResponse {
  if (
    err instanceof AuthError ||
    err instanceof TenantError ||
    err instanceof GscError ||
    err instanceof GitHubError ||
    err instanceof PageSpeedError ||
    err instanceof WordPressCmsError ||
    err instanceof CompetitorError ||
    err instanceof DemoAnalysisError
  ) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.statusCode },
    );
  }
  if (err instanceof AiGuardError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        guardWarnings: err.guardWarnings,
      },
      { status: err.statusCode },
    );
  }
  if (err instanceof SafeZipError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.code === "ARCHIVE_TOO_LARGE" ? 413 : 400 },
    );
  }
  console.error("Unhandled API error:", err instanceof Error ? err.message : err);
  return NextResponse.json(
    { error: "خطای داخلی سرور رخ داد.", code: "INTERNAL_ERROR" },
    { status: 500 },
  );
}

export async function getRawSessionToken(
  request?: NextRequest,
): Promise<string | null> {
  if (!request) return null;
  return request.cookies.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export async function getRequestOriginFromHeaders(
  request?: NextRequest,
): Promise<string> {
  if (request) {
    const host = request.headers.get("host") ?? request.nextUrl.host;
    const proto =
      request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
      request.nextUrl.protocol.replace(/:$/, "");
    return `${proto}://${host}`;
  }
  return process.env.FRONTEND_ORIGIN?.trim() ?? "http://localhost:3000";
}
