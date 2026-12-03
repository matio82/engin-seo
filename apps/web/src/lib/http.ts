import { cookies, headers } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import {
  AiGuardError,
  AuthError,
  CompetitorError,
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
import { getServices } from "./runtime";

export async function getServerSession(): Promise<AuthenticatedSessionContext | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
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

export function verifySameOrigin(request: NextRequest): boolean {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return true;
  }

  const origin = request.headers.get("origin");
  if (!origin) {
    // Allow non-browser API clients without Origin header only if no browser-spoofed Sec-Fetch-Site mismatch exists
    const secFetchSite = request.headers.get("sec-fetch-site");
    if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
      return false;
    }
    return true;
  }

  const allowedOrigins = new Set<string>([request.nextUrl.origin]);
  if (process.env.APP_URL?.trim()) {
    try {
      allowedOrigins.add(new URL(process.env.APP_URL.trim()).origin);
    } catch {
      // ignore malformed APP_URL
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

export function attachSessionCookie(
  response: NextResponse,
  rawToken: string,
  request?: NextRequest,
): void {
  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(request),
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(
  response: NextResponse,
  request?: NextRequest,
): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(request),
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
    err instanceof CompetitorError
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

export async function getRawSessionToken(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export async function getRequestOriginFromHeaders(): Promise<string> {
  const hdrs = await headers();
  const host = hdrs.get("host") ?? "localhost:3000";
  const proto = hdrs.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}
