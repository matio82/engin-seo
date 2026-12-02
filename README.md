# موتور هوشمند تحلیل و پایش سئو (SEO Engine)

پلتفرم تحلیل فنی و پایش مستمر سئو با تمرکز بر دقت شواهد، نگاشت خطاها به فایل/قالب کد منبع، جداسازی کامل مشتریان (Multi-Tenant) و سازگاری با وب‌سایت‌های فارسی.

> برای پیدا کردن سریع روابط ماژول‌ها، مسیرهای API، جداول دیتابیس و قوانین، ابتدا به [گراف دانش پروژه (`KNOWLEDGE_GRAPH.md`)](./KNOWLEDGE_GRAPH.md) و سپس [نقشه کدبیس (`CODEBASE_MAP.md`)](./docs/CODEBASE_MAP.md) مراجعه کنید.

---

## قابلیت‌های نسخه MVP
1. **هسته و چندمشتری (Multi-Tenant):** ثبت‌نام، ورود، نشست سمت سرور (`scrypt` + کوکی `HttpOnly` + توکن `HMAC-SHA256`)، جداسازی کامل فضاهای کاری، کنترل نقش (`owner`/`admin`/`member`/`viewer`)، سهمیه منابع، سیاست نگهداری داده و حذف کامل فضای کاری.
2. **تأیید مالکیت دامنه:** پشتیبانی از `DNS TXT` (`_seo-engine-verify.<domain>`) و فایل HTTP (`/.well-known/seo-engine-verify.txt`) به‌عنوان پیش‌شرط اجباری خزش.
3. **خزنده HTTP مقاوم در برابر SSRF:** اعتبارسنجی آدرس و تثبیت IP در تمام redirectها، مسدودسازی IPهای خصوصی/لوکال/Cloud Metadata، پشتیبانی از `robots.txt` (RFC 9309)، `sitemap.xml` / `sitemapindex` و URLهای یونیکد فارسی.
4. **موتور قوانین نسخه‌دار و تاریخچه:** ۱۷ قانون فنی، ایندکس‌پذیری، متادیتا، محتوای فارسی، تصاویر و ساختار؛ تشخیص خودکار یافته `جدید` / `تکراری` / `رفع‌شده` و امکان تحلیل مجدد بدون خزش مجدد.
5. **داشبورد فارسی RTL و گردش‌کار پیگیری:** مدیریت وضعیت یافته‌ها (`انجام‌شده` / `نادیده‌گرفته‌شده` با ثبت اجباری دلیل)، مرکز اعلان داخلی و مرورگر (`Notification API`) و زمان‌بند ساده (`دستی` / `روزانه` / `هفتگی`).
6. **تحلیل ایستا کد منبع ZIP (Next.js):** استخراج امن ZIP (مقابله با Zip Bomb، Path Traversal و Symlink)، پارس AST با TypeScript Compiler API بدون اجرای حتی یک خط از کد مشتری و تفکیک `قالب مشترک` از `تک‌صفحه`.
7. **دستیار هوشمند گاردشده (`@google/genai` Interactions API + Gemini 4):** تفسیر یافته‌ها، پیشنهاد `Title / Meta / H1`، تریاژ فنی و استراتژیست ارشد سئو (`seo_strategist`) با مدل پیش‌فرض `gemini-4-hydrogen` تحت گارد امنیتی ۷ لایه (فهرست سفید مدل/عملیات، قرنطینه داده نامطمئن، خروجی JSON اجباری، راستی‌آزمایی `ruleId`/`URL`/`filePath`، کش PostgreSQL و سهمیه ماهانه).
8. **اتصال یک‌کلیکی Google Search Console (OAuth 2.0 + لینک دعوت مشتری):** دریافت دسترسی فقط‌خواندنی (`webmasters.readonly`) با جریان PKCE، ساخت لینک اشتراک‌گذاری `/connect/[token]` برای صاحب دامنه، همگام‌سازی آمار کلیک/ایمپرشن/CTR و URL Inspection به همراه ۵ قانون همبستگی `GSC_*`.

