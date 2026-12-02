import { NextResponse, type NextRequest } from "next/server";
import { GscError } from "@seo-engine/core";
import { GSC_OAUTH_NONCE_COOKIE } from "@/app/api/sites/[siteId]/gsc/route";
import { extractRequestMeta } from "@/lib/http";
import { getServices } from "@/lib/runtime";

function safeRedirectTarget(baseOrigin: string, rawPath: string): URL {
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return new URL("/dashboard", baseOrigin);
  }
  return new URL(rawPath, baseOrigin);
}

export async function GET(request: NextRequest) {
  const baseOrigin = process.env.APP_URL?.trim() || request.nextUrl.origin;
  const searchParams = request.nextUrl.searchParams;
  const googleErr = searchParams.get("error");
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const expectedNonce =
    request.cookies.get(GSC_OAUTH_NONCE_COOKIE)?.value ?? "";

  if (googleErr) {
    const fallback = safeRedirectTarget(baseOrigin, "/dashboard");
    fallback.searchParams.set("gsc_error", googleErr.slice(0, 64));
    const res = NextResponse.redirect(fallback);
    res.cookies.delete(GSC_OAUTH_NONCE_COOKIE);
    return res;
  }

  if (!code || !state) {
    const fallback = safeRedirectTarget(baseOrigin, "/dashboard");
    fallback.searchParams.set("gsc_error", "missing_oauth_params");
    const res = NextResponse.redirect(fallback);
    res.cookies.delete(GSC_OAUTH_NONCE_COOKIE);
    return res;
  }

  try {
    const { ipAddress } = extractRequestMeta(request);
    const { gscOAuthService } = await getServices();
    const result = await gscOAuthService.completeCallback({
      code,
      stateToken: state,
      expectedNonce,
      ipAddress,
    });

    const destination = safeRedirectTarget(baseOrigin, result.redirectPath);
    destination.searchParams.set("gsc", result.connection.status);

    const res = NextResponse.redirect(destination);
    res.cookies.delete(GSC_OAUTH_NONCE_COOKIE);
    return res;
  } catch (err) {
    const safeReason =
      err instanceof Error ? err.message.slice(0, 240) : "GSC OAuth error";
    console.error("[GSC Callback Error]", safeReason);

    const targetPath =
      err instanceof GscError && err.redirectPath
        ? err.redirectPath
        : "/dashboard";
    const fallback = safeRedirectTarget(baseOrigin, targetPath);
    const codeStr =
      err instanceof GscError ? err.code : "gsc_callback_failed";
    fallback.searchParams.set("gsc_error", codeStr);
    fallback.searchParams.set("gsc_reason", safeReason);
    const res = NextResponse.redirect(fallback);
    res.cookies.delete(GSC_OAUTH_NONCE_COOKIE);
    return res;
  }
}
