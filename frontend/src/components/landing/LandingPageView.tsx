import Link from "next/link";
import { AiProcessor3D } from "./AiProcessor3D";
import { DashboardMockup3D } from "./DashboardMockup3D";
import { LandingHeroAuditBar } from "./LandingHeroAuditBar";
import { PublicFooter } from "./PublicFooter";
import { PublicNavbar } from "./PublicNavbar";
import { RevealOnScroll } from "./RevealOnScroll";
import { Scene3DIcon, type Mini3DVariant } from "./Scene3DIcon";
import { SeoCoreOrb3D } from "./SeoCoreOrb3D";

const CORE_VALUES: Array<{
  eyebrow: string;
  title: string;
  body: string;
  variant: Mini3DVariant;
}> = [
  {
    eyebrow: "TECHNICAL AUDIT",
    title: "کشف خطاهای پنهان ایندکس و ساختار",
    body: "صفحه‌های مسدودشده، لینک‌های شکسته، خطاهای عنوان و متای تکراری و نقص‌های ساختاری را قبل از افت ترافیک شناسایی کنید.",
    variant: "globe",
  },
  {
    eyebrow: "SOURCE MAPPING",
    title: "اتصال مستقیم یافته به فایل واقعی سایت",
    body: "در صورت اتصال مخزن کد، سیستم مشخص می‌کند دقیقاً کدام قالب یا صفحه باعث ایجاد خطای سئو شده است و اصلاح پیشنهادی آماده می‌کند.",
    variant: "prism",
  },
  {
    eyebrow: "SEARCH & GROWTH",
    title: "کشف فرصت‌های واقعی رشد رتبه",
    body: "با اتصال سرچ کنسول، صفحاتی که ایمپرشن بالا اما کلیک کم دارند و کلماتی که در آستانه ورود به صفحه اول گوگل هستند مشخص می‌شوند.",
    variant: "bars",
  },
  {
    eyebrow: "CLEAR REPORTING",
    title: "اولویت‌بندی شفاف و گزارش قابل ارائه",
    body: "به‌جای فهرست طولانی از خطاهای کم‌اثر، کارها بر اساس بیشترین اثر تجاری مرتب می‌شوند و با یک کلیک خروجی PDF و اکسل می‌گیرید.",
    variant: "layers",
  },
];

const WORKFLOW_STEPS: Array<{
  step: string;
  tag: string;
  title: string;
  body: string;
  variant: Mini3DVariant;
}> = [
  {
    step: "۰۱",
    tag: "ENTER DOMAIN",
    title: "وارد کردن آدرس وب‌سایت",
    body: "تنها نشانی سایت را وارد کنید تا بدون نیاز به عضویت یا تنظیمات پیچیده، بررسی اولیه ساختار صفحه و سئو آغاز شود.",
    variant: "globe",
  },
  {
    step: "۰۲",
    tag: "DEEP ANALYSIS",
    title: "تحلیل هم‌زمان فنی، محتوا و سرعت",
    body: "موتور SEO ENGIN صفحات کلیدی را بررسی می‌کند و امتیاز سلامت، وضعیت ایندکس و سیگنال‌های کلمات کلیدی را محاسبه می‌کند.",
    variant: "prism",
  },
  {
    step: "۰۳",
    tag: "ACTIONABLE PLAN",
    title: "دریافت اولویت‌ها و مسیر اصلاح",
    body: "نتیجه به‌صورت گزارش شفاف و رتبه‌بندی‌شده تحویل می‌شود تا دقیقاً بدانید کدام تغییر بیشترین رشد را ایجاد می‌کند.",
    variant: "bars",
  },
];

