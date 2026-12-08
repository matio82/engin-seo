# موتور هوشمند تحلیل و پایش سئو (SEO Engine)

پلتفرم تحلیل فنی و پایش مستمر سئو با تمرکز بر دقت شواهد، نگاشت خطاها به فایل/قالب کد منبع، جداسازی کامل مشتریان (Multi-Tenant) و سازگاری با وب‌سایت‌های فارسی.

> برای پیدا کردن سریع روابط ماژول‌ها، مسیرهای API، جداول دیتابیس و قوانین، ابتدا به [گراف دانش پروژه (`KNOWLEDGE_GRAPH.md`)](./KNOWLEDGE_GRAPH.md) و سپس [نقشه کدبیس (`CODEBASE_MAP.md`)](./docs/CODEBASE_MAP.md) مراجعه کنید.

---

## قابلیت‌های نسخه فعلی (Production-Ready MVP+)
1. **هسته و چندمشتری (Multi-Tenant):** ثبت‌نام، ورود، نشست سمت سرور (`scrypt` + کوکی `HttpOnly` + توکن `HMAC-SHA256`)، جداسازی کامل فضاهای کاری، کنترل نقش (`owner`/`admin`/`member`/`viewer`)، سهمیه منابع، سیاست نگهداری داده و حذف کامل فضای کاری.
2. **تأیید مالکیت دامنه:** پشتیبانی از `DNS TXT` (`_seo-engine-verify.<domain>`) و فایل HTTP (`/.well-known/seo-engine-verify.txt`) به‌عنوان پیش‌شرط اجباری خزش.
3. **خزنده HTTP مقاوم در برابر SSRF:** اعتبارسنجی آدرس و تثبیت IP در تمام redirectها، مسدودسازی IPهای خصوصی/لوکال/Cloud Metadata، پشتیبانی از `robots.txt` (RFC 9309)، `sitemap.xml` / `sitemapindex`، URLهای یونیکد فارسی و تشخیص شبه‌تکراری (SimHash) پس از حذف قالب مشترک (Header/Nav/Footer).
4. **موتور قوانین نسخه‌دار و تاریخچه:** ۶۷ قانون در ۸ لایه (۲۷ قانون خزش، ۸ قانون GSC، ۵ قانون PageSpeed/CWV، ۱۵ قانون AST نکست‌جی‌اس و ۱۲ قانون وردپرس/ووکامرس) با اولویت‌بندی `اثر × اطمینان ÷ زحمت`، عرض پیکسلی فارسی SERP، طبقه‌بندی نوع/نیت صفحه، تشخیص خودکار یافته `جدید` / `تکراری` / `رفع‌شده` و امکان تحلیل مجدد بدون خزش مجدد.
5. **داشبورد فارسی RTL و گردش‌کار پیگیری:** مدیریت وضعیت یافته‌ها (`انجام‌شده` / `نادیده‌گرفته‌شده` با ثبت اجباری دلیل)، جداسازی BiDi (`<bdi dir="ltr">`) و رمزگشایی امن مسیرهای فارسی، مرکز اعلان داخلی و مرورگر (`Notification API`) و زمان‌بند ساده (`دستی` / `روزانه` / `هفتگی`).
6. **تحلیل ایستا کد منبع ZIP / GitHub و اصلاح کنترل‌شده (Controlled Code Edits):** استخراج امن ZIP (مقابله با Zip Bomb، Path Traversal و Symlink)، پارس AST با TypeScript Compiler API بدون اجرای کد مشتری برای **Next.js** و **WordPress/WooCommerce**، تولید پیشنهاد اصلاح با تأیید اجباری انسان، ساخت Draft PR روی برنچ اختصاصی (`seo-engine/seo-fixes-*`) در GitHub (`MVP_CAPABILITY_FLAGS.controlledCodeEdits === true`) و پیشنهاد تغییر کنترل‌شده در CMS زنده وردپرس.
7. **دستیار هوشمند گاردشده (`@google/genai` Interactions API + Gemini 4):** تفسیر یافته‌ها، پیشنهاد `Title / Meta / H1`، تریاژ فنی و استراتژیست ارشد سئو (`seo_strategist`) با مدل پیش‌فرض `gemini-4-hydrogen` تحت گارد امنیتی ۷ لایه (فهرست سفید مدل/عملیات، قرنطینه داده نامطمئن، خروجی JSON اجباری، راستی‌آزمایی `ruleId`/`URL`/`filePath`، آگاهی از وضعیت `pending_property_selection` سرچ کنسول، کش PostgreSQL و سهمیه ماهانه).
8. **اتصال Google Search Console، PageSpeed / CWV و رصد رقبا:** دسترسی فقط‌خواندنی (`webmasters.readonly`) با جریان PKCE و لینک دعوت `/connect/[token]`، همگام‌سازی آمار کلیک/ایمپرشن/CTR و URL Inspection، پایش Core Web Vitals و واگرایی رندر JS از طریق PageSpeed Insights (`MVP_CAPABILITY_FLAGS.headlessRendering === true`) و تحلیل شکاف رقبا.
9. **دموی آنلاین بدون اکانت با DataForSEO (`/demo`):** تحلیل فوری و لحظه‌ای برای ارائه به مشتری بدون نیاز به ثبت‌نام یا اتصال Search Console، با ترکیب نمونه‌برداری فنی SSRF-safe موتور سئو و API زنده DataForSEO v3 (`on_page/instant_pages`، `domain_rank_overview/live` و `ranked_keywords/live`).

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

