# نقشه سریع کدبیس (`CODEBASE_MAP.md`)

> هدف این فایل کاهش هزینه و زمان جستجو است: برای هر تغییر یا توسعه نسخه بعدی، دقیقاً به فایل و نماد مربوط مراجعه کنید.

---

## ۱. ریشه مخزن ([d:/SEO](file:///d:/SEO))
* [package.json](file:///d:/SEO/package.json) — اسکریپت‌های workspace (`build`, `build:core`, `test`, `type-check`, `lint`, `db:generate`, `db:migrate`, `eval:field`)
* [tsconfig.base.json](file:///d:/SEO/tsconfig.base.json) — تنظیمات مشترک TypeScript سخت‌گیرانه (`strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`)
* [docker-compose.yml](file:///d:/SEO/docker-compose.yml) — سرویس `postgres:17-alpine` برای محیط توسعه/تولید
* [.env.example](file:///d:/SEO/.env.example) — متغیرهای محیطی مجاز (بدون هیچ secret واقعی)
* [vitest.config.ts](file:///d:/SEO/vitest.config.ts) و [eslint.config.mjs](file:///d:/SEO/eslint.config.mjs)

---

## ۲. هسته مشترک (`packages/core/src/`, پکیج `@seo-engine/core`)
* **تنظیمات محیطی:** [config/env.ts](file:///d:/SEO/packages/core/src/config/env.ts) — `loadWorkspaceEnvOnce` (بارگذاری امن `.env` ریشه)
* **دامنه و قراردادهای قابل تعویض:**
  * [domain/types.ts](file:///d:/SEO/packages/core/src/domain/types.ts) — انواع پایه، `SEVERITY_DEFINITIONS`، `MVP_CAPABILITY_FLAGS`، `DEFAULT_WORKSPACE_QUOTAS`، `TenantScope`، `FindingDraft`
  * [domain/providers.ts](file:///d:/SEO/packages/core/src/domain/providers.ts) — اینترفیس‌های قابل تعویض `CodeAnalyzerAdapter`، `SearchConsoleProvider`، `AIProvider`، `NotificationChannel`
* **پایگاه‌داده و Migrationها (`packages/core/drizzle/`):**
  * [db/schema.ts](file:///d:/SEO/packages/core/src/db/schema.ts) — ۲۳ جدول PostgreSQL: `users`, `workspaces`, `workspace_members`, `sessions`, `sites`, `audits`, `findings`, `crawled_pages`, `code_snapshots`, `code_fix_proposals`, `ai_analyses`, `gsc_connections`, `site_onboarding_invites`, `gsc_search_metrics`, `gsc_url_inspections`, `github_connections`, `page_speed_metrics`, `wp_cms_connections`, `wp_cms_change_proposals`, `competitor_benchmarks`, `jobs`, `notifications`, `security_audit_logs`
  * [db/client.ts](file:///d:/SEO/packages/core/src/db/client.ts) — اتصال `node-postgres` (`DATABASE_URL` اجباری در `production`) و `PGlite` (فقط در `test` یا توسعه با `PGLITE_DATA_DIR`)
  * [db/migrate.ts](file:///d:/SEO/packages/core/src/db/migrate.ts) — اجرای migrationها (`0000` تا `0010`)
* **احراز هویت و چندمشتری:**
  * [auth/password.ts](file:///d:/SEO/packages/core/src/auth/password.ts) — `hashPassword`, `verifyPassword`, `performDummyPasswordCheck` (`scrypt` + `timingSafeEqual`)
  * [auth/session.ts](file:///d:/SEO/packages/core/src/auth/session.ts) — `generateSessionToken`, `hashSessionToken` (`HMAC-SHA256`)
  * [auth/service.ts](file:///d:/SEO/packages/core/src/auth/service.ts) — `AuthService` (`register`, `login`, `authenticate`, `switchWorkspace`, `logout`)
  * [tenants/repository.ts](file:///d:/SEO/packages/core/src/tenants/repository.ts) — `TenantRepository` (تمام عملیات سایت، بررسی، یافته، اعلان، سهمیه، `purgeExpiredAuditData`, `deleteWorkspace`)
* **صف Job و زمان‌بند:**
  * [jobs/queue.ts](file:///d:/SEO/packages/core/src/jobs/queue.ts) — `JobQueueService` (`FOR UPDATE SKIP LOCKED`, `dedupKey`, retry, lease recovery)
  * [jobs/scheduler.ts](file:///d:/SEO/packages/core/src/jobs/scheduler.ts) — `SchedulerService`, `computeNextScheduledRunAt`
* **امنیت و نرمال‌سازی فارسی:**
  * [security/redaction.ts](file:///d:/SEO/packages/core/src/security/redaction.ts) — `redactSensitiveData`, `assertValidSessionSecret`
  * [security/ssrf-policy.ts](file:///d:/SEO/packages/core/src/security/ssrf-policy.ts) — `isBlockedIpAddress`, `assertPublicHttpUrl`
  * [security/safe-fetch.ts](file:///d:/SEO/packages/core/src/security/safe-fetch.ts) — `safeFetch` (تثبیت IP در هر hop ریدایرکت، محافظت از DNS rebinding و سقف بایت)
  * [security/safe-zip.ts](file:///d:/SEO/packages/core/src/security/safe-zip.ts) — `safeExtractZipBuffer` (کنترل Zip Bomb، Path Traversal و Symlink)
  * [security/rate-limit.ts](file:///d:/SEO/packages/core/src/security/rate-limit.ts) — `InMemoryRateLimiter`
  * [security/audit-log.ts](file:///d:/SEO/packages/core/src/security/audit-log.ts) — `SecurityAuditLogger`
  * [security/token-crypto.ts](file:///d:/SEO/packages/core/src/security/token-crypto.ts) — رمزگذاری `AES-256-GCM` برای توکن‌های OAuth (`encryptOAuthToken`, `decryptOAuthToken`) و هش لینک دعوت (`hashOpaqueInviteToken`)
  * [security/oauth-state.ts](file:///d:/SEO/packages/core/src/security/oauth-state.ts) — امضا/راستی‌آزمایی `HMAC-SHA256` برای پارامتر `state` در OAuth و تشخیص دامنه (`resolveAppBaseUrl`)
  * [persian/normalize.ts](file:///d:/SEO/packages/core/src/persian/normalize.ts) — `normalizePersianText`, `normalizeUrlForComparison`
* **تأیید دامنه، خزنده و قوانین سئو:**
  * [sites/verification.ts](file:///d:/SEO/packages/core/src/sites/verification.ts) — `DomainVerificationService` (DNS TXT و `/.well-known/seo-engine-verify.txt`)
  * [crawler/robots.ts](file:///d:/SEO/packages/core/src/crawler/robots.ts) — `parseRobotsTxt` (RFC 9309)
  * [crawler/sitemap.ts](file:///d:/SEO/packages/core/src/crawler/sitemap.ts) — `parseSitemapXml` (`urlset` و `sitemapindex`)
  * [crawler/html-extractor.ts](file:///d:/SEO/packages/core/src/crawler/html-extractor.ts) — `extractHtmlSignals` (همراه با اعتبارسنجی عمیق JSON-LD و `structuredDataIssues`)، `computePageIndexability`
  * [crawler/crawl-service.ts](file:///d:/SEO/packages/core/src/crawler/crawl-service.ts) — `SeoCrawlerService`، `recomputeShortestClickDepths` (محاسبه کوتاه‌ترین فاصله کلیک BFS روی گراف داخلی)
  * [rules/types.ts](file:///d:/SEO/packages/core/src/rules/types.ts) — قرارداد `SeoRule`, `buildFindingFingerprint`
  * [rules/technical-rules.ts](file:///d:/SEO/packages/core/src/rules/technical-rules.ts) — ۴ قانون فنی (`5xx`, `4xx`, redirect loop/chain, internal redirects)
  * [rules/indexation-rules.ts](file:///d:/SEO/packages/core/src/rules/indexation-rules.ts) — ۵ قانون ایندکس و canonical
  * [rules/content-and-onpage-rules.ts](file:///d:/SEO/packages/core/src/rules/content-and-onpage-rules.ts) — ۸ قانون متا، H1، محتوای فارسی، `alt`, JSON-LD/hreflang، صفحات یتیم
  * [rules/architecture-and-schema-rules.ts](file:///d:/SEO/packages/core/src/rules/architecture-and-schema-rules.ts) — ۶ قانون معماری کلیک/لینک داخلی، اتلاف پارامتری بودجه خزش و اعتبارسنجی عمیق Schema.org (`ARCH_*` و `SCHEMA_*`)
  * [rules/engine.ts](file:///d:/SEO/packages/core/src/rules/engine.ts) — `RuleEngine` (`BUILTIN_SEO_RULES`, `withExtraRules`, `sortFindingsByPriority`)
  * [rules/gsc-rules.ts](file:///d:/SEO/packages/core/src/rules/gsc-rules.ts) — ۵ قانون همبستگی Search Console (`GSC_*`: CTR پایین، Striking Distance، عدم ایندکس، Canonical متناقض، Cannibalization)
  * [rules/cwv-rules.ts](file:///d:/SEO/packages/core/src/rules/cwv-rules.ts) — ۵ قانون Core Web Vitals و رندر JS (`CWV_POOR_LCP`, `CWV_HIGH_CLS`, `CWV_SLOW_INP_OR_TBT`, `CWV_SLOW_TTFB`, `CWV_RENDERED_SEO_DIVERGENCE`)
  * [rules/health-and-report.ts](file:///d:/SEO/packages/core/src/rules/health-and-report.ts) — `computeAuditHealthScore` (امتیاز ۰-۱۰۰ و روند تغییر)، `prioritizeFindingsWithTrafficCorrelation` (همبستگی کد/خزش/CWV/ترافیک GSC)، `formatSiteReportMarkdown` و `formatSiteReportCsv`
  * [rules/audit-diff.ts](file:///d:/SEO/packages/core/src/rules/audit-diff.ts) — `AuditAnalysisService`, `buildDiffedFindingRows` (`new` / `recurring` / `resolved` + حفظ `ignored`/`done`)
* **اتصال یک‌کلیکی Google Search Console و لینک دعوت مشتری:**
  * [gsc/provider.ts](file:///d:/SEO/packages/core/src/gsc/provider.ts) — `GoogleSearchConsoleProvider` (پیاده‌سازی واقعی `SearchConsoleProvider` با Search Analytics و URL Inspection) و `matchGscPropertyForDomain`
  * [gsc/oauth-service.ts](file:///d:/SEO/packages/core/src/gsc/oauth-service.ts) — `GscOAuthService` (احراز هویت OAuth 2.0 + PKCE `S256`، اسکوپ فقط‌خواندنی `webmasters.readonly`، ذخیره رمزگذاری‌شده توکن)
  * [gsc/onboarding-service.ts](file:///d:/SEO/packages/core/src/gsc/onboarding-service.ts) — `SiteOnboardingService` (ساخت و تایید لینک ارسال برای صاحب سایت `/connect/[token]`)
  * [gsc/sync-service.ts](file:///d:/SEO/packages/core/src/gsc/sync-service.ts) — `GscSyncService` (تمدید خودکار توکن، همگام‌سازی آمار/ایندکس و اجرای قوانین `GSC_*`)
* **اتصال یک‌کلیکی GitHub (تحلیل کد + Draft PR با تأیید انسانی):**
  * [github/github-service.ts](file:///d:/SEO/packages/core/src/github/github-service.ts) — `GitHubAppService` (OAuth + Install یک‌کلیکی GitHub App، تمدید توکن، لیست/انتخاب مخزن مجاز، دانلود امن zipball، تشخیص خودکار فریمورک Next.js/WordPress روی `AnalyzeZipService` و ساخت اختیاری Draft PR کنترل‌شده با `createDraftPullRequestForFixes`)
* **اتصال زنده WordPress REST API و تحلیل رقبا:**
  * [cms/wordpress-cms-service.ts](file:///d:/SEO/packages/core/src/cms/wordpress-cms-service.ts) — `WordPressCmsService` (احراز هویت با Application Password رمزگذاری‌شده AES-256-GCM، کنترل SSRF، اسکن برگه‌ها/نوشته‌ها/محصولات و اعمال تغییرات متا با تأیید دستی)
  * [competitors/competitor-service.ts](file:///d:/SEO/packages/core/src/competitors/competitor-service.ts) — `CompetitorBenchmarkService` (دریافت SSRF-ایمن صفحه رقیب و محاسبه شکاف محتوا، هدینگ و Schema.org در مقایسه با سایت تاییدشده)
* **سنجش سرعت واقعی و رندر JS (`PageSpeed Insights / CrUX`):**
  * [pagespeed/pagespeed-service.ts](file:///d:/SEO/packages/core/src/pagespeed/pagespeed-service.ts) — `PageSpeedService`, `parsePageSpeedInsightsPayload` (دریافت LCP/CLS/INP/TBT/TTFB موبایل و دسکتاپ، داده‌های CrUX و بررسی ایندکس‌پذیری رندر JS در Lighthouse)
* **تحلیل کد، پیشنهاد اصلاح AST و ارزیابی میدانی:**
  * [code-analysis/registry.ts](file:///d:/SEO/packages/core/src/code-analysis/registry.ts) — `CodeAnalyzerRegistry` (ثبت آداپتورهای Next.js و WordPress/WooCommerce و محل افزودن فریمورک‌های جدید)
  * [code-analysis/nextjs-adapter.ts](file:///d:/SEO/packages/core/src/code-analysis/nextjs-adapter.ts) — `NextJsCodeAnalyzerAdapter` و `resolveNextJsProjectRoot` (AST خالص بدون اجرای کد)
  * [code-analysis/wordpress-adapter.ts](file:///d:/SEO/packages/core/src/code-analysis/wordpress-adapter.ts) — `WordPressCodeAnalyzerAdapter` و `resolveWordPressProjectRoot` (تحلیل ایستا قالب‌ها/افزونه‌های وردپرس و ووکامرس با ۱۲ قانون سئو)
  * [code-analysis/fix-generator.ts](file:///d:/SEO/packages/core/src/code-analysis/fix-generator.ts) — `generateNextJsFixProposals`, `generateWordPressFixProposals`, `matchPersistedFindingsToProposals`, `buildUnifiedDiff`, `isSafeRelativeRepoPath` (تولید اصلاح‌های بررسی‌شده از نظر نحو و Unified Diff)
  * [code-analysis/fix-service.ts](file:///d:/SEO/packages/core/src/code-analysis/fix-service.ts) — `CodeFixService` (لیست و ثبت تأیید/رد انسانی پیش از اعمال یا Draft PR)
  * [code-analysis/analyze-zip-service.ts](file:///d:/SEO/packages/core/src/code-analysis/analyze-zip-service.ts) — `AnalyzeZipService`
  * [audit-cli/field-eval.ts](file:///d:/SEO/packages/core/src/audit-cli/field-eval.ts) — `runFieldEvaluation`, `compareWithReferenceCsv` (`npm run eval:field`)
* **دستیار هوشمند گاردشده (Gemini 4 Interactions API + 7-Layer AI Guard + استراتژیست سئو):**
  * [ai/schemas.ts](file:///d:/SEO/packages/core/src/ai/schemas.ts) — `AI_TASK_TYPES` (`interpret_audit`, `suggest_meta`, `triage_review`, `seo_strategist`), `ALLOWED_GEMINI_MODELS`, `validateGeminiModelName`, `buildGeminiJsonSchema`, `AiGuardError`
  * [ai/guard.ts](file:///d:/SEO/packages/core/src/ai/guard.ts) — `buildSanitizedAiInput` (شامل همبستگی کد/خزش/`gscSignals`)، قرنطینه `<untrusted_site_data>`، `computeAiInputHash`، `parseAndFactCheckAiOutput`
  * [ai/gemini-provider.ts](file:///d:/SEO/packages/core/src/ai/gemini-provider.ts) — `GeminiAIProvider` (کلاینت `@google/genai` با `interactions.create` بدون `store` و بدون ابزار)
  * [ai/service.ts](file:///d:/SEO/packages/core/src/ai/service.ts) — `GuardedAiService` (کش PostgreSQL، سهمیه ماهانه، ایزوله‌سازی Tenant و لاگ رویدادها)

---

## ۳. وب‌اپ و API (`apps/web/src/`)
* **زیرساخت:** [next.config.ts](file:///d:/SEO/apps/web/next.config.ts)، [lib/runtime.ts](file:///d:/SEO/apps/web/src/lib/runtime.ts)، [lib/http.ts](file:///d:/SEO/apps/web/src/lib/http.ts)، [i18n/fa.ts](file:///d:/SEO/apps/web/src/i18n/fa.ts)
* **صفحات:** [page.tsx](file:///d:/SEO/apps/web/src/app/page.tsx)، [login/page.tsx](file:///d:/SEO/apps/web/src/app/login/page.tsx)، [register/page.tsx](file:///d:/SEO/apps/web/src/app/register/page.tsx)، [dashboard/page.tsx](file:///d:/SEO/apps/web/src/app/dashboard/page.tsx)، [dashboard/sites/[siteId]/page.tsx](file:///d:/SEO/apps/web/src/app/dashboard/sites/[siteId]/page.tsx)، [connect/[token]/page.tsx](file:///d:/SEO/apps/web/src/app/connect/[token]/page.tsx)
* **کامپوننت‌ها:** [AuthForm.tsx](file:///d:/SEO/apps/web/src/components/AuthForm.tsx)، [DashboardClient.tsx](file:///d:/SEO/apps/web/src/components/DashboardClient.tsx)، [SiteDetailClient.tsx](file:///d:/SEO/apps/web/src/components/SiteDetailClient.tsx)، [SiteHealthScorePanel.tsx](file:///d:/SEO/apps/web/src/components/SiteHealthScorePanel.tsx)، [PageSpeedPanel.tsx](file:///d:/SEO/apps/web/src/components/PageSpeedPanel.tsx)، [CodeFixProposalsPanel.tsx](file:///d:/SEO/apps/web/src/components/CodeFixProposalsPanel.tsx)، [WordPressCmsPanel.tsx](file:///d:/SEO/apps/web/src/components/WordPressCmsPanel.tsx)، [CompetitorBenchmarkPanel.tsx](file:///d:/SEO/apps/web/src/components/CompetitorBenchmarkPanel.tsx)، [GscConnectionPanel.tsx](file:///d:/SEO/apps/web/src/components/GscConnectionPanel.tsx)، [GitHubConnectionPanel.tsx](file:///d:/SEO/apps/web/src/components/GitHubConnectionPanel.tsx)، [ConnectInviteClient.tsx](file:///d:/SEO/apps/web/src/components/ConnectInviteClient.tsx)، [AiInsightsPanel.tsx](file:///d:/SEO/apps/web/src/components/AiInsightsPanel.tsx)، [AuditFindingsList.tsx](file:///d:/SEO/apps/web/src/components/AuditFindingsList.tsx)، [NotificationCenter.tsx](file:///d:/SEO/apps/web/src/components/NotificationCenter.tsx)
* **مسیرهای API (`/api/...`):**
  * سلامت و نشست: `health`, `me`, `auth/register`, `auth/login`, `auth/logout`
  * فضاهای کاری: `workspaces/switch`, `workspaces/current`
  * سایت‌ها و خزش: `sites`, `sites/[siteId]`, `sites/[siteId]/verify`, `sites/[siteId]/schedule`, `sites/[siteId]/audits`, `sites/[siteId]/code-snapshots`, `sites/[siteId]/code-fixes`, `sites/[siteId]/code-fixes/[fixId]`, `sites/[siteId]/code-fixes/draft-pr`, `sites/[siteId]/wp-cms`, `sites/[siteId]/wp-cms/sync`, `sites/[siteId]/wp-cms/proposals/[proposalId]`, `sites/[siteId]/competitors`, `sites/[siteId]/competitors/[benchmarkId]`, `sites/[siteId]/report`, `sites/[siteId]/pagespeed`
  * سرچ کنسول و لینک دعوت صاحب سایت: `sites/[siteId]/gsc`, `sites/[siteId]/gsc/sync`, `sites/[siteId]/invites`, `integrations/gsc/callback`, `connect/[token]`
  * اتصال یک‌کلیکی گیت‌هاب: `sites/[siteId]/github`, `sites/[siteId]/github/analyze`, `integrations/github/callback`
  * بررسی‌ها، هوش مصنوعی، یافته‌ها و اعلان‌ها: `audits/[auditId]`, `audits/[auditId]/reanalyze`, `audits/[auditId]/ai`, `findings/[findingId]/status`, `notifications`, `notifications/read-all`, `notifications/[notificationId]/read`

---

## ۴. پردازشگر پس‌زمینه (`apps/worker/src/`)
* [apps/worker/src/index.ts](file:///d:/SEO/apps/worker/src/index.ts) — `runWorker`, `createDefaultJobHandlers` (`crawl_site`, `analyze_zip`, `sync_gsc` + `SchedulerService`)

---

## ۵. نقشه افزودن قابلیت در نسخه‌های بعدی (بدون بازنویسی هسته)
1. **افزودن فریمورک جدید برای تحلیل ZIP (مثل Laravel یا Nuxt):** یک کلاس پیاده‌سازی `CodeAnalyzerAdapter` (مانند `WordPressCodeAnalyzerAdapter`) بسازید و به `createDefaultCodeAnalyzerRegistry()` در [analyze-zip-service.ts](file:///d:/SEO/packages/core/src/code-analysis/analyze-zip-service.ts) اضافه کنید.
2. **افزودن قانون سئوی جدید:** یک `SeoRule` جدید بسازید و در `BUILTIN_SEO_RULES` در [engine.ts](file:///d:/SEO/packages/core/src/rules/engine.ts) ثبت کنید.
3. **گسترش ارائه‌دهنده Search Console یا مدل AI جدید:** پیاده‌سازی اینترفیس `SearchConsoleProvider` کنار [gsc/provider.ts](file:///d:/SEO/packages/core/src/gsc/provider.ts) یا افزودن مدل/آداپتور جدید کنار `GeminiAIProvider` در [ai/gemini-provider.ts](file:///d:/SEO/packages/core/src/ai/gemini-provider.ts).
4. **زبان جدید در UI:** افزودن دیکشنری مشابه [fa.ts](file:///d:/SEO/apps/web/src/i18n/fa.ts).
