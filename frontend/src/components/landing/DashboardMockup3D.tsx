"use client";

import { useState } from "react";

type ShowcaseTabKey = "overview" | "technical" | "code";

const SHOWCASE_TABS: Array<{
  key: ShowcaseTabKey;
  labelFa: string;
  headline: string;
  metricA: { label: string; value: string; delta: string };
  metricB: { label: string; value: string; delta: string };
  chartTitle: string;
  chartTag: string;
  pathD: string;
  areaD: string;
  footerNote: string;
}> = [
  {
    key: "overview",
    labelFa: "نمای کلی سئو",
    headline: "Overview Dashboard",
    metricA: { label: "Average Position", value: "12.4", delta: "+3.2 positions" },
    metricB: { label: "Organic Traffic", value: "24.8K", delta: "+18.6% growth" },
    chartTitle: "Traffic Growth",
    chartTag: "LAST 30 DAYS",
    pathD: "M 16 106 L 76 92 L 136 98 L 196 68 L 256 76 L 316 42 L 376 54 L 436 22 L 496 14",
    areaD:
      "M 16 106 L 76 92 L 136 98 L 196 68 L 256 76 L 316 42 L 376 54 L 436 22 L 496 14 L 496 122 L 16 122 Z",
    footerNote: "INTELLIGENCE IN EVERY CLICK",
  },
  {
    key: "technical",
    labelFa: "خزش و خطاهای فنی",
    headline: "Technical Engine Audit",
    metricA: { label: "Health Score", value: "94/100", delta: "Grade A" },
    metricB: { label: "Indexable Pages", value: "98.4%", delta: "67 rules active" },
    chartTitle: "Error Resolution Velocity",
    chartTag: "CRAWL DIFF",
    pathD: "M 16 96 L 76 84 L 136 72 L 196 74 L 256 48 L 316 38 L 376 28 L 436 20 L 496 12",
    areaD:
      "M 16 96 L 76 84 L 136 72 L 196 74 L 256 48 L 316 38 L 376 28 L 436 20 L 496 12 L 496 122 L 16 122 Z",
    footerNote: "EVIDENCE-FIRST DIAGNOSTICS",
  },
  {
    key: "code",
    labelFa: "نگاشت به کد منبع",
    headline: "AST Code Intelligence",
    metricA: { label: "Mapped Files", value: "148", delta: "Next.js & WP" },
    metricB: { label: "Verified Diffs", value: "12 PRs", delta: "Zero syntax risk" },
    chartTitle: "Code-to-Crawl Fix Coverage",
    chartTag: "RELEASE TRACK",
    pathD: "M 16 112 L 76 102 L 136 86 L 196 64 L 256 62 L 316 34 L 376 30 L 436 18 L 496 10",
    areaD:
      "M 16 112 L 76 102 L 136 86 L 196 64 L 256 62 L 316 34 L 376 30 L 436 18 L 496 10 L 496 122 L 16 122 Z",
    footerNote: "DIRECT TO SOURCE FILE",
  },
];

