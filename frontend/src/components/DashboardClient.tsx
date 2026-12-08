"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { faDictionary } from "@/i18n/fa";
import { apiFetch } from "@/lib/api-client";

export interface SiteItem {
  id: string;
  domain: string;
  baseUrl: string;
  ownershipStatus: "pending" | "verified" | "failed";
  verificationMethod: "dns_txt" | "http_file";
  verificationToken: string;
  siteType: string;
  lastAuditStatus: string | null;
  scheduleInterval: "manual" | "daily" | "weekly";
}

export interface WorkspaceSummary {
  workspaceId: string;
  name: string;
  slug: string;
  role: string;
}

interface DashboardClientProps {
  activeWorkspaceId: string;
  role: string;
  workspaces: WorkspaceSummary[];
  initialSites: SiteItem[];
  sectionMode?: "all" | "sites" | "settings";
}

export function DashboardClient({
  activeWorkspaceId,
  role,
  workspaces,
  initialSites,
  sectionMode = "all",
}: DashboardClientProps) {
  const router = useRouter();
  const [baseUrl, setBaseUrl] = useState("");
  const [verificationMethod, setVerificationMethod] = useState<
    "dns_txt" | "http_file"
  >("dns_txt");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleCreateSite(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch("/api/sites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl, verificationMethod }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "ثبت سایت ناموفق بود.");
        return;
      }
      setBaseUrl("");
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSite(siteId: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiFetch(`/api/sites/${siteId}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? "حذف سایت ناموفق بود.");
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifySite(siteId: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/verify`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        verified?: boolean;
        messageFa?: string;
        error?: string;
      };
      if (!res.ok && !data.messageFa) {
        setError(data.error ?? "بررسی مالکیت دامنه ناموفق بود.");
        return;
      }
      if (data.verified) {
        setNotice(data.messageFa ?? "مالکیت دامنه تأیید شد.");
      } else {
        setError(data.messageFa ?? "مالکیت دامنه تأیید نشد.");
      }
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStartCrawl(siteId: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/audits`, {
        method: "POST",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "ثبت خزش ناموفق بود.");
        return;
      }
      setNotice(
        "کار خزش در صف PostgreSQL ثبت شد. در صورت اجرای worker به‌صورت خودکار پردازش می‌شود.",
      );
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSwitchWorkspace(workspaceId: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch("/api/workspaces/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? "تغییر فضای کاری ناموفق بود.");
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    await apiFetch("/api/auth/logout", { method: "POST" });
    window.location.assign("/login");
  }

  async function handleDeleteWorkspace() {
    if (
      !window.confirm(
        "آیا مطمئنید؟ کل فضای کاری و تمام سایت‌ها و گزارش‌های آن به‌طور کامل حذف می‌شوند.",
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch("/api/workspaces/current", { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? "حذف فضای کاری ناموفق بود.");
        return;
      }
      window.location.assign("/");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {sectionMode !== "sites" && (
        <section className="se-card se-card-gold" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            <div>
              <h2 style={{ margin: "0 0 4px", fontSize: "1.06rem" }}>
                مدیریت فضای کاری فعال
              </h2>
              <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--text-muted)" }}>
                جابه جایی بین فضاهای کاری یا مدیریت چرخه حیات داده‌ها
              </p>
            </div>
            {workspaces.length > 1 && (
              <label style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ fontSize: "0.9rem" }}>تغییر فضای کاری:</span>
                <select
                  className="select"
                  style={{ width: "auto" }}
                  value={activeWorkspaceId}
                  disabled={busy}
                  onChange={(e) => handleSwitchWorkspace(e.target.value)}
                >
                  {workspaces.map((ws) => (
                    <option key={ws.workspaceId} value={ws.workspaceId}>
                      {ws.name} ({ws.role})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div
            style={{
              display: "flex",
              gap: "10px",
              flexWrap: "wrap",
              paddingTop: "12px",
              borderTop: "1px solid var(--border)",
            }}
          >
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleLogout}
              disabled={busy}
            >
              {faDictionary.nav.logout}
            </button>
            {role === "owner" && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleDeleteWorkspace}
                disabled={busy}
              >
                {faDictionary.dashboard.deleteWorkspaceBtn}
              </button>
            )}
          </div>
        </section>
      )}

      {error && (
        <div role="alert" className="se-alert se-alert-error">
          {error}
        </div>
      )}

      {notice && (
        <div role="status" className="se-alert se-alert-success">
          {notice}
        </div>
      )}

      {sectionMode !== "settings" && role !== "viewer" && (
        <section className="se-card se-card-gold">
          <h2 style={{ margin: "0 0 14px", fontSize: "1.08rem" }}>
            {faDictionary.dashboard.registerSiteTitle}
          </h2>
          <form
            onSubmit={handleCreateSite}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
              gap: "12px",
              alignItems: "end",
            }}
          >
            <label>
              <div style={{ marginBottom: "4px", fontSize: "0.88rem" }}>
                {faDictionary.dashboard.siteUrlLabel}
              </div>
              <input
                className="input mono"
                type="url"
                required
                placeholder="https://example.ir"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </label>

            <label>
              <div style={{ marginBottom: "4px", fontSize: "0.88rem" }}>
                {faDictionary.dashboard.verificationMethodLabel}
              </div>
              <select
                className="select"
                value={verificationMethod}
                onChange={(e) =>
                  setVerificationMethod(
                    e.target.value as "dns_txt" | "http_file",
                  )
                }
              >
                <option value="dns_txt">
                  {faDictionary.dashboard.verificationMethods.dns_txt}
                </option>
                <option value="http_file">
                  {faDictionary.dashboard.verificationMethods.http_file}
                </option>
              </select>
            </label>

            <button type="submit" className="btn btn-gold" disabled={busy}>
              {faDictionary.dashboard.registerSiteBtn}
            </button>
          </form>
        </section>
      )}

      {sectionMode !== "settings" && (
        <section className="se-card">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "14px",
              flexWrap: "wrap",
              gap: "8px",
            }}
          >
            <h2 style={{ margin: 0, fontSize: "1.08rem" }}>
              {faDictionary.dashboard.sitesListTitle}
            </h2>
            <span className="badge badge-gold se-num">
              {initialSites.length} وب‌سایت فعال
            </span>
          </div>
          {initialSites.length === 0 ? (
            <p style={{ margin: 0, color: "var(--text-muted)" }}>
              {faDictionary.dashboard.emptySites}
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              {initialSites.map((site) => (
                <div
                  key={site.id}
                  style={{
                    border: "1px solid var(--border-gold)",
                    background: "var(--surface-muted)",
                    borderRadius: "12px",
                    padding: "16px",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "12px",
                  }}
                >
                  <div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "10px",
                        flexWrap: "wrap",
                        marginBottom: "6px",
                      }}
                    >
                      <strong className="mono" style={{ fontSize: "1.02rem" }}>
                        {site.domain}
                      </strong>
                      <span
                        className={`badge ${
                          site.ownershipStatus === "verified"
                            ? "badge-teal"
                            : "badge-amber"
                        }`}
                      >
                        {
                          faDictionary.dashboard.ownershipStatus[
                            site.ownershipStatus
                          ]
                        }
                      </span>
                      <span className="badge badge-slate">
                        {
                          faDictionary.dashboard.verificationMethods[
                            site.verificationMethod
                          ]
                        }
                      </span>
                      <span className="badge badge-gold">
                        زمان‌بندی:{" "}
                        {faDictionary.scheduleIntervals[site.scheduleInterval]}
                      </span>
                    </div>
                    <div style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
                      {faDictionary.dashboard.verificationTokenLabel}:{" "}
                      <code className="mono">{site.verificationToken}</code>
                    </div>
                    {site.lastAuditStatus && (
                      <div style={{ fontSize: "0.82rem", color: "var(--text-subtle)", marginTop: "4px" }}>
                        آخرین خزش: <span className="mono">{site.lastAuditStatus}</span>
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    <Link
                      href={`/dashboard/sites/${site.id}`}
                      className="btn btn-primary"
                    >
                      ورود به پنل تحلیل سایت
                    </Link>
                    {role !== "viewer" && (
                      <>
                        {site.ownershipStatus !== "verified" ? (
                          <button
                            type="button"
                            className="btn btn-gold"
                            disabled={busy}
                            onClick={() => handleVerifySite(site.id)}
                          >
                            {faDictionary.dashboard.verifyBtn}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-gold"
                            disabled={busy}
                            onClick={() => handleStartCrawl(site.id)}
                          >
                            {faDictionary.dashboard.startCrawlBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={busy}
                          onClick={() => handleDeleteSite(site.id)}
                        >
                          {faDictionary.dashboard.deleteSiteBtn}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
