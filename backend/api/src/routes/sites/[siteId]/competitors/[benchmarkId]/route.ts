import { NextResponse, type NextRequest } from "../../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  getServerSession,
  verifySameOrigin,
} from "../../../../../lib/http.js";
import { getServices } from "../../../../../lib/runtime.js";

export const dynamic = "force-dynamic";

const UuidSchema = z.string().uuid();

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ siteId: string; benchmarkId: string }> },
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

    const { siteId, benchmarkId } = await context.params;
    if (
      !UuidSchema.safeParse(siteId).success ||
      !UuidSchema.safeParse(benchmarkId).success
    ) {
      return NextResponse.json(
        { error: "شناسه سایت یا گزارش رقیب معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { competitorService } = await getServices();
    await competitorService.deleteBenchmark(session.scope, siteId, benchmarkId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
