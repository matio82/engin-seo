import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  getServerSession,
  verifySameOrigin,
} from "@/lib/http";
import { getServices } from "@/lib/runtime";

const UuidSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ notificationId: string }> },
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "درخواست از مبدأ غیرمجاز رد شد.", code: "CSRF_FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const session = await getServerSession();
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { notificationId } = await context.params;
    if (!UuidSchema.safeParse(notificationId).success) {
      return NextResponse.json(
        { error: "شناسه اعلان معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { tenantRepo } = await getServices();
    const updated = await tenantRepo.markNotificationRead(
      session.scope,
      notificationId,
    );
    return NextResponse.json({ notification: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
