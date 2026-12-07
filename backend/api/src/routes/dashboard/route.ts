import { errorResponse, getServerSession } from "../../lib/http.js";
import { NextResponse, type NextRequest } from "../../lib/next-compat.js";
import { getServices } from "../../lib/runtime.js";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "احراز هویت الزامی است.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { tenantRepo } = await getServices();
    const [overview, sites, workspaces, securityLogs, notifications] =
      await Promise.all([
        tenantRepo.getWorkspaceOverview(session.scope),
        tenantRepo.listSites(session.scope),
        tenantRepo.listUserWorkspaces(session.user.id),
        session.scope.role === "owner" || session.scope.role === "admin"
          ? tenantRepo.listSecurityAuditLogs(session.scope, 10)
          : Promise.resolve([]),
        tenantRepo.getNotificationSummary(session.scope, 10),
      ]);

    return NextResponse.json({
      user: session.user,
      scope: session.scope,
      overview,
      sites,
      workspaces,
      securityLogs,
      notifications,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
