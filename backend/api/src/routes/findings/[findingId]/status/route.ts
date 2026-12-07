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

const UuidSchema = z.string().uuid();

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ findingId: string }> },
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

    const { findingId } = await context.params;
    if (!UuidSchema.safeParse(findingId).success) {
      return NextResponse.json(
        { error: "شناسه یافته معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const { tenantRepo } = await getServices();
    const meta = extractRequestMeta(request);

    const updated = await tenantRepo.updateFindingStatus(
      session.scope,
      findingId,
      {
        status: String(body?.status ?? "") as "open" | "done" | "ignored",
        statusReason:
          typeof body?.statusReason === "string" ? body.statusReason : undefined,
      },
      meta.ipAddress,
    );

    return NextResponse.json({ finding: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
