import type { TenantRepository } from "@seo-engine/core";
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
import {
  SiteWorkspaceShell,
  type SiteSectionKey,
} from "@/components/workspace/SiteWorkspaceShell";
import { faDictionary } from "@/i18n/fa";
import { fetchBackendApi, type FrontendSessionContext } from "@/lib/api-server";
import { UrlBdiChip } from "@/lib/url-display";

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

const VALID_SECTIONS = new Set<SiteSectionKey>([
  "overview",
  "technical",
  "performance",
  "gsc",
  "competitors",
  "code",
  "ai",
  "reports",
]);

function resolveInitialSection(params: {
  section?: string;
  gsc?: string;
  gsc_error?: string;
  github?: string;
  github_error?: string;
}): SiteSectionKey {
  if (params.section && VALID_SECTIONS.has(params.section as SiteSectionKey)) {
    return params.section as SiteSectionKey;
  }
  if (params.gsc || params.gsc_error) return "gsc";
  if (params.github || params.github_error) return "code";
  return "overview";
}

export default async function SiteDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ siteId: string }>;
  searchParams?: Promise<{
    section?: string;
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

  const openFindingsCount = prioritizedFindings.filter(
    (f) => f.status === "open" && f.detectedState !== "resolved",
  ).length;
  const pendingFixesCount = codeFixProposals.filter(
    (p) => p.status === "pending_review",
  ).length;
  const gscConnected = gscOverview.connection?.status === "connected";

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

  const canManage = session.scope.role !== "viewer";

  const siteHeaderBanner = (
    <header className="se-card se-card-gold">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: site.ownershipStatus !== "verified" ? "14px" : 0,
        }}
      >
        <div>
          <h1 className="mono" style={{ margin: "0 0 8px", fontSize: "1.45rem" }}>
            <bdi dir="ltr">{site.domain}</bdi>
          </h1>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <span
              className={`badge ${
                site.ownershipStatus === "verified" ? "badge-teal" : "badge-amber"
              }`}
            >
              {faDictionary.dashboard.ownershipStatus[site.ownershipStatus]}
            </span>
            <span className="badge badge-slate">
              {faDictionary.dashboard.verificationMethods[site.verificationMethod]}
            </span>
            {site.detectedTech.map((tech) => (
              <span key={tech} className="badge badge-gold mono">
                {tech}
              </span>
            ))}
          </div>
        </div>

        <div className="no-print">
          <SiteDetailClient
            mode="crawl-controls"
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

      {site.ownershipStatus !== "verified" && (
        <div
          className="no-print se-alert se-alert-warning"
          style={{ marginTop: "8px" }}
        >
          <strong>{faDictionary.siteDetail.verificationBoxTitle}:</strong>{" "}
          {site.verificationMethod === "dns_txt" ? (
            <>
              رکورد TXT زیر را روی{" "}
              <code className="mono">_seo-engine-verify</code> یا ریشه دامنه تنظیم کنید:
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
      )}
    </header>
  );

  const overviewNode = (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <SiteHealthScorePanel
        siteId={site.id}
        health={health}
        topHighlight={topHighlight}
      />

      {primarySummaryAudit?.summaryCounts && (
        <section className="grid-3">
          <div className="se-card se-card-gold">
            <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
              یافته‌های بحرانی / بالا
            </div>
            <div className="se-num" style={{ fontSize: "1.45rem", fontWeight: 800, marginTop: "4px" }}>
              <span style={{ color: "var(--danger)" }}>
                {primarySummaryAudit.summaryCounts.critical} بحرانی
              </span>{" "}
              ·{" "}
              <span style={{ color: "var(--se-gold-text)" }}>
                {primarySummaryAudit.summaryCounts.high} بالا
              </span>
            </div>
          </div>
          <div className="se-card se-card-gold">
            <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
              یافته‌های متوسط / پایین
            </div>
            <div className="se-num" style={{ fontSize: "1.45rem", fontWeight: 800, marginTop: "4px" }}>
              {primarySummaryAudit.summaryCounts.medium} متوسط ·{" "}
              {primarySummaryAudit.summaryCounts.low} پایین
            </div>
          </div>
          <div className="se-card se-card-gold">
            <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
              تغییرات آخرین بررسی
            </div>
            <div className="se-num" style={{ fontSize: "1.35rem", fontWeight: 800, marginTop: "4px" }}>
              {primarySummaryAudit.summaryCounts.newCount} جدید ·{" "}
              {primarySummaryAudit.summaryCounts.recurringCount} تکراری ·{" "}
              <span style={{ color: "var(--success)" }}>
                {primarySummaryAudit.summaryCounts.resolvedCount} رفع‌شده
              </span>
            </div>
          </div>
        </section>
      )}

      <section className="se-card">
        <h2 style={{ margin: "0 0 12px", fontSize: "1.05rem" }}>
          وضعیت یکپارچه‌سازی‌های سایت
        </h2>
        <div className="grid-3">
          <div
            style={{
              border: "1px solid var(--border-gold)",
              borderRadius: "12px",
              padding: "14px",
              background: "var(--surface-muted)",
            }}
          >
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
              Google Search Console
            </div>
            <strong style={{ display: "block", marginTop: "4px", color: gscConnected ? "var(--success)" : "var(--se-gold-text)" }}>
              {gscConnected ? "متصل و آماده همگام‌سازی ✓" : "در انتظار اتصال"}
            </strong>
          </div>
          <div
            style={{
              border: "1px solid var(--border-gold)",
              borderRadius: "12px",
              padding: "14px",
              background: "var(--surface-muted)",
            }}
          >
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
              مخزن کد منبع (GitHub / ZIP)
            </div>
            <strong style={{ display: "block", marginTop: "4px" }}>
              {githubOverview.connection?.status === "connected"
                ? `متصل (${snapshots.length} اسنپ‌شات)`
                : `${snapshots.length} بسته ZIP تحلیل‌شده`}
            </strong>
          </div>
          <div
            style={{
              border: "1px solid var(--border-gold)",
              borderRadius: "12px",
              padding: "14px",
              background: "var(--surface-muted)",
            }}
          >
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
              پیشنهادهای اصلاح کد
            </div>
            <strong style={{ display: "block", marginTop: "4px", color: "var(--se-gold-text)" }}>
              {pendingFixesCount} در انتظار تأیید انسانی
            </strong>
          </div>
        </div>
      </section>
    </div>
  );

  const technicalNode = (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <section className="se-card">
        <h2 style={{ margin: "0 0 14px", fontSize: "1.1rem" }}>
          {faDictionary.siteDetail.findingsTitle}
        </h2>
        <AuditFindingsList
          findings={prioritizedFindings}
          canEdit={canManage}
        />
      </section>

      <section className="se-card">
        <h2 style={{ margin: "0 0 12px", fontSize: "1.08rem" }}>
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
                  <span className="badge badge-gold mono">
                    {audit.auditScope}
                  </span>{" "}
                  — صفحات:{" "}
                  <strong className="se-num">{audit.pagesCrawled}</strong>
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

      <section className="se-card">
        <h2 style={{ margin: "0 0 12px", fontSize: "1.08rem" }}>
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
                    borderBottom: "2px solid var(--border-strong)",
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
                  <th style={{ padding: "8px" }}>کلمات</th>
                </tr>
              </thead>
              <tbody>
                {crawledPageRows.map((page) => (
                  <tr
                    key={page.id}
                    style={{ borderBottom: "1px solid var(--border)" }}
                  >
                    <td style={{ padding: "8px", maxWidth: "280px" }}>
                      <UrlBdiChip value={page.url} />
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
    </div>
  );

  const performanceNode = (
    <PageSpeedPanel
      siteId={site.id}
      baseUrl={site.baseUrl}
      isVerified={site.ownershipStatus === "verified"}
      canManage={canManage}
      initialOverview={pageSpeedOverview}
    />
  );

  const gscNode = (
    <GscConnectionPanel
      siteId={site.id}
      canManage={canManage}
      initialOverview={gscOverview}
      initialInvites={recentInvites}
      initialError={gscBannerError}
      initialNotice={gscBannerNotice}
    />
  );

  const competitorsNode = (
    <CompetitorBenchmarkPanel
      siteId={site.id}
      isVerified={site.ownershipStatus === "verified"}
      canManage={canManage}
      initialBenchmarks={competitorBenchmarks}
    />
  );

  const codeNode = (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {canManage && (
        <section className="se-card se-card-gold">
          <h2 style={{ margin: "0 0 10px", fontSize: "1.08rem" }}>
            آپلود بسته کد منبع (ZIP) برای تحلیل ایستا AST
          </h2>
          <SiteDetailClient
            mode="zip-only"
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
        </section>
      )}

      <GitHubConnectionPanel
        siteId={site.id}
        canManage={canManage}
        initialOverview={githubOverview}
        initialError={githubBannerError}
        initialNotice={githubBannerNotice}
      />

      <CodeFixProposalsPanel
        siteId={site.id}
        canManage={canManage}
        githubConnected={githubOverview.connection?.status === "connected"}
        initialProposals={codeFixProposals}
      />

      {snapshots.length > 0 && (
        <section className="se-card">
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
                  <span className="badge badge-gold mono">{snap.framework}</span>{" "}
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

      <WordPressCmsPanel
        siteId={site.id}
        baseUrl={site.baseUrl}
        canManage={canManage}
        initialOverview={wpCmsOverview}
      />
    </div>
  );

  const aiNode = (
    <AiInsightsPanel
      auditId={primarySummaryAudit?.id ?? null}
      canRunAi={canManage}
      initialAnalyses={initialAiState.analyses}
      initialQuota={initialAiState.quota}
    />
  );

  const reportsNode = (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <SiteHealthScorePanel
        siteId={site.id}
        health={health}
        topHighlight={topHighlight}
      />

      <section className="se-card se-card-gold">
        <h2 style={{ margin: "0 0 8px", fontSize: "1.1rem" }}>
          مرکز دریافت گزارش یکپارچه SEO ENGIN
        </h2>
        <p style={{ margin: "0 0 16px", fontSize: "0.9rem", color: "var(--text-muted)" }}>
          گزارش فنی، اولویت‌های اجرایی و شواهد سئو را در فرمت مناسب تیم فنی یا ارائه به مشتری
          دریافت کنید.
        </p>
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <a
            href={`/api/sites/${site.id}/report?format=markdown&download=1`}
            className="btn btn-gold"
          >
            دانلود گزارش Markdown (.md)
          </a>
          <a
            href={`/api/sites/${site.id}/report?format=csv&download=1`}
            className="btn btn-primary"
          >
            دانلود اکسل یافته‌ها (.csv)
          </a>
          <a
            href={`/api/sites/${site.id}/report?format=json&download=1`}
            className="btn btn-secondary"
          >
            دریافت ساختاریافته JSON
          </a>
        </div>
      </section>
    </div>
  );

  return (
    <SiteWorkspaceShell
      initialSection={resolveInitialSection(resolvedSearch)}
      workspaceName={workspace.name}
      userEmail={session.user.email}
      userRole={session.scope.role}
      domain={site.domain}
      openFindingsCount={openFindingsCount}
      pendingFixesCount={pendingFixesCount}
      gscConnected={gscConnected}
      siteHeaderBanner={siteHeaderBanner}
      sectionsMap={{
        overview: overviewNode,
        technical: technicalNode,
        performance: performanceNode,
        gsc: gscNode,
        competitors: competitorsNode,
        code: codeNode,
        ai: aiNode,
        reports: reportsNode,
      }}
    />
  );
}
