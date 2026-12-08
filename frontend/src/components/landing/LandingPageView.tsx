import Link from "next/link";
import { DashboardMockup3D } from "./DashboardMockup3D";
import { LandingHeroAuditBar } from "./LandingHeroAuditBar";
import { PublicFooter } from "./PublicFooter";
import { PublicNavbar } from "./PublicNavbar";
import { RevealOnScroll } from "./RevealOnScroll";
import { SeoCoreOrb3D } from "./SeoCoreOrb3D";

const CORE_CAPABILITIES = [
  {
    eyebrow: "TECHNICAL CRAWLER",
    title: "خزنده مقاوم + ۶۷ قانون تخصصی سئو",
    body: "کشف دقیق تگ‌های noindex، ریدایرکت‌ها، زنجیره‌های ایندکس، اسکیماهای ناقص و صفحات یتیم با حذف الگوهای تکراری قالب (Boilerplate) و دقت فارسی.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 3a14 14 0 0 1 0 18M3 12h18" />
      </svg>
    ),
  },
  {
    eyebrow: "CODE AST MAPPING",
    title: "نگاشت مستقیم خطا به فایل کد منبع",
    body: "پروژه Next.js یا WordPress را متصل کنید تا سیستم دقیقاً بگوید کدام فایل یا لایوت باعث خطای سئو شده است و پچ آماده (Draft PR) بسازد.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="16 18 22 12 16 6" />
        <polyline points="8 6 2 12 8 18" />
        <line x1="14" y1="4" x2="10" y2="20" />
      </svg>
    ),
  },
  {
    eyebrow: "SEARCH CONSOLE & CWV",
    title: "همبستگی ترافیک واقعی و Core Web Vitals",
    body: "اتصال غیرمخرب به Google Search Console و سنجش سرعت موبایل و دسکتاپ برای شناسایی دقیق فرصت‌های رشد کلیک، Cannibalization و افت محتوا.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 3v18h18" />
        <path d="m19 9-5 5-4-4-3 3" />
      </svg>
    ),
  },
  {
    eyebrow: "PERSIAN SERP ENGINE",
    title: "سنجش عرض پیکسلی و زبان فارسی در گوگل",
    body: "محاسبه واقعی پهنای پیکسل عنوان (۶۰۰px) و توضیحات متا (۹۲۰px) در نتایج گوگل فارسی، نرمال‌سازی نیم‌فاصله‌ها و تشخیص تاریخ شمسی در Schema.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M7 9h10M7 13h6" />
      </svg>
    ),
  },
  {
    eyebrow: "COMPETITOR BENCHMARK",
    title: "تحلیل مقایسه‌ای ساختار و اسکیمای رقبا",
    body: "بررسی هم‌زمان صفحات کلیدی رقبای مستقیم برای کشف شکاف‌های محتوایی، ساختار هدینگ‌ها و داده‌های ساختاری امتیازآور.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 20V10M18 20V4M6 20v-4" />
      </svg>
    ),
  },
  {
    eyebrow: "7-LAYER AI GUARD",
    title: "استراتژیست هوشمند با گارد ۷ لایه",
    body: "دستیار AI بدون عددسازی یا حدس؛ تمام پیشنهادها بر روی URLها، فایل‌ها و داده‌های واقعی همان بررسی راستی‌آزمایی می‌شوند.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="m9 12 2 2 4-4" />
      </svg>
    ),
  },
];

const WORKFLOW_STEPS = [
  {
    step: "۰۱",
    tag: "INSTANT ACCESS",
    title: "تحلیل زنده یا اتصال امن وب‌سایت",
    body: "نشانی وب‌سایت را در موتور فوری وارد کنید تا ساختار On-Page و فنی همان لحظه اسکن شود، یا دامنه را برای خزش کامل در فضای کاری ثبت نمایید.",
  },
  {
    step: "۰۲",
    tag: "MULTI-LAYER CORRELATION",
    title: "همبستگی خزش، کد منبع و Search Console",
    body: "سیستم یافته‌های ۶۷ قانون سئو را با کد منبع (GitHub/ZIP/WordPress)، سرعت CWV و کلیک‌های از دست‌رفته سرچ کنسول تجمیع می‌کند.",
  },
  {
    step: "۰۳",
    tag: "EXECUTION & VERIFICATION",
    title: "اولویت‌بندی اجرایی، Draft PR و گزارش مدیران",
    body: "فهرست دقیق کارها با شاخص Impact × Confidence ÷ Effort، پچ آماده کد و خروجی گزارش PDF/Markdown قابل ارائه به مشتری آماده است.",
  },
];

