"use client";

import type {
  AuditHealthSummary,
  SeoDiagnosticLayer,
  SeoHealthGrade,
} from "@seo-engine/core";

export interface TopCorrelatedFindingHighlight {
  title: string;
  priorityScore: number;
  gscClicksAtRisk: number;
  gscImpressionsAtRisk: number;
  correlatedLayers: SeoDiagnosticLayer[];
}

interface SiteHealthScorePanelProps {
  siteId: string;
  health: AuditHealthSummary;
  topHighlight?: TopCorrelatedFindingHighlight | null;
}

const LAYER_LABELS_FA: Record<SeoDiagnosticLayer, string> = {
  crawl: "خزش زنده",
  code_ast: "کد منبع AST",
  gsc: "سرچ کنسول",
  cwv: "PageSpeed / CWV",
};

function gradeAccentColor(grade: SeoHealthGrade | null): {
  bg: string;
  fg: string;
  border: string;
} {
  switch (grade) {
    case "A":
      return { bg: "#ccfbf1", fg: "#0f766e", border: "#5eead4" };
    case "B":
      return { bg: "#ecfdf5", fg: "#047857", border: "#6ee7b7" };
    case "C":
      return { bg: "#fef3c7", fg: "#b45309", border: "#fcd34d" };
    case "D":
    case "F":
      return { bg: "#fee2e2", fg: "#b91c1c", border: "#fca5a5" };
    default:
      return { bg: "#f1f5f9", fg: "#475569", border: "#cbd5e1" };
  }
}

export function SiteHealthScorePanel({
  siteId,
  health,
  topHighlight = null,
}: SiteHealthScorePanelProps) {
  const accent = gradeAccentColor(health.grade);

  const deltaLabel =
    health.deltaFromPrevious === null
      ? "اولین ارزیابی ثبت‌شده"
      : health.deltaFromPrevious > 0
        ? `+${health.deltaFromPrevious} امتیاز بهبود نسبت به بررسی قبل`
        : health.deltaFromPrevious < 0
          ? `${health.deltaFromPrevious} امتیاز افت نسبت به بررسی قبل`
          : "بدون تغییر نسبت به بررسی قبل";

  return (
    <section className="card" style={{ marginBottom: "20px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: "16px",
          marginBottom: "16px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" }}>
          <div
            style={{
              minWidth: "92px",
              padding: "12px 16px",
              borderRadius: "12px",
              background: accent.bg,
              color: accent.fg,
              border: `1px solid ${accent.border}`,
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: "1.9rem", fontWeight: 800, lineHeight: 1.1 }}>
              {health.score !== null ? health.score : "—"}
            </div>
            <div style={{ fontSize: "0.78rem", fontWeight: 600, marginTop: "4px" }}>
              {health.grade ? `گرید ${health.grade} از 100` : "بدون داده"}
            </div>
          </div>

          <div>
            <h2 style={{ margin: "0 0 6px", fontSize: "1.12rem" }}>
              امتیاز سلامت سئو و اولویت‌بندی بر پایه ترافیک
            </h2>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
              <span
                className={`badge ${
                  health.deltaFromPrevious !== null && health.deltaFromPrevious > 0
                    ? "badge-teal"
                    : health.deltaFromPrevious !== null && health.deltaFromPrevious < 0
                      ? "badge-amber"
                      : "badge-slate"
                }`}
              >
                {deltaLabel}
              </span>
              <span className="badge badge-slate">
                {health.activeOpenCount} مورد باز · {health.resolvedOrDoneCount} رفع/انجام‌شده
                {health.ignoredCount > 0 ? ` · ${health.ignoredCount} نادیده` : ""}
              </span>
            </div>
          </div>
        </div>

        <div className="no-print" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <a
            href={`/api/sites/${siteId}/report?format=markdown`}
            className="btn btn-secondary"
            style={{ padding: "8px 12px", fontSize: "0.85rem" }}
          >
            دانلود گزارش Markdown
          </a>
          <a
            href={`/api/sites/${siteId}/report?format=csv`}
            className="btn btn-secondary"
            style={{ padding: "8px 12px", fontSize: "0.85rem" }}
          >
            خروجی اکسل (CSV)
          </a>
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: "8px 12px", fontSize: "0.85rem" }}
            onClick={() => window.print()}
          >
            چاپ / ذخیره PDF
          </button>
        </div>
      </div>

      {topHighlight && (
        <div
          style={{
            background: "#fffbeb",
            border: "1px solid #fde68a",
            color: "#92400e",
            borderRadius: "8px",
            padding: "10px 14px",
            fontSize: "0.88rem",
            marginBottom: "16px",
          }}
        >
          <strong>مهم‌ترین اولویت عملی:</strong> {topHighlight.title}{" "}
          <span className="badge badge-amber" style={{ marginInlineStart: "6px" }}>
            اولویت {topHighlight.priorityScore}
          </span>
          {topHighlight.correlatedLayers.length > 1 && (
            <span className="badge badge-teal" style={{ marginInlineStart: "6px" }}>
              تطبیق {topHighlight.correlatedLayers.length} لایه:{" "}
              {topHighlight.correlatedLayers.map((l) => LAYER_LABELS_FA[l]).join(" + ")}
            </span>
          )}
          {(topHighlight.gscClicksAtRisk > 0 || topHighlight.gscImpressionsAtRisk > 0) && (
            <span style={{ marginInlineStart: "8px", fontWeight: 600 }}>
              ({topHighlight.gscClicksAtRisk.toLocaleString("fa-IR")} کلیک ·{" "}
              {topHighlight.gscImpressionsAtRisk.toLocaleString("fa-IR")} ایمپرشن در معرض ریسک)
            </span>
          )}
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
          gap: "12px",
        }}
      >
        {health.categories.map((cat) => {
          const barWidth = cat.score !== null ? cat.score : 0;
          const barColor =
            cat.score === null
              ? "#cbd5e1"
              : cat.score >= 85
                ? "#0f766e"
                : cat.score >= 65
                  ? "#d97706"
                  : "#dc2626";
          return (
            <div
              key={cat.category}
              style={{
                border: "1px solid var(--border)",
                borderRadius: "8px",
                padding: "10px 12px",
                background: "var(--bg)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontSize: "0.82rem",
                  marginBottom: "6px",
                }}
              >
                <span style={{ fontWeight: 600 }}>{cat.labelFa}</span>
                <span className="mono" style={{ fontWeight: 700 }}>
                  {cat.score !== null ? `${cat.score}` : "—"}
                </span>
              </div>
              <div
                style={{
                  height: "6px",
                  borderRadius: "999px",
                  background: "#e2e8f0",
                  overflow: "hidden",
                  marginBottom: "6px",
                }}
              >
                <div
                  style={{
                    width: `${barWidth}%`,
                    height: "100%",
                    background: barColor,
                  }}
                />
              </div>
              <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                {cat.score === null
                  ? "این لایه هنوز اجرا نشده"
                  : cat.activeIssuesCount === 0
                    ? "بدون خطای باز"
                    : `${cat.activeIssuesCount} مورد باز (${cat.criticalOrHighCount} بحرانی/بالا)`}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
