"use client";

import type { GitHubOverview } from "@seo-engine/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch } from "@/lib/api-client";

interface GitHubConnectionPanelProps {
  siteId: string;
  canManage: boolean;
  initialOverview: GitHubOverview;
  initialError?: string | null;
  initialNotice?: string | null;
}

export function GitHubConnectionPanel({
  siteId,
  canManage,
  initialOverview,
  initialError = null,
  initialNotice = null,
}: GitHubConnectionPanelProps) {
  const router = useRouter();
  const [overview, setOverview] = useState<GitHubOverview>(initialOverview);
  const [selectedRepo, setSelectedRepo] = useState<string>(
    initialOverview.connection?.selectedRepoFullName ??
      initialOverview.connection?.availableRepos[0]?.fullName ??
      "",
  );
  const [selectedBranch, setSelectedBranch] = useState<string>(
    initialOverview.connection?.selectedBranch ??
      initialOverview.connection?.availableRepos[0]?.defaultBranch ??
      "main",
  );
  const [busy, setBusy] = useState(false);
  const [directRepoUrl, setDirectRepoUrl] = useState("");
  const [directBranch, setDirectBranch] = useState("");
  const [directPat, setDirectPat] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(initialNotice);

  const conn = overview.connection;
  const isConnected = conn?.status === "connected";
  const needsRepo = conn?.status === "pending_repo_selection";

  async function handleStartGitHub(mode: "install" | "oauth") {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/github`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const data = (await res.json()) as { authUrl?: string; error?: string };
      if (!res.ok || !data.authUrl) {
        setError(data.error ?? "شروع اتصال GitHub ناموفق بود.");
        return;
      }
      window.location.href = data.authUrl;
    } catch {
      setError("خطا در ارتباط با سرور برای اتصال GitHub.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRepo() {
    if (!selectedRepo) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/github`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repoFullName: selectedRepo,
          branch: selectedBranch.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        connection?: GitHubOverview["connection"];
        error?: string;
      };
      if (!res.ok || !data.connection) {
        setError(data.error ?? "ذخیره مخزن GitHub ناموفق بود.");
        return;
      }
      setOverview((prev) => ({ ...prev, connection: data.connection! }));
      setNotice(`مخزن ${data.connection.selectedRepoFullName} متصل شد.`);
      router.refresh();
    } catch {
      setError("خطا در ذخیره مخزن.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRefreshRepos() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/github`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh" }),
      });
      const data = (await res.json()) as {
        connection?: GitHubOverview["connection"];
        error?: string;
      };
      if (!res.ok || !data.connection) {
        setError(data.error ?? "به‌روزرسانی لیست مخازن ناموفق بود.");
        return;
      }
      setOverview((prev) => ({ ...prev, connection: data.connection! }));
      if (!selectedRepo && data.connection.availableRepos[0]) {
        setSelectedRepo(data.connection.availableRepos[0].fullName);
        setSelectedBranch(data.connection.availableRepos[0].defaultBranch);
      }
      setNotice(
        `فهرست مخازن به‌روز شد (${data.connection.availableRepos.length} مخزن مجاز).`,
      );
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAnalyzeRepo() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/github/analyze`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        error?: string;
        repoFullName?: string;
        branch?: string;
        commitSha?: string | null;
        analysis?: {
          framework?: string | null;
          routesCount?: number;
          detectionReason?: string;
        };
      };
      if (!res.ok) {
        setError(data.error ?? "تحلیل مخزن GitHub ناموفق بود.");
        return;
      }
      const shortSha = data.commitSha ? ` (${data.commitSha.slice(0, 7)})` : "";
      const routesText = data.analysis?.framework
        ? `${data.analysis.routesCount ?? 0} مسیر بررسی شد.`
        : (data.analysis?.detectionReason ?? "تحلیل انجام شد.");
      setNotice(
        `تحلیل مخزن ${data.repoFullName ?? ""}${shortSha} کامل شد: ${routesText}`,
      );
      router.refresh();
    } catch {
      setError("خطا در اجرای تحلیل از GitHub.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDirectConnect(
    event: React.FormEvent,
    analyzeImmediately = false,
  ) {
    event.preventDefault();
    if (!directRepoUrl.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/github`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "direct",
          repoUrl: directRepoUrl.trim(),
          branch: directBranch.trim() || undefined,
          accessToken: directPat.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        connection?: GitHubOverview["connection"];
        error?: string;
      };
      if (!res.ok || !data.connection) {
        setError(data.error ?? "اتصال مستقیم به مخزن GitHub ناموفق بود.");
        return;
      }
      setOverview((prev) => ({ ...prev, connection: data.connection! }));
      setSelectedRepo(data.connection.selectedRepoFullName ?? "");
      setSelectedBranch(data.connection.selectedBranch ?? "main");
      setDirectPat("");

      if (analyzeImmediately) {
        const analyzeRes = await apiFetch(`/api/sites/${siteId}/github/analyze`, {
          method: "POST",
        });
        const analyzeData = (await analyzeRes.json()) as {
          error?: string;
          repoFullName?: string;
          commitSha?: string | null;
          analysis?: {
            framework?: string | null;
            routesCount?: number;
            detectionReason?: string;
          };
        };
        if (!analyzeRes.ok) {
          setError(
            analyzeData.error ??
              "مخزن متصل شد، اما اجرای تحلیل ناموفق بود.",
          );
          router.refresh();
          return;
        }
        const shortSha = analyzeData.commitSha
          ? ` (${analyzeData.commitSha.slice(0, 7)})`
          : "";
        const routesText = analyzeData.analysis?.framework
          ? `${analyzeData.analysis.routesCount ?? 0} مسیر بررسی شد.`
          : (analyzeData.analysis?.detectionReason ?? "تحلیل انجام شد.");
        setNotice(
          `مخزن ${analyzeData.repoFullName ?? ""}${shortSha} متصل و تحلیل شد: ${routesText}`,
        );
        router.refresh();
        return;
      }

      setNotice(
        `مخزن ${data.connection.selectedRepoFullName}@${data.connection.selectedBranch ?? "main"} متصل شد. اکنون «تحلیل خودکار کد از GitHub» را بزنید.`,
      );
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور برای اتصال مستقیم GitHub.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/github`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? "قطع اتصال GitHub ناموفق بود.");
        return;
      }
      setOverview((prev) => ({ ...prev, connection: null }));
      setSelectedRepo("");
      setNotice("اتصال GitHub قطع شد.");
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
              اتصال مستقیم به GitHub (دسترسی فقط‌خواندنی کد منبع)
            </h2>
            <span
              className={`badge ${
                isConnected
                  ? "badge-teal"
                  : needsRepo
                    ? "badge-amber"
                    : "badge-teal"
              }`}
            >
              {isConnected
                ? "متصل"
                : needsRepo
                  ? "انتخاب مخزن"
                  : "آماده اتصال مستقیم"}
            </span>
            {conn?.selectedRepoFullName && (
              <span className="badge badge-slate mono">
                {conn.selectedRepoFullName}@{conn.selectedBranch ?? "main"}
              </span>
            )}
            {conn?.lastCommitSha && (
              <span className="badge badge-slate mono">
                {conn.lastCommitSha.slice(0, 7)}
              </span>
            )}
          </div>
          <p style={{ margin: "6px 0 0", fontSize: "0.86rem", color: "var(--text-muted)" }}>
            {conn
              ? `حساب GitHub: @${conn.githubLogin} · آخرین تحلیل: ${
                  conn.lastAnalyzedAt
                    ? new Date(conn.lastAnalyzedAt).toLocaleString("fa-IR")
                    : "هنوز انجام نشده"
                }`
              : "به جای ساخت و آپلود دستی فایل ZIP، به مخزن Next.js یا WordPress/WooCommerce خود متصل شوید تا تحلیل ایستا و ساخت اختیاری Draft PR با یک کلیک انجام شود."}
          </p>
        </div>

        {canManage && (
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {isConnected && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={handleAnalyzeRepo}
              >
                تحلیل خودکار کد از GitHub
              </button>
            )}
            {overview.oauthConfigured && (
              <button
                type="button"
                className={`btn ${isConnected ? "btn-secondary" : "btn-primary"}`}
                disabled={busy}
                onClick={() => handleStartGitHub("install")}
              >
                {conn ? "مدیریت / انتخاب مخازن در GitHub" : "اتصال یک‌کلیکی با GitHub App"}
              </button>
            )}
            {!conn && overview.oauthConfigured && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => handleStartGitHub("oauth")}
              >
                ورود با اپ نصب‌شده قبلی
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
        )}
      </div>

      {!conn && canManage && (
        <form
          onSubmit={(e) => handleDirectConnect(e, true)}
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
            type="text"
            className="input mono"
            style={{ minWidth: "230px", flex: 2 }}
            placeholder="owner/repo یا https://github.com/owner/repo"
            required
            value={directRepoUrl}
            disabled={busy}
            onChange={(e) => setDirectRepoUrl(e.target.value)}
          />
          <input
            type="text"
            className="input mono"
            style={{ width: "130px" }}
            placeholder="شاخه (پیش‌فرض)"
            value={directBranch}
            disabled={busy}
            onChange={(e) => setDirectBranch(e.target.value)}
          />
          <input
            type="password"
            className="input mono"
            style={{ width: "185px" }}
            placeholder="توکن PAT (اختیاری برای مخزن خصوصی)"
            value={directPat}
            disabled={busy}
            onChange={(e) => setDirectPat(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !directRepoUrl.trim()}
          >
            {busy ? "در حال اتصال و تحلیل…" : "اتصال و تحلیل فوری مخزن"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || !directRepoUrl.trim()}
            onClick={(e) => void handleDirectConnect(e, false)}
          >
            فقط ذخیره اتصال
          </button>
          {!overview.oauthConfigured && (
            <div style={{ width: "100%", fontSize: "0.78rem", color: "var(--text-muted)", marginTop: "2px" }}>
              مخازن عمومی بدون توکن و مخازن خصوصی با توکن PAT قابل بررسی هستند (برای فعال‌سازی OAuth یک‌کلیکی، متغیر <code className="mono">GITHUB_CLIENT_SECRET</code> را روی سرور تنظیم کنید).
            </div>
          )}
        </form>
      )}

      {conn && (needsRepo || conn.availableRepos.length > 0) && canManage && (
        <div
          style={{
            background: "var(--surface-muted)",
            padding: "12px",
            borderRadius: "8px",
            marginBottom: "12px",
            display: "flex",
            gap: "10px",
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          {conn.availableRepos.length > 0 ? (
            <>
              <select
                className="input mono"
                style={{ minWidth: "240px", flex: 1 }}
                value={selectedRepo}
                disabled={busy}
                onChange={(e) => {
                  const fullName = e.target.value;
                  setSelectedRepo(fullName);
                  const found = conn.availableRepos.find(
                    (r) => r.fullName === fullName,
                  );
                  if (found) setSelectedBranch(found.defaultBranch);
                }}
              >
                {conn.availableRepos.map((repo) => (
                  <option key={repo.id} value={repo.fullName}>
                    {repo.fullName} ({repo.private ? "خصوصی" : "عمومی"})
                  </option>
                ))}
              </select>
              <input
                type="text"
                className="input mono"
                style={{ width: "140px" }}
                placeholder="main"
                value={selectedBranch}
                disabled={busy}
                onChange={(e) => setSelectedBranch(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !selectedRepo}
                onClick={handleSaveRepo}
              >
                ذخیره مخزن
              </button>
            </>
          ) : (
            <span style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
              هنوز مخزنی به اپ «{overview.appSlug}» داده نشده است؛ دکمه مدیریت مخازن را بزنید.
            </span>
          )}
          {conn.installationId && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={handleRefreshRepos}
            >
              به‌روزرسانی لیست مخازن
            </button>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            background: "var(--danger-soft)",
            color: "var(--danger)",
            padding: "10px 14px",
            borderRadius: "8px",
            fontSize: "0.9rem",
            marginTop: "8px",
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
            fontSize: "0.9rem",
            marginTop: "8px",
          }}
        >
          {notice}
        </div>
      )}
    </section>
  );
}
