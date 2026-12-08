"use client";

import type {
  DataForSeoLocationPreset,
  DemoLiveAnalysisResult,
} from "@seo-engine/core";
import Link from "next/link";
import { useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { BidiProse, UrlBdiChip } from "@/lib/url-display";

const DEFAULT_LOCATIONS: ReadonlyArray<DataForSeoLocationPreset> = [
  { locationCode: 2840, languageCode: "en", labelFa: "ایالات متحده / بین‌المللی (US)" },
  { locationCode: 2784, languageCode: "en", labelFa: "امارات متحده عربی (UAE)" },
  { locationCode: 2792, languageCode: "tr", labelFa: "ترکیه (TR)" },
  { locationCode: 2826, languageCode: "en", labelFa: "بریتانیا (UK)" },
  { locationCode: 2276, languageCode: "de", labelFa: "آلمان (DE)" },
];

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

function severityStyle(severity: string): React.CSSProperties {
  switch (severity) {
    case "critical":
      return { background: "#fee2e2", color: "#991b1b" };
    case "high":
      return { background: "#ffedd5", color: "#9a3412" };
    case "medium":
      return { background: "#fef3c7", color: "#92400e" };
    default:
      return { background: "#f1f5f9", color: "#334155" };
  }
}

export function LiveDemoAnalyzer({
  initialDataForSeoConfigured,
  locations = DEFAULT_LOCATIONS,
}: {
  initialDataForSeoConfigured?: boolean | undefined;
  locations?: ReadonlyArray<DataForSeoLocationPreset> | undefined;
}) {
  const [urlInput, setUrlInput] = useState("");
  const [locationCode, setLocationCode] = useState<number>(
    locations[0]?.locationCode ?? 2840,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DemoLiveAnalysisResult | null>(null);

  async function handleAnalyze(event: React.FormEvent) {
    event.preventDefault();
    if (!urlInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/demo/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: urlInput.trim(),
          locationCode,
        }),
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
      setError("خطا در برقراری ارتباط با سرور برای تحلیل زنده.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <section
        className="card"
        style={{
          padding: "24px",
          borderColor: "var(--primary)",
          background: "linear-gradient(135deg, #ffffff 0%, #f0fdfa 100%)",
        }}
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
          <span className="badge badge-teal">
            دموی آنلاین لحظه‌ای — بدون نیاز به ثبت‌نام یا Search Console
          </span>
          <span
            className={`badge ${
              initialDataForSeoConfigured ? "badge-teal" : "badge-slate"
            }`}
          >
            {initialDataForSeoConfigured
              ? "متصل به DataForSEO v3 Live"
              : "حالت فنی زنده + آماده اتصال DataForSEO"}
          </span>
        </div>

        <h1 style={{ margin: "0 0 8px", fontSize: "1.55rem" }}>
          بررسی لحظه‌ای سئو و داده‌های بازار سایت (ارائه زنده به مشتری)
        </h1>
        <p
          style={{
            margin: "0 0 18px",
            color: "var(--text-muted)",
            fontSize: "0.94rem",
            maxWidth: "780px",
          }}
        >
          آدرس وب‌سایت مشتری را وارد کنید تا در چند ثانیه هم تحلیل فنی زنده موتور سئو (سلامت،
          ایندکس، عرض پیکسلی فارسی، اسکیما و یافته‌ها) و هم داده‌های رتبه‌بندی و On-Page از{" "}
          <strong>DataForSEO</strong> نمایش داده شود.
        </p>

        <form
          onSubmit={handleAnalyze}
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(240px, 2fr) minmax(190px, 1fr) auto",
            gap: "10px",
            alignItems: "center",
          }}
        >
          <input
            type="text"
            dir="ltr"
            className="input mono"
            placeholder="https://example.com"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            required
          />
          <select
            className="select"
            value={locationCode}
            onChange={(e) => setLocationCode(Number(e.target.value))}
            aria-label="منطقه جستجو در DataForSEO Labs"
          >
            {locations.map((loc) => (
              <option key={loc.locationCode} value={loc.locationCode}>
                {loc.labelFa}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "در حال تحلیل زنده..." : "تحلیل لحظه‌ای سایت"}
          </button>
        </form>

        <div
          style={{
            display: "flex",
            gap: "8px",
            flexWrap: "wrap",
            alignItems: "center",
            marginTop: "12px",
            fontSize: "0.82rem",
            color: "var(--text-muted)",
          }}
        >
          <span>نمونه سریع برای پرزنت:</span>
          {["hanagoldgallery.com", "digikala.com", "vercel.com"].map((sample) => (
            <button
              key={sample}
              type="button"
              className="btn btn-secondary"
              style={{ padding: "3px 10px", fontSize: "0.78rem" }}
              onClick={() => setUrlInput(`https://${sample}`)}
            >
              <bdi dir="ltr" className="mono">
                {sample}
              </bdi>
            </button>
          ))}
        </div>

        {error && (
          <div
            role="alert"
            style={{
              marginTop: "14px",
              background: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#991b1b",
              padding: "10px 12px",
              borderRadius: "8px",
              fontSize: "0.9rem",
            }}
          >
            {error}
          </div>
        )}
      </section>

      {result && (
        <>
          <section
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: "14px",
            }}
          >
            <div className="card">
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                امتیاز سلامت فنی موتور سئو
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  gap: "10px",
                  margin: "6px 0",
                }}
              >
                <strong style={{ fontSize: "2rem", color: "var(--primary)" }}>
                  {result.crawlSummary.healthScore.score ?? "—"}
                </strong>
                <span className="badge badge-teal">
                  رتبه {result.crawlSummary.healthScore.grade ?? "—"}
                </span>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                {result.crawlSummary.pagesSampled} صفحه نمونه‌برداری · robots:{" "}
                {result.crawlSummary.robotsFound ? "✓" : "✕"} · sitemap:{" "}
                {result.crawlSummary.sitemapFound ? "✓" : "✕"}
              </div>
            </div>

            <div className="card">
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                امتیاز DataForSEO On-Page
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  gap: "10px",
                  margin: "6px 0",
                }}
              >
                <strong style={{ fontSize: "2rem" }}>
                  {result.dataForSeo.onPage?.onpageScore !== null &&
                  result.dataForSeo.onPage?.onpageScore !== undefined
                    ? Math.round(result.dataForSeo.onPage.onpageScore)
                    : "—"}
                </strong>
                <span className="badge badge-slate">
                  {result.dataForSeo.configured
                    ? result.dataForSeo.status
                    : "نیاز به کلید API"}
                </span>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                {result.dataForSeo.onPage?.pageTiming.largestContentfulPaintMs
                  ? `LCP: ${result.dataForSeo.onPage.pageTiming.largestContentfulPaintMs}ms · TTI: ${result.dataForSeo.onPage.pageTiming.timeToInteractiveMs ?? "—"}ms`
                  : `پاسخ HTML اولیه: ${result.crawlSummary.landing.responseTimeMs ?? "—"}ms`}
              </div>
            </div>

            <div className="card">
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                ترافیک تخمینی و کلمات رتبه‌دار (DataForSEO)
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  gap: "10px",
                  margin: "6px 0",
                }}
              >
                <strong style={{ fontSize: "1.8rem" }}>
                  {result.dataForSeo.domainOverview
                    ? result.dataForSeo.domainOverview.etv.toLocaleString("en-US")
                    : "—"}
                </strong>
                <span style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                  ETV ماهانه
                </span>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                {result.dataForSeo.domainOverview
                  ? `${result.dataForSeo.domainOverview.totalRankedKeywords.toLocaleString("en-US")} کلمه رتبه‌دار · ${result.locationPreset.labelFa}`
                  : "داده دیتابیس رتبه‌بندی برای این دامنه/منطقه ثبت نشده یا غیرفعال است."}
              </div>
            </div>

            <div className="card">
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                وضعیت ایندکس و صفحه فرود
              </div>
              <div style={{ margin: "8px 0", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                <span className="badge badge-teal">
                  {result.crawlSummary.landing.indexability}
                </span>
                <span className="badge badge-slate">
                  {PAGE_TYPE_LABELS_FA[result.crawlSummary.landing.pageType] ??
                    result.crawlSummary.landing.pageType}
                </span>
                <span className="badge badge-slate">
                  {INTENT_LABELS_FA[result.crawlSummary.landing.searchIntent] ??
                    result.crawlSummary.landing.searchIntent}
                </span>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                کد HTTP: {result.crawlSummary.landing.statusCode ?? "—"} · محتوای اصلی:{" "}
                {result.crawlSummary.landing.mainContentWordCount} کلمه · تصاویر بدون alt:{" "}
                {result.crawlSummary.landing.imagesMissingAlt}/
                {result.crawlSummary.landing.imagesTotal}
              </div>
            </div>
          </section>

          {result.dataForSeo.notices.length > 0 && (
            <section
              className="card"
              style={{
                background: "#fffbeb",
                borderColor: "#fde68a",
                fontSize: "0.86rem",
              }}
            >
              <strong>یادداشت‌های اتصال DataForSEO:</strong>
              <ul style={{ margin: "6px 0 0", paddingInlineStart: "18px" }}>
                {result.dataForSeo.notices.map((n, idx) => (
                  <li key={idx}>
                    <BidiProse text={n} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card">
            <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
              پیش‌نمایش SERP گوگل و سنجش عرض پیکسلی فارسی
            </h2>
            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: "10px",
                padding: "14px",
                background: "#ffffff",
                maxWidth: "680px",
              }}
            >
              <div style={{ marginBottom: "4px" }}>
                <UrlBdiChip value={result.crawlSummary.landing.finalUrl} />
              </div>
              <div
                style={{
                  color: "#1a0dab",
                  fontSize: "1.08rem",
                  fontWeight: 600,
                  marginBottom: "4px",
                }}
              >
                {result.crawlSummary.landing.title ?? "(بدون تگ Title)"}
              </div>
              <div style={{ color: "#4d5156", fontSize: "0.88rem", lineHeight: 1.6 }}>
                {result.crawlSummary.landing.metaDescription ??
                  "(بدون Meta Description — گوگل از متن صفحه اسنیپت می‌سازد)"}
              </div>
            </div>

            <div
              style={{
                display: "flex",
                gap: "8px",
                flexWrap: "wrap",
                marginTop: "12px",
                fontSize: "0.82rem",
              }}
            >
              <span
                className={`badge ${
                  result.crawlSummary.landing.titlePixelWidth >
                  result.crawlSummary.landing.titleMaxPx
                    ? "badge-amber"
                    : "badge-teal"
                }`}
              >
                عرض Title: {result.crawlSummary.landing.titlePixelWidth}px /{" "}
                {result.crawlSummary.landing.titleMaxPx}px (
                {result.crawlSummary.landing.titleLength} کاراکتر)
              </span>
              <span
                className={`badge ${
                  result.crawlSummary.landing.metaDescriptionPixelWidth >
                  result.crawlSummary.landing.metaDescriptionMaxPx
                    ? "badge-amber"
                    : "badge-teal"
                }`}
              >
                عرض Meta: {result.crawlSummary.landing.metaDescriptionPixelWidth}px /{" "}
                {result.crawlSummary.landing.metaDescriptionMaxPx}px (
                {result.crawlSummary.landing.metaDescriptionLength} کاراکتر)
              </span>
              {result.crawlSummary.landing.structuredDataTypes.length > 0 && (
                <span className="badge badge-slate">
                  Schema: {result.crawlSummary.landing.structuredDataTypes.join(", ")}
                </span>
              )}
              {result.crawlSummary.landing.detectedTechHints.length > 0 && (
                <span className="badge badge-slate">
                  Tech: {result.crawlSummary.landing.detectedTechHints.join(", ")}
                </span>
              )}
            </div>
          </section>

          {result.dataForSeo.domainOverview && (
            <section className="card">
              <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
                توزیع رتبه‌ها و مومنتوم ارگانیک (DataForSEO Labs)
              </h2>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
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
                  رتبه ۱۱ تا ۲۰ (صفحه ۲): {result.dataForSeo.domainOverview.pos11To20}
                </span>
                <span className="badge badge-slate">
                  رتبه ۲۱ تا ۵۰: {result.dataForSeo.domainOverview.pos21To50}
                </span>
                <span className="badge badge-slate">
                  جدید: +{result.dataForSeo.domainOverview.isNew} · صعود:{" "}
                  {result.dataForSeo.domainOverview.isUp} · افت:{" "}
                  {result.dataForSeo.domainOverview.isDown}
                </span>
              </div>
            </section>
          )}

          {result.dataForSeo.rankedKeywords.length > 0 && (
            <section className="card" style={{ overflowX: "auto" }}>
              <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
                برترین کلمات کلیدی رتبه‌دار دامنه (DataForSEO)
              </h2>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "0.86rem",
                }}
              >
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--border)", textAlign: "right" }}>
                    <th style={{ padding: "8px" }}>کلمه کلیدی</th>
                    <th style={{ padding: "8px" }}>رتبه</th>
                    <th style={{ padding: "8px" }}>حجم جستجو</th>
                    <th style={{ padding: "8px" }}>ETV</th>
                    <th style={{ padding: "8px" }}>CPC ($)</th>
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
                      <td style={{ padding: "8px" }}>
                        {kw.searchVolume.toLocaleString("en-US")}
                      </td>
                      <td style={{ padding: "8px" }}>{kw.etv}</td>
                      <td style={{ padding: "8px" }}>{kw.cpc}</td>
                      <td style={{ padding: "8px" }}>
                        {kw.url ? <UrlBdiChip value={kw.url} /> : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {result.dataForSeo.onPage &&
            (result.dataForSeo.onPage.lighthouse ||
              result.dataForSeo.onPage.failedChecks.length > 0) && (
              <section className="card">
                <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
                  جزئیات DataForSEO Instant On-Page &amp; Lighthouse
                </h2>
                {result.dataForSeo.onPage.lighthouse && (
                  <div
                    style={{
                      display: "flex",
                      gap: "8px",
                      flexWrap: "wrap",
                      marginBottom: "10px",
                    }}
                  >
                    <span className="badge badge-teal">
                      Performance:{" "}
                      {Math.round((result.dataForSeo.onPage.lighthouse.performance ?? 0) * 100)}
                    </span>
                    <span className="badge badge-teal">
                      SEO: {Math.round((result.dataForSeo.onPage.lighthouse.seo ?? 0) * 100)}
                    </span>
                    <span className="badge badge-slate">
                      Accessibility:{" "}
                      {Math.round(
                        (result.dataForSeo.onPage.lighthouse.accessibility ?? 0) * 100,
                      )}
                    </span>
                    <span className="badge badge-slate">
                      Best Practices:{" "}
                      {Math.round(
                        (result.dataForSeo.onPage.lighthouse.bestPractices ?? 0) * 100,
                      )}
                    </span>
                  </div>
                )}
                {result.dataForSeo.onPage.failedChecks.length > 0 && (
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    {result.dataForSeo.onPage.failedChecks.map((chk) => (
                      <span key={chk} className="badge badge-amber mono">
                        {chk}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            )}

          <section className="card">
            <h2 style={{ margin: "0 0 12px", fontSize: "1.1rem" }}>
              یافته‌های فوری موتور قواعد سئو ({result.crawlSummary.findings.length} مورد)
            </h2>
            {result.crawlSummary.findings.length === 0 ? (
              <p style={{ margin: 0, color: "var(--text-muted)" }}>
                در صفحات نمونه‌برداری‌شده خطای فوری یافت نشد. برای خزش کامل همه صفحات وارد پنل شوید.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {result.crawlSummary.findings.map((f) => (
                  <article
                    key={f.ruleId}
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: "8px",
                      padding: "12px",
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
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
                        <span className="badge" style={severityStyle(f.severity)}>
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
                    <p
                      style={{
                        margin: 0,
                        fontSize: "0.86rem",
                        color: "var(--primary)",
                      }}
                    >
                      <strong>پیشنهاد:</strong> <BidiProse text={f.remediation} />
                    </p>
                    {f.affectedUrls.length > 0 && (
                      <div
                        style={{
                          display: "flex",
                          gap: "6px",
                          flexWrap: "wrap",
                          alignItems: "center",
                          marginTop: "4px",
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

          <section
            className="card"
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "12px",
              background: "var(--surface-muted)",
            }}
          >
            <div>
              <strong style={{ fontSize: "1rem" }}>
                نسخه کامل: خزش عمیق، Search Console و نگاشت مستقیم به کد منبع
              </strong>
              <p
                style={{
                  margin: "4px 0 0",
                  fontSize: "0.86rem",
                  color: "var(--text-muted)",
                }}
              >
                برای بررسی همه صفحات سایت، همبستگی داده‌های سرچ کنسول، تحلیل کد Next.js/WordPress و
                خروجی استراتژیست هوشمند وارد پنل شوید.
              </p>
            </div>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <Link href="/register" className="btn btn-primary">
                ساخت حساب و بررسی کامل
              </Link>
              <Link href="/dashboard" className="btn btn-secondary">
                ورود به داشبورد
              </Link>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
