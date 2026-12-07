import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getRequestOriginFromHeaders,
  getServerSession,
  readJsonBody,
  verifySameOrigin,
} from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

const UuidSchema = z.string().uuid();

const CreateInviteBodySchema = z.object({
  recipientLabel: z.string().trim().max(120).optional(),
  expiresInHours: z.number().int().min(1).max(336).optional(),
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

    const { siteOnboardingService } = await getServices();
    const invites = await siteOnboardingService.listRecentInvites(
      session.scope,
      siteId,
    );
    return NextResponse.json({ invites });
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
    const parsed = CreateInviteBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "اطلاعات درخواست ساخت لینک دعوت معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const origin =
      process.env.APP_URL?.trim() || (await getRequestOriginFromHeaders(request));
    const cleanOrigin = origin.replace(/\/+$/, "");

    const inviteOptions: {
      recipientLabel?: string;
      expiresInHours?: number;
      ipAddress: string | null;
    } = { ipAddress };
    if (parsed.data.recipientLabel !== undefined) {
      inviteOptions.recipientLabel = parsed.data.recipientLabel;
    }
    if (parsed.data.expiresInHours !== undefined) {
      inviteOptions.expiresInHours = parsed.data.expiresInHours;
    }

    const { siteOnboardingService } = await getServices();
    const created = await siteOnboardingService.createInvite(
      session.scope,
      siteId,
      inviteOptions,
    );

    return NextResponse.json(
      {
        ...created,
        inviteUrl: `${cleanOrigin}/connect/${encodeURIComponent(created.rawToken)}`,
      },
      { status: 201 },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
