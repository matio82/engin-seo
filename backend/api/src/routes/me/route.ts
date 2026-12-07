import { NextResponse, type NextRequest } from "../../lib/next-compat.js";
import { errorResponse, getServerSession } from "../../lib/http.js";
import { getServices } from "../../lib/runtime.js";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(request);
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
