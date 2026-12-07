import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  getServerSession,
  verifySameOrigin,
} from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

const UuidSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ auditId: string }> },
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

    if (session.scope.role === "viewer") {
      return NextResponse.json(
        { error: "کاربر مشاهده‌گر مجاز به تحلیل مجدد نیست.", code: "FORBIDDEN" },
        { status: 403 },
      );
    }

    const { auditId } = await context.params;
    if (!UuidSchema.safeParse(auditId).success) {
      return NextResponse.json(
        { error: "شناسه بررسی معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { analysisService } = await getServices();
    const result = await analysisService.evaluateAndPersistAudit(
      session.scope,
      auditId,
    );

    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
