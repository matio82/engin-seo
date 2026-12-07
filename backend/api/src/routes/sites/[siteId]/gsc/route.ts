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

export const GSC_OAUTH_NONCE_COOKIE = "seo_gsc_oauth_nonce";

const UuidSchema = z.string().uuid();

const SelectPropertySchema = z.object({
  propertyUrl: z.string().trim().min(4).max(400),
});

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

    const { gscSyncService } = await getServices();
    const overview = await gscSyncService.getSiteGscOverview(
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

    const { ipAddress } = extractRequestMeta(request);
    const { gscOAuthService } = await getServices();
    const { authUrl, nonce } = await gscOAuthService.createAuthorizationUrl(
      session.scope,
      siteId,
      {
        redirectPath: `/dashboard/sites/${siteId}`,
        ipAddress,
      },
    );

    const response = NextResponse.json({ authUrl });
    response.cookies.set(GSC_OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: shouldUseSecureCookies(request),
      path: "/api/integrations/gsc/callback",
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

    const body = SelectPropertySchema.safeParse(await readJsonBody(request));
    if (!body.success) {
      return NextResponse.json(
        { error: "نشانی Property سرچ کنسول معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { gscOAuthService } = await getServices();
    const connection = await gscOAuthService.selectProperty(
      session.scope,
      siteId,
      body.data.propertyUrl,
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
    const { gscOAuthService } = await getServices();
    await gscOAuthService.disconnect(session.scope, siteId, ipAddress);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
