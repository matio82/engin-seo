import type { TenantRepository } from "@seo-engine/core";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AiInsightsPanel } from "@/components/AiInsightsPanel";
import { AuditFindingsList } from "@/components/AuditFindingsList";
import { CodeFixProposalsPanel } from "@/components/CodeFixProposalsPanel";
import { CompetitorBenchmarkPanel } from "@/components/CompetitorBenchmarkPanel";
import { GitHubConnectionPanel } from "@/components/GitHubConnectionPanel";
import { GscConnectionPanel } from "@/components/GscConnectionPanel";
import { PageSpeedPanel } from "@/components/PageSpeedPanel";
import { SiteDetailClient } from "@/components/SiteDetailClient";
import { SiteHealthScorePanel } from "@/components/SiteHealthScorePanel";
import { WordPressCmsPanel } from "@/components/WordPressCmsPanel";
import { faDictionary } from "@/i18n/fa";
import { fetchBackendApi, type FrontendSessionContext } from "@/lib/api-server";

export const dynamic = "force-dynamic";

interface SiteOverviewPayload {
  user: FrontendSessionContext["user"];
  workspace: FrontendSessionContext["workspace"];
  scope: FrontendSessionContext["scope"];
  report: Awaited<ReturnType<TenantRepository["getSiteUnifiedReport"]>>;
  gscOverview: Parameters<typeof GscConnectionPanel>[0]["initialOverview"];
  recentInvites: Parameters<typeof GscConnectionPanel>[0]["initialInvites"];
  githubOverview: Parameters<typeof GitHubConnectionPanel>[0]["initialOverview"];
  pageSpeedOverview: Parameters<typeof PageSpeedPanel>[0]["initialOverview"];
  codeFixProposals: Parameters<typeof CodeFixProposalsPanel>[0]["initialProposals"];
  wpCmsOverview: Parameters<typeof WordPressCmsPanel>[0]["initialOverview"];
  competitorBenchmarks: Parameters<typeof CompetitorBenchmarkPanel>[0]["initialBenchmarks"];
  initialAiState: {
    analyses: Parameters<typeof AiInsightsPanel>[0]["initialAnalyses"];
    quota: Parameters<typeof AiInsightsPanel>[0]["initialQuota"];
  };
}

