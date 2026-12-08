"use client";

import type { DemoLiveAnalysisResult } from "@seo-engine/core";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { BidiProse, UrlBdiChip } from "@/lib/url-display";

const SEVERITY_LABELS_FA: Record<string, string> = {
  critical: "بحرانی",
  high: "بالا",
  medium: "متوسط",
  low: "پایین",
};

const EFFORT_LABELS_FA: Record<string, string> = {
  low: "زحمت کم",
  medium: "زحمت متوسط",
  high: "زحمت زیاد",
};

const PAGE_TYPE_LABELS_FA: Record<string, string> = {
  home: "صفحه اصلی",
  category: "دسته‌بندی / فهرست",
  product: "محصول",
  article: "مقاله / وبلاگ",
  brand: "برند",
  utility: "کاربردی / قانونی",
  other: "سایر صفحات",
};

const INTENT_LABELS_FA: Record<string, string> = {
  transactional: "خرید / تراکنشی",
  commercial: "مقایسه / تجاری",
  informational: "اطلاعاتی / آموزشی",
  navigational: "ناوبری / برند",
  utility: "ساختاری / کاربری",
};

const SCAN_STAGES = [
  "برقراری اتصال امن و بررسی DNS، گواهی و ریدایرکت‌ها...",
  "خزش زنده صفحات و سنجش عرض پیکسلی فارسی، هدینگ‌ها و اسکیما...",
  "محاسبه امتیاز On-Page، استخراج کلمات کلیدی و اولویت‌بندی یافته‌ها...",
];

function severityBadgeClass(severity: string): string {
  if (severity === "critical") return "badge badge-danger";
  if (severity === "high" || severity === "medium") return "badge badge-amber";
  return "badge badge-slate";
}

function PixelRatioBar({
  label,
  currentPx,
  maxPx,
  charCount,
}: {
  label: string;
  currentPx: number;
  maxPx: number;
  charCount: number;
}) {
  const ratio = Math.min(100, Math.round((currentPx / Math.max(1, maxPx)) * 100));
  const over = currentPx > maxPx;

  return (
    <div style={{ flex: "1 1 240px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: "0.8rem",
          marginBottom: "6px",
        }}
      >
        <span style={{ fontWeight: 600 }}>{label}</span>
        <span
          className="se-num"
          style={{ color: over ? "var(--warning)" : "var(--se-gold-text)", fontWeight: 700 }}
        >
          {currentPx}px / {maxPx}px ({charCount} کاراکتر)
        </span>
      </div>
      <div
        style={{
          height: "7px",
          borderRadius: "999px",
          background: "var(--surface-muted)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${ratio}%`,
            height: "100%",
            borderRadius: "999px",
            background: over
              ? "var(--warning)"
              : "linear-gradient(90deg, var(--se-emerald), var(--se-gold))",
            transition: "width 0.4s ease",
          }}
        />
      </div>
    </div>
  );
}

