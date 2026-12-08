"use client";

import type {
  PageSpeedSiteOverview,
  SerializedPageSpeedMetric,
} from "@seo-engine/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch } from "@/lib/api-client";

interface PageSpeedPanelProps {
  siteId: string;
  baseUrl: string;
  isVerified: boolean;
  canManage: boolean;
  initialOverview: PageSpeedSiteOverview;
}

function vitalStatusBadge(
  value: number | null,
  goodMax: number,
  poorMin: number,
): { label: string; style: React.CSSProperties } {
  if (value === null) {
    return {
      label: "ناموجود",
      style: { background: "var(--surface-muted)", color: "var(--text-muted)" },
    };
  }
  if (value <= goodMax) {
    return {
      label: "خوب",
      style: { background: "var(--success-soft)", color: "var(--success)" },
    };
  }
  if (value <= poorMin) {
    return {
      label: "نیازمند بهبود",
      style: { background: "var(--warning-soft)", color: "var(--warning)" },
    };
  }
  return {
    label: "ضعیف",
    style: { background: "var(--danger-soft)", color: "var(--danger)" },
  };
}

function formatMsOrSec(ms: number | null): string {
  if (ms === null) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

function StrategySummaryCard({
  title,
  metric,
}: {
  title: string;
  metric: SerializedPageSpeedMetric;
}) {
  const lcpBadge = vitalStatusBadge(metric.lcpMs, 2500, 4000);
  const clsBadge = vitalStatusBadge(metric.cls, 0.1, 0.25);
  const inpVal = metric.inpMs ?? metric.tbtMs;
  const inpBadge = vitalStatusBadge(inpVal, 200, metric.inpMs !== null ? 500 : 600);
  const ttfbBadge = vitalStatusBadge(metric.ttfbMs, 800, 1800);

  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderRadius: "10px",
        padding: "14px",
        background: "var(--bg)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "8px",
          marginBottom: "10px",
        }}
      >
        <strong style={{ fontSize: "0.95rem" }}>{title}</strong>
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          <span className="badge badge-slate">
            {metric.metricSource === "crux_field" ? "داده واقعی CrUX" : "Lighthouse Lab"}
          </span>
          {metric.performanceScore !== null && (
            <span
              className={`badge ${
                metric.performanceScore >= 85
                  ? "badge-teal"
                  : metric.performanceScore >= 50
                    ? "badge-amber"
                    : "badge-slate"
              }`}
            >
              عملکرد: {metric.performanceScore}/100
            </span>
          )}
          {metric.seoScore !== null && (
            <span className="badge badge-slate">سئو Lighthouse: {metric.seoScore}/100</span>
          )}
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
          gap: "8px",
          fontSize: "0.84rem",
        }}
      >
        <div style={{ background: "var(--surface)", padding: "8px", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div style={{ color: "var(--text-muted)" }}>LCP</div>
          <div className="mono" style={{ fontWeight: 700, margin: "2px 0" }}>
            {formatMsOrSec(metric.lcpMs)}
          </div>
          <span className="badge" style={lcpBadge.style}>{lcpBadge.label}</span>
        </div>

        <div style={{ background: "var(--surface)", padding: "8px", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div style={{ color: "var(--text-muted)" }}>CLS</div>
          <div className="mono" style={{ fontWeight: 700, margin: "2px 0" }}>
            {metric.cls !== null ? metric.cls.toFixed(3) : "—"}
          </div>
          <span className="badge" style={clsBadge.style}>{clsBadge.label}</span>
        </div>

        <div style={{ background: "var(--surface)", padding: "8px", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div style={{ color: "var(--text-muted)" }}>
            {metric.inpMs !== null ? "INP (واقعی)" : "TBT (آزمایشگاهی)"}
          </div>
          <div className="mono" style={{ fontWeight: 700, margin: "2px 0" }}>
            {inpVal !== null ? `${Math.round(inpVal)}ms` : "—"}
          </div>
          <span className="badge" style={inpBadge.style}>{inpBadge.label}</span>
        </div>

        <div style={{ background: "var(--surface)", padding: "8px", borderRadius: "6px", border: "1px solid var(--border)" }}>
          <div style={{ color: "var(--text-muted)" }}>TTFB</div>
          <div className="mono" style={{ fontWeight: 700, margin: "2px 0" }}>
            {formatMsOrSec(metric.ttfbMs)}
          </div>
          <span className="badge" style={ttfbBadge.style}>{ttfbBadge.label}</span>
        </div>
      </div>

      <div
        className="mono"
        style={{
          marginTop: "8px",
          fontSize: "0.78rem",
          color: "var(--text-muted)",
          wordBreak: "break-all",
        }}
      >
        {metric.pageUrl}
        {metric.isCrawlable === false && " · [رندر JS غیرقابل ایندکس!]"}
      </div>

      {metric.opportunities.length > 0 && (
        <div style={{ marginTop: "8px", fontSize: "0.8rem", color: "var(--text-muted)" }}>
          <strong>پیشنهادهای سرعت Lighthouse:</strong>{" "}
          {metric.opportunities
            .slice(0, 3)
            .map((o) => `${o.title}${o.savingsMs ? ` (~${o.savingsMs}ms)` : ""}`)
            .join(" · ")}
        </div>
      )}
    </div>
  );
}

export function PageSpeedPanel({
  siteId,
  baseUrl,
  isVerified,
  canManage,
  initialOverview,
}: PageSpeedPanelProps) {
  const router = useRouter();
  const [overview, setOverview] = useState<PageSpeedSiteOverview>(initialOverview);
  const [customUrl, setCustomUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleRunPageSpeed() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/pagespeed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUrl: customUrl.trim() || undefined,
          strategies: ["mobile", "desktop"],
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        measuredCount?: number;
        summaryCounts?: { critical: number; high: number; medium: number; low: number };
      };
      if (!res.ok) {
        setError(data.error ?? "اجرای سنجش PageSpeed ناموفق بود.");
        return;
      }

      const overviewRes = await apiFetch(`/api/sites/${siteId}/pagespeed`);
      if (overviewRes.ok) {
        setOverview((await overviewRes.json()) as PageSpeedSiteOverview);
      }

      setNotice(
        `سنجش Core Web Vitals برای ${data.measuredCount ?? 0} گزارش انجام شد و یافته‌های سرعت/رندر JS در امتیاز سلامت لحاظ گردید.`,
      );
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرویس PageSpeed Insights.");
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
              Core Web Vitals و رندر مرورگر واقعی (Google PageSpeed Insights)
            </h2>
            <span
              className={`badge ${
                overview.metrics.length > 0 ? "badge-teal" : "badge-slate"
              }`}
            >
              {overview.metrics.length > 0 ? "داده‌برداری شده" : "هنوز سنجش نشده"}
            </span>
          </div>
          <p style={{ margin: "6px 0 0", fontSize: "0.86rem", color: "var(--text-muted)" }}>
            {overview.lastMeasuredAt
              ? `آخرین سنجش: ${new Date(overview.lastMeasuredAt).toLocaleString("fa-IR")} · بررسی LCP، CLS، INP/TBT، TTFB و ناهماهنگی سئو در رندر جاوااسکریپت`
              : "بررسی سرعت واقعی موبایل/دسکتاپ، داده‌های میدانی CrUX و ایندکس‌پذیری رندر جاوااسکریپت در گوگل."}
          </p>
        </div>

        {canManage && (
          <div className="no-print" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <input
              className="input mono"
              type="url"
              placeholder={baseUrl}
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              disabled={busy || !isVerified}
              style={{ width: "260px", padding: "7px 10px", fontSize: "0.84rem" }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !isVerified}
              onClick={handleRunPageSpeed}
            >
              {busy ? "در حال سنجش گوگل…" : "سنجش سرعت واقعی (CWV)"}
            </button>
          </div>
        )}
      </div>

      {!isVerified && (
        <div
          style={{
            background: "var(--surface-muted)",
            padding: "10px 14px",
            borderRadius: "8px",
            fontSize: "0.86rem",
            color: "var(--text-muted)",
            marginBottom: "12px",
          }}
        >
          ابتدا مالکیت دامنه را تأیید کنید تا امکان سنجش PageSpeed و Core Web Vitals فعال شود.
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

      {overview.metrics.length > 0 && (
        <div style={{ display: "grid", gap: "12px" }}>
          {overview.metrics.map((m) => (
            <StrategySummaryCard
              key={m.id}
              title={m.strategy === "mobile" ? "گزارش موبایل (Mobile)" : "گزارش دسکتاپ (Desktop)"}
              metric={m}
            />
          ))}
        </div>
      )}
    </section>
  );
}
