"use client";

import type { SerializedCompetitorBenchmark } from "@seo-engine/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch } from "@/lib/api-client";

interface CompetitorBenchmarkPanelProps {
  siteId: string;
  isVerified: boolean;
  canManage: boolean;
  initialBenchmarks: SerializedCompetitorBenchmark[];
}

export function CompetitorBenchmarkPanel({
  siteId,
  isVerified,
  canManage,
  initialBenchmarks,
}: CompetitorBenchmarkPanelProps) {
  const router = useRouter();
  const [benchmarks, setBenchmarks] =
    useState<SerializedCompetitorBenchmark[]>(initialBenchmarks);
  const [competitorUrl, setCompetitorUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleRunBenchmark(event: React.FormEvent) {
    event.preventDefault();
    if (!competitorUrl.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/competitors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ competitorUrl: competitorUrl.trim() }),
      });
      const data = (await res.json()) as {
        benchmark?: SerializedCompetitorBenchmark;
        error?: string;
      };
      if (!res.ok || !data.benchmark) {
        setError(data.error ?? "تحلیل صفحه رقیب ناموفق بود.");
        return;
      }
      setBenchmarks((prev) => [data.benchmark!, ...prev]);
      setCompetitorUrl("");
      setNotice(
        `مقایسه با ${data.benchmark.competitorDomain} انجام شد (امتیاز هم‌ترازی سئو: ${data.benchmark.comparisonSummary.overallParityScore}/100).`,
      );
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور هنگام مقایسه با رقیب.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(benchmarkId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/sites/${siteId}/competitors/${benchmarkId}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        setBenchmarks((prev) => prev.filter((b) => b.id !== benchmarkId));
        router.refresh();
      }
    } catch {
      setError("حذف گزارش رقیب ناموفق بود.");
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
              تحلیل رقبا و مقایسه شکاف Schema و محتوا
            </h2>
            <span className="badge badge-slate">
              رقیب‌های بررسی‌شده: {benchmarks.length}
            </span>
          </div>
          <p style={{ margin: "6px 0 0", fontSize: "0.86rem", color: "var(--text-muted)" }}>
            مقایسه مستقیم ساختار هدینگ‌ها، عمق محتوا، لینک داخلی، زمان پاسخ و پوشش Schema.org صفحه رقیب با سایت شما (با کنترل کامل SSRF).
          </p>
        </div>

        {canManage && (
          <form
            onSubmit={handleRunBenchmark}
            className="no-print"
            style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}
          >
            <input
              type="url"
              className="input mono"
              placeholder="https://competitor.com/product-or-article"
              value={competitorUrl}
              onChange={(e) => setCompetitorUrl(e.target.value)}
              disabled={busy || !isVerified}
              style={{ width: "280px", padding: "7px 10px", fontSize: "0.84rem" }}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !isVerified || !competitorUrl.trim()}
            >
              {busy ? "در حال بررسی رقیب…" : "مقایسه با رقیب"}
            </button>
          </form>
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
          برای فعال‌سازی تحلیل رقبا، ابتدا مالکیت دامنه خودتان را تأیید کنید.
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

      {benchmarks.length > 0 && (
        <div style={{ display: "grid", gap: "12px" }}>
          {benchmarks.map((item) => (
            <div
              key={item.id}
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
                  alignItems: "flex-start",
                  flexWrap: "wrap",
                  gap: "8px",
                  marginBottom: "10px",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "0.95rem" }}>
                      {item.competitorDomain}
                    </strong>
                    <span
                      className={`badge ${
                        item.comparisonSummary.overallParityScore >= 75
                          ? "badge-teal"
                          : "badge-amber"
                      }`}
                    >
                      امتیاز هم‌ترازی: {item.comparisonSummary.overallParityScore}/100
                    </span>
                    <span className="badge badge-slate mono">
                      کلمات: {item.wordCount} · H2: {item.h2Count} · لینک داخلی: {item.internalLinksCount}
                    </span>
                    {item.responseTimeMs !== null && (
                      <span className="badge badge-slate mono">
                        TTFB: {item.responseTimeMs}ms
                      </span>
                    )}
                  </div>
                  <div className="mono" style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginTop: "4px" }}>
                    {item.competitorUrl}
                  </div>
                  {item.comparisonSummary.subScores && item.comparisonSummary.subScores.length > 0 && (
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "8px" }}>
                      {item.comparisonSummary.subScores.map((sub) => (
                        <span
                          key={sub.dimension}
                          className="badge badge-slate"
                          title={`${sub.explanation} (${sub.ownValue} در برابر ${sub.competitorValue})`}
                          style={{ fontSize: "0.73rem" }}
                        >
                          {sub.label}: {sub.score === null ? "—" : `${sub.score}/100`}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {canManage && (
                  <button
                    type="button"
                    className="btn btn-secondary no-print"
                    style={{ padding: "4px 10px", fontSize: "0.78rem" }}
                    disabled={busy}
                    onClick={() => handleDelete(item.id)}
                  >
                    حذف
                  </button>
                )}
              </div>

              {item.structuredDataTypes.length > 0 && (
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" }}>
                  <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                    اسکیماهای رقیب:
                  </span>
                  {item.structuredDataTypes.map((st) => (
                    <span key={st} className="badge badge-teal mono" style={{ fontSize: "0.75rem" }}>
                      {st}
                    </span>
                  ))}
                </div>
              )}

              {item.comparisonSummary.gaps.length > 0 && (
                <div style={{ display: "grid", gap: "6px", marginTop: "6px" }}>
                  {item.comparisonSummary.gaps.map((gap, idx) => (
                    <div
                      key={idx}
                      style={{
                        borderRight: `3px solid ${
                          gap.severity === "high"
                            ? "var(--danger)"
                            : gap.severity === "medium"
                              ? "var(--warning)"
                              : "var(--border)"
                        }`,
                        background: "var(--surface)",
                        padding: "8px 10px",
                        borderRadius: "6px",
                        fontSize: "0.83rem",
                      }}
                    >
                      <strong>{gap.title}:</strong> {gap.summary}{" "}
                      <span style={{ color: "var(--primary)" }}>{gap.actionFa}</span>
                    </div>
                  ))}
                </div>
              )}

              {item.comparisonSummary.advantages.length > 0 && (
                <div style={{ marginTop: "8px", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  {item.comparisonSummary.advantages.map((adv, idx) => (
                    <span key={idx} className="badge badge-teal" style={{ fontSize: "0.76rem" }}>
                      ✓ {adv}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