const ADVANTAGE_ROWS = [
  {
    criterion: "تشخیص علت ریشه‌ای در کد منبع",
    others: "فقط اعلام نام خطا در سطح URL",
    engin: "نگاشت دقیق به فایل و خط کد در Next.js و WordPress + پیشنهاد اصلاح",
  },
  {
    criterion: "صداقت و دقت هوش مصنوعی",
    others: "حدس عددی و تولید پیشنهاد کلیشه‌ای",
    engin: "گارد امنیتی ۷ لایه و راستی‌آزمایی بر پایه شواهد واقعی خزش",
  },
  {
    criterion: "تطبیق واقعی با سئوی فارسی",
    others: "شمارش ساده کاراکتر برای زبان انگلیسی",
    engin: "محاسبه عرض پیکسلی فونت فارسی، نیم‌فاصله، SimHash بدون قالب و تقویم جلالی",
  },
  {
    criterion: "ارائه زنده به مشتری (پیش از ثبت‌نام)",
    others: "نیازمند تنظیمات پیچیده اولیه",
    engin: "اسکن آنی امتیاز فنی، On-Page، کلمات محوری و پیش‌نمایش گوگل در چند ثانیه",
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
        {/* 1. LUXURY 3D HERO SECTION */}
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
                نسل جدید مهندسی و تحلیل سئو — SEO ENGIN
              </span>

              <h1
                style={{
                  fontSize: "clamp(1.95rem, 3.6vw, 2.95rem)",
                  fontWeight: 800,
                  lineHeight: 1.28,
                  margin: "0 0 18px",
                  letterSpacing: "-0.015em",
                }}
              >
                سئو را با{" "}
                <span
                  style={{
                    background: "var(--se-gold-gradient)",
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                  }}
                >
                  دقت مهندسی کد
                </span>{" "}
                و داده‌های{" "}
                <span style={{ color: "var(--se-gold-text)", textDecoration: "underline", textDecorationColor: "var(--se-gold)", textUnderlineOffset: "8px" }}>
                  واقعی
                </span>{" "}
                ببینید
              </h1>

              <p
                style={{
                  fontSize: "1.03rem",
                  color: "var(--text-muted)",
                  maxWidth: "560px",
                  margin: "0 0 28px",
                  lineHeight: 1.85,
                }}
              >
                <strong className="se-latin" style={{ color: "var(--text)" }}>
                  SEO ENGIN
                </strong>{" "}
                موتور تحلیل فنی، همبستگی سرچ کنسول و ریشه‌یابی کد منبع است؛ بدون داده ساختگی، با
                اولویت‌بندی شفاف و قابلیت{" "}
                <strong style={{ color: "var(--text)" }}>تحلیل زنده وب‌سایت پیش از عضویت</strong> برای
                ارائه حرفه‌ای به مشتریان شما.
              </p>

              {/* Direct Live Analyzer Form */}
              <div style={{ marginBottom: "18px" }}>
                <LandingHeroAuditBar />
                <div
                  style={{
                    marginTop: "10px",
                    fontSize: "0.8rem",
                    color: "var(--text-subtle)",
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    flexWrap: "wrap",
                  }}
                >
                  <span>✓ اسکن زنده بدون نیاز به ثبت‌نام یا اتصال سرچ کنسول</span>
                  <span>✓ امتیاز سلامت + On-Page + کلمات کلیدی</span>
                </div>
              </div>

              <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginTop: "24px" }}>
                <Link
                  href={isAuthenticated ? "/dashboard" : "/register"}
                  className="btn btn-primary"
                >
                  {isAuthenticated ? "ورود به پنل مدیریت" : "ساخت فضای کاری اختصاصی"}
                </Link>
                <a href="#preview" className="btn btn-secondary">
                  مشاهده نمای زنده داشبورد
                </a>
              </div>
            </div>

            {/* 3D Neural Orb + Elevated Dashboard Visual */}
            <div style={{ position: "relative" }}>
              <div
                style={{
                  position: "absolute",
                  top: "-36px",
                  left: "-24px",
                  opacity: 0.9,
                  pointerEvents: "none",
                  zIndex: 0,
                }}
              >
                <SeoCoreOrb3D size={240} />
              </div>
              <div style={{ position: "relative", zIndex: 2 }}>
                <DashboardMockup3D />
              </div>
            </div>
          </div>
        </section>

        {/* TRUST / METRICS ARCHITECTURE STRIP */}
        <section style={{ paddingBottom: "28px" }}>
          <div className="se-container">
            <div
              className="se-card se-card-gold"
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                gap: "18px",
                padding: "24px 28px",
              }}
            >
              {[
                { num: "۶۷+", label: "قانون تخصصی سئو و کد", sub: "Technical, Indexation, Schema, AST" },
                { num: "۷ لایه", label: "گارد ضدتوهم هوش مصنوعی", sub: "راستی‌آزمایی شواهد قبل از نمایش" },
                { num: "۱۰۰٪", label: "جداسازی ایزوله مشتریان", sub: "TenantScope + Audit Trail" },
                { num: "< ۱۰ ثانیه", label: "تحلیل فوری پیش از عضویت", sub: "آماده برای ارائه زنده به مشتری" },
              ].map((stat) => (
                <div key={stat.label}>
                  <div
                    className="se-num"
                    style={{
                      fontSize: "1.45rem",
                      fontWeight: 800,
                      color: "var(--se-gold-text)",
                      marginBottom: "2px",
                    }}
                  >
                    {stat.num}
                  </div>
                  <div style={{ fontWeight: 700, fontSize: "0.92rem" }}>{stat.label}</div>
                  <div className="se-latin" style={{ fontSize: "0.75rem", color: "var(--text-subtle)" }}>
                    {stat.sub}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 2. VISUAL CORE CAPABILITIES */}
        <section id="features" style={{ padding: "56px 0" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div style={{ maxWidth: "660px", marginBottom: "34px" }}>
                <span
                  className="se-latin"
                  style={{
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    letterSpacing: "0.14em",
                    color: "var(--se-gold-text)",
                    textTransform: "uppercase",
                  }}
                >
                  CORE ARCHITECTURE
                </span>
                <h2 style={{ fontSize: "1.85rem", margin: "6px 0 10px", fontWeight: 800 }}>
                  معماری یکپارچه تحلیل؛ از خزش وب تا خط کد منبع
                </h2>
                <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.96rem" }}>
                  هر بخش در <strong className="se-latin">SEO ENGIN</strong> روی یک لایه دقیق مهندسی
                  بنا شده است تا تصمیم‌گیری سئو بر شواهد واقعی متکی باشد، نه حدس.
                </p>
              </div>
            </RevealOnScroll>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                gap: "18px",
              }}
            >
              {CORE_CAPABILITIES.map((cap, idx) => (
                <RevealOnScroll key={cap.title} delayMs={idx * 55}>
                  <article
                    className="se-card se-card-gold se-card-interactive"
                    style={{ height: "100%", display: "flex", flexDirection: "column", gap: "12px" }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <span
                        style={{
                          width: "46px",
                          height: "46px",
                          borderRadius: "12px",
                          background: "linear-gradient(135deg, rgba(198,161,91,0.28) 0%, rgba(198,161,91,0.1) 100%)",
                          color: "var(--se-gold-text)",
                          border: "1px solid var(--border-gold)",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          boxShadow: "0 6px 16px -6px rgba(198,161,91,0.35)",
                        }}
                      >
                        {cap.icon}
                      </span>
                      <span
                        className="se-latin"
                        style={{
                          fontSize: "0.68rem",
                          fontWeight: 700,
                          letterSpacing: "0.1em",
                          color: "var(--text-subtle)",
                        }}
                      >
                        {cap.eyebrow}
                      </span>
                    </div>

                    <h3 style={{ margin: "4px 0 0", fontSize: "1.06rem", fontWeight: 700 }}>
                      {cap.title}
                    </h3>
                    <p
                      style={{
                        margin: 0,
                        fontSize: "0.9rem",
                        color: "var(--text-muted)",
                        lineHeight: 1.8,
                      }}
                    >
                      {cap.body}
                    </p>
                  </article>
                </RevealOnScroll>
              ))}
            </div>
          </div>
        </section>

        {/* 3. INTERACTIVE DASHBOARD & DIAGNOSTIC EVIDENCE SHOWCASE */}
        <section id="preview" style={{ padding: "48px 0" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div
                className="se-showcase-frame"
                style={{
                  padding: "42px 32px",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))",
                  gap: "36px",
                  alignItems: "center",
                }}
              >
                <div>
                  <span
                    className="se-latin"
                    style={{
                      fontSize: "0.72rem",
                      letterSpacing: "0.14em",
                      color: "#C6A15B",
                      fontWeight: 700,
                    }}
                  >
                    PRECISION TELEMETRY &amp; CODE PROOF
                  </span>
                  <h2
                    style={{
                      margin: "8px 0 14px",
                      fontSize: "1.75rem",
                      fontWeight: 800,
                      color: "#FFFFFF",
                    }}
                  >
                    از خطای خزش تا فایل دقیق کد منبع در یک دیدگاه
                  </h2>
                  <p style={{ margin: "0 0 22px", color: "#A6BDB0", fontSize: "0.95rem", lineHeight: 1.85 }}>
                    به‌جای غرق شدن در صدها ردیف جدول شلوغ، هر یافته با دلیل دقیق فنی، مسیر URL
                    خوانا با جداسازی <bdi dir="ltr" className="mono">RTL/LTR</bdi>، پرونده کد مرتبط
                    و میزان اثرگذاری ارائه می‌شود.
                  </p>

                  {/* Authentic Diagnostic Trace Card */}
                  <div
                    style={{
                      background: "rgba(18, 59, 43, 0.72)",
                      border: "1px solid rgba(198, 161, 91, 0.28)",
                      borderRadius: "16px",
                      padding: "16px",
                      display: "flex",
                      flexDirection: "column",
                      gap: "10px",
                      fontSize: "0.84rem",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "8px",
                      }}
                    >
                      <strong style={{ color: "#FFFFFF" }}>
                        نمونه ردیابی هم‌زمان (Crawl + Code AST)
                      </strong>
                      <span
                        className="se-latin"
                        style={{
                          padding: "2px 10px",
                          borderRadius: "999px",
                          background: "rgba(198, 161, 91, 0.2)",
                          color: "#C6A15B",
                          fontSize: "0.74rem",
                          fontWeight: 700,
                        }}
                      >
                        Impact Score: 92
                      </span>
                    </div>

                    <div style={{ color: "#D1E2D8" }}>
                      <strong>منبع خطا:</strong> تگ{" "}
                      <code className="mono" style={{ color: "#C6A15B" }}>
                        meta robots=&quot;noindex&quot;
                      </code>{" "}
                      روی صفحات دسته‌بندی محصول
                    </div>

                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                      <span style={{ color: "#A6BDB0" }}>مسیر ریشه‌ای:</span>
                      <code
                        dir="ltr"
                        className="mono"
                        style={{
                          background: "#0D1912",
                          border: "1px solid rgba(243, 246, 242, 0.14)",
                          padding: "3px 10px",
                          borderRadius: "8px",
                          color: "#6EE7B7",
                          fontSize: "0.78rem",
                        }}
                      >
                        src/app/(shop)/category/[slug]/layout.tsx:18
                      </code>
                    </div>
                  </div>

                  <div style={{ marginTop: "24px", display: "flex", gap: "12px", flexWrap: "wrap" }}>
                    <Link href="/demo" className="btn btn-gold">
                      اجرای تست زنده روی سایت خودتان
                    </Link>
                  </div>
                </div>

                {/* 3D Interactive Core Orb Visual */}
                <div style={{ textAlign: "center" }}>
                  <SeoCoreOrb3D size={330} />
                  <div
                    className="se-latin"
                    style={{
                      marginTop: "6px",
                      fontSize: "0.74rem",
                      letterSpacing: "0.14em",
                      color: "#C6A15B",
                      fontWeight: 700,
                    }}
                  >
                    REAL-TIME STRUCTURAL GRAPH ENGINE
                  </div>
                </div>
              </div>
            </RevealOnScroll>
          </div>
        </section>

        {/* 4. HOW THE SYSTEM WORKS */}
        <section id="how-it-works" style={{ padding: "56px 0" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div style={{ textAlign: "center", maxWidth: "640px", margin: "0 auto 38px" }}>
                <span
                  className="se-latin"
                  style={{
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    letterSpacing: "0.14em",
                    color: "var(--se-gold-text)",
                  }}
                >
                  HOW SEO ENGIN WORKS
                </span>
                <h2 style={{ fontSize: "1.8rem", margin: "6px 0 10px", fontWeight: 800 }}>
                  از ورود نشانی تا نقشه راه دقیق، در سه گام شفاف
                </h2>
              </div>
            </RevealOnScroll>

            <div className="grid-3" style={{ gap: "20px" }}>
              {WORKFLOW_STEPS.map((item, idx) => (
                <RevealOnScroll key={item.step} delayMs={idx * 70}>
                  <div
                    className="se-card se-card-gold se-card-interactive"
                    style={{ height: "100%", position: "relative", overflow: "hidden" }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "14px",
                      }}
                    >
                      <span
                        className="se-num"
                        style={{
                          fontSize: "1.95rem",
                          fontWeight: 800,
                          color: "var(--se-gold-text)",
                          lineHeight: 1,
                        }}
                      >
                        {item.step}
                      </span>
                      <span className="badge badge-gold se-latin">{item.tag}</span>
                    </div>
                    <h3 style={{ margin: "0 0 8px", fontSize: "1.06rem", fontWeight: 700 }}>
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

        {/* 5. COMPETITIVE ADVANTAGES */}
        <section id="advantages" style={{ padding: "40px 0 56px" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div style={{ marginBottom: "26px" }}>
                <span
                  className="se-latin"
                  style={{
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    letterSpacing: "0.14em",
                    color: "var(--se-gold-text)",
                  }}
                >
                  COMPETITIVE ADVANTAGE
                </span>
                <h2 style={{ fontSize: "1.75rem", margin: "6px 0 8px", fontWeight: 800 }}>
                  تفاوت SEO ENGIN با ابزارهای ممیزی عمومی
                </h2>
              </div>

              <div className="se-card" style={{ padding: 0, overflowX: "auto" }}>
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    fontSize: "0.92rem",
                    minWidth: "620px",
                  }}
                >
                  <thead>
                    <tr
                      style={{
                        background: "var(--surface-muted)",
                        borderBottom: "1px solid var(--border-strong)",
                        textAlign: "right",
                      }}
                    >
                      <th style={{ padding: "14px 18px" }}>معیار مهندسی</th>
                      <th style={{ padding: "14px 18px", color: "var(--text-muted)" }}>
                        ابزارهای مرسوم سئو
                      </th>
                      <th
                        style={{
                          padding: "14px 18px",
                          color: "var(--se-gold-text)",
                          background: "var(--gold-soft)",
                          borderBottom: "2px solid var(--se-gold)",
                        }}
                      >
                        SEO ENGIN ★
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {ADVANTAGE_ROWS.map((row) => (
                      <tr
                        key={row.criterion}
                        style={{ borderBottom: "1px solid var(--border)" }}
                      >
                        <td style={{ padding: "14px 18px", fontWeight: 700 }}>{row.criterion}</td>
                        <td style={{ padding: "14px 18px", color: "var(--text-muted)" }}>
                          {row.others}
                        </td>
                        <td
                          style={{
                            padding: "14px 18px",
                            fontWeight: 600,
                            background: "var(--gold-tint)",
                          }}
                        >
                          <span style={{ color: "var(--se-gold-text)", marginInlineEnd: "6px" }}>✓</span>
                          {row.engin}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </RevealOnScroll>
          </div>
        </section>

        {/* 6. EXECUTIVE FINAL CTA */}
        <section style={{ padding: "12px 0 12px" }}>
          <div className="se-container">
            <RevealOnScroll>
              <div
                className="se-showcase-frame"
                style={{
                  padding: "42px 32px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "24px",
                }}
              >
                <div style={{ maxWidth: "580px" }}>
                  <span
                    className="se-latin"
                    style={{
                      color: "#C6A15B",
                      fontSize: "0.74rem",
                      fontWeight: 700,
                      letterSpacing: "0.14em",
                    }}
                  >
                    READY FOR LIVE INSPECTION
                  </span>
                  <h2 style={{ margin: "8px 0 10px", fontSize: "1.65rem", color: "#FFFFFF" }}>
                    همین حالا یک وب‌سایت را زنده تحلیل کنید
                  </h2>
                  <p style={{ margin: 0, color: "#A6BDB0", fontSize: "0.94rem" }}>
                    چه برای جلسه پرزنت با مشتری و چه برای شروع ممیزی کامل پروژه خودتان، موتور{" "}
                    <strong className="se-latin" style={{ color: "#F3F6F2" }}>
                      SEO ENGIN
                    </strong>{" "}
                    در دسترس است.
                  </p>
                </div>

                <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
                  <Link href="/demo" className="btn btn-gold">
                    شروع تحلیل فوری (بدون عضویت)
                  </Link>
                  <Link
                    href={isAuthenticated ? "/dashboard" : "/register"}
                    className="btn btn-secondary"
                    style={{
                      background: "rgba(255,255,255,0.08)",
                      color: "#F3F6F2",
                      borderColor: "rgba(243,246,242,0.22)",
                    }}
                  >
                    {isAuthenticated ? "ورود به داشبورد" : "ساخت فضای کاری رایگان"}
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
