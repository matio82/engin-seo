"use client";

import type { GscSiteOverview } from "@seo-engine/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch } from "@/lib/api-client";

interface RecentInviteItem {
  id: string;
  recipientLabel: string | null;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface GscConnectionPanelProps {
  siteId: string;
  canManage: boolean;
  initialOverview: GscSiteOverview;
  initialInvites: RecentInviteItem[];
  initialError?: string | null;
  initialNotice?: string | null;
}

type GscTabKey = "top_pages" | "top_queries" | "quick_wins" | "inspections";

export function GscConnectionPanel({
  siteId,
  canManage,
  initialOverview,
  initialInvites,
  initialError = null,
  initialNotice = null,
}: GscConnectionPanelProps) {
  const router = useRouter();
  const [overview, setOverview] = useState<GscSiteOverview>(initialOverview);
  const [invites, setInvites] = useState<RecentInviteItem[]>(initialInvites);
  const [selectedProperty, setSelectedProperty] = useState<string>(
    initialOverview.connection?.gscPropertyUrl ??
      initialOverview.connection?.availableProperties[0]?.siteUrl ??
      "",
  );
  const [recipientLabel, setRecipientLabel] = useState("");
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState<string | null>(
    null,
  );
  const [inviteCopied, setInviteCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<GscTabKey>("top_queries");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  const conn = overview.connection;
  const isConnected = conn?.status === "connected";
  const needsProperty = conn?.status === "pending_property_selection";

  async function handleStartGoogleOAuth() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/gsc`, { method: "POST" });
      const data = (await res.json()) as { authUrl?: string; error?: string };
      if (!res.ok || !data.authUrl) {
        setError(data.error ?? "شروع احراز هویت گوگل ناموفق بود.");
        return;
      }
      window.location.href = data.authUrl;
    } catch {
      setError("خطا در ارتباط با سرور برای اتصال گوگل.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectProperty() {
    if (!selectedProperty) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/gsc`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ propertyUrl: selectedProperty }),
      });
      const data = (await res.json()) as {
        connection?: GscSiteOverview["connection"];
        error?: string;
      };
      if (!res.ok || !data.connection) {
        setError(data.error ?? "ثبت Property سرچ کنسول ناموفق بود.");
        return;
      }
      setOverview((prev) => ({ ...prev, connection: data.connection! }));
      setNotice("دارایی Search Console انتخاب و متصل شد.");
      router.refresh();
    } catch {
      setError("خطا در ثبت Property.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncNow() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/gsc/sync`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        metricsCount?: number;
        inspectionsCount?: number;
        overview?: GscSiteOverview;
        error?: string;
      };
      if (!res.ok || !data.overview) {
        setError(data.error ?? "همگام‌سازی داده‌های سرچ کنسول ناموفق بود.");
        return;
      }
      setOverview(data.overview);
      setNotice(
        `همگام‌سازی کامل شد: ${data.metricsCount ?? 0} ردیف آمار و ${data.inspectionsCount ?? 0} بررسی ایندکس دریافت و قواعد سئو اجرا شدند.`,
      );
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرویس همگام‌سازی.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/gsc`, { method: "DELETE" });
      if (!res.ok) {
        setError("قطع اتصال سرچ کنسول ناموفق بود.");
        return;
      }
      setOverview((prev) => ({ ...prev, connection: null }));
      setNotice("اتصال Google Search Console قطع شد.");
      router.refresh();
    } catch {
      setError("خطا در قطع اتصال.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateInvite(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload: { recipientLabel?: string } = {};
      if (recipientLabel.trim()) {
        payload.recipientLabel = recipientLabel.trim();
      }
      const res = await apiFetch(`/api/sites/${siteId}/invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        inviteId?: string;
        inviteUrl?: string;
        expiresAt?: string;
        recipientLabel?: string | null;
        error?: string;
      };
      if (!res.ok || !data.inviteUrl) {
        setError(data.error ?? "ساخت لینک ارسال برای صاحب سایت ناموفق بود.");
        return;
      }
      setGeneratedInviteUrl(data.inviteUrl);
      setRecipientLabel("");
      setInvites((prev) => [
        {
          id: data.inviteId ?? String(Date.now()),
          recipientLabel: data.recipientLabel ?? null,
          expiresAt: data.expiresAt ?? new Date().toISOString(),
          usedAt: null,
          revokedAt: null,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      setNotice("لینک اختصاصی اتصال برای ارسال به صاحب سایت ساخته شد.");
    } catch {
      setError("خطا در ساخت لینک دعوت.");
    } finally {
      setBusy(false);
    }
  }

  async function copyInviteUrl() {
    if (!generatedInviteUrl) return;
    try {
      await navigator.clipboard.writeText(generatedInviteUrl);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS context
    }
  }

  return (
    <section
      className="card"
      style={{ marginBottom: "20px", borderColor: "#0284c7" }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
          marginBottom: "10px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: "1.08rem" }}>
            اتصال به Google Search Console (دسترسی فقط‌خواندنی)
          </h2>
          <span
            className={`badge ${
              isConnected
                ? "badge-teal"
                : needsProperty
                  ? "badge-amber"
                  : "badge-slate"
            }`}
          >
            {isConnected
              ? "متصل"
              : needsProperty
                ? "انتخاب Property"
                : "متصل نشده"}
          </span>
          {conn?.gscPropertyUrl && (
            <span className="badge badge-slate mono">{conn.gscPropertyUrl}</span>
          )}
        </div>

        {conn && (
          <span style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
            اکانت گوگل: <span className="mono">{conn.googleEmail}</span>
            {conn.lastSyncedAt
              ? ` · آخرین همگام‌سازی: ${new Date(conn.lastSyncedAt).toLocaleString("fa-IR")}`
              : ""}
          </span>
        )}
      </div>

      {!overview.oauthConfigured && (
        <div
          style={{
            background: "var(--warning-soft)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "10px 12px",
            fontSize: "0.86rem",
            marginBottom: "12px",
          }}
        >
          برای فعال‌سازی دکمه اتصال گوگل، مقادیر{" "}
          <code className="mono">GOOGLE_CLIENT_ID</code> و{" "}
          <code className="mono">GOOGLE_CLIENT_SECRET</code> را در فایل{" "}
          <code className="mono">.env</code> تنظیم کنید (آدرس Callback:{" "}
          <code className="mono">/api/integrations/gsc/callback</code>). تا آن زمان
          سایر بخش‌های موتور سئو به‌طور کامل کار می‌کنند.
        </div>
      )}

      {canManage && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            marginBottom: "14px",
          }}
        >
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !overview.oauthConfigured}
              onClick={handleStartGoogleOAuth}
            >
              {conn ? "تغییر / اتصال مجدد با گوگل" : "اتصال یک‌کلیکی با گوگل"}
            </button>

            {isConnected && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={handleSyncNow}
              >
                {busy
                  ? "در حال دریافت آمار و بررسی ایندکس…"
                  : "همگام‌سازی و تحلیل سرچ کنسول"}
              </button>
            )}

            {conn && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={handleDisconnect}
              >
                قطع اتصال
              </button>
            )}
          </div>

          {conn && conn.availableProperties.length > 0 && (needsProperty || conn.availableProperties.length > 1) && (
            <div
              style={{
                display: "flex",
                gap: "8px",
                alignItems: "center",
                flexWrap: "wrap",
                background: "var(--surface-muted)",
                padding: "10px 12px",
                borderRadius: "8px",
              }}
            >
              <label htmlFor="gsc-property-select" style={{ fontSize: "0.86rem" }}>
                انتخاب Property سرچ کنسول:
              </label>
              <select
                id="gsc-property-select"
                value={selectedProperty}
                onChange={(e) => setSelectedProperty(e.target.value)}
                style={{ minWidth: "240px", padding: "6px 8px" }}
              >
                {conn.availableProperties.map((prop) => (
                  <option key={prop.siteUrl} value={prop.siteUrl}>
                    {prop.siteUrl} ({prop.permissionLevel})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy || !selectedProperty}
                onClick={handleSelectProperty}
              >
                ذخیره Property
              </button>
            </div>
          )}

          <form
            onSubmit={handleCreateInvite}
            style={{
              display: "flex",
              gap: "8px",
              flexWrap: "wrap",
              alignItems: "center",
              background: "var(--surface-muted)",
              padding: "10px 12px",
              borderRadius: "8px",
            }}
          >
            <span style={{ fontSize: "0.86rem", fontWeight: 600 }}>
              ارسال اجازه اتصال به صاحب سایت:
            </span>
            <input
              type="text"
              placeholder="نام صاحب سایت (اختیاری)"
              value={recipientLabel}
              onChange={(e) => setRecipientLabel(e.target.value)}
              style={{ maxWidth: "220px", padding: "6px 10px" }}
            />
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={busy}
            >
              ساخت لینک دعوت ۷۲ ساعته
            </button>

            {invites.length > 0 && (
              <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                آخرین لینک:{" "}
                {invites[0]!.usedAt ? "استفاده‌شده ✓" : "در انتظار تایید"}
              </span>
            )}
          </form>

          {generatedInviteUrl && (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "8px",
                flexWrap: "wrap",
                background: "#eff6ff",
                border: "1px solid #bfdbfe",
                borderRadius: "8px",
                padding: "10px 12px",
                fontSize: "0.84rem",
              }}
            >
              <div>
                <strong>لینک آماده ارسال به صاحب سایت:</strong>{" "}
                <span className="mono" style={{ wordBreak: "break-all" }}>
                  {generatedInviteUrl}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={copyInviteUrl}
              >
                {inviteCopied ? "کپی شد!" : "کپی لینک"}
              </button>
            </div>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            background: "#fef2f2",
            color: "#991b1b",
            border: "1px solid #fecaca",
            borderRadius: "8px",
            padding: "10px 12px",
            fontSize: "0.88rem",
            marginBottom: "10px",
          }}
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          style={{
            background: "#f0fdfa",
            color: "#115e59",
            border: "1px solid #99f6e4",
            borderRadius: "8px",
            padding: "8px 12px",
            fontSize: "0.86rem",
            marginBottom: "10px",
          }}
        >
          {notice}
        </div>
      )}

      {overview.totals.trackedPagesCount > 0 ||
      overview.totals.inspectedUrlsCount > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div className="grid-3">
            <div
              style={{
                background: "var(--surface-muted)",
                borderRadius: "8px",
                padding: "10px 12px",
              }}
            >
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                کلیک و ایمپرشن ({overview.totals.dateRangeStart} تا{" "}
                {overview.totals.dateRangeEnd})
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 700 }}>
                <span className="mono">
                  {overview.totals.clicks.toLocaleString("en-US")}
                </span>{" "}
                کلیک ·{" "}
                <span className="mono">
                  {overview.totals.impressions.toLocaleString("en-US")}
                </span>{" "}
                نمایش
              </div>
            </div>

            <div
              style={{
                background: "var(--surface-muted)",
                borderRadius: "8px",
                padding: "10px 12px",
              }}
            >
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                نرخ کلیک و جایگاه میانگین
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 700 }}>
                CTR{" "}
                <span className="mono">
                  {(overview.totals.avgCtr * 100).toFixed(2)}%
                </span>{" "}
                · جایگاه{" "}
                <span className="mono">
                  {overview.totals.avgPosition.toFixed(1)}
                </span>
              </div>
            </div>

            <div
              style={{
                background: "var(--surface-muted)",
                borderRadius: "8px",
                padding: "10px 12px",
              }}
            >
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                وضعیت ایندکس URL Inspection
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 700 }}>
                <span className="mono">
                  {overview.totals.inspectedUrlsCount}
                </span>{" "}
                بررسی ·{" "}
                <span className="mono">
                  {overview.totals.nonPassInspectionsCount}
                </span>{" "}
                هشدار
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className={`btn ${activeTab === "top_queries" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setActiveTab("top_queries")}
            >
              کوئری‌های برتر ({overview.topQueries.length})
            </button>
            <button
              type="button"
              className={`btn ${activeTab === "quick_wins" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setActiveTab("quick_wins")}
            >
              فرصت‌های Quick Win ({overview.quickWins.length})
            </button>
            <button
              type="button"
              className={`btn ${activeTab === "top_pages" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setActiveTab("top_pages")}
            >
              صفحات برتر ({overview.topPages.length})
            </button>
            <button
              type="button"
              className={`btn ${activeTab === "inspections" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setActiveTab("inspections")}
            >
              وضعیت ایندکس ({overview.inspections.length})
            </button>
          </div>

          {activeTab === "top_queries" && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--border)", textAlign: "right" }}>
                    <th style={{ padding: "6px" }}>کلمه کلیدی</th>
                    <th style={{ padding: "6px" }}>صفحه هدف</th>
                    <th style={{ padding: "6px" }}>کلیک</th>
                    <th style={{ padding: "6px" }}>ایمپرشن</th>
                    <th style={{ padding: "6px" }}>CTR</th>
                    <th style={{ padding: "6px" }}>جایگاه</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.topQueries.map((q, idx) => (
                    <tr key={`${q.query}-${idx}`} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "6px", fontWeight: 600 }}>{q.query}</td>
                      <td className="mono" style={{ padding: "6px", maxWidth: "240px", wordBreak: "break-all" }}>
                        {q.url}
                      </td>
                      <td className="mono" style={{ padding: "6px" }}>{q.clicks}</td>
                      <td className="mono" style={{ padding: "6px" }}>{q.impressions}</td>
                      <td className="mono" style={{ padding: "6px" }}>{(q.ctr * 100).toFixed(2)}%</td>
                      <td className="mono" style={{ padding: "6px" }}>{q.position.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === "quick_wins" && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--border)", textAlign: "right" }}>
                    <th style={{ padding: "6px" }}>کوئری (رتبه ۵ تا ۲۰)</th>
                    <th style={{ padding: "6px" }}>صفحه</th>
                    <th style={{ padding: "6px" }}>ایمپرشن</th>
                    <th style={{ padding: "6px" }}>CTR</th>
                    <th style={{ padding: "6px" }}>جایگاه</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.quickWins.map((w, idx) => (
                    <tr key={`${w.url}-${idx}`} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "6px", fontWeight: 600 }}>{w.query ?? "—"}</td>
                      <td className="mono" style={{ padding: "6px", maxWidth: "260px", wordBreak: "break-all" }}>{w.url}</td>
                      <td className="mono" style={{ padding: "6px" }}>{w.impressions}</td>
                      <td className="mono" style={{ padding: "6px" }}>{(w.ctr * 100).toFixed(2)}%</td>
                      <td className="mono" style={{ padding: "6px" }}>{w.position.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === "top_pages" && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--border)", textAlign: "right" }}>
                    <th style={{ padding: "6px" }}>آدرس صفحه</th>
                    <th style={{ padding: "6px" }}>کلیک</th>
                    <th style={{ padding: "6px" }}>ایمپرشن</th>
                    <th style={{ padding: "6px" }}>CTR</th>
                    <th style={{ padding: "6px" }}>جایگاه</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.topPages.map((p) => (
                    <tr key={p.url} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td className="mono" style={{ padding: "6px", maxWidth: "280px", wordBreak: "break-all" }}>{p.url}</td>
                      <td className="mono" style={{ padding: "6px" }}>{p.clicks}</td>
                      <td className="mono" style={{ padding: "6px" }}>{p.impressions}</td>
                      <td className="mono" style={{ padding: "6px" }}>{(p.ctr * 100).toFixed(2)}%</td>
                      <td className="mono" style={{ padding: "6px" }}>{p.position.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === "inspections" && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--border)", textAlign: "right" }}>
                    <th style={{ padding: "6px" }}>URL</th>
                    <th style={{ padding: "6px" }}>نتیجه</th>
                    <th style={{ padding: "6px" }}>وضعیت گوگل (Coverage)</th>
                    <th style={{ padding: "6px" }}>Google Canonical</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.inspections.map((insp) => (
                    <tr key={insp.url} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td className="mono" style={{ padding: "6px", maxWidth: "240px", wordBreak: "break-all" }}>{insp.url}</td>
                      <td style={{ padding: "6px" }}>
                        <span className={`badge ${insp.verdict === "PASS" ? "badge-teal" : "badge-amber"} mono`}>
                          {insp.verdict}
                        </span>
                      </td>
                      <td style={{ padding: "6px" }}>{insp.coverageState}</td>
                      <td className="mono" style={{ padding: "6px", maxWidth: "220px", wordBreak: "break-all" }}>
                        {insp.googleCanonical ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
