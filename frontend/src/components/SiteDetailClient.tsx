"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { faDictionary } from "@/i18n/fa";
import { apiFetch } from "@/lib/api-client";

interface SiteDetailClientProps {
  siteId: string;
  ownershipStatus: "pending" | "verified" | "failed";
  scheduleInterval: "manual" | "daily" | "weekly";
  nextScheduledRunAt: string | null;
  maxZipSizeMb: number;
  role: string;
  latestAuditId?: string | null;
  hasActiveCrawl?: boolean;
  mode?: "all" | "crawl-controls" | "zip-only";
}

export function SiteDetailClient({
  siteId,
  ownershipStatus,
  scheduleInterval,
  nextScheduledRunAt,
  maxZipSizeMb,
  role,
  latestAuditId,
  hasActiveCrawl = false,
  mode = "all",
}: SiteDetailClientProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [preferredFramework, setPreferredFramework] = useState<
    "auto" | "nextjs" | "wordpress"
  >("auto");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pollUntilMs, setPollUntilMs] = useState<number>(0);

  const shouldPoll = hasActiveCrawl || pollUntilMs > Date.now();

  useEffect(() => {
    if (!shouldPoll) {
      return;
    }
    const timer = setInterval(() => {
      if (!hasActiveCrawl && pollUntilMs <= Date.now()) {
        clearInterval(timer);
        return;
      }
      router.refresh();
    }, 3000);
    return () => clearInterval(timer);
  }, [hasActiveCrawl, pollUntilMs, router, shouldPoll]);

  if (role === "viewer") {
    return null;
  }

  async function handleVerify() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/verify`, { method: "POST" });
      const data = (await res.json()) as {
        verified?: boolean;
        messageFa?: string;
        error?: string;
      };
      if (data.verified) {
        setNotice(data.messageFa ?? "مالکیت دامنه تأیید شد.");
      } else {
        setError(data.messageFa ?? data.error ?? "تأیید ناموفق بود.");
      }
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStartCrawl() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/audits`, { method: "POST" });
      const data = (await res.json()) as {
        error?: string;
        executionMode?: "serverless_inline" | "worker_queue";
      };
      if (!res.ok) {
        setError(data.error ?? "شروع خزش ناموفق بود.");
        return;
      }
      if (data.executionMode === "serverless_inline") {
        setPollUntilMs(Date.now() + 90_000);
        setNotice("خزش سایت آغاز شد؛ نتایج به‌صورت خودکار به‌روزرسانی می‌شوند.");
      } else {
        setPollUntilMs(Date.now() + 20_000);
        setNotice("درخواست خزش در صف PostgreSQL ثبت شد.");
      }
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReanalyze() {
    if (!latestAuditId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/audits/${latestAuditId}/reanalyze`, {
        method: "POST",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "تحلیل مجدد ناموفق بود.");
        return;
      }
      setNotice("قوانین سئو روی داده‌های خزش‌شده مجدداً اجرا شدند.");
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusy(false);
    }
  }

  async function handleScheduleChange(nextInterval: "manual" | "daily" | "weekly") {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/schedule`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleInterval: nextInterval }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "تغییر زمان‌بند ناموفق بود.");
        return;
      }
      setNotice(
        `زمان‌بندی خزش به «${faDictionary.scheduleIntervals[nextInterval]}» تغییر یافت.`,
      );
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusy(false);
    }
  }

  async function handleZipUpload(event: React.FormEvent) {
    event.preventDefault();
    if (!zipFile) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append("file", zipFile);
      formData.append("framework", preferredFramework);

      const res = await apiFetch(`/api/sites/${siteId}/code-snapshots`, {
        method: "POST",
        body: formData,
      });
      if (res.status === 413) {
        setError(
          "حجم فایل ZIP از سقف مجاز سرور بیشتر است؛ لطفاً پوشه‌های node_modules و .next را پیش از فشرده‌سازی حذف کنید.",
        );
        return;
      }
      let data: {
        error?: string;
        framework?: string | null;
        detectionReason?: string;
        routesCount?: number;
      } = {};
      try {
        data = (await res.json()) as typeof data;
      } catch {
        data = {};
      }
      if (!res.ok) {
        setError(data.error ?? "تحلیل فایل ZIP ناموفق بود.");
        return;
      }
      setZipFile(null);
      setNotice(
        data.framework
          ? `تحلیل ایستا (${data.framework}) کامل شد: ${data.routesCount ?? 0} مسیر بررسی شد.`
          : (data.detectionReason ?? "فایل ZIP بررسی شد."),
      );
      router.refresh();
    } catch {
      setError("خطا در ارسال فایل ZIP.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {mode !== "zip-only" && (
        <>
          <div
            style={{
              display: "flex",
              gap: "10px",
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={handleVerify}
            >
              {faDictionary.dashboard.verifyBtn}
            </button>
            {ownershipStatus === "verified" && (
              <button
                type="button"
                className="btn btn-gold"
                disabled={busy}
                onClick={handleStartCrawl}
              >
                {faDictionary.dashboard.startCrawlBtn}
              </button>
            )}
            {latestAuditId && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={handleReanalyze}
              >
                تحلیل مجدد قوانین
              </button>
            )}
            <label style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span style={{ fontSize: "0.85rem" }}>
                {faDictionary.siteDetail.scheduleLabel}:
              </span>
              <select
                className="select"
                style={{ width: "auto" }}
                value={scheduleInterval}
                disabled={busy}
                onChange={(e) =>
                  handleScheduleChange(
                    e.target.value as "manual" | "daily" | "weekly",
                  )
                }
              >
                <option value="manual">
                  {faDictionary.scheduleIntervals.manual}
                </option>
                <option value="daily">
                  {faDictionary.scheduleIntervals.daily}
                </option>
                <option value="weekly">
                  {faDictionary.scheduleIntervals.weekly}
                </option>
              </select>
            </label>
          </div>

          {nextScheduledRunAt && (
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
              {faDictionary.siteDetail.nextRunLabel}:{" "}
              <span className="mono">{nextScheduledRunAt}</span>
            </div>
          )}
        </>
      )}

      {mode !== "crawl-controls" && (
        <form
          onSubmit={handleZipUpload}
          style={{
            display: "flex",
            gap: "10px",
            flexWrap: "wrap",
            alignItems: "center",
            borderTop: mode === "all" ? "1px solid var(--border)" : "none",
            paddingTop: mode === "all" ? "10px" : 0,
          }}
        >
          <input
            type="file"
            accept=".zip"
            disabled={busy}
            onChange={(e) => setZipFile(e.target.files?.[0] ?? null)}
          />
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="فریمورک پروژه ZIP"
            disabled={busy}
            value={preferredFramework}
            onChange={(e) =>
              setPreferredFramework(
                e.target.value as "auto" | "nextjs" | "wordpress",
              )
            }
          >
            <option value="auto">تشخیص خودکار (Next.js / WordPress)</option>
            <option value="nextjs">Next.js</option>
            <option value="wordpress">WordPress / WooCommerce</option>
          </select>
          <button
            type="submit"
            className="btn btn-gold"
            disabled={busy || !zipFile}
          >
            تحلیل ایستا کد ZIP (حداکثر {maxZipSizeMb}MB)
          </button>
          <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
            کد شما هرگز اجرا یا تغییر داده نمی‌شود.
          </span>
        </form>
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
    </div>
  );
}
