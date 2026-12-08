"use client";

import type {
  SerializedWpCmsProposal,
  WpCmsOverview,
} from "@seo-engine/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch } from "@/lib/api-client";

interface WordPressCmsPanelProps {
  siteId: string;
  baseUrl: string;
  canManage: boolean;
  initialOverview: WpCmsOverview;
}

function fieldLabelFa(fieldKey: SerializedWpCmsProposal["fieldKey"]): string {
  switch (fieldKey) {
    case "seo_title":
      return "عنوان سئو (SEO Title)";
    case "seo_description":
      return "توضیحات متا (Meta Description)";
    case "excerpt":
      return "چکیده (Excerpt)";
    case "title":
      return "عنوان اصلی (Title)";
  }
}

function proposalStatusBadge(status: SerializedWpCmsProposal["status"]): {
  label: string;
  className: string;
} {
  switch (status) {
    case "pending_review":
      return { label: "در انتظار تأیید", className: "badge-amber" };
    case "approved":
      return { label: "تأییدشده (آماده اعمال)", className: "badge-teal" };
    case "rejected":
      return { label: "ردشده", className: "badge-slate" };
    case "applied":
      return { label: "اعمال‌شده روی سایت", className: "badge-teal" };
    case "failed":
      return { label: "خطا در اعمال", className: "badge-slate" };
  }
}

