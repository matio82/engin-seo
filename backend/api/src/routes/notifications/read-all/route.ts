import { NextResponse, type NextRequest } from "../../../lib/next-compat.js";
import {
  errorResponse,
  getServerSession,
  verifySameOrigin,
} from "../../../lib/http.js";
import { getServices } from "../../../lib/runtime.js";

export async function POST(request: NextRequest) {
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

    const { tenantRepo } = await getServices();
    const count = await tenantRepo.markAllNotificationsRead(session.scope);
    return NextResponse.json({ markedRead: count });
  } catch (err) {
    return errorResponse(err);
  }
}
