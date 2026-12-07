import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { GitHubError } from "@seo-engine/core";
import { GITHUB_OAUTH_NONCE_COOKIE } from "../../../sites/[siteId]/github/route.js";
import { extractRequestMeta } from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

function safeRedirectTarget(baseOrigin: string, rawPath: string): URL {
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return new URL("/dashboard", baseOrigin);
  }
  return new URL(rawPath, baseOrigin);
}

export async function GET(request: NextRequest) {
  const baseOrigin = process.env.APP_URL?.trim() || request.nextUrl.origin;
  const searchParams = request.nextUrl.searchParams;
  const ghError = searchParams.get("error");
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const installationId = searchParams.get("installation_id");
  const expectedNonce =
    request.cookies.get(GITHUB_OAUTH_NONCE_COOKIE)?.value ?? "";

  if (ghError) {
    const fallback = safeRedirectTarget(baseOrigin, "/dashboard");
    fallback.searchParams.set("github_error", ghError.slice(0, 64));
    const res = NextResponse.redirect(fallback);
    res.cookies.delete(GITHUB_OAUTH_NONCE_COOKIE);
    return res;
  }

  if (!code || !state) {
    const fallback = safeRedirectTarget(baseOrigin, "/dashboard");
    fallback.searchParams.set("github_error", "missing_oauth_params");
    const res = NextResponse.redirect(fallback);
    res.cookies.delete(GITHUB_OAUTH_NONCE_COOKIE);
    return res;
  }

  try {
    const { ipAddress } = extractRequestMeta(request);
    const { githubAppService } = await getServices();
    const result = await githubAppService.completeCallback({
      code,
      stateToken: state,
      expectedNonce,
      installationId,
      ipAddress,
    });

    const destination = safeRedirectTarget(baseOrigin, result.redirectPath);
    destination.searchParams.set("github", result.connection.status);

    const res = NextResponse.redirect(destination);
    res.cookies.delete(GITHUB_OAUTH_NONCE_COOKIE);
    return res;
  } catch (err) {
    const safeReason =
      err instanceof Error ? err.message.slice(0, 240) : "GitHub OAuth error";
    console.error("[GitHub Callback Error]", safeReason);

    const targetPath =
      err instanceof GitHubError && err.redirectPath
        ? err.redirectPath
        : "/dashboard";
    const fallback = safeRedirectTarget(baseOrigin, targetPath);
    const codeStr =
      err instanceof GitHubError ? err.code : "github_callback_failed";
    fallback.searchParams.set("github_error", codeStr);
    fallback.searchParams.set("github_reason", safeReason);
    const res = NextResponse.redirect(fallback);
    res.cookies.delete(GITHUB_OAUTH_NONCE_COOKIE);
    return res;
  }
}
