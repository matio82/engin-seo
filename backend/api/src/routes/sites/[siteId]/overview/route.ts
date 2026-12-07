import { errorResponse, getServerSession } from "../../../../lib/http.js";
import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { getServices } from "../../../../lib/runtime.js";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ siteId: string }> },
) {
  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "احراز هویت الزامی است.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { siteId } = await context.params;
    const {
      tenantRepo,
      guardedAiService,
      gscSyncService,
      siteOnboardingService,
      githubAppService,
      pageSpeedService,
      codeFixService,
      wpCmsService,
      competitorService,
    } = await getServices();

    const report = await tenantRepo.getSiteUnifiedReport(session.scope, siteId);
    const [
      gscOverview,
      recentInvites,
      githubOverview,
      pageSpeedOverview,
      codeFixProposals,
      wpCmsOverview,
      competitorBenchmarks,
      initialAiState,
    ] = await Promise.all([
      gscSyncService.getSiteGscOverview(session.scope, report.site.id),
      siteOnboardingService.listRecentInvites(session.scope, report.site.id),
      githubAppService.getSiteOverview(session.scope, report.site.id),
      pageSpeedService.getSiteOverview(session.scope, report.site.id),
      codeFixService.listFixesForSite(session.scope, report.site.id, 30),
      wpCmsService.getSiteOverview(session.scope, report.site.id),
      competitorService.listBenchmarks(session.scope, report.site.id, 15),
      report.primarySummaryAudit
        ? guardedAiService.listAnalysesForAudit(
            session.scope,
            report.primarySummaryAudit.id,
          )
        : guardedAiService.getQuotaStatus(session.scope).then((quota) => ({
            analyses: [],
            quota,
          })),
    ]);

    return NextResponse.json({
      user: session.user,
      workspace: session.workspace,
      scope: session.scope,
      report,
      gscOverview,
      recentInvites,
      githubOverview,
      pageSpeedOverview,
      codeFixProposals,
      wpCmsOverview,
      competitorBenchmarks,
      initialAiState,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
