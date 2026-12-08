"use client";

import { useState, type ReactNode } from "react";
import { AppShell, type AppShellNavSection } from "./AppShell";

export type SiteSectionKey =
  | "overview"
  | "technical"
  | "performance"
  | "gsc"
  | "competitors"
  | "code"
  | "ai"
  | "reports";

export function SiteWorkspaceShell({
  initialSection = "overview",
  workspaceName,
  userEmail,
  userRole,
  domain,
  openFindingsCount,
  pendingFixesCount,
  gscConnected,
  siteHeaderBanner,
  sectionsMap,
}: {
  initialSection?: SiteSectionKey;
  workspaceName: string;
  userEmail: string;
  userRole: string;
  domain: string;
  openFindingsCount: number;
  pendingFixesCount: number;
  gscConnected: boolean;
  siteHeaderBanner: ReactNode;
  sectionsMap: Record<SiteSectionKey, ReactNode>;
}) {
  const [activeSection, setActiveSection] = useState<SiteSectionKey>(initialSection);

  function selectSection(next: SiteSectionKey) {
    setActiveSection(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "overview") {
        url.searchParams.delete("section");
      } else {
        url.searchParams.set("section", next);
      }
      window.history.replaceState(null, "", url.toString());
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  const navSections: AppShellNavSection[] = [
    {
      label: "فضای کاری",
      items: [
        {
          key: "back-dashboard",
          label: "بازگشت به همه سایت‌ها",
          href: "/dashboard",
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M9 18l6-6-6-6" />
            </svg>
          ),
        },
      ],
    },
    {
      label: `هوش سئوی ${domain}`,
      items: [
        {
          key: "overview",
          label: "نمای کلی و سلامت",
          active: activeSection === "overview",
          onClick: () => selectSection("overview"),
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="7" height="9" rx="1.5" />
              <rect x="14" y="3" width="7" height="5" rx="1.5" />
              <rect x="14" y="12" width="7" height="9" rx="1.5" />
              <rect x="3" y="16" width="7" height="5" rx="1.5" />
            </svg>
          ),
        },
        {
          key: "technical",
          label: "سئوی فنی و خزش",
          active: activeSection === "technical",
          ...(openFindingsCount > 0 ? { badge: openFindingsCount } : {}),
          onClick: () => selectSection("technical"),
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 3a14 14 0 0 1 0 18M3 12h18" />
            </svg>
          ),
        },
        {
          key: "gsc",
          label: "سرچ کنسول و کلمات کلیدی",
          active: activeSection === "gsc",
          badge: gscConnected ? "متصل" : "اتصال",
          onClick: () => selectSection("gsc"),
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 3v18h18" />
              <path d="m19 9-5 5-4-4-3 3" />
            </svg>
          ),
        },
        {
          key: "performance",
          label: "سرعت و Core Web Vitals",
          active: activeSection === "performance",
          onClick: () => selectSection("performance"),
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
            </svg>
          ),
        },
        {
          key: "competitors",
          label: "تحلیل رقبا",
          active: activeSection === "competitors",
          onClick: () => selectSection("competitors"),
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 20V10M18 20V4M6 20v-4" />
            </svg>
          ),
        },
        {
          key: "code",
          label: "کد منبع، GitHub و CMS",
          active: activeSection === "code",
          ...(pendingFixesCount > 0 ? { badge: pendingFixesCount } : {}),
          onClick: () => selectSection("code"),
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="16 18 22 12 16 6" />
              <polyline points="8 6 2 12 8 18" />
            </svg>
          ),
        },
        {
          key: "ai",
          label: "استراتژیست هوش مصنوعی",
          active: activeSection === "ai",
          onClick: () => selectSection("ai"),
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8 5.8 21.3l2.4-7.4L2 9.4h7.6z" />
            </svg>
          ),
        },
        {
          key: "reports",
          label: "گزارش‌ها و خروجی",
          active: activeSection === "reports",
          onClick: () => selectSection("reports"),
          icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
          ),
        },
      ],
    },
  ];

  const metaBySection: Record<SiteSectionKey, { title: string; subtitle: string }> = {
    overview: {
      title: `${domain} · نمای کلی و سلامت سئو`,
      subtitle: "امتیاز ترکیبی خزش، کد منبع، سرچ کنسول و وضعیت تأیید دامنه",
    },
    technical: {
      title: `${domain} · سئوی فنی، خزش و یافته‌ها`,
      subtitle: "کنترل خزنده، تریاژ ۶۷ قانون تخصصی، صفحات خزش‌شده و تاریخچه تغییرات",
    },
    performance: {
      title: `${domain} · سرعت و Core Web Vitals`,
      subtitle: "شاخص‌های LCP، CLS، INP و تطبیق رندر جاوااسکریپت در موبایل و دسکتاپ",
    },
    gsc: {
      title: `${domain} · سرچ کنسول و کلمات کلیدی`,
      subtitle: "اتصال OAuth، لینک دعوت مشتری، تاریخچه همگام‌سازی و فرصت‌های رتبه‌ای",
    },
    competitors: {
      title: `${domain} · تحلیل رقبا و شکاف محتوا`,
      subtitle: "مقایسه ساختار SERP، هدینگ‌ها و داده‌های ساختاری با رقبای مستقیم",
    },
    code: {
      title: `${domain} · کد منبع، GitHub و WordPress`,
      subtitle: "تحلیل ایستا AST، پیشنهادهای تغییر با Draft PR و اتصال زنده CMS",
    },
    ai: {
      title: `${domain} · استراتژیست هوش مصنوعی`,
      subtitle: "تحلیل ۴حالته مبتنی بر شواهد با گارد امنیتی ۷ لایه و سهمیه شفاف",
    },
    reports: {
      title: `${domain} · گزارش‌ها و خروجی مدیریتی`,
      subtitle: "دریافت نسخه چاپ/PDF، Markdown، CSV و JSON یکپارچه سایت",
    },
  };

  return (
    <AppShell
      workspaceName={workspaceName}
      userEmail={userEmail}
      userRole={userRole}
      pageTitle={metaBySection[activeSection].title}
      pageSubtitle={metaBySection[activeSection].subtitle}
      sidebarSections={navSections}
      topActions={
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {(["overview", "technical", "gsc", "code", "ai"] as SiteSectionKey[]).map((key) => {
            const labels: Record<string, string> = {
              overview: "کلی",
              technical: "فنی",
              gsc: "سرچ کنسول",
              code: "کد / CMS",
              ai: "AI",
            };
            const active = activeSection === key;
            return (
              <button
                key={key}
                type="button"
                className={`btn ${active ? "btn-gold" : "btn-ghost"}`}
                style={{ padding: "5px 10px", fontSize: "0.78rem" }}
                onClick={() => selectSection(key)}
              >
                {labels[key]}
              </button>
            );
          })}
        </div>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
        {siteHeaderBanner}
        {sectionsMap[activeSection]}
      </div>
    </AppShell>
  );
}
