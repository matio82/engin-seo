import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  readJsonBody,
  shouldUseSecureCookies,
  verifySameOrigin,
} from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

export const GITHUB_OAUTH_NONCE_COOKIE = "seo_github_oauth_nonce";

const UuidSchema = z.string().uuid();

const StartGitHubBodySchema = z
  .union([
    z.object({
      mode: z.literal("direct"),
      repoUrl: z.string().trim().min(3).max(300),
      branch: z.string().trim().min(1).max(120).optional(),
      accessToken: z.string().trim().max(256).optional(),
    }),
    z.object({
      mode: z.enum(["install", "oauth"]).optional(),
    }),
  ])
  .optional();

const PatchGitHubBodySchema = z.union([
  z.object({
    action: z.literal("refresh"),
  }),
  z.object({
    repoFullName: z.string().trim().min(3).max(200),
    branch: z.string().trim().min(1).max(120).optional(),
  }),
]);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ siteId: string }> },
) {
  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { siteId } = await context.params;
    if (!UuidSchema.safeParse(siteId).success) {
      return NextResponse.json(
        { error: "شناسه سایت معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { githubAppService } = await getServices();
    const overview = await githubAppService.getSiteOverview(
      session.scope,
      siteId,
    );
    return NextResponse.json({ overview });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ siteId: string }> },
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "درخواست از مبدأ غیرمجاز رد شد.", code: "CSRF_FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { siteId } = await context.params;
    if (!UuidSchema.safeParse(siteId).success) {
      return NextResponse.json(
        { error: "شناسه سایت معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    let rawBody: unknown = undefined;
    const contentLength = request.headers.get("content-length");
    if (contentLength && Number.parseInt(contentLength, 10) > 0) {
      rawBody = await readJsonBody(request);
    }
    const parsed = StartGitHubBodySchema.safeParse(rawBody);
    const { ipAddress } = extractRequestMeta(request);
    const { githubAppService } = await getServices();

    if (parsed.success && parsed.data && parsed.data.mode === "direct") {
      const connection = await githubAppService.connectDirectRepository(
        session.scope,
        siteId,
        {
          repoUrl: parsed.data.repoUrl,
          branch: parsed.data.branch,
          accessToken: parsed.data.accessToken,
          ipAddress,
        },
      );
      return NextResponse.json({ connection });
    }

    const mode =
      parsed.success && parsed.data && "mode" in parsed.data && parsed.data.mode !== "direct"
        ? (parsed.data.mode ?? "install")
        : "install";

    const { authUrl, nonce } = await githubAppService.createAuthorizationUrl(
      session.scope,
      siteId,
      {
        mode,
        redirectPath: `/dashboard/sites/${siteId}`,
        ipAddress,
      },
    );

    const response = NextResponse.json({ authUrl });
    response.cookies.set(GITHUB_OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: shouldUseSecureCookies(request),
      path: "/api/integrations/github/callback",
      maxAge: 900,
    });
    return response;
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ siteId: string }> },
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "درخواست از مبدأ غیرمجاز رد شد.", code: "CSRF_FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { siteId } = await context.params;
    if (!UuidSchema.safeParse(siteId).success) {
      return NextResponse.json(
        { error: "شناسه سایت معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const parsed = PatchGitHubBodySchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "اطلاعات مخزن GitHub معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { githubAppService } = await getServices();
    const connection =
      "action" in parsed.data && parsed.data.action === "refresh"
        ? await githubAppService.refreshRepositories(session.scope, siteId)
        : await githubAppService.selectRepository(
            session.scope,
            siteId,
            (parsed.data as { repoFullName: string }).repoFullName,
            (parsed.data as { branch?: string }).branch,
          );

    return NextResponse.json({ connection });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ siteId: string }> },
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "درخواست از مبدأ غیرمجاز رد شد.", code: "CSRF_FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { siteId } = await context.params;
    if (!UuidSchema.safeParse(siteId).success) {
      return NextResponse.json(
        { error: "شناسه سایت معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { githubAppService } = await getServices();
    await githubAppService.disconnect(session.scope, siteId, ipAddress);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
