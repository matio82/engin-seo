import type { TenantRepository } from "@seo-engine/core";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DashboardClient } from "@/components/DashboardClient";
import { NotificationCenter } from "@/components/NotificationCenter";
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

export default async function DashboardPage({
  searchParams,
}: {
  searchParams?: Promise<{ gsc_error?: string; gsc_reason?: string }>;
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
  const session = { user, scope };

  return (
    <main className="container">
      <header
        className="card"
        style={{
          marginBottom: "20px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
        }}
      >
        <div>
          <h1 style={{ margin: "0 0 4px", fontSize: "1.35rem" }}>
            {faDictionary.dashboard.welcome}
          </h1>
          <div style={{ color: "var(--text-muted)", fontSize: "0.9rem" }}>
            {faDictionary.dashboard.workspaceLabel}:{" "}
            <strong>{overview.workspace.name}</strong> ·{" "}
            {faDictionary.dashboard.roleLabel}:{" "}
            <span className="badge badge-teal">{session.scope.role}</span> ·{" "}
            <span className="mono">{session.user.email}</span>
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <Link href="/demo" className="btn btn-secondary">
            تحلیل فوری برای مشتری
          </Link>
        </div>
      </header>

      {resolvedSearch.gsc_error && (
        <div
          role="alert"
          className="card"
          style={{
            marginBottom: "20px",
            background: "var(--danger-soft)",
            borderColor: "var(--danger)",
            color: "var(--danger)",
            fontSize: "0.9rem",
          }}
        >
          <strong>خطا در اتصال Google Search Console ({resolvedSearch.gsc_error}):</strong>{" "}
          {resolvedSearch.gsc_reason ?? "لطفاً مجدداً تلاش کنید."}
        </div>
      )}

      <div
        className="card"
        style={{
          marginBottom: "20px",
          background: "var(--primary-soft)",
          borderColor: "var(--border-gold)",
          color: "var(--text)",
          fontSize: "0.92rem",
        }}
      >
        {faDictionary.dashboard.stageNotice}
      </div>

      <section className="grid-3" style={{ marginBottom: "20px" }}>
        <div className="card">
          <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
            {faDictionary.dashboard.sitesQuota}
          </div>
          <div style={{ fontSize: "1.4rem", fontWeight: 700 }}>
            {overview.usage.sitesCount} از {overview.workspace.maxSites}
          </div>
        </div>

        <div className="card">
          <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
            {faDictionary.dashboard.jobsQuota}
          </div>
          <div style={{ fontSize: "1.4rem", fontWeight: 700 }}>
            {overview.usage.activeJobsCount} از{" "}
            {overview.workspace.maxConcurrentJobs}
          </div>
        </div>

        <div className="card">
          <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
            {faDictionary.dashboard.retentionPolicy}
          </div>
          <div style={{ fontSize: "1.4rem", fontWeight: 700 }}>
            {overview.workspace.retentionDays} روز
          </div>
        </div>
      </section>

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

      <DashboardClient
        activeWorkspaceId={overview.workspace.id}
        role={session.scope.role}
        workspaces={userWorkspaces}
        initialSites={siteList.map((s) => ({
          id: s.id,
          domain: s.domain,
          baseUrl: s.baseUrl,
          ownershipStatus: s.ownershipStatus,
          verificationMethod: s.verificationMethod,
          verificationToken: s.verificationToken,
          siteType: s.siteType,
          lastAuditStatus: s.lastAuditStatus,
          scheduleInterval: s.scheduleInterval,
        }))}
      />

      {auditLogs.length > 0 && (
        <section className="card" style={{ marginTop: "20px" }}>
          <h2 style={{ margin: "0 0 14px", fontSize: "1.05rem" }}>
            {faDictionary.dashboard.securityLogsTitle}
          </h2>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {auditLogs.map((log) => (
              <div
                key={log.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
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
        </section>
      )}
    </main>
  );
}
