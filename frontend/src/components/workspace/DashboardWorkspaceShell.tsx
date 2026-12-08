"use client";

import { useState, type ReactNode } from "react";
import { AppShell, type AppShellNavSection } from "./AppShell";
import type { SiteItem } from "@/components/DashboardClient";

export type DashboardTabKey = "sites" | "alerts" | "settings";

export function DashboardWorkspaceShell({
  initialTab = "sites",
  workspaceName,
  userEmail,
  userRole,
  unreadCount,
  sites,
  sitesView,
  alertsView,
  settingsView,
}: {
  initialTab?: DashboardTabKey;
  workspaceName: string;
  userEmail: string;
  userRole: string;
  unreadCount: number;
  sites: SiteItem[];
  sitesView: ReactNode;
  alertsView: ReactNode;
  settingsView: ReactNode;
}) {
  const [activeTab, setActiveTab] = useState<DashboardTabKey>(initialTab);

  function selectTab(next: DashboardTabKey) {
    setActiveTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "sites") {
        url.searchParams.delete("tab");
      } else {
        url.searchParams.set("tab", next);
      }
      window.history.replaceState(null, "", url.toString());
    }
  }

  const sections: AppShellNavSection[] = [
    {
      label: "مدیریت فضای کاری",
      items: [
        {
          key: "sites",
          label: "نمای کلی و سایت‌ها",
          active: activeTab === "sites",
          badge: sites.length,
          onClick: () => selectTab("sites"),
          icon: (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
          ),
        },
        {
          key: "alerts",
          label: "اعلان‌ها و لاگ امنیتی",
          active: activeTab === "alerts",
          ...(unreadCount > 0 ? { badge: unreadCount } : {}),
          onClick: () => selectTab("alerts"),
          icon: (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          ),
        },
        {
          key: "settings",
          label: "تنظیمات و سهمیه‌ها",
          active: activeTab === "settings",
          onClick: () => selectTab("settings"),
          icon: (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          ),
        },
      ],
    },
    ...(sites.length > 0
      ? [
          {
            label: "سایت‌های ثبت‌شده",
            items: sites.map((site) => ({
              key: `site-${site.id}`,
              label: site.domain,
              href: `/dashboard/sites/${site.id}`,
              badge: site.ownershipStatus === "verified" ? "✓" : "در انتظار",
              icon: (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M3.6 9h16.8M3.6 15h16.8" />
                </svg>
              ),
            })),
          },
        ]
      : []),
  ];

  const titleByTab: Record<DashboardTabKey, { title: string; subtitle: string }> = {
    sites: {
      title: "پورتفولیو و مدیریت سایت‌ها",
      subtitle: "ثبت دامنه، تأیید مالکیت و ورود به داشبورد تخصصی هر وب‌سایت",
    },
    alerts: {
      title: "مرکز اعلان‌ها و رویدادهای امنیتی",
      subtitle: "پایش تغییرات خزش، هشدارهای ایندکس و تاریخچه رویدادهای فضای کاری",
    },
    settings: {
      title: "تنظیمات و سهمیه‌های فضای کاری",
      subtitle: "جابه جایی بین فضاهای کاری، بررسی مصرف منابع و مدیریت حساب",
    },
  };

  return (
    <AppShell
      workspaceName={workspaceName}
      userEmail={userEmail}
      userRole={userRole}
      pageTitle={titleByTab[activeTab].title}
      pageSubtitle={titleByTab[activeTab].subtitle}
      unreadNotifications={unreadCount}
      sidebarSections={sections}
    >
      {activeTab === "sites" && sitesView}
      {activeTab === "alerts" && alertsView}
      {activeTab === "settings" && settingsView}
    </AppShell>
  );
}
