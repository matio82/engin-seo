import type { TenantRepository } from "@seo-engine/core";
import { redirect } from "next/navigation";
import { DashboardClient } from "@/components/DashboardClient";
import { NotificationCenter } from "@/components/NotificationCenter";
import {
  DashboardWorkspaceShell,
  type DashboardTabKey,
} from "@/components/workspace/DashboardWorkspaceShell";
import { faDictionary } from "@/i18n/fa";
import { fetchBackendApi, type FrontendSessionContext } from "@/lib/api-server";

export const dynamic = "force-dynamic";

interface DashboardPayload {
  user: FrontendSessionContext["user"];
  scope: FrontendSessionContext["scope"];
  overview: Awaited<ReturnType<TenantRepository["getWorkspaceOverview"]>>;
  sites: Awaited<ReturnType<TenantRepository["listSites"]>>;
  workspaces: Parameters<typeof DashboardClient>[0]["workspaces"];
  securityLogs: Awaited<ReturnType<TenantRepository["listSecurityAuditLogs"]>>;
  notifications: {
    unreadCount: number;
    items: Parameters<typeof NotificationCenter>[0]["initialItems"];
  };
}

function resolveTab(raw?: string): DashboardTabKey {
  if (raw === "alerts" || raw === "settings") return raw;
  return "sites";
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams?: Promise<{ gsc_error?: string; gsc_reason?: string; tab?: string }>;
}) {
  const resolvedSearch = searchParams ? await searchParams : {};
  const res = await fetchBackendApi<DashboardPayload>("/api/dashboard");
  if (!res.ok || !res.data) {
    redirect("/login");
  }

  const {
    user,
    scope,
    overview,
    sites: siteList,
    workspaces: userWorkspaces,
    securityLogs: auditLogs,
    notifications: notifSummary,
  } = res.data;

  const serializedSites = siteList.map((s) => ({
    id: s.id,
    domain: s.domain,
    baseUrl: s.baseUrl,
    ownershipStatus: s.ownershipStatus,
    verificationMethod: s.verificationMethod,
    verificationToken: s.verificationToken,
    siteType: s.siteType,
    lastAuditStatus: s.lastAuditStatus,
    scheduleInterval: s.scheduleInterval,
  }));

  const sitesView = (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {resolvedSearch.gsc_error && (
        <div role="alert" className="se-alert se-alert-error">
          <strong>خطا در اتصال Google Search Console ({resolvedSearch.gsc_error}):</strong>{" "}
          {resolvedSearch.gsc_reason ?? "لطفاً مجدداً تلاش کنید."}
        </div>
      )}

      <section className="grid-3">
        <div className="se-card se-card-gold">
          <div style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
            {faDictionary.dashboard.sitesQuota}
          </div>
          <div
            className="se-num"
            style={{ fontSize: "1.6rem", fontWeight: 800, color: "var(--se-gold-text)", marginTop: "4px" }}
          >
            {overview.usage.sitesCount} <span style={{ fontSize: "0.95rem", color: "var(--text-muted)" }}>از {overview.workspace.maxSites}</span>
          </div>
        </div>

        <div className="se-card se-card-gold">
          <div style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
            {faDictionary.dashboard.jobsQuota}
          </div>
          <div
            className="se-num"
            style={{ fontSize: "1.6rem", fontWeight: 800, color: "var(--se-gold-text)", marginTop: "4px" }}
          >
            {overview.usage.activeJobsCount} <span style={{ fontSize: "0.95rem", color: "var(--text-muted)" }}>از {overview.workspace.maxConcurrentJobs}</span>
          </div>
        </div>

        <div className="se-card se-card-gold">
          <div style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
            {faDictionary.dashboard.retentionPolicy}
          </div>
          <div
            className="se-num"
            style={{ fontSize: "1.6rem", fontWeight: 800, color: "var(--se-gold-text)", marginTop: "4px" }}
          >
            {overview.workspace.retentionDays} <span style={{ fontSize: "0.95rem", color: "var(--text-muted)" }}>روز</span>
          </div>
        </div>
      </section>

      <DashboardClient
        activeWorkspaceId={overview.workspace.id}
        role={scope.role}
        workspaces={userWorkspaces}
        initialSites={serializedSites}
        sectionMode="sites"
      />
    </div>
  );

  const alertsView = (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <NotificationCenter
        initialUnreadCount={notifSummary.unreadCount}
        initialItems={notifSummary.items.map((n) => ({
          id: n.id,
          type: n.type,
          title: n.title,
          body: n.body,
          link: n.link,
          readAt: n.readAt ? new Date(n.readAt).toISOString() : null,
          createdAt: new Date(n.createdAt).toISOString(),
        }))}
      />

      <section className="se-card">
        <h2 style={{ margin: "0 0 14px", fontSize: "1.05rem" }}>
          {faDictionary.dashboard.securityLogsTitle}
        </h2>
        {auditLogs.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-muted)" }}>
            رویداد امنیتی اخیری ثبت نشده است.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {auditLogs.map((log) => (
              <div
                key={log.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "8px",
                  borderBottom: "1px solid var(--border)",
                  paddingBottom: "8px",
                  fontSize: "0.88rem",
                }}
              >
                <span className="mono">{log.eventType}</span>
                <span style={{ color: "var(--text-muted)" }} className="mono">
                  {new Date(log.createdAt).toISOString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );

  const settingsView = (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <section className="se-card se-card-gold">
        <h2 style={{ margin: "0 0 14px", fontSize: "1.06rem" }}>
          سهمیه‌های مجاز فضای کاری
        </h2>
        <div className="grid-3">
          <div>
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
              {faDictionary.dashboard.crawlQuota}
            </div>
            <strong className="se-num" style={{ fontSize: "1.2rem", color: "var(--se-gold-text)" }}>
              {overview.workspace.maxPagesPerCrawl} صفحه
            </strong>
          </div>
          <div>
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
              {faDictionary.dashboard.zipQuota}
            </div>
            <strong className="se-num" style={{ fontSize: "1.2rem", color: "var(--se-gold-text)" }}>
              {overview.workspace.maxZipSizeMb} MB
            </strong>
          </div>
          <div>
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
              {faDictionary.dashboard.retentionPolicy}
            </div>
            <strong className="se-num" style={{ fontSize: "1.2rem", color: "var(--se-gold-text)" }}>
              {overview.workspace.retentionDays} روز
            </strong>
          </div>
        </div>
      </section>

      <DashboardClient
        activeWorkspaceId={overview.workspace.id}
        role={scope.role}
        workspaces={userWorkspaces}
        initialSites={serializedSites}
        sectionMode="settings"
      />
    </div>
  );

  return (
    <DashboardWorkspaceShell
      initialTab={resolveTab(resolvedSearch.tab)}
      workspaceName={overview.workspace.name}
      userEmail={user.email}
      userRole={scope.role}
      unreadCount={notifSummary.unreadCount}
      sites={serializedSites}
      sitesView={sitesView}
      alertsView={alertsView}
      settingsView={settingsView}
    />
  );
}