export function LandingPageView({
  isAuthenticated,
}: {
  isAuthenticated: boolean;
}) {
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <PublicNavbar isAuthenticated={isAuthenticated} />

      <main style={{ flex: 1 }}>
        {/* 1. HERO SECTION — Animated 3D Neural Orb + Interactive 3D Dashboard Stage */}
        <section className="se-hero-section">
          <div className="se-hero-glow" />
          <div
            className="se-container"
            style={{
              position: "relative",
              zIndex: 1,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 440px), 1fr))",
              gap: "44px",
              alignItems: "center",
            }}
          >
            <div>
              <span className="badge badge-gold" style={{ marginBottom: "18px", padding: "5px 14px" }}>
                پلتفرم هوشمند تحلیل و بهبود سئو — SEO ENGIN
              </span>

              <h1
                style={{
                  fontSize: "clamp(2rem, 3.6vw, 3rem)",
                  fontWeight: 800,
                  lineHeight: 1.28,
                  margin: "0 0 18px",
                  letterSpacing: "-0.015em",
                }}
              >
                تمام آنچه درباره{" "}
                <span
                  style={{
                    background: "var(--se-gold-gradient)",
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                  }}
                >
                  سئوی سایتت
                </span>{" "}
                نمی‌دانی، کشف کن.
              </h1>

              <p
                style={{
                  fontSize: "1.05rem",
                  color: "var(--text-muted)",
                  maxWidth: "540px",
                  margin: "0 0 26px",
                  lineHeight: 1.85,
                }}
              >
                تحلیل عمیق سایت، شناسایی مشکلات پنهان و کشف فرصت‌های واقعی رشد؛ در یک پلتفرم
                هوشمند.
              </p>

              <div style={{ marginBottom: "18px" }}>
                <LandingHeroAuditBar />
                <div
                  style={{
                    marginTop: "10px",
                    fontSize: "0.82rem",
                    color: "var(--text-subtle)",
                    display: "flex",
                    alignItems: "center",
                    gap: "14px",
                    flexWrap: "wrap",
                  }}
                >
                  <span>✓ بررسی زنده بدون نیاز به ثبت‌نام</span>
                  <span>✓ نمایش امتیاز سلامت، عنوان و خطاهای فوری</span>
                </div>
              </div>

              <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginTop: "22px" }}>
                <a href="#preview" className="btn btn-primary">
                  مشاهده محیط محصول
                </a>
                <Link
                  href={isAuthenticated ? "/dashboard" : "/register"}
                  className="btn btn-secondary"
                >
                  {isAuthenticated ? "ورود به داشبورد" : "ساخت فضای کاری رایگان"}
                </Link>
              </div>
            </div>

            {/* Restored & Enriched Live 3D Hero Visual Stack */}
            <div style={{ position: "relative" }}>
              <div
                style={{
                  position: "absolute",
                  top: "-42px",
                  left: "-28px",
                  opacity: 0.96,
                  pointerEvents: "none",
                  zIndex: 0,
                }}
              >
                <SeoCoreOrb3D size={270} />
              </div>
              <div style={{ position: "relative", zIndex: 2 }}>
                <DashboardMockup3D />
              </div>
            </div>
          </div>
        </section>

        {/* 2. VERIFIABLE CAPABILITY SIGNALS STRIP */}
        <section style={{ paddingBottom: "28px" }}>
          <div className="se-container">
            <div
              className="se-card se-card-gold"
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                gap: "18px",
                padding: "22px 26px",
              }}
            >
              {[
                { num: "۶۷ قانون", label: "بررسی فنی و ساختاری وب‌سایت" },
                { num: "بدون عضویت", label: "اجرای تحلیل اولیه برای ارائه به مشتری" },
                { num: "Search Console", label: "اتصال مستقیم برای کشف فرصت رشد" },
                { num: "PDF / Excel", label: "خروجی شفاف و آماده ارائه" },
              ].map((stat) => (
                <div key={stat.label}>
                  <div
                    className="se-num"
                    style={{
                      fontSize: "1.3rem",
                      fontWeight: 800,
                      color: "var(--se-gold-text)",
                      marginBottom: "2px",
                    }}
                  >
                    {stat.num}
                  </div>
                  <div style={{ fontWeight: 600, fontSize: "0.88rem", color: "var(--text-muted)" }}>
                    {stat.label}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 3. FOUR CORE VALUE PILLARS WITH LIVE 3D GEOMETRY */}
        <section id="features" style={{ padding: "52px 0" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div style={{ maxWidth: "640px", marginBottom: "32px" }}>
                <span
                  className="se-latin"
                  style={{
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    letterSpacing: "0.14em",
                    color: "var(--se-gold-text)",
                  }}
                >
                  KEY PRODUCT VALUE
                </span>
                <h2 style={{ fontSize: "1.8rem", margin: "6px 0 10px", fontWeight: 800 }}>
                  هر آنچه برای تشخیص دقیق و رشد سئو نیاز دارید
                </h2>
                <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.95rem" }}>
                  تمرکز بر شفافیت تصمیم‌گیری: از پیدا کردن موانع دیده شدن در گوگل تا مشخص کردن
                  دقیق‌ترین مسیر اصلاح.
                </p>
              </div>
            </RevealOnScroll>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(255px, 1fr))",
                gap: "18px",
              }}
            >
              {CORE_VALUES.map((item, idx) => (
                <RevealOnScroll key={item.title} delayMs={idx * 55}>
                  <article
                    className="se-card se-card-gold se-card-interactive"
                    style={{ height: "100%", display: "flex", flexDirection: "column", gap: "10px" }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <Scene3DIcon variant={item.variant} size={64} />
                      <span
                        className="se-latin"
                        style={{
                          fontSize: "0.68rem",
                          fontWeight: 700,
                          letterSpacing: "0.1em",
                          color: "var(--se-gold-text)",
                        }}
                      >
                        {item.eyebrow}
                      </span>
                    </div>

                    <h3 style={{ margin: "2px 0 0", fontSize: "1.05rem", fontWeight: 700 }}>
                      {item.title}
                    </h3>
                    <p
                      style={{
                        margin: 0,
                        fontSize: "0.9rem",
                        color: "var(--text-muted)",
                        lineHeight: 1.8,
                      }}
                    >
                      {item.body}
                    </p>
                  </article>
                </RevealOnScroll>
              ))}
            </div>
          </div>
        </section>

        {/* 4. INTERACTIVE 3D NETWORK GLOBE + ARCHITECTURE SHOWCASE */}
        <section id="preview" style={{ padding: "36px 0 56px" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div
                className="se-showcase-frame"
                style={{
                  padding: "38px 30px",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))",
                  gap: "34px",
                  alignItems: "center",
                }}
              >
                <div>
                  <span className="badge badge-gold" style={{ marginBottom: "12px" }}>
                    هسته تحلیل زنده SEO ENGIN
                  </span>
                  <h2 style={{ margin: "0 0 12px", fontSize: "1.75rem", fontWeight: 800, color: "#FFFFFF" }}>
                    داشبوردی هوشمند، برای تصمیم‌گیری بهتر
                  </h2>
                  <p style={{ margin: "0 0 18px", color: "#A6BDB0", fontSize: "0.95rem", lineHeight: 1.85 }}>
                    در محیط نرم‌افزار، هر بخش جایگاه مشخصی دارد: نمای کلی سلامت سایت، تحلیل فنی و
                    خزش، کلمات کلیدی سرچ کنسول، تحلیل رقبا، پیشنهادهای کد و گزارش‌های مدیریتی.
                  </p>
                  <ul
                    style={{
                      margin: "0 0 22px",
                      paddingInlineStart: "18px",
                      color: "#D1E2D8",
                      fontSize: "0.92rem",
                      display: "flex",
                      flexDirection: "column",
                      gap: "8px",
                    }}
                  >
                    <li>نمایش واضح روند رشد و امتیاز فنی در طول زمان</li>
                    <li>تفکیک بخش‌های تخصصی بدون شلوغی و سردرگمی</li>
                    <li>پشتیبانی کامل از حالت روز (Light) و شب (Dark)</li>
                  </ul>
                  <Link href="/demo" className="btn btn-gold">
                    آزمایش زنده روی سایت واقعی شما
                  </Link>
                </div>

                {/* Large Interactive 3D Globe with Golden Pedestal */}
                <div style={{ textAlign: "center" }}>
                  <SeoCoreOrb3D size={350} />
                  <div
                    className="se-latin"
                    style={{
                      marginTop: "6px",
                      fontSize: "0.74rem",
                      letterSpacing: "0.14em",
                      color: "#DFBE7B",
                      fontWeight: 700,
                    }}
                  >
                    LIVE 3D INTELLIGENCE CORE
                  </div>
                </div>
              </div>
            </RevealOnScroll>
          </div>
        </section>

        {/* 5. HOW THE SYSTEM WORKS (3 Steps with 3D Interactive Objects) */}
        <section id="how-it-works" style={{ padding: "36px 0 56px" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div style={{ textAlign: "center", maxWidth: "620px", margin: "0 auto 36px" }}>
                <span
                  className="se-latin"
                  style={{
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    letterSpacing: "0.14em",
                    color: "var(--se-gold-text)",
                  }}
                >
                  HOW IT WORKS
                </span>
                <h2 style={{ fontSize: "1.75rem", margin: "6px 0 8px", fontWeight: 800 }}>
                  از وارد کردن دامنه تا پیشنهادهای عملی، در سه گام
                </h2>
              </div>
            </RevealOnScroll>

            <div className="grid-3" style={{ gap: "20px" }}>
              {WORKFLOW_STEPS.map((item, idx) => (
                <RevealOnScroll key={item.step} delayMs={idx * 70}>
                  <div className="se-card se-card-gold se-card-interactive" style={{ height: "100%" }}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "10px",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                        <Scene3DIcon variant={item.variant} size={50} />
                        <span
                          className="se-num"
                          style={{
                            fontSize: "1.9rem",
                            fontWeight: 800,
                            color: "var(--se-gold-text)",
                            lineHeight: 1,
                          }}
                        >
                          {item.step}
                        </span>
                      </div>
                      <span className="badge badge-gold se-latin">{item.tag}</span>
                    </div>
                    <h3 style={{ margin: "0 0 8px", fontSize: "1.05rem", fontWeight: 700 }}>
                      {item.title}
                    </h3>
                    <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--text-muted)", lineHeight: 1.8 }}>
                      {item.body}
                    </p>
                  </div>
                </RevealOnScroll>
              ))}
            </div>
          </div>
        </section>

        {/* 6. INTERACTIVE 3D AI PROCESSOR + INPUT -> FINDING -> ACTION */}
        <section id="advantages" style={{ padding: "24px 0 48px" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div
                className="se-showcase-frame"
                style={{
                  padding: "36px 28px",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))",
                  gap: "32px",
                  alignItems: "center",
                }}
              >
                <div>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "10px" }}>
                    <span
                      className="se-latin"
                      style={{
                        fontSize: "0.72rem",
                        letterSpacing: "0.12em",
                        color: "#DFBE7B",
                        fontWeight: 700,
                      }}
                    >
                      AI-POWERED INSIGHTS
                    </span>
                    <span
                      style={{
                        fontSize: "0.72rem",
                        padding: "2px 9px",
                        borderRadius: "999px",
                        background: "rgba(198,161,91,0.18)",
                        color: "#DFBE7B",
                      }}
                    >
                      نمونه مثال کاربردی
                    </span>
                  </div>

                  <h2 style={{ margin: "0 0 12px", fontSize: "1.65rem", color: "#FFFFFF" }}>
                    چگونه داده خام به اقدام قابل اجرا تبدیل می‌شود؟
                  </h2>
                  <p style={{ margin: "0 0 20px", color: "#A6BDB0", fontSize: "0.93rem", lineHeight: 1.8 }}>
                    هوش مصنوعی <strong className="se-latin" style={{ color: "#FFFFFF" }}>SEO ENGIN</strong>{" "}
                    فقط روی شواهد واقعی همان بررسی تحلیل می‌کند تا هیچ پیشنهاد اشتباه یا عدد ساختگی
                    تولید نشود.
                  </p>

                  {/* Input -> Finding -> Action Example */}
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div
                      style={{
                        background: "rgba(18, 59, 43, 0.72)",
                        border: "1px solid rgba(198, 161, 91, 0.28)",
                        borderRadius: "12px",
                        padding: "12px 14px",
                        fontSize: "0.86rem",
                      }}
                    >
                      <strong style={{ color: "#DFBE7B" }}>۱. ورودی:</strong>{" "}
                      <span style={{ color: "#E5EFE9" }}>بررسی صفحه دسته‌بندی فروشگاه</span>{" "}
                      <code dir="ltr" className="mono" style={{ color: "#6EE7B7", marginInlineStart: "6px" }}>
                        /category/coins
                      </code>
                    </div>
                    <div
                      style={{
                        background: "rgba(18, 59, 43, 0.72)",
                        border: "1px solid rgba(198, 161, 91, 0.28)",
                        borderRadius: "12px",
                        padding: "12px 14px",
                        fontSize: "0.86rem",
                      }}
                    >
                      <strong style={{ color: "#DFBE7B" }}>۲. یافته کشف‌شده:</strong>{" "}
                      <span style={{ color: "#E5EFE9" }}>
                        وجود برچسب <code className="mono">noindex</code> مانع دیده شدن این صفحه در گوگل شده است.
                      </span>
                    </div>
                    <div
                      style={{
                        background: "rgba(198, 161, 91, 0.14)",
                        border: "1px solid rgba(198, 161, 91, 0.55)",
                        borderRadius: "12px",
                        padding: "12px 14px",
                        fontSize: "0.86rem",
                      }}
                    >
                      <strong style={{ color: "#DFBE7B" }}>۳. پیشنهاد عملی:</strong>{" "}
                      <span style={{ color: "#FFFFFF" }}>
                        حذف شرط <code className="mono">noindex</code> از فایل قالب صفحه و ثبت توضیحات متای اختصاصی.
                      </span>
                    </div>
                  </div>
                </div>

                {/* Live Animated Isometric 3D AI Cube + Golden Circuit Board */}
                <div style={{ position: "relative", textAlign: "center" }}>
                  <div
                    className="se-float-badge"
                    style={{
                      position: "absolute",
                      top: "8px",
                      right: "10px",
                      zIndex: 3,
                      background: "rgba(18, 59, 43, 0.88)",
                      border: "1px solid rgba(198, 161, 91, 0.5)",
                      color: "#DFBE7B",
                      borderRadius: "999px",
                      padding: "5px 12px",
                      fontSize: "0.74rem",
                      fontWeight: 600,
                    }}
                  >
                    Keyword Insights
                  </div>
                  <div
                    className="se-float-badge-delayed"
                    style={{
                      position: "absolute",
                      bottom: "14px",
                      left: "10px",
                      zIndex: 3,
                      background: "rgba(18, 59, 43, 0.88)",
                      border: "1px solid rgba(110, 231, 183, 0.4)",
                      color: "#6EE7B7",
                      borderRadius: "999px",
                      padding: "5px 12px",
                      fontSize: "0.74rem",
                      fontWeight: 600,
                    }}
                  >
                    Evidence Guard Active
                  </div>
                  <AiProcessor3D size={340} />
                </div>
              </div>
            </RevealOnScroll>
          </div>
        </section>

        {/* 7. FINAL CTA */}
        <section style={{ padding: "8px 0 12px" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div
                className="se-card se-card-gold"
                style={{
                  padding: "36px 30px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "20px",
                }}
              >
                <div style={{ maxWidth: "560px" }}>
                  <h2 style={{ margin: "0 0 8px", fontSize: "1.55rem", fontWeight: 800 }}>
                    همین حالا سایت خود را رایگان تحلیل کنید
                  </h2>
                  <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.94rem" }}>
                    در چند لحظه وضعیت فنی، امتیاز صفحه و اولین فرصت‌های بهبود سایت خود را ببینید.
                  </p>
                </div>

                <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
                  <Link href="/demo" className="btn btn-gold">
                    تحلیل رایگان سایت
                  </Link>
                  <Link
                    href={isAuthenticated ? "/dashboard" : "/register"}
                    className="btn btn-primary"
                  >
                    {isAuthenticated ? "ورود به داشبورد" : "شروع استفاده"}
                  </Link>
                </div>
              </div>
            </RevealOnScroll>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
