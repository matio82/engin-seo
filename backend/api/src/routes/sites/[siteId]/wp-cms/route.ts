import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  readJsonBody,
  verifySameOrigin,
} from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

export const dynamic = "force-dynamic";

const UuidSchema = z.string().uuid();

const ConnectWpCmsSchema = z.object({
  wpSiteUrl: z.string().trim().max(2048).optional(),
  username: z.string().trim().max(120).optional(),
  appPassword: z.string().trim().max(256).optional(),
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

    const { wpCmsService } = await getServices();
    const overview = await wpCmsService.getSiteOverview(session.scope, siteId);
    return NextResponse.json(overview);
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

    const rawBody = await readJsonBody(request);
    const parsed = ConnectWpCmsSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "نام کاربری و Application Password معتبر وردپرس را وارد کنید.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { wpCmsService } = await getServices();
    const connection = await wpCmsService.connect(session.scope, siteId, {
      wpSiteUrl: parsed.data.wpSiteUrl,
      username: parsed.data.username,
      appPassword: parsed.data.appPassword,
      ipAddress,
    });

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
    const { wpCmsService } = await getServices();
    await wpCmsService.disconnect(session.scope, siteId, ipAddress);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