## محدودیت‌های شناخته‌شده و نقاط بررسی پیش از عرضه عمومی
* **اصلاح کد و CMS صرفاً با تأیید انسانی (`controlledCodeEdits === true`):** ایجاد Draft PR در GitHub و اعمال تغییر روی WordPress REST API بدون تأیید صریح کاربر (`status === "approved"`) مسدود است و هرگز مستقیماً روی برنچ `main` پوش انجام نمی‌شود.
* **رندر JS از طریق PageSpeed / CWV (`headlessRendering === true`):** خزنده اصلی HTML اولیه سرور (SSR/SSG/HTML) را با سرعت بالا تحلیل می‌کند و واگرایی محتوای رندر‌شده با جاوااسکریپت از طریق تلهمتری PageSpeed / Lighthouse (`CWV_RENDERED_SEO_DIVERGENCE`) و تشخیص پوسته SPA پایش می‌شود (خزنده داخلی Chromium/Playwright اجرا نمی‌کند).
* **فریمورک‌های تحلیل کد:** آداپتورهای **Next.js** (App Router و Pages Router) و **WordPress / WooCommerce** فعال هستند؛ فریمورک‌های دیگر از طریق `CodeAnalyzerAdapter` قابل توسعه‌اند.
* **دسترسی فقط‌خواندنی به Search Console:** در حال حاضر اتصال Search Console از اسکوپ فقط‌خواندنی `webmasters.readonly` استفاده می‌کند؛ در حالت Testing گوگل باید ایمیل تسترها در Google Cloud Console اضافه شده باشند و پس از OAuth مرحله انتخاب Property تکمیل شود.
* **ارزیابی میدانی و آزمون نفوذ پیش از لانچ عمومی:** ابزار مقایسه میدانی (`npm run eval:field`) در پروژه آماده است، اما بنچمارک مستند روی ۳ تا ۵ سایت واقعی در برابر Screaming Frog و بررسی امنیتی مستقل (Penetration Test) روی خزنده و مخزن توکن‌های OAuth/CMS پیش از عرضه گسترده توصیه می‌شود.

---

## مستندات تکمیلی
* [گراف دانش عصبی و تعاملی (`docs/knowledge-graph.html`)](./docs/knowledge-graph.html)
* [گراف دانش و نقشه ارتباطات پروژه (`KNOWLEDGE_GRAPH.md`)](./KNOWLEDGE_GRAPH.md)
* [راهنمای دسترسی سریع ایجنت‌ها (`AGENTS.md`)](./AGENTS.md)
* [نقشه سریع کدبیس](./docs/CODEBASE_MAP.md)
* [معماری و مدل داده](./docs/architecture.md)
* [سیاست امنیت و Secretها](./docs/security.md)