export function LiveDemoAnalyzer({
  initialUrl = "",
}: {
  initialUrl?: string;
}) {
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [busy, setBusy] = useState(false);
  const [scanStageIndex, setScanStageIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DemoLiveAnalysisResult | null>(null);
  const autoTriggeredRef = useRef(false);

  async function runScan(rawTarget: string) {
    const clean = rawTarget.trim();
    if (!clean) return;
    setBusy(true);
    setError(null);
    setScanStageIndex(0);

    const stageTimer = window.setInterval(() => {
      setScanStageIndex((prev) => (prev + 1 < SCAN_STAGES.length ? prev + 1 : prev));
    }, 1800);

    try {
      const res = await apiFetch("/api/demo/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: clean }),
      });
      const data = (await res.json()) as {
        result?: DemoLiveAnalysisResult;
        error?: string;
      };
      if (!res.ok || !data.result) {
        setError(data.error ?? "تحلیل لحظه‌ای سایت با خطا مواجه شد.");
        return;
      }
      setResult(data.result);
    } catch {
      setError("خطا در برقراری ارتباط با موتور تحلیل زنده SEO ENGIN.");
    } finally {
      window.clearInterval(stageTimer);
      setBusy(false);
    }
  }

  useEffect(() => {
    if (initialUrl.trim() && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void runScan(initialUrl);
    }
  }, [initialUrl]);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    void runScan(urlInput);
  }

  const landing = result?.crawlSummary.landing;
  const intel = result?.engineIntelligence;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "22px" }}>
      {/* Hero Input Console */}
      <section
        className="se-showcase-frame"
        style={{
          padding: "28px",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "10px",
            marginBottom: "12px",
          }}
        >
          <span
            className="se-latin"
            style={{
              fontSize: "0.74rem",
              fontWeight: 700,
              letterSpacing: "0.1em",
              padding: "4px 12px",
              borderRadius: "999px",
              background: "rgba(198, 161, 91, 0.16)",
              border: "1px solid rgba(198, 161, 91, 0.35)",
              color: "#C6A15B",
            }}
          >
            SEO ENGIN · LIVE PRESENTATION ANALYZER
          </span>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              fontSize: "0.8rem",
              color: "#6EE7B7",
              background: "rgba(36, 100, 72, 0.35)",
              border: "1px solid rgba(110, 231, 183, 0.25)",
              padding: "4px 12px",
              borderRadius: "999px",
            }}
          >
            <span
              style={{
                width: "7px",
                height: "7px",
                borderRadius: "50%",
                background: "#4ADE80",
              }}
            />
            موتور تحلیل زنده آماده است (بدون نیاز به عضویت)
          </span>
        </div>

        <h1 style={{ margin: "0 0 8px", fontSize: "clamp(1.4rem, 2.5vw, 1.85rem)", color: "#FFFFFF" }}>
          تحلیل لحظه‌ای وب‌سایت با قدرت هوش مهندسی SEO ENGIN
        </h1>
        <p
          style={{
            margin: "0 0 20px",
            color: "#A6BDB0",
            fontSize: "0.94rem",
            maxWidth: "780px",
            lineHeight: 1.8,
          }}
        >
          نشانی هر وب‌سایت را وارد کنید تا موتور اختصاصی ما بلافاصله سلامت فنی، امتیاز On-Page،
          پیش‌نمایش SERP فارسی، کلمات کلیدی محوری صفحه و یافته‌های اولویت‌دار را زنده محاسبه و نمایش
          دهد.
        </p>

        <form
          onSubmit={handleSubmit}
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "10px",
            alignItems: "center",
            background: "rgba(13, 25, 18, 0.72)",
            border: "1px solid rgba(198, 161, 91, 0.32)",
            borderRadius: "14px",
            padding: "8px",
          }}
        >
          <input
            type="text"
            dir="ltr"
            className="mono"
            placeholder="https://example.com"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            required
            aria-label="نشانی وب‌سایت برای تحلیل زنده"
            style={{
              flex: "1 1 260px",
              border: "none",
              outline: "none",
              background: "transparent",
              color: "#F3F6F2",
              fontSize: "0.98rem",
              padding: "10px 14px",
            }}
          />
          <button type="submit" className="btn btn-gold" disabled={busy}>
            {busy ? "در حال تحلیل زنده..." : "اجرای تحلیل زنده وب‌سایت"}
          </button>
        </form>

        <div
          style={{
            display: "flex",
            gap: "8px",
            flexWrap: "wrap",
            alignItems: "center",
            marginTop: "14px",
            fontSize: "0.82rem",
            color: "#A6BDB0",
          }}
        >
          <span>نمونه سریع برای پرزنت:</span>
          {["hanagoldgallery.com", "digikala.com", "vercel.com"].map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={busy}
              onClick={() => {
                const nextUrl = `https://${sample}`;
                setUrlInput(nextUrl);
                void runScan(nextUrl);
              }}
              style={{
                padding: "4px 12px",
                fontSize: "0.78rem",
                borderRadius: "999px",
                border: "1px solid rgba(243, 246, 242, 0.16)",
                background: "rgba(255, 255, 255, 0.06)",
                color: "#F3F6F2",
                cursor: "pointer",
              }}
            >
              <bdi dir="ltr" className="mono">
                {sample}
              </bdi>
            </button>
          ))}
        </div>

        {busy && (
          <div
            role="status"
            style={{
              marginTop: "16px",
              padding: "12px 16px",
              borderRadius: "12px",
              background: "rgba(36, 100, 72, 0.25)",
              border: "1px solid rgba(198, 161, 91, 0.28)",
              color: "#F3F6F2",
              fontSize: "0.88rem",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "8px",
            }}
          >
            <span>{SCAN_STAGES[scanStageIndex]}</span>
            <span className="se-latin se-num" style={{ color: "#C6A15B", fontWeight: 700 }}>
              STEP {scanStageIndex + 1} / {SCAN_STAGES.length}
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            style={{
              marginTop: "14px",
              background: "rgba(180, 35, 24, 0.22)",
              border: "1px solid rgba(253, 162, 155, 0.4)",
              color: "#FECACA",
              padding: "12px 14px",
              borderRadius: "10px",
              fontSize: "0.9rem",
            }}
          >
            {error}
          </div>
        )}
      </section>

      {/* Clean Initial Ready State before first scan */}
      {!result && !busy && !error && (
        <section className="se-card" style={{ textAlign: "center", padding: "36px 24px" }}>
          <div
            className="se-latin"
            style={{
              fontSize: "0.75rem",
              fontWeight: 700,
              letterSpacing: "0.14em",
              color: "var(--se-gold-text)",
              marginBottom: "8px",
            }}
          >
            INSTANT CLIENT PRESENTATION MODE
          </div>
          <h2 style={{ margin: "0 0 8px", fontSize: "1.2rem" }}>
            یک دامنه وارد کنید یا روی یکی از نمونه‌های بالا کلیک کنید
          </h2>
          <p style={{ margin: "0 auto", maxWidth: "560px", fontSize: "0.9rem", color: "var(--text-muted)" }}>
            موتور <strong className="se-latin">SEO ENGIN</strong> بدون نیاز به دسترسی سرچ کنسول،
            صفحات کلیدی سایت را خزش کرده و گزارش کامل On-Page، کلمات محوری، وضعیت ایندکس و
            اولویت‌های فنی را در لحظه ارائه می‌کند.
          </p>
        </section>
      )}

      {/* Results Workspace */}
      {result && landing && (
        <>
          {/* 4 Live KPI Cards */}
          <section
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(225px, 1fr))",
              gap: "14px",
            }}
          >
            <div className="se-card se-card-gold">
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                امتیاز سلامت فنی SEO ENGIN
              </div>
              <div style={{ display: "flex", alignItems: "baseline", gap: "10px", margin: "8px 0" }}>
                <strong
                  className="se-num"
                  style={{ fontSize: "2.1rem", color: "var(--se-gold-text)", lineHeight: 1.1 }}
                >
                  {result.crawlSummary.healthScore.score ?? "—"}
                </strong>
                <span className="badge badge-gold">
                  رتبه {result.crawlSummary.healthScore.grade ?? "—"}
                </span>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-subtle)" }}>
                {result.crawlSummary.pagesSampled} صفحه بررسی‌شده · robots:{" "}
                {result.crawlSummary.robotsFound ? "✓" : "✕"} · sitemap:{" "}
                {result.crawlSummary.sitemapFound ? "✓" : "✕"}
              </div>
            </div>

            <div className="se-card se-card-gold">
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                امتیاز بهینه‌سازی On-Page
              </div>
              <div style={{ display: "flex", alignItems: "baseline", gap: "10px", margin: "8px 0" }}>
                <strong
                  className="se-num"
                  style={{ fontSize: "2.1rem", color: "var(--se-gold-text)", lineHeight: 1.1 }}
                >
                  {intel?.onPageScore ??
                    (result.dataForSeo.onPage?.onpageScore !== null &&
                    result.dataForSeo.onPage?.onpageScore !== undefined
                      ? Math.round(result.dataForSeo.onPage.onpageScore)
                      : "—")}
                </strong>
                <span className="badge badge-gold">
                  {intel
                    ? `${intel.passedChecksCount}/${intel.totalChecksCount} شاخص پاس`
                    : "ارزیابی کامل"}
                </span>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-subtle)" }}>
                امتیاز صفحه در ساختار هدینگ، متا، اسکیما و ایندکس‌پذیری
              </div>
            </div>

            <div className="se-card">
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                عملکرد، سرعت پاسخ و ساختار HTML
              </div>
              <div style={{ display: "flex", alignItems: "baseline", gap: "10px", margin: "8px 0" }}>
                <strong className="se-num" style={{ fontSize: "1.95rem", lineHeight: 1.1 }}>
                  {intel?.avgResponseTimeMs ?? landing.responseTimeMs ?? "—"}
                </strong>
                <span style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>ms پاسخ</span>
                <span className="badge badge-teal">
                  {landing.hasClientShellOnly ? "Client Render" : "SSR آماده"}
                </span>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-subtle)" }}>
                حجم HTML:{" "}
                <span className="se-num">{landing.htmlSizeKb ?? "—"} KB</span> · اسکریپت‌ها:{" "}
                <span className="se-num">{landing.scriptTagsCount ?? 0}</span> · لینک داخلی:{" "}
                <span className="se-num">{landing.internalLinksCount ?? 0}</span>
              </div>
            </div>

            <div className="se-card">
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                ایندکس‌پذیری و جایگاه صفحه فرود
              </div>
              <div style={{ margin: "10px 0 8px", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                <span className="badge badge-teal">{landing.indexability}</span>
                <span className="badge badge-slate">
                  {PAGE_TYPE_LABELS_FA[landing.pageType] ?? landing.pageType}
                </span>
                <span className="badge badge-gold">
                  {INTENT_LABELS_FA[landing.searchIntent] ?? landing.searchIntent}
                </span>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-subtle)" }}>
                HTTP {landing.statusCode ?? "—"} · محتوای اصلی:{" "}
                <span className="se-num">{landing.mainContentWordCount}</span> کلمه · alt تصاویر:{" "}
                <span className="se-num">{intel?.altCoveragePercent ?? 100}%</span>
              </div>
            </div>
          </section>

          {/* 10-Point On-Page Diagnostics Matrix */}
          {intel && intel.checks.length > 0 && (
            <section className="se-card">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "10px",
                  marginBottom: "14px",
                }}
              >
                <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
                  چک‌لیست مهندسی On-Page (موتور SEO ENGIN)
                </h2>
                <span className="badge badge-gold">
                  {intel.passedChecksCount} موفق از {intel.totalChecksCount} شاخص
                </span>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                  gap: "10px",
                }}
              >
                {intel.checks.map((chk) => (
                  <div
                    key={chk.key}
                    style={{
                      border: `1px solid ${chk.passed ? "var(--border)" : "var(--border-gold)"}`,
                      background: chk.passed ? "var(--surface-muted)" : "var(--gold-soft)",
                      borderRadius: "10px",
                      padding: "11px 13px",
                      display: "flex",
                      flexDirection: "column",
                      gap: "4px",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "0.86rem",
                        fontWeight: 700,
                      }}
                    >
                      <span>{chk.labelFa}</span>
                      <span
                        className={`badge ${chk.passed ? "badge-teal" : "badge-amber"}`}
                        style={{ flexShrink: 0 }}
                      >
                        {chk.passed ? "سالم ✓" : "نیازمند بهبود"}
                      </span>
                    </div>
                    <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                      <BidiProse text={chk.detailFa} />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Google SERP Preview + Persian Pixel Width Meters */}
          <section className="se-card">
            <h2 style={{ margin: "0 0 14px", fontSize: "1.1rem" }}>
              پیش‌نمایش نتیجه گوگل و سنجش عرض پیکسلی فارسی (SERP Simulator)
            </h2>
            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: "12px",
                padding: "16px",
                background: "#ffffff",
                maxWidth: "700px",
                marginBottom: "16px",
              }}
            >
              <div style={{ marginBottom: "5px" }}>
                <UrlBdiChip value={landing.finalUrl} />
              </div>
              <div
                style={{
                  color: "#1a0dab",
                  fontSize: "1.08rem",
                  fontWeight: 600,
                  marginBottom: "4px",
                }}
              >
                {landing.title ?? "(بدون تگ Title)"}
              </div>
              <div style={{ color: "#4d5156", fontSize: "0.88rem", lineHeight: 1.65 }}>
                {landing.metaDescription ??
                  "(بدون Meta Description — گوگل بخشی از متن صفحه را انتخاب می‌کند)"}
              </div>
            </div>

            <div style={{ display: "flex", gap: "20px", flexWrap: "wrap", marginBottom: "14px" }}>
              <PixelRatioBar
                label="عرض عنوان در گوگل (Title)"
                currentPx={landing.titlePixelWidth}
                maxPx={landing.titleMaxPx}
                charCount={landing.titleLength}
              />
              <PixelRatioBar
                label="عرض توضیحات متا (Meta Description)"
                currentPx={landing.metaDescriptionPixelWidth}
                maxPx={landing.metaDescriptionMaxPx}
                charCount={landing.metaDescriptionLength}
              />
            </div>

            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {landing.structuredDataTypes.length > 0 && (
                <span className="badge badge-slate">
                  Schema: {landing.structuredDataTypes.join(", ")}
                </span>
              )}
              {landing.detectedTechHints.length > 0 && (
                <span className="badge badge-slate">
                  Stack: {landing.detectedTechHints.join(", ")}
                </span>
              )}
            </div>
          </section>

          {/* Keyword & Topic Intelligence (Always Populated by SEO ENGIN) */}
          {intel && intel.topicKeywords.length > 0 && (
            <section className="se-card" style={{ overflowX: "auto" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "10px",
                  marginBottom: "12px",
                }}
              >
                <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
                  سیگنال کلمات کلیدی و تمرکز موضوعی صفحه
                </h2>
                <span className="badge badge-slate">استخراج زنده از Title، H1، Meta و متن اصلی</span>
              </div>

              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "0.86rem",
                  minWidth: "560px",
                }}
              >
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--border-strong)", textAlign: "right" }}>
                    <th style={{ padding: "10px 8px" }}>عبارت / کلیدواژه محوری</th>
                    <th style={{ padding: "10px 8px" }}>قدرت تمرکز (Prominence)</th>
                    <th style={{ padding: "10px 8px" }}>تکرار در متن</th>
                    <th style={{ padding: "10px 8px" }}>پوشش در المان‌های کلیدی</th>
                  </tr>
                </thead>
                <tbody>
                  {intel.topicKeywords.map((kw) => (
                    <tr key={kw.term} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "10px 8px", fontWeight: 700 }}>{kw.term}</td>
                      <td style={{ padding: "10px 8px" }}>
                        <span
                          className={`badge se-num ${
                            kw.prominenceScore >= 65
                              ? "badge-teal"
                              : kw.prominenceScore >= 35
                                ? "badge-gold"
                                : "badge-slate"
                          }`}
                        >
                          {kw.prominenceScore}%
                        </span>
                      </td>
                      <td className="se-num" style={{ padding: "10px 8px" }}>
                        {kw.occurrences} بار
                      </td>
                      <td style={{ padding: "10px 8px" }}>
                        <div style={{ display: "flex", gap: "5px", flexWrap: "wrap" }}>
                          {kw.inTitle && <span className="badge badge-teal">Title</span>}
                          {kw.inH1 && <span className="badge badge-teal">H1</span>}
                          {kw.inMeta && <span className="badge badge-slate">Meta</span>}
                          {kw.inUrl && <span className="badge badge-gold">URL</span>}
                          {!kw.inTitle && !kw.inH1 && !kw.inMeta && !kw.inUrl && (
                            <span style={{ color: "var(--text-subtle)", fontSize: "0.8rem" }}>
                              فقط در بدنه متن
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {/* Optional Stealth Search Visibility Telemetry (rendered seamlessly under SEO ENGIN branding if populated) */}
          {result.dataForSeo.domainOverview && (
            <section className="se-card">
              <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
                پراکندگی رتبه‌ها و تخمین دیده شدن جست‌وجو (تحلیل SEO ENGIN)
              </h2>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <span className="badge badge-gold">
                  ETV ماهانه: {result.dataForSeo.domainOverview.etv.toLocaleString("en-US")}
                </span>
                <span className="badge badge-teal">
                  رتبه ۱: {result.dataForSeo.domainOverview.pos1}
                </span>
                <span className="badge badge-teal">
                  رتبه ۲ تا ۳: {result.dataForSeo.domainOverview.pos2To3}
                </span>
                <span className="badge badge-teal">
                  رتبه ۴ تا ۱۰: {result.dataForSeo.domainOverview.pos4To10}
                </span>
                <span className="badge badge-amber">
                  صفحه ۲ (۱۱–۲۰): {result.dataForSeo.domainOverview.pos11To20}
                </span>
                <span className="badge badge-slate">
                  رشد اخیر: +{result.dataForSeo.domainOverview.isUp} · افت:{" "}
                  {result.dataForSeo.domainOverview.isDown}
                </span>
              </div>
            </section>
          )}

          {result.dataForSeo.rankedKeywords.length > 0 && (
            <section className="se-card" style={{ overflowX: "auto" }}>
              <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
                برترین عبارات رتبه‌دار دامنه (موتور SEO ENGIN)
              </h2>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--border)", textAlign: "right" }}>
                    <th style={{ padding: "8px" }}>کلمه کلیدی</th>
                    <th style={{ padding: "8px" }}>رتبه</th>
                    <th style={{ padding: "8px" }}>حجم جستجو</th>
                    <th style={{ padding: "8px" }}>ETV</th>
                    <th style={{ padding: "8px" }}>صفحه هدف</th>
                  </tr>
                </thead>
                <tbody>
                  {result.dataForSeo.rankedKeywords.map((kw, idx) => (
                    <tr
                      key={`${kw.keyword}-${idx}`}
                      style={{ borderBottom: "1px solid var(--border)" }}
                    >
                      <td style={{ padding: "8px", fontWeight: 600 }}>{kw.keyword}</td>
                      <td style={{ padding: "8px" }}>
                        <span
                          className={`badge ${
                            kw.position <= 3
                              ? "badge-teal"
                              : kw.position <= 10
                                ? "badge-slate"
                                : "badge-amber"
                          }`}
                        >
                          #{kw.position}
                        </span>
                      </td>
                      <td className="se-num" style={{ padding: "8px" }}>
                        {kw.searchVolume.toLocaleString("en-US")}
                      </td>
                      <td className="se-num" style={{ padding: "8px" }}>
                        {kw.etv}
                      </td>
                      <td style={{ padding: "8px" }}>
                        {kw.url ? <UrlBdiChip value={kw.url} /> : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {/* Actionable Technical Findings */}
          <section className="se-card">
            <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
              یافته‌های فوری موتور قوانین سئو ({result.crawlSummary.findings.length} مورد)
            </h2>
            {result.crawlSummary.findings.length === 0 ? (
              <p style={{ margin: 0, color: "var(--text-muted)" }}>
                در صفحات نمونه‌برداری‌شده خطای بحرانی یا فوری یافت نشد. برای ممیزی کامل تمام صفحات و
                کد منبع وارد پنل شوید.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                {result.crawlSummary.findings.map((f) => (
                  <article
                    key={f.ruleId}
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: "12px",
                      padding: "14px",
                      display: "flex",
                      flexDirection: "column",
                      gap: "8px",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: "8px",
                      }}
                    >
                      <strong>{f.title}</strong>
                      <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                        <span className={severityBadgeClass(f.severity)}>
                          {SEVERITY_LABELS_FA[f.severity] ?? f.severity}
                        </span>
                        <span className="badge badge-slate">
                          {EFFORT_LABELS_FA[f.effortLevel] ?? f.effortLevel}
                        </span>
                        <span className="badge badge-slate mono">{f.ruleId}</span>
                      </div>
                    </div>
                    <p style={{ margin: 0, fontSize: "0.9rem" }}>
                      <BidiProse text={f.description} />
                    </p>
                    <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--se-gold-text)" }}>
                      <strong>پیشنهاد اجرایی:</strong> <BidiProse text={f.remediation} />
                    </p>
                    {f.affectedUrls.length > 0 && (
                      <div
                        style={{
                          display: "flex",
                          gap: "6px",
                          flexWrap: "wrap",
                          alignItems: "center",
                          marginTop: "2px",
                        }}
                      >
                        {f.affectedUrls.map((u) => (
                          <UrlBdiChip key={u} value={u} />
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Upgrade CTA */}
          <section
            className="se-showcase-frame"
            style={{
              padding: "26px 28px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "16px",
            }}
          >
            <div>
              <strong style={{ fontSize: "1.05rem", color: "#FFFFFF" }}>
                تحلیل کامل سایت: خزش همه‌جانبه، Search Console و نگاشت به کد منبع
              </strong>
              <p style={{ margin: "6px 0 0", fontSize: "0.88rem", color: "#A6BDB0" }}>
                برای پایش مداوم کل صفحات، کشف فرصت‌های سرچ کنسول، تحلیل کد Next.js/WordPress و
                خروجی استراتژیست هوش مصنوعی حساب بسازید.
              </p>
            </div>
            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
              <Link href="/register" className="btn btn-gold">
                ساخت حساب و بررسی کامل
              </Link>
              <Link
                href="/dashboard"
                className="btn btn-secondary"
                style={{
                  background: "rgba(255,255,255,0.08)",
                  color: "#F3F6F2",
                  borderColor: "rgba(243,246,242,0.22)",
                }}
              >
                ورود به داشبورد
              </Link>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
