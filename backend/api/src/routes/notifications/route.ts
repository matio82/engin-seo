import { NextResponse, type NextRequest } from "../../lib/next-compat.js";
import { errorResponse, getServerSession } from "../../lib/http.js";
import { getServices } from "../../lib/runtime.js";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { tenantRepo } = await getServices();
    const summary = await tenantRepo.getNotificationSummary(session.scope, 20);
    return NextResponse.json(summary);
  } catch (err) {
    return errorResponse(err);
  }
}
