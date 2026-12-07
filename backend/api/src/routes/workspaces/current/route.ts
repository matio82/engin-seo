import { NextResponse, type NextRequest } from "../../../lib/next-compat.js";
import {
  clearSessionCookie,
  errorResponse,
  extractRequestMeta,
  getServerSession,
  verifySameOrigin,
} from "../../../lib/http.js";
import { getServices } from "../../../lib/runtime.js";

export async function DELETE(request: NextRequest) {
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
        { error: "نشست کاربری معتبر نیست.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { tenantRepo } = await getServices();
    const meta = extractRequestMeta(request);
    await tenantRepo.deleteWorkspace(session.scope, meta.ipAddress);

    const response = NextResponse.json({ deleted: true });
    clearSessionCookie(response, request);
    return response;
  } catch (err) {
    return errorResponse(err);
  }
}