export function DashboardMockup3D() {
  const [activeKey, setActiveKey] = useState<ShowcaseTabKey>("overview");
  const tab = SHOWCASE_TABS.find((t) => t.key === activeKey) ?? SHOWCASE_TABS[0]!;

  return (
    <div className="se-perspective-stage" style={{ position: "relative" }}>
      {/* Elevated floating 3D badges */}
      <div
        className="se-float-badge"
        style={{
          position: "absolute",
          top: "-18px",
          left: "18px",
          zIndex: 4,
          background: "linear-gradient(135deg, #163829 0%, #123B2B 100%)",
          color: "#F3F6F2",
          border: "1px solid rgba(198, 161, 91, 0.45)",
          borderRadius: "999px",
          padding: "7px 14px",
          fontSize: "0.78rem",
          fontWeight: 600,
          boxShadow: "0 14px 28px -8px rgba(0, 0, 0, 0.48)",
          display: "inline-flex",
          alignItems: "center",
          gap: "8px",
        }}
      >
        <span
          style={{
            width: "8px",
            height: "8px",
            borderRadius: "50%",
            background: "#4ADE80",
            boxShadow: "0 0 8px #4ADE80",
          }}
        />
        ۶۷ قانون فنی فعال · پیش‌نمایش نمایشی (Demo)
      </div>

      <div
        className="se-float-badge-delayed"
        style={{
          position: "absolute",
          bottom: "-16px",
          right: "22px",
          zIndex: 4,
          background: "linear-gradient(135deg, #C6A15B 0%, #B18B46 100%)",
          color: "#0D1912",
          borderRadius: "12px",
          padding: "8px 14px",
          fontSize: "0.78rem",
          fontWeight: 700,
          boxShadow: "0 14px 30px -8px rgba(198, 161, 91, 0.45)",
        }}
      >
        تحلیل فنی + سرچ کنسول + کد سایت
      </div>

      {/* Main 3D tilted Deep Forest showcase frame mirroring reference design */}
      <div
        className="se-tilt-surface"
        style={{
          background:
            "radial-gradient(circle at 20% 0%, rgba(198, 161, 91, 0.18), transparent 45%), radial-gradient(circle at 80% 100%, rgba(36, 100, 72, 0.42), transparent 55%), #0D1912",
          border: "1px solid rgba(198, 161, 91, 0.55)",
          borderRadius: "24px",
          padding: "22px",
          color: "#F3F6F2",
          boxShadow:
            "0 34px 74px -18px rgba(0, 0, 0, 0.65), 0 0 36px -14px rgba(198, 161, 91, 0.28), inset 0 1px 0 rgba(223, 190, 123, 0.28)",
        }}
      >
        {/* Top bar */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            paddingBottom: "16px",
            borderBottom: "1px solid rgba(243, 246, 242, 0.08)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span
              style={{
                width: "30px",
                height: "30px",
                borderRadius: "8px",
                background: "linear-gradient(135deg, #D9B773 0%, #C6A15B 100%)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#0D1912",
              }}
              aria-hidden="true"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
                <path
                  d="M5 15L9.5 10.5L13 13.5L19 7"
                  stroke="#0D1912"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <strong className="se-latin" style={{ fontSize: "0.95rem", letterSpacing: "0.04em" }}>
              SEO ENGIN
            </strong>
          </div>

          <span
            className="se-latin"
            style={{
              fontSize: "0.7rem",
              fontWeight: 700,
              letterSpacing: "0.08em",
              padding: "4px 10px",
              borderRadius: "999px",
              background: "rgba(198, 161, 91, 0.2)",
              border: "1px solid rgba(198, 161, 91, 0.45)",
              color: "#DFBE7B",
            }}
          >
            DEMO PREVIEW · نمونه نمایشی
          </span>
        </div>

        {/* Interactive Mode Switcher */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginTop: "16px",
            marginBottom: "16px",
          }}
        >
          <div>
            <div
              className="se-latin"
              style={{
                fontSize: "0.68rem",
                letterSpacing: "0.14em",
                color: "#A6BDB0",
                textTransform: "uppercase",
              }}
            >
              WEBSITE PERFORMANCE
            </div>
            <h3
              className="se-latin"
              style={{ margin: "2px 0 0", fontSize: "1.2rem", fontWeight: 700, color: "#FFFFFF" }}
            >
              {tab.headline}
            </h3>
          </div>

          <div
            style={{
              display: "inline-flex",
              gap: "4px",
              padding: "4px",
              background: "rgba(255, 255, 255, 0.04)",
              border: "1px solid rgba(243, 246, 242, 0.08)",
              borderRadius: "10px",
            }}
          >
            {SHOWCASE_TABS.map((item) => {
              const active = item.key === activeKey;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveKey(item.key)}
                  style={{
                    border: "none",
                    borderRadius: "7px",
                    padding: "5px 10px",
                    fontSize: "0.74rem",
                    fontFamily: "inherit",
                    fontWeight: 600,
                    cursor: "pointer",
                    background: active
                      ? "linear-gradient(135deg, #DFBE7B 0%, #C6A15B 100%)"
                      : "transparent",
                    color: active ? "#0D1912" : "#A6BDB0",
                    transition: "background-color 0.2s ease, color 0.2s ease",
                  }}
                >
                  {item.labelFa}
                </button>
              );
            })}
          </div>
        </div>

        {/* Dual KPI Row */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
            gap: "12px",
            marginBottom: "14px",
          }}
        >
          {[tab.metricA, tab.metricB].map((m) => (
            <div
              key={m.label}
              style={{
                background: "rgba(18, 59, 43, 0.68)",
                border: "1px solid rgba(198, 161, 91, 0.34)",
                borderRadius: "14px",
                padding: "14px 16px",
              }}
            >
              <div
                className="se-latin"
                style={{ fontSize: "0.78rem", color: "#A6BDB0", marginBottom: "4px" }}
              >
                {m.label}
              </div>
              <div
                className="se-latin se-num"
                style={{ fontSize: "1.7rem", fontWeight: 800, color: "#DFBE7B", lineHeight: 1.2 }}
              >
                {m.value}
              </div>
              <div
                className="se-latin"
                style={{ fontSize: "0.76rem", color: "#C6A15B", fontWeight: 600, marginTop: "3px" }}
              >
                {m.delta}
              </div>
            </div>
          ))}
        </div>

        {/* Gold Spline Growth Chart */}
        <div
          style={{
            background: "rgba(18, 59, 43, 0.56)",
            border: "1px solid rgba(243, 246, 242, 0.09)",
            borderRadius: "16px",
            padding: "16px",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "10px",
            }}
          >
            <strong className="se-latin" style={{ fontSize: "0.88rem", color: "#F3F6F2" }}>
              {tab.chartTitle}
            </strong>
            <span
              className="se-latin"
              style={{
                fontSize: "0.7rem",
                fontWeight: 700,
                letterSpacing: "0.1em",
                color: "#C6A15B",
              }}
            >
              {tab.chartTag}
            </span>
          </div>

          <svg
            key={tab.key}
            viewBox="0 0 512 132"
            style={{ width: "100%", height: "120px", display: "block", overflow: "visible" }}
            role="img"
            aria-label={tab.chartTitle}
          >
            <defs>
              <linearGradient id="seGoldFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#C6A15B" stopOpacity="0.48" />
                <stop offset="100%" stopColor="#246448" stopOpacity="0.04" />
              </linearGradient>
            </defs>
            <line
              x1="16"
              y1="42"
              x2="496"
              y2="42"
              stroke="rgba(198, 161, 91, 0.14)"
              strokeDasharray="4 4"
            />
            <line
              x1="16"
              y1="82"
              x2="496"
              y2="82"
              stroke="rgba(198, 161, 91, 0.14)"
              strokeDasharray="4 4"
            />
            <path d={tab.areaD} fill="url(#seGoldFill)" />
            <path
              className="se-chart-path"
              d={tab.pathD}
              fill="none"
              stroke="#DFBE7B"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="496" cy={tab.key === "overview" ? 14 : tab.key === "technical" ? 12 : 10} r="5.5" fill="#DFBE7B" stroke="#0D1912" strokeWidth="2" />
          </svg>

          <div
            className="se-latin"
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: "0.72rem",
              color: "#A6BDB0",
              marginTop: "6px",
            }}
          >
            <span>Nov 08</span>
            <span>Nov 23</span>
            <span>Dec 08</span>
          </div>
        </div>

        {/* Footer Signature */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginTop: "14px",
            paddingTop: "12px",
            borderTop: "1px solid rgba(243, 246, 242, 0.08)",
            fontSize: "0.68rem",
            letterSpacing: "0.1em",
          }}
        >
          <span className="se-latin" style={{ color: "#C6A15B", fontWeight: 700 }}>
            {tab.footerNote}
          </span>
          <span className="se-latin" style={{ color: "#A6BDB0" }}>
            POWERED BY ENGIN
          </span>
        </div>
      </div>
    </div>
  );
}
