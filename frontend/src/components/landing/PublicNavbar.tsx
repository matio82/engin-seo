import Link from "next/link";
import { BrandMark } from "@/components/ui/BrandMark";
import { ThemeToggle } from "@/components/ui/ThemeProvider";
import { faDictionary } from "@/i18n/fa";

export function PublicNavbar({
  isAuthenticated = false,
  isDemoPage = false,
}: {
  isAuthenticated?: boolean;
  isDemoPage?: boolean;
}) {
  return (
    <header className="se-navbar no-print">
      <div className="se-container se-navbar-inner">
        <BrandMark href="/" size="md" />

        {!isDemoPage ? (
          <nav className="se-nav-links" aria-label="ناوبری صفحه اصلی">
            <a href="#features">قابلیت‌ها</a>
            <a href="#preview">داشبورد زنده</a>
            <a href="#how-it-works">نحوه عملکرد</a>
            <a href="#advantages">مزیت رقابتی</a>
            <Link href="/demo" style={{ color: "var(--se-gold-text)", fontWeight: 700 }}>
              تحلیل رایگان سایت
            </Link>
          </nav>
        ) : (
          <nav className="se-nav-links" aria-label="ناوبری تحلیلگر زنده">
            <Link href="/">صفحه اصلی</Link>
            <Link href="/demo" style={{ color: "var(--se-gold-text)", fontWeight: 700 }}>
              تحلیل زنده وب‌سایت
            </Link>
          </nav>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <ThemeToggle compact />
          {isAuthenticated ? (
            <Link href="/dashboard" className="btn btn-primary" style={{ padding: "8px 16px" }}>
              ورود به داشبورد
            </Link>
          ) : (
            <>
              <Link href="/login" className="btn btn-secondary" style={{ padding: "8px 14px" }}>
                {faDictionary.nav.login}
              </Link>
              <Link href="/register" className="btn btn-primary" style={{ padding: "8px 16px" }}>
                {faDictionary.nav.register}
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