export function WordPressCmsPanel({
  siteId,
  baseUrl,
  canManage,
  initialOverview,
}: WordPressCmsPanelProps) {
  const router = useRouter();
  const [overview, setOverview] = useState<WpCmsOverview>(initialOverview);
  const [wpSiteUrl, setWpSiteUrl] = useState(
    initialOverview.connection?.wpSiteUrl ?? baseUrl,
  );
  const [username, setUsername] = useState(
    initialOverview.connection?.username === "__public_readonly__"
      ? ""
      : (initialOverview.connection?.username ?? ""),
  );
  const [appPassword, setAppPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const conn = overview.connection;
  const isConnected = conn?.status === "connected" || conn?.status === "error";
  const isPublicReadOnly = conn?.username === "__public_readonly__";

  async function handleConnect(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/wp-cms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wpSiteUrl: wpSiteUrl.trim() || undefined,
          username: username.trim(),
          appPassword: appPassword.trim(),
        }),
      });
      const data = (await res.json()) as {
        connection?: WpCmsOverview["connection"];
        error?: string;
      };
      if (!res.ok || !data.connection) {
        setError(data.error ?? "اتصال به WordPress REST API ناموفق بود.");
        return;
      }
      setOverview((prev) => ({ ...prev, connection: data.connection! }));
      setAppPassword("");
      setNotice(
        `اتصال زنده به ${data.connection.wpSiteUrl} برقرار شد (پلاگین سئو: ${data.connection.seoPlugin}${data.connection.woocommerceActive ? " · WooCommerce فعال" : ""}).`,
      );
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور هنگام اتصال وردپرس.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSync() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/wp-cms/sync`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        scannedCount?: number;
        newProposalsCount?: number;
        overview?: WpCmsOverview;
        error?: string;
      };
      if (!res.ok || !data.overview) {
        setError(data.error ?? "اسکن REST API وردپرس ناموفق بود.");
        return;
      }
      setOverview(data.overview);
      setNotice(
        `اسکن زنده کامل شد: ${data.scannedCount ?? 0} نوشته/برگه/محصول بررسی و ${data.newProposalsCount ?? 0} پیشنهاد جدید ثبت شد.`,
      );
      router.refresh();
    } catch {
      setError("خطا در همگام‌سازی وردپرس.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReview(proposalId: string, action: "approve" | "reject") {
    setBusyProposalId(proposalId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/sites/${siteId}/wp-cms/proposals/${proposalId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        },
      );
      const data = (await res.json()) as {
        proposal?: SerializedWpCmsProposal;
        error?: string;
      };
      if (!res.ok || !data.proposal) {
        setError(data.error ?? "ثبت وضعیت پیشنهاد وردپرس ناموفق بود.");
        return;
      }
      setOverview((prev) => ({
        ...prev,
        proposals: prev.proposals.map((p) =>
          p.id === data.proposal!.id ? data.proposal! : p,
        ),
      }));
      setNotice(
        action === "approve"
          ? "پیشنهاد تأیید شد؛ اکنون می‌توانید دکمه «اعمال روی وردپرس» را بزنید."
          : "پیشنهاد تغییر رد شد.",
      );
      router.refresh();
    } catch {
      setError("خطا در بررسی پیشنهاد وردپرس.");
    } finally {
      setBusyProposalId(null);
    }
  }

  async function handleApply(proposalId: string) {
    setBusyProposalId(proposalId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/sites/${siteId}/wp-cms/proposals/${proposalId}`,
        {
          method: "POST",
        },
      );
      const data = (await res.json()) as {
        proposal?: SerializedWpCmsProposal;
        error?: string;
      };
      if (!res.ok || !data.proposal) {
        setError(data.error ?? "اعمال تغییر روی سایت وردپرس ناموفق بود.");
        return;
      }
      setOverview((prev) => ({
        ...prev,
        proposals: prev.proposals.map((p) =>
          p.id === data.proposal!.id ? data.proposal! : p,
        ),
      }));
      setNotice(
        `فیلد ${fieldLabelFa(data.proposal.fieldKey)} برای «${data.proposal.resourceTitle}» با موفقیت روی سایت وردپرسی به‌روزرسانی شد.`,
      );
      router.refresh();
    } catch {
      setError("خطا در اعمال تغییر روی WordPress REST API.");
    } finally {
      setBusyProposalId(null);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/wp-cms`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? "قطع اتصال وردپرس ناموفق بود.");
        return;
      }
      setOverview((prev) => ({ ...prev, connection: null }));
      setNotice("اتصال WordPress REST API قطع شد.");
      router.refresh();
    } catch {
      setError("خطا در قطع اتصال.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" style={{ marginBottom: "20px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "14px",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <h2 style={{ margin: 0, fontSize: "1.08rem" }}>
              اتصال زنده WordPress REST API و ویرایش کنترل‌شده CMS
            </h2>
            <span
              className={`badge ${
                conn?.status === "connected"
                  ? "badge-teal"
                  : conn?.status === "error"
                    ? "badge-amber"
                    : "badge-slate"
              }`}
            >
              {conn?.status === "connected"
                ? "متصل"
                : conn?.status === "error"
                  ? "خطا در همگام‌سازی"
                  : "متصل نشده"}
            </span>
            {conn && (
              <span className="badge badge-slate mono">
                {conn.seoPlugin}
                {conn.woocommerceActive ? " + woo" : ""}
              </span>
            )}
          </div>
          <p style={{ margin: "6px 0 0", fontSize: "0.86rem", color: "var(--text-muted)" }}>
            {conn
              ? `سایت: ${conn.wpSiteUrl} · ${
                  isPublicReadOnly
                    ? "حالت: اسکن عمومی REST (فقط‌خواندنی)"
                    : `کاربر: ${conn.username}`
                }${
                  conn.lastSyncedAt
                    ? ` · آخرین اسکن: ${new Date(conn.lastSyncedAt).toLocaleString("fa-IR")}`
                    : ""
                }`
              : "برای اسکن عمومی REST API وردپرس بدون نیاز به رمز «اتصال زنده وردپرس» را بزنید؛ یا با نام کاربری و Application Password برای ویرایش مستقیم متصل شوید."}
          </p>
        </div>

        {canManage && isConnected && (
          <div className="no-print" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={handleSync}
            >
              {busy ? "در حال اسکن CMS…" : "اسکن زنده نوشته‌ها و محصولات"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={handleDisconnect}
            >
              قطع اتصال
            </button>
          </div>
        )}
      </div>

      {canManage && !isConnected && (
        <form
          onSubmit={handleConnect}
          className="no-print"
          style={{
            background: "var(--surface-muted)",
            padding: "12px",
            borderRadius: "8px",
            marginBottom: "12px",
            display: "flex",
            gap: "8px",
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <input
            type="url"
            className="input mono"
            style={{ minWidth: "220px", flex: 1 }}
            placeholder={baseUrl}
            value={wpSiteUrl}
            disabled={busy}
            onChange={(e) => setWpSiteUrl(e.target.value)}
          />
          <input
            type="text"
            className="input mono"
            style={{ width: "180px" }}
            placeholder="نام کاربری (اختیاری)"
            value={username}
            disabled={busy}
            onChange={(e) => setUsername(e.target.value)}
          />
          <input
            type="password"
            className="input mono"
            style={{ width: "210px" }}
            placeholder="Application Password (اختیاری)"
            value={appPassword}
            disabled={busy}
            onChange={(e) => setAppPassword(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy}
          >
            {busy ? "در حال بررسی…" : "اتصال زنده وردپرس"}
          </button>
        </form>
      )}

      {error && (
        <div
          role="alert"
          style={{
            background: "var(--danger-soft)",
            color: "var(--danger)",
            padding: "10px 14px",
            borderRadius: "8px",
            marginBottom: "12px",
            fontSize: "0.88rem",
          }}
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          style={{
            background: "var(--success-soft)",
            color: "var(--success)",
            border: "1px solid var(--success-border)",
            padding: "10px 14px",
            borderRadius: "8px",
            marginBottom: "12px",
            fontSize: "0.88rem",
          }}
        >
          {notice}
        </div>
      )}

      {overview.proposals.length > 0 && (
        <div style={{ display: "grid", gap: "10px" }}>
          {overview.proposals.map((prop) => {
            const st = proposalStatusBadge(prop.status);
            return (
              <div
                key={prop.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: "10px",
                  padding: "12px",
                  background: "var(--bg)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                    gap: "8px",
                  }}
                >
                  <div>
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                      <strong style={{ fontSize: "0.92rem" }}>{prop.resourceTitle}</strong>
                      <span className={`badge ${st.className}`}>{st.label}</span>
                      <span className="badge badge-slate">{fieldLabelFa(prop.fieldKey)}</span>
                      <span className="badge badge-slate mono">{prop.resourceType}</span>
                    </div>
                    <div className="mono" style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginTop: "3px" }}>
                      {prop.resourceUrl}
                    </div>
                  </div>

                  {canManage && prop.status !== "applied" && (
                    <div className="no-print" style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      {prop.status !== "approved" && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ padding: "5px 10px", fontSize: "0.8rem" }}
                          disabled={busyProposalId === prop.id}
                          onClick={() => handleReview(prop.id, "approve")}
                        >
                          تأیید
                        </button>
                      )}
                      {prop.status !== "rejected" && (
                        <button
                          type="button"
                          className="btn btn-danger"
                          style={{ padding: "5px 10px", fontSize: "0.8rem" }}
                          disabled={busyProposalId === prop.id}
                          onClick={() => handleReview(prop.id, "reject")}
                        >
                          رد
                        </button>
                      )}
                      {prop.status === "approved" && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ padding: "5px 10px", fontSize: "0.8rem" }}
                          disabled={busyProposalId === prop.id}
                          onClick={() => handleApply(prop.id)}
                        >
                          {busyProposalId === prop.id ? "در حال ارسال…" : "اعمال روی وردپرس"}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <p style={{ margin: "6px 0", fontSize: "0.83rem", color: "var(--text-muted)" }}>
                  {prop.rationale}
                </p>
                <div
                  style={{
                    fontSize: "0.82rem",
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: "6px",
                    padding: "8px 10px",
                  }}
                >
                  <div>
                    <strong>فعلی:</strong> {prop.originalValue ?? "— (خالی)"}
                  </div>
                  <div style={{ color: "var(--primary)", marginTop: "4px" }}>
                    <strong>پیشنهادی:</strong> {prop.proposedValue}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
