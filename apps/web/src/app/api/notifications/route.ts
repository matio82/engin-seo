import { NextResponse } from "next/server";
import { errorResponse, getServerSession } from "@/lib/http";
import { getServices } from "@/lib/runtime";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await getServerSession();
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
