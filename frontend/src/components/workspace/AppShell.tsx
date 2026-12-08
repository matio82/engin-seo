"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { BrandMark } from "@/components/ui/BrandMark";
import { ThemeToggle } from "@/components/ui/ThemeProvider";
import { faDictionary } from "@/i18n/fa";
import { apiFetch } from "@/lib/api-client";

export interface AppShellNavItem {
  key: string;
  label: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  badge?: string | number;
  icon?: ReactNode;
}

export interface AppShellNavSection {
  label: string;
  items: AppShellNavItem[];
}

export function AppShell({
  workspaceName,
  userEmail,
  userRole,
  pageTitle,
  pageSubtitle,
  unreadNotifications = 0,
  sidebarSections,
  topActions,
  children,
}: {
  workspaceName: string;
  userEmail: string;
  userRole: string;
  pageTitle: string;
  pageSubtitle?: string | undefined;
  unreadNotifications?: number;
  sidebarSections: AppShellNavSection[];
  topActions?: ReactNode;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  return (
    <div className="se-app-shell">
      <div
        className={`se-sidebar-backdrop ${mobileOpen ? "is-open" : ""}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`se-sidebar ${mobileOpen ? "is-open" : ""}`}
        aria-label="ناوبری فضای کاری SEO ENGIN"
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingBottom: "14px",
            borderBottom: "1px solid rgba(198, 161, 91, 0.28)",
          }}
        >
          <BrandMark href="/dashboard" size="sm" inverse />
          <button
            type="button"
            className="se-mobile-menu-btn btn btn-ghost"
            style={{ color: "#F3F6F2", padding: "6px" }}
            onClick={() => setMobileOpen(false)}
            aria-label="بستن منو"
          >
            ✕
          </button>
        </div>

        {/* Active Workspace Badge Card */}
        <div
          style={{
            background: "rgba(255, 255, 255, 0.05)",
            border: "1px solid rgba(198, 161, 91, 0.36)",
            borderRadius: "12px",
            padding: "11px 13px",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "8px",
              marginBottom: "4px",
            }}
          >
            <strong style={{ fontSize: "0.9rem", color: "#FFFFFF" }}>{workspaceName}</strong>
            <span
              className="se-latin"
              style={{
                fontSize: "0.7rem",
                padding: "2px 8px",
                borderRadius: "999px",
                background: "rgba(198, 161, 91, 0.24)",
                color: "#DFBE7B",
                border: "1px solid rgba(198, 161, 91, 0.45)",
                fontWeight: 700,
              }}
            >
              {userRole}
            </span>
          </div>
          <div
            className="mono"
            style={{
              fontSize: "0.74rem",
              color: "#A6BDB0",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {userEmail}
          </div>
        </div>

        {/* Dynamic Navigation Sections */}
        <nav style={{ display: "flex", flexDirection: "column", gap: "18px", flex: 1 }}>
          {sidebarSections.map((section) => (
            <div key={section.label}>
              <div className="se-sidebar-section-label">{section.label}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                {section.items.map((item) => {
                  const content = (
                    <>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}>
                        {item.icon && <span className="se-sidebar-icon">{item.icon}</span>}
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && item.badge !== null && (
                        <span
                          className="se-num"
                          style={{
                            fontSize: "0.72rem",
                            fontWeight: 700,
                            padding: "2px 8px",
                            borderRadius: "999px",
                            background: item.active
                              ? "#DFBE7B"
                              : "rgba(198, 161, 91, 0.18)",
                            color: item.active ? "#0D1912" : "#DFBE7B",
                          }}
                        >
                          {item.badge}
                        </span>
                      )}
                    </>
                  );

                  const cls = `se-sidebar-link ${item.active ? "is-active" : ""}`;
                  if (item.href) {
                    return (
                      <Link
                        key={item.key}
                        href={item.href}
                        className={cls}
                        onClick={() => setMobileOpen(false)}
                      >
                        {content}
                      </Link>
                    );
                  }
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className={cls}
                      onClick={() => {
                        item.onClick?.();
                        setMobileOpen(false);
                      }}
                    >
                      {content}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Utility Links */}
        <div
          style={{
            borderTop: "1px solid rgba(198, 161, 91, 0.24)",
            paddingTop: "14px",
            display: "flex",
            flexDirection: "column",
            gap: "6px",
          }}
        >
          <Link href="/demo" className="se-sidebar-link">
            <span>تحلیل فوری (ارائه به مشتری)</span>
            <span style={{ color: "#DFBE7B" }}>↗</span>
          </Link>
          <Link href="/" className="se-sidebar-link">
            <span>صفحه معرفی محصول</span>
          </Link>
          <button
            type="button"
            className="se-sidebar-link"
            disabled={loggingOut}
            onClick={handleLogout}
            style={{ color: "#FCA5A5" }}
          >
            <span>{loggingOut ? "در حال خروج..." : faDictionary.nav.logout}</span>
          </button>
        </div>
      </aside>

      <div className="se-main-column">
        <header className="se-topbar no-print">
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <button
              type="button"
              className="se-mobile-menu-btn btn btn-secondary"
              style={{ padding: "7px 11px" }}
              onClick={() => setMobileOpen(true)}
              aria-label="باز کردن منوی کنار"
            >
              ☰
            </button>
            <div>
              <div style={{ fontWeight: 800, fontSize: "1.05rem", lineHeight: 1.3 }}>
                {pageTitle}
              </div>
              {pageSubtitle && (
                <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                  {pageSubtitle}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {topActions}
            {unreadNotifications > 0 && (
              <Link href="/dashboard?tab=alerts" className="badge badge-gold">
                {unreadNotifications} اعلان جدید
              </Link>
            )}
            <Link href="/demo" className="btn btn-secondary" style={{ padding: "7px 13px", fontSize: "0.84rem" }}>
              تحلیل زنده سریع
            </Link>
            <ThemeToggle compact />
          </div>
        </header>

        <main className="se-workspace-content">{children}</main>
      </div>
    </div>
  );
}