---

## اجرای محلی و متغیرهای محیطی

۱. ساخت فایل `.env` از روی [.env.example](./.env.example):
```bash
cp .env.example .env
```
سپس `SESSION_SECRET` (حداقل ۳۲ کاراکتر تصادفی) و `DATABASE_URL` را تنظیم کنید. برای فعال‌سازی دستیار هوشمند، `GEMINI_API_KEY`، `GEMINI_MODEL=gemini-4-hydrogen` و `AI_GUARD_ENABLED=true` و برای اتصال Google Search Console، مقادیر `GOOGLE_CLIENT_ID`، `GOOGLE_CLIENT_SECRET` و `GOOGLE_GSC_REDIRECT_URI` را مقداردهی کنید.

۲. راه‌اندازی PostgreSQL با Docker:
```bash
docker compose up -d
```
*(فقط برای توسعه محلی بدون Docker می‌توان `DATABASE_URL` را خالی گذاشت و `PGLITE_DATA_DIR=.pglite-data` را تنظیم کرد؛ در محیط `production` وجود `DATABASE_URL` اجباری است.)*

۳. اعمال migrationها و اجرای سرویس‌ها:
```bash
npm run db:migrate
npm run dev:web
npm run dev:worker
```

---

## تست، ارزیابی میدانی و بررسی کیفیت

```bash
npm run build:core
npm test
npm run type-check
npm run lint
npm run build
```

برای آزمون میدانی روی سایت‌های واقعی و مقایسه با خروجی CSV ابزار مرجع (مثل Screaming Frog):
```bash
npm run eval:field -- --url https://example.com --max-pages 50 --screaming-frog ./internal_html.csv
```

---

## محدودیت‌های شناخته‌شده MVP
* **فقط تحلیل و پیشنهاد:** در MVP هیچ مسیر فعالی برای تغییر کد مشتری، ارسال PR به GitHub یا انتشار سایت وجود ندارد (`MVP_CAPABILITY_FLAGS.controlledCodeEdits === false`).
* **بدون رندر Headless JS:** خزنده فعلی فقط HTML اولیه سرور (SSR/SSG/HTML) را تحلیل می‌کند؛ صفحات کاملاً کلاینت‌ساید ممکن است در مرورگر خروجی متفاوتی داشته باشند.
* **فریمورک تحلیل کد:** در MVP فقط آداپتور **Next.js** (App Router و Pages Router) فعال است؛ فریمورک‌های دیگر از طریق `CodeAnalyzerAdapter` در فازهای بعدی اضافه می‌شوند.
* **دسترسی فقط‌خواندنی به Search Console:** در حال حاضر اتصال Search Console از اسکوپ فقط‌خواندنی `webmasters.readonly` استفاده می‌کند؛ در حالت Testing گوگل باید ایمیل تسترها در Google Cloud Console اضافه شده باشند.
* **مقایسه میدانی ۳ تا ۵ سایت واقعی:** ابزار مقایسه در پروژه آماده شده (`npm run eval:field`)، اما ارزیابی نهایی روی ۳ تا ۵ سایت واقعی شما همراه با خروجی ابزار مرجع نیازمند اجرا روی دامنه‌های منتخب شماست.

---

## مستندات تکمیلی
* [گراف دانش عصبی و تعاملی (`docs/knowledge-graph.html`)](./docs/knowledge-graph.html)
* [گراف دانش و نقشه ارتباطات پروژه (`KNOWLEDGE_GRAPH.md`)](./KNOWLEDGE_GRAPH.md)
* [راهنمای دسترسی سریع ایجنت‌ها (`AGENTS.md`)](./AGENTS.md)
* [نقشه سریع کدبیس](./docs/CODEBASE_MAP.md)
* [معماری و مدل داده](./docs/architecture.md)
* [سیاست امنیت و Secretها](./docs/security.md)
