import { NextResponse } from "next/server";
import { errorResponse, getServerSession } from "@/lib/http";
import { getServices } from "@/lib/runtime";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد حساب کاربری شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { tenantRepo } = await getServices();
    const workspaces = await tenantRepo.listUserWorkspaces(session.user.id);
    const overview = await tenantRepo.getWorkspaceOverview(session.scope);

    return NextResponse.json({
      user: session.user,
      activeWorkspace: overview.workspace,
      usage: overview.usage,
      role: session.scope.role,
      workspaces,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
