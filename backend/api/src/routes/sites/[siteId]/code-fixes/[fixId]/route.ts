import { NextResponse, type NextRequest } from "../../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  readJsonBody,
  verifySameOrigin,
} from "../../../../../lib/http.js";
import { getServices } from "../../../../../lib/runtime.js";

export const dynamic = "force-dynamic";

const UuidSchema = z.string().uuid();

const ReviewFixSchema = z.object({
  action: z.enum(["approve", "reject"]),
  reason: z.string().trim().max(500).optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ siteId: string; fixId: string }> },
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

    const { siteId, fixId } = await context.params;
    if (
      !UuidSchema.safeParse(siteId).success ||
      !UuidSchema.safeParse(fixId).success
    ) {
      return NextResponse.json(
        { error: "شناسه سایت یا پیشنهاد اصلاح معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const rawBody = await readJsonBody(request);
    const parsed = ReviewFixSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "درخواست بررسی اصلاح کد معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { codeFixService } = await getServices();
    const proposal = await codeFixService.reviewFixProposal(
      session.scope,
      siteId,
      fixId,
      {
        action: parsed.data.action,
        reason: parsed.data.reason,
        ipAddress,
      },
    );

    return NextResponse.json({ proposal });
  } catch (err) {
    return errorResponse(err);
  }
}