export default async function SiteDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ siteId: string }>;
  searchParams?: Promise<{
    gsc?: string;
    gsc_error?: string;
    gsc_reason?: string;
    github?: string;
    github_error?: string;
    github_reason?: string;
  }>;
}) {
  const resolvedSearch = searchParams ? await searchParams : {};
  const { siteId } = await params;

  const res = await fetchBackendApi<SiteOverviewPayload>(
    `/api/sites/${encodeURIComponent(siteId)}/overview`,
  );
  if (res.status === 401) {
    redirect("/login");
  }
  if (!res.ok || !res.data) {
    notFound();
  }

  const {
    workspace,
    scope,
    report,
    gscOverview,
    recentInvites,
    githubOverview,
    pageSpeedOverview,
    codeFixProposals,
    wpCmsOverview,
    competitorBenchmarks,
    initialAiState,
  } = res.data;
  const session = { user: res.data.user, workspace, scope };

  const {
    site,
    auditList,
    snapshots,
    latestCrawlAudit,
    primarySummaryAudit,
    crawledPageRows,
    health,
    prioritizedFindings,
  } = report;

  const topActiveFinding = prioritizedFindings.find(
    (f) => f.status === "open" && f.detectedState !== "resolved",
  );
  const topHighlight = topActiveFinding
    ? {
        title: topActiveFinding.title,
        priorityScore: topActiveFinding.priority.priorityScore,
        gscClicksAtRisk: topActiveFinding.priority.gscClicksAtRisk,
        gscImpressionsAtRisk: topActiveFinding.priority.gscImpressionsAtRisk,
        correlatedLayers: topActiveFinding.priority.correlatedLayers,
      }
    : null;

  const hasActiveCrawl = auditList.some(
    (a) =>
      a.auditScope === "crawl" &&
      (a.status === "queued" || a.status === "running"),
  );

  const gscBannerError = resolvedSearch.gsc_error
    ? `اتصال Search Console ناموفق بود (${resolvedSearch.gsc_error})${
        resolvedSearch.gsc_reason ? `: ${resolvedSearch.gsc_reason}` : ""
      }`
    : null;
  const gscBannerNotice =
    resolvedSearch.gsc === "connected"
      ? "اتصال به Google Search Console با موفقیت برقرار شد. اکنون می‌توانید «همگام‌سازی و تحلیل سرچ کنسول» را بزنید."
      : resolvedSearch.gsc === "pending_property_selection"
        ? "حساب گوگل متصل شد؛ لطفاً Property متناظر با دامنه را از فهرست زیر انتخاب و ذخیره کنید."
        : null;

  const githubBannerError = resolvedSearch.github_error
    ? `اتصال GitHub ناموفق بود (${resolvedSearch.github_error})${
        resolvedSearch.github_reason ? `: ${resolvedSearch.github_reason}` : ""
      }`
    : null;
  const githubBannerNotice =
    resolvedSearch.github === "connected"
      ? "مخزن GitHub متصل شد. اکنون می‌توانید «تحلیل خودکار کد از GitHub» را بزنید."
      : resolvedSearch.github === "pending_repo_selection"
        ? "حساب GitHub متصل شد؛ لطفاً مخزن و شاخه مورد نظر را انتخاب و ذخیره کنید."
        : null;

  return (
    <main className="container">
      <div className="no-print" style={{ marginBottom: "16px" }}>
        <Link href="/dashboard">{faDictionary.siteDetail.backToDashboard}</Link>
      </div>

      <header className="card" style={{ marginBottom: "20px" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "14px",
          }}
        >
          <div>
            <h1 className="mono" style={{ margin: "0 0 6px", fontSize: "1.4rem" }}>
              {site.domain}
            </h1>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <span
                className={`badge ${
                  site.ownershipStatus === "verified"
                    ? "badge-teal"
                    : "badge-amber"
                }`}
              >
                {faDictionary.dashboard.ownershipStatus[site.ownershipStatus]}
              </span>
              <span className="badge badge-slate">
                {
                  faDictionary.dashboard.verificationMethods[
                    site.verificationMethod
                  ]
                }
              </span>
              {site.detectedTech.map((tech) => (
                <span key={tech} className="badge badge-slate mono">
                  hint:{tech}
                </span>
              ))}
            </div>
          </div>

          <div className="no-print">
            <SiteDetailClient
              siteId={site.id}
              ownershipStatus={site.ownershipStatus}
              scheduleInterval={site.scheduleInterval}
              nextScheduledRunAt={
                site.nextScheduledRunAt
                  ? new Date(site.nextScheduledRunAt).toISOString()
                  : null
              }
              maxZipSizeMb={session.workspace.maxZipSizeMb}
              role={session.scope.role}
              latestAuditId={latestCrawlAudit?.id ?? null}
              hasActiveCrawl={hasActiveCrawl}
            />
          </div>
        </div>

        <div
          className="no-print"
          style={{
            background: "var(--surface-muted)",
            borderRadius: "8px",
            padding: "12px 14px",
            fontSize: "0.9rem",
          }}
        >
          <strong>{faDictionary.siteDetail.verificationBoxTitle}:</strong>{" "}
          {site.verificationMethod === "dns_txt" ? (
            <>
              رکورد TXT زیر را روی <code className="mono">_seo-engine-verify</code> یا ریشه دامنه خود تنظیم کنید:
            </>
          ) : (
            faDictionary.siteDetail.httpFileInstruction
          )}
          <div className="mono" style={{ marginTop: "6px" }}>
            {site.verificationMethod === "http_file"
              ? `${site.baseUrl}/.well-known/seo-engine-verify.txt → `
              : `_seo-engine-verify.${site.domain} TXT → `}
            <strong>{site.verificationToken}</strong>
          </div>
        </div>
      </header>

      <SiteHealthScorePanel
        siteId={site.id}
        health={health}
        topHighlight={topHighlight}
      />

      {primarySummaryAudit?.summaryCounts && (
        <section className="grid-3" style={{ marginBottom: "20px" }}>
          <div className="card">
            <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
              یافته‌های بحرانی / بالا
            </div>
            <div style={{ fontSize: "1.35rem", fontWeight: 700 }}>
              {primarySummaryAudit.summaryCounts.critical} بحرانی ·{" "}
              {primarySummaryAudit.summaryCounts.high} بالا
            </div>
          </div>
          <div className="card">
            <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
              یافته‌های متوسط / پایین
            </div>
            <div style={{ fontSize: "1.35rem", fontWeight: 700 }}>
              {primarySummaryAudit.summaryCounts.medium} متوسط ·{" "}
              {primarySummaryAudit.summaryCounts.low} پایین
            </div>
          </div>
          <div className="card">
            <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
              تغییرات آخرین بررسی
            </div>
            <div style={{ fontSize: "1.35rem", fontWeight: 700 }}>
              {primarySummaryAudit.summaryCounts.newCount} جدید ·{" "}
              {primarySummaryAudit.summaryCounts.recurringCount} تکراری ·{" "}
              {primarySummaryAudit.summaryCounts.resolvedCount} رفع‌شده
            </div>
          </div>
        </section>
      )}

      <div className="no-print">
        <GscConnectionPanel
          siteId={site.id}
          canManage={session.scope.role !== "viewer"}
          initialOverview={gscOverview}
          initialInvites={recentInvites}
          initialError={gscBannerError}
          initialNotice={gscBannerNotice}
        />

        <GitHubConnectionPanel
          siteId={site.id}
          canManage={session.scope.role !== "viewer"}
          initialOverview={githubOverview}
          initialError={githubBannerError}
          initialNotice={githubBannerNotice}
        />
      </div>

      <PageSpeedPanel
        siteId={site.id}
        baseUrl={site.baseUrl}
        isVerified={site.ownershipStatus === "verified"}
        canManage={session.scope.role !== "viewer"}
        initialOverview={pageSpeedOverview}
      />

      <CodeFixProposalsPanel
        siteId={site.id}
        canManage={session.scope.role !== "viewer"}
        githubConnected={githubOverview.connection?.status === "connected"}
        initialProposals={codeFixProposals}
      />

      <WordPressCmsPanel
        siteId={site.id}
        baseUrl={site.baseUrl}
        canManage={session.scope.role !== "viewer"}
        initialOverview={wpCmsOverview}
      />

      <CompetitorBenchmarkPanel
        siteId={site.id}
        isVerified={site.ownershipStatus === "verified"}
        canManage={session.scope.role !== "viewer"}
        initialBenchmarks={competitorBenchmarks}
      />

      <AiInsightsPanel
        auditId={primarySummaryAudit?.id ?? null}
        canRunAi={session.scope.role !== "viewer"}
        initialAnalyses={initialAiState.analyses}
        initialQuota={initialAiState.quota}
      />

      <section className="card" style={{ marginBottom: "20px" }}>
        <h2 style={{ margin: "0 0 14px", fontSize: "1.08rem" }}>
          {faDictionary.siteDetail.findingsTitle}
        </h2>
        <AuditFindingsList
          findings={prioritizedFindings}
          canEdit={session.scope.role !== "viewer"}
        />
      </section>

      {snapshots.length > 0 && (
        <section className="card" style={{ marginBottom: "20px" }}>
          <h2 style={{ margin: "0 0 12px", fontSize: "1.05rem" }}>
            بسته‌های کد تحلیل‌شده (ZIP)
          </h2>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {snapshots.map((snap) => (
              <div
                key={snap.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "8px",
                  paddingBottom: "8px",
                  borderBottom: "1px solid var(--border)",
                  fontSize: "0.88rem",
                }}
              >
                <span>
                  <span className="badge badge-teal mono">{snap.framework}</span>{" "}
                  — فایل‌ها: <strong>{snap.fileCount}</strong> · وضعیت:{" "}
                  <span className="mono">{snap.status}</span>
                </span>
                <span className="mono" style={{ color: "var(--text-muted)" }}>
                  {new Date(snap.createdAt).toISOString()}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="card" style={{ marginBottom: "20px" }}>
        <h2 style={{ margin: "0 0 12px", fontSize: "1.05rem" }}>
          {faDictionary.siteDetail.auditsTitle}
        </h2>
        {auditList.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-muted)" }}>
            {faDictionary.siteDetail.noAudits}
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {auditList.map((audit) => (
              <div
                key={audit.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "8px",
                  paddingBottom: "8px",
                  borderBottom: "1px solid var(--border)",
                  fontSize: "0.9rem",
                }}
              >
                <span>
                  <span className="badge badge-slate">
                    {faDictionary.siteDetail.auditStatuses[audit.status]}
                  </span>{" "}
                  <span className="badge badge-slate mono">
                    {audit.auditScope}
                  </span>{" "}
                  — تعداد: <strong>{audit.pagesCrawled}</strong>
                  {audit.summaryCounts
                    ? ` | بحرانی: ${audit.summaryCounts.critical}، بالا: ${audit.summaryCounts.high}، جدید: ${audit.summaryCounts.newCount}، رفع‌شده: ${audit.summaryCounts.resolvedCount}`
                    : ""}
                  {audit.errorMessage ? ` (${audit.errorMessage})` : ""}
                </span>
                <span className="mono" style={{ color: "var(--text-muted)" }}>
                  {new Date(audit.createdAt).toISOString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2 style={{ margin: "0 0 12px", fontSize: "1.05rem" }}>
          {faDictionary.siteDetail.pagesTitle}
        </h2>
        {crawledPageRows.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-muted)" }}>
            {faDictionary.siteDetail.noPages}
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: "0.86rem",
              }}
            >
              <thead>
                <tr
                  style={{
                    borderBottom: "2px solid var(--border)",
                    textAlign: "right",
                  }}
                >
                  <th style={{ padding: "8px" }}>نشانی</th>
                  <th style={{ padding: "8px" }}>وضعیت HTTP</th>
                  <th style={{ padding: "8px" }}>ایندکس‌پذیری</th>
                  <th style={{ padding: "8px" }}>عنوان (Title)</th>
                  <th style={{ padding: "8px" }}>عمق کلیک</th>
                  <th style={{ padding: "8px" }}>لینک ورودی</th>
                  <th style={{ padding: "8px" }}>اسکیما (JSON-LD)</th>
                  <th style={{ padding: "8px" }}>تعداد کلمات</th>
                </tr>
              </thead>
              <tbody>
                {crawledPageRows.map((page) => (
                  <tr
                    key={page.id}
                    style={{ borderBottom: "1px solid var(--border)" }}
                  >
                    <td
                      className="mono"
                      style={{
                        padding: "8px",
                        maxWidth: "280px",
                        wordBreak: "break-all",
                      }}
                    >
                      {page.url}
                    </td>
                    <td className="mono" style={{ padding: "8px" }}>
                      {page.statusCode ?? "—"}
                    </td>
                    <td style={{ padding: "8px" }}>
                      <span className="badge badge-slate">
                        {
                          faDictionary.siteDetail.indexabilityLabels[
                            page.indexability
                          ]
                        }
                      </span>
                    </td>
                    <td style={{ padding: "8px", maxWidth: "240px" }}>
                      {page.title ?? "—"}
                    </td>
                    <td className="mono" style={{ padding: "8px" }}>
                      <span
                        className={`badge ${
                          page.depth >= 4 ? "badge-amber" : "badge-slate"
                        }`}
                      >
                        {page.depth}
                      </span>
                    </td>
                    <td className="mono" style={{ padding: "8px" }}>
                      {page.inlinksCount}
                    </td>
                    <td style={{ padding: "8px", maxWidth: "180px" }}>
                      {page.structuredDataTypes.length > 0 ? (
                        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                          {page.structuredDataTypes.slice(0, 3).map((t) => (
                            <span key={t} className="badge badge-teal mono" style={{ fontSize: "0.72rem" }}>
                              {t}
                            </span>
                          ))}
                          {page.structuredDataIssues.length > 0 && (
                            <span className="badge badge-amber" style={{ fontSize: "0.72rem" }}>
                              نقص ({page.structuredDataIssues.length})
                            </span>
                          )}
                        </div>
                      ) : (
                        <span style={{ color: "var(--text-muted)" }}>—</span>
                      )}
                    </td>
                    <td className="mono" style={{ padding: "8px" }}>
                      {page.wordCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
