import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { z } from "zod";
import {
  formatSiteReportCsv,
  formatSiteReportMarkdown,
} from "@seo-engine/core";
import { errorResponse, getServerSession } from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

const UuidSchema = z.string().uuid();

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ siteId: string }> },
) {
  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { siteId } = await context.params;
    if (!UuidSchema.safeParse(siteId).success) {
      return NextResponse.json(
        { error: "شناسه سایت معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const format = (
      request.nextUrl.searchParams.get("format") ?? "json"
    ).toLowerCase();

    const { tenantRepo, gscSyncService, pageSpeedService } = await getServices();
    const [report, gscOverview, pageSpeedOverview] = await Promise.all([
      tenantRepo.getSiteUnifiedReport(session.scope, siteId),
      gscSyncService.getSiteGscOverview(session.scope, siteId),
      pageSpeedService.getSiteOverview(session.scope, siteId),
    ]);

    const generatedAt = new Date();
    const mobileCwv = pageSpeedOverview.mobileSummary;
    const exportInput = {
      domain: report.site.domain,
      baseUrl: report.site.baseUrl,
      generatedAt,
      health: report.health,
      findings: report.prioritizedFindings,
      pagesCrawledCount:
        report.latestCrawlAudit?.pagesCrawled ?? report.crawledPageRows.length,
      gscSummary: gscOverview.connection
        ? {
            connected: true,
            propertyUrl: gscOverview.connection.gscPropertyUrl,
            totalClicks: gscOverview.totals.clicks,
            totalImpressions: gscOverview.totals.impressions,
            avgCtr: gscOverview.totals.avgCtr,
            avgPosition: gscOverview.totals.avgPosition,
          }
        : undefined,
      cwvSummary: mobileCwv
        ? {
            mobilePerformanceScore: mobileCwv.avgPerformanceScore,
            worstLcpMs: mobileCwv.worstLcpMs,
            worstCls: mobileCwv.worstCls,
            worstInpOrTbtMs: mobileCwv.worstInpOrTbtMs,
            worstTtfbMs: mobileCwv.worstTtfbMs,
          }
        : undefined,
    };

    const safeDomain = report.site.domain.replace(/[^a-zA-Z0-9.-]/g, "_");
    const dateTag = generatedAt.toISOString().slice(0, 10);

    if (format === "markdown" || format === "md") {
      const md = formatSiteReportMarkdown(exportInput);
      return new NextResponse(md, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="seo-report-${safeDomain}-${dateTag}.md"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format === "csv") {
      const csv = formatSiteReportCsv(exportInput);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="seo-report-${safeDomain}-${dateTag}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json({
      domain: report.site.domain,
      baseUrl: report.site.baseUrl,
      generatedAt: generatedAt.toISOString(),
      health: report.health,
      gscSummary: exportInput.gscSummary ?? null,
      findingsCount: report.prioritizedFindings.length,
      findings: report.prioritizedFindings,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
