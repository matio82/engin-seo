# معماری، ماژول‌ها و مدل داده

## اصول طراحی (توسعه کم‌هزینه در نسخه‌های آینده)
1. **Monolith ماژولار:** تمام هسته منطقی در `@seo-engine/core` متمرکز است و آداپتورهای بیرونی (`CodeAnalyzerAdapter`، `SearchConsoleProvider`، `AIProvider`، `NotificationChannel`) پشت قراردادهای مستقل قرار دارند.
2. **فقط تحلیل در MVP:** هیچ مسیر فعالی برای تغییر کد، ارسال PR یا انتشار وجود ندارد (`MVP_CAPABILITY_FLAGS.controlledCodeEdits === false`).
3. **قوانین و تحلیل کد پلاگین‌محور:** قوانین سئو در `RuleEngine` و فریمورک‌های تحلیل کد در `CodeAnalyzerRegistry` ثبت می‌شوند؛ افزودن قانون یا فریمورک جدید تغییری در دیتابیس، API یا UI نمی‌خواهد.
4. **دیتابیس به‌عنوان مرجع هم‌زمانی:** صف کارهای پس‌زمینه روی جدول `jobs` در PostgreSQL و با `FOR UPDATE SKIP LOCKED` پیاده‌سازی شده است.

## جداول پایگاه‌داده (۱۷ جدول PostgreSQL)
* `users`: اطلاعات کاربر و `password_hash` (`scrypt` + salt تصادفی).
* `workspaces`: فضای کاری هر مشتری به همراه سهمیه‌ها (`max_sites`، `max_pages_per_crawl`، `max_zip_size_mb`، `retention_days`، `max_concurrent_jobs`، `max_ai_calls_per_month`، `ai_monthly_token_cap`).
* `workspace_members`: عضویت کاربران و نقش‌ها (`owner`، `admin`، `member`، `viewer`).
* `sessions`: نشست‌های سمت سرور با `token_hash` (`HMAC-SHA256`) و `active_workspace_id`.
* `sites`: دامنه‌های ثبت‌شده، وضعیت مالکیت، توکن تأیید، بازه زمان‌بند (`manual`/`daily`/`weekly`) و `next_scheduled_run_at`.
* `audits`: سوابق اجراهای خزش/ZIP به همراه `summary_counts` و `crawl_metadata` (برای تحلیل مجدد بدون خزش مجدد).
* `crawled_pages`: سیگنال‌های کامل هر صفحه خزش‌شده (کد HTTP، redirectChain، indexability، title، description، canonical، hreflang، H1/H2، alt تصاویر، JSON-LD، لینک‌های داخلی/خارجی، تعداد کلمات و هش محتوا پس از نرمال‌سازی فارسی).
* `findings`: یافته‌های سئو همراه با `fingerprint`، شواهد، شناسه و نسخه قانون، `affected_urls`، `affected_files` (همراه با نشانگر `isSharedTemplate`)، نوع، اطمینان، شدت، وضعیت پیگیری و `detected_state` (`new`/`recurring`/`resolved`).
* `code_snapshots`: فراداده بسته‌های ZIP تحلیل‌شده (`archive_sha256`، تعداد فایل، حجم، فریمورک).
* `ai_analyses`: نتایج کش‌شده و لاگ توکن/هشدارهای دستیار هوشمند گاردشده (`task_type`، `input_hash`، `model_version`، `status`، `guard_warnings`).
* `jobs`: صف کارهای پس‌زمینه با Partial Unique Index روی `dedup_key` برای کارهای فعال (`pending` و `running`).
* `notifications`: اعلان‌های درون داشبورد و وضعیت خوانده‌شدن.
* `security_audit_logs`: ثبت رویدادهای امنیتی با پاک‌سازی خودکار اطلاعات حساس (`redactSensitiveData`).
* `gsc_connections`: اتصال OAuth 2.0 هر سایت به Google Search Console همراه با `encrypted_refresh_token` (`AES-256-GCM`).
* `site_onboarding_invites`: لینک‌های یک‌کلیکی دعوت صاحب دامنه (`/connect/[token]`) به‌صورت هش‌شده (`token_hash`).
* `gsc_search_metrics`: آمار صفحات و کوئری‌های همگام‌سازی‌شده از Search Analytics.
* `gsc_url_inspections`: وضعیت ایندکس و canonical گزارش‌شده توسط URL Inspection API.
