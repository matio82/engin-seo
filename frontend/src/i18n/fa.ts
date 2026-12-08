export const faDictionary = {
  brandName: "SEO ENGIN",
  appName: "پلتفرم هوشمند تحلیل، عیب‌یابی و مهندسی سئو",
  appTagline:
    "تحلیل فنی مبتنی بر شواهد، نگاشت مستقیم به کد منبع، داده‌های واقعی جست‌وجو و پایش مداوم",
  nav: {
    dashboard: "داشبورد",
    demo: "تحلیل فوری",
    login: "ورود",
    register: "شروع رایگان",
    logout: "خروج",
  },
  home: {
    badge: "نسخه پایه امن و چندمشتری (مرحله ۲)",
    headline: "موتور تحلیل فنی سئو با نگاشت دقیق به کد و شواهد واقعی",
    description:
      "این سامانه بدون حدس و بدون داده ساختگی، ساختار فنی وب‌سایت‌ها را با قوانین مستند بررسی می‌کند، تغییرات را در طول زمان نگه می‌دارد و داده‌های هر مشتری را به‌صورت کامل ایزوله می‌کند.",
    startCta: "ساخت فضای کاری جدید",
    loginCta: "ورود به حساب کاربری",
    dashboardCta: "ورود به داشبورد",
    pillarsTitle: "اصول معماری فعال در هسته",
    pillars: [
      {
        title: "جداسازی کامل مشتریان",
        body: "تمام داده‌ها، سایت‌ها و گزارش‌ها با نشست امن سمت سرور و TenantScope ایزوله می‌شوند.",
      },
      {
        title: "فقط تحلیل، بدون تغییر کد مشتری",
        body: "در MVP هیچ مسیر فعالی برای ویرایش یا انتشار خودکار کد مشتری وجود ندارد.",
      },
      {
        title: "آماده برای محدودیت‌های بازار فارسی",
        body: "هسته سامانه بدون وابستگی اجباری به سرویس‌های گوگل یا AI کار می‌کند و یونیکد فارسی را نرمال‌سازی می‌کند.",
      },
    ],
  },
  auth: {
    registerTitle: "ایجاد حساب و فضای کاری در SEO ENGIN",
    loginTitle: "ورود به پنل SEO ENGIN",
    fullNameLabel: "نام و نام خانوادگی",
    workspaceNameLabel: "نام شرکت یا فضای کاری",
    emailLabel: "ایمیل",
    passwordLabel: "رمز عبور (حداقل ۸ کاراکتر)",
    submitRegister: "ثبت‌نام و ورود به داشبورد",
    submitLogin: "ورود",
    noAccount: "حساب کاربری ندارید؟ ثبت‌نام کنید",
    hasAccount: "قبلاً ثبت‌نام کرده‌اید؟ وارد شوید",
  },
  dashboard: {
    welcome: "نمای کلی فضای کاری",
    workspaceLabel: "فضای کاری فعال",
    roleLabel: "نقش شما",
    quotasTitle: "سهمیه و مصرف منابع",
    sitesQuota: "سایت‌های ثبت‌شده",
    jobsQuota: "کارهای هم‌زمان فعال",
    crawlQuota: "سقف صفحه در هر خزش",
    zipQuota: "سقف حجم فایل ZIP (مگابایت)",
    retentionPolicy: "دوره نگهداری تاریخچه (روز)",
    registerSiteTitle: "ثبت سایت جدید",
    siteUrlLabel: "نشانی اصلی وب‌سایت (https://example.com)",
    verificationMethodLabel: "روش تأیید مالکیت دامنه",
    verificationMethods: {
      dns_txt: "رکورد DNS TXT",
      http_file: "فایل تأیید روی دامنه",
    },
    registerSiteBtn: "ثبت سایت",
    sitesListTitle: "سایت‌های فضای کاری",
    emptySites:
      "هنوز سایتی در این فضای کاری ثبت نشده است. برای شروع یکی از سایت‌های خود را ثبت کنید.",
    ownershipStatus: {
      pending: "در انتظار تأیید مالکیت",
      verified: "مالکیت تأیید شده",
      failed: "تأیید ناموفق",
    },
    verificationTokenLabel: "توکن تأیید مالکیت",
    verifyBtn: "تأیید مالکیت دامنه",
    startCrawlBtn: "شروع خزش جدید",
    viewSiteBtn: "جزئیات و صفحات خزش‌شده",
    deleteSiteBtn: "حذف سایت",
    deleteWorkspaceBtn: "حذف کامل فضای کاری و داده‌ها",
    securityLogsTitle: "رویدادهای امنیتی اخیر",
    stageNotice:
      "وضعیت پیاده‌سازی: نسخه کامل MVP شامل احراز هویت، جداسازی مشتریان، تأیید مالکیت دامنه، خزنده مقاوم در برابر SSRF، Rule Engine با ۱۷ قانون، مدیریت وضعیت پیشنهادها، مرکز اعلان، زمان‌بند ساده و تحلیل ایستا کد ZIP (Next.js) فعال است.",
  },
  notifications: {
    title: "مرکز اعلان‌ها",
    empty: "اعلان جدیدی وجود ندارد.",
    markAllRead: "همه خوانده شدند",
    markRead: "خوانده شد",
    enableBrowserAlerts: "فعال‌سازی اعلان مرورگر",
    browserAlertsActive: "اعلان مرورگر فعال است",
    browserAlertsDenied: "دسترسی اعلان در مرورگر مسدود است",
  },
  scheduleIntervals: {
    manual: "دستی",
    daily: "روزانه",
    weekly: "هفتگی",
  },
  siteDetail: {
    backToDashboard: "بازگشت به داشبورد",
    verificationBoxTitle: "راهنمای تأیید مالکیت دامنه",
    dnsInstruction:
      "رکورد TXT زیر را روی ساب‌دامنه _seo-engine-verify یا ریشه دامنه خود تنظیم کنید:",
    httpFileInstruction:
      "متن توکن را دقیقاً در فایل زیر روی وب‌سایت خود قرار دهید:",
    scheduleLabel: "زمان‌بندی خزش",
    nextRunLabel: "اجرای زمان‌بندی‌شده بعدی",
    auditsTitle: "تاریخچه اجرای خزش و روند تغییرات",
    noAudits: "هنوز هیچ خزشی برای این سایت اجرا نشده است.",
    findingsTitle: "یافته‌های تحلیل و مدیریت پیشنهادها",
    noFindings:
      "در آخرین بررسی تکمیل‌شده، هیچ یافته یا خطایی ثبت نشده است.",
    findingStatuses: {
      open: "باز",
      done: "انجام‌شده",
      ignored: "نادیده‌گرفته‌شده",
    },
    pagesTitle: "صفحات خزش‌شده آخرین بررسی",
    noPages: "هنوز صفحه‌ای در این بررسی ثبت نشده است.",
    auditStatuses: {
      queued: "در صف",
      running: "در حال اجرا",
      completed: "تکمیل‌شده",
      failed: "ناموفق",
      cancelled: "لغوشده",
    },
    severities: {
      critical: "بحرانی",
      high: "بالا",
      medium: "متوسط",
      low: "پایین",
    },
    findingTypes: {
      definite: "قطعی",
      probable: "احتمالی",
      needs_human_review: "نیازمند بررسی انسانی",
    },
    confidenceLabels: {
      high: "اطمینان بالا",
      medium: "اطمینان متوسط",
      low: "اطمینان پایین",
    },
    detectedStates: {
      new: "جدید",
      recurring: "تکراری",
      resolved: "رفع‌شده",
    },
    impactScopes: {
      single_page: "یک صفحه",
      multi_page: "چند صفحه",
      shared_template: "قالب مشترک",
    },
    indexabilityLabels: {
      indexable: "قابل ایندکس",
      noindex: "دارای noindex",
      blocked_by_robots: "مسدود در robots.txt",
      non_200: "کد غیر ۲۰۰",
      canonicalized: "Canonical به صفحه دیگر",
      fetch_error: "خطای دریافت",
    },
    aiInsights: {
      title: "دستیار هوشمند سئو (گارد امنیتی ۷ لایه)",
      advisoryBanner:
        "پیشنهاد کمکی هوش مصنوعی بر اساس شواهد — تمامی خروجی‌ها روی یافته‌های واقعی و صفحات خزش‌شده همین گزارش راستی‌آزمایی می‌شوند و جایگزین موتور قواعد یا داده Search Console نیستند.",
      noCompletedAudit:
        "برای استفاده از دستیار هوشمند، ابتدا یک خزش سایت یا تحلیل بسته کد (ZIP) را تکمیل کنید.",
      unconfiguredNotice:
        "سرویس هوش مصنوعی پیکربندی نشده یا غیرفعال است؛ موتور خزش، تحلیل کد و تمام قواعد سئو به صورت عادی و کامل در دسترس هستند.",
      runAction: "اجرای تحلیل هوشمند",
      refreshAction: "به‌روزرسانی تحلیل",
      runningAction: "در حال پردازش با گارد امنیتی…",
      cachedBadge: "پاسخ از کش امن دیتابیس (بدون مصرف توکن)",
      liveBadge: "تولید زنده و تأییدشده توسط گارد",
      guardWarningsTitle: "موارد پالایش یا خنثی‌سازی‌شده توسط گارد هوش مصنوعی",
      copyLabel: "کپی",
      copiedLabel: "کپی شد!",
      tasks: {
        interpret_audit: {
          label: "خلاصه و اولویت‌بندی اجرایی",
          description:
            "جمع‌بندی مدیریتی و ترتیب اجرای اصلاحات فنی بر اساس شدت و دامنه تأثیر یافته‌ها.",
        },
        suggest_meta: {
          label: "پیشنهاد Title / Meta / H1",
          description:
            "پیش‌نویس عنوان، توضیحات متا و H1 فارسی متناسب با صفحات واقعی همین خزش.",
        },
        triage_review: {
          label: "تریاژ فنی یافته‌ها",
          description:
            "دسته‌بندی نیاز به رفع فوری، اسپرینت آینده یا بررسی دستی به همراه چک‌لیست صحت‌سنجی.",
        },
        seo_strategist: {
          label: "استراتژیست ارشد سئو (کد + خزش + GSC)",
          description:
            "تحلیل عمیق سئوکار ارشد با همبستگی هم‌زمان خطاهای کد، خزش و آمار/ایندکس Search Console.",
        },
      },
      strategistCategories: {
        quick_win_ctr: "برد سریع CTR",
        striking_distance_rank: "فرصت صفحه اول (رتبه ۸ تا ۲۰)",
        indexation_blocker: "مانع ایندکس گوگل",
        technical_architecture: "ساختار فنی و کد",
        cannibalization_fix: "رفع تداخل کلمات کلیدی",
        content_meta_gap: "خلأ محتوا و متا",
      },
      triageActions: {
        fix_now: "رفع فوری",
        schedule_sprint: "برنامه‌ریزی اسپرینت",
        verify_manually: "بررسی دستی",
        likely_low_impact: "اثر محدود",
      },
      triageConfidence: {
        confirmed_technical: "تکنیکال قطعی",
        probable_signal: "سیگنال محتمل",
        needs_human_context: "نیازمند قضاوت انسانی",
      },
    },
  },
} as const;

export type Dictionary = typeof faDictionary;
