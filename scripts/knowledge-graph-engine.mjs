#!/usr/bin/env node
/**
 * SEO Engine — Real Code-Driven Knowledge Graph Engine
 * Layers:
 *   1. Source Code & Docs Scanner (TypeScript Compiler API + Drizzle + Drizzle SQL + Tests)
 *   2. Knowledge Graph Extractor & Validator (AST imports, exported symbols, status detection)
 *   3. Project Intelligence Layer (Snapshot History & Architecture Diff)
 *   4. Interactive HTML Embedded Data Sync
 */

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import ts from "typescript";

const ROOT = process.cwd();
const DOCS_DIR = path.join(ROOT, "docs");
const DATA_PATH = path.join(DOCS_DIR, "knowledge-graph-data.json");
const HISTORY_PATH = path.join(DOCS_DIR, "knowledge-graph-history.json");
const HTML_PATH = path.join(DOCS_DIR, "knowledge-graph.html");

const CHECK_ONLY = process.argv.includes("--check");
const WATCH_MODE = process.argv.includes("--watch");

function toPosix(p) {
  return p.split(path.sep).join("/");
}

function relPath(absPath) {
  return toPosix(path.relative(ROOT, absPath));
}

function fileExists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

function walkFiles(dirRel, predicate) {
  const start = path.join(ROOT, dirRel);
  if (!fs.existsSync(start)) return [];
  const results = [];
  const stack = [start];
  while (stack.length) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".next" || entry.name === "dist") continue;
        stack.push(full);
      } else if (!predicate || predicate(full)) {
        results.push(full);
      }
    }
  }
  return results.sort();
}

function getGitSha() {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
  } catch {
    return "local";
  }
}

/**
 * Parse a TS/TSX file using TypeScript Compiler API to extract:
 * - exported symbols
 * - import specifiers + imported named bindings
 * - @graph-status tag if present
 */
function inspectTsFile(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) {
    return { exists: false, exports: [], imports: [], explicitStatus: null, lineCount: 0 };
  }
  const sourceText = fs.readFileSync(abs, "utf8");
  const lineCount = sourceText.split(/\r?\n/).length;
  const statusMatch = sourceText.match(/@graph-status\s+(implemented|in_progress|planned|deprecated|unverified)/i);
  const explicitStatus = statusMatch ? statusMatch[1].toLowerCase() : null;

  const sf = ts.createSourceFile(
    abs,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  const exportsSet = new Set();
  const imports = [];

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const spec = stmt.moduleSpecifier.text;
      const named = [];
      if (stmt.importClause?.namedBindings && ts.isNamedImports(stmt.importClause.namedBindings)) {
        for (const el of stmt.importClause.namedBindings.elements) {
          named.push(el.name.text);
        }
      }
      if (stmt.importClause?.name) named.push(stmt.importClause.name.text);
      imports.push({ specifier: spec, named });
    }

    const modifiers = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
    const isExported = Boolean(modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
    if (!isExported) continue;

    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      exportsSet.add(stmt.name.text);
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      exportsSet.add(stmt.name.text);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          exportsSet.add(decl.name.text);
        }
      }
    } else if (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) {
      exportsSet.add(stmt.name.text);
    }
  }

  return {
    exists: true,
    exports: Array.from(exportsSet),
    imports,
    explicitStatus,
    lineCount,
  };
}

/**
 * Extract real pgTable("table_name", ...) definitions from packages/core/src/db/schema.ts
 */
function extractDbTablesFromSchema() {
  const schemaRel = "packages/core/src/db/schema.ts";
  const abs = path.join(ROOT, schemaRel);
  if (!fs.existsSync(abs)) return [];
  const text = fs.readFileSync(abs, "utf8");
  const tables = [];
  const re = /export\s+const\s+(\w+)\s*=\s*pgTable\(\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    tables.push({ symbol: m[1], name: m[2] });
  }
  return tables;
}

/**
 * Extract real SQL migration filenames from packages/core/drizzle/*.sql
 */
function extractMigrations() {
  const files = walkFiles("packages/core/drizzle", (f) => f.endsWith(".sql"));
  return files.map((f) => path.basename(f));
}

/**
 * Extract real rule IDs from packages/core/src/rules/*.ts and code-analysis/*.ts
 */
function extractRulesFromCode() {
  const ruleFiles = [
    ...walkFiles("packages/core/src/rules", (f) => f.endsWith(".ts") && !f.endsWith(".test.ts")),
    ...walkFiles("packages/core/src/code-analysis", (f) => f.endsWith(".ts") && !f.endsWith(".test.ts")),
  ];
  const rulePrefixMap = [
    { prefix: "TECH_", cat: "Technical", nodeId: "rule-tech" },
    { prefix: "INDEX_", cat: "Indexation", nodeId: "rule-tech" },
    { prefix: "CANONICAL_", cat: "Indexation", nodeId: "rule-tech" },
    { prefix: "META_", cat: "On-Page", nodeId: "rule-onpage" },
    { prefix: "HEADING_", cat: "On-Page", nodeId: "rule-onpage" },
    { prefix: "CONTENT_", cat: "On-Page", nodeId: "rule-onpage" },
    { prefix: "MEDIA_", cat: "On-Page", nodeId: "rule-onpage" },
    { prefix: "STRUCTURED_DATA_", cat: "On-Page", nodeId: "rule-onpage" },
    { prefix: "ORPHAN_", cat: "On-Page", nodeId: "rule-onpage" },
    { prefix: "ARCH_", cat: "Architecture", nodeId: "rule-arch" },
    { prefix: "SCHEMA_", cat: "Schema", nodeId: "rule-arch" },
    { prefix: "GSC_", cat: "GSC", nodeId: "rule-gsc" },
    { prefix: "CWV_", cat: "CWV", nodeId: "rule-cwv" },
    { prefix: "NEXTJS_", cat: "Next.js AST", nodeId: "rule-ast" },
    { prefix: "WP_", cat: "WordPress", nodeId: "rule-wp" },
    { prefix: "WOO_", cat: "WooCommerce", nodeId: "rule-wp" },
  ];

  const found = new Map();
  const idRegex = /["'`]((?:TECH|INDEX|CANONICAL|META|HEADING|CONTENT|MEDIA|STRUCTURED_DATA|ORPHAN|ARCH|SCHEMA|GSC|CWV|NEXTJS|WP|WOO)_[A-Z0-9_]+)["'`]/g;

  for (const abs of ruleFiles) {
    const rel = relPath(abs);
    if (rel.includes("fix-generator")) continue; // fix-generator references ruleIds as targets, not definitions
    const text = fs.readFileSync(abs, "utf8");
    let m;
    while ((m = idRegex.exec(text)) !== null) {
      const id = m[1];
      if (!found.has(id)) {
        const meta = rulePrefixMap.find((p) => id.startsWith(p.prefix)) || { cat: "SEO", nodeId: "rule-engine" };
        found.set(id, { id, cat: meta.cat, nodeId: meta.nodeId, sourceFile: rel });
      }
    }
  }
  return Array.from(found.values());
}

// Base architectural node registry mapped to real source files
const BASE_NODES = [
  // UI
  { id: "ui-auth", label: "AuthForm / Login / Register", cluster: "ui", path: "apps/web/src/components/AuthForm.tsx", summary: "فرم ورود و ثبت‌نام چندمشتری همراه با کنترل نشست سرور.", note: "از /api/auth/login و /api/auth/register استفاده می‌کند." },
  { id: "ui-dash", label: "DashboardClient", cluster: "ui", path: "apps/web/src/components/DashboardClient.tsx", summary: "داشبورد اصلی فضای کاری: ثبت سایت، تغییر workspace، حذف فضای کاری و اعلان‌ها.", note: "در apps/web/src/app/dashboard/page.tsx رندر می‌شود." },
  { id: "ui-site", label: "SiteDetailClient", cluster: "ui", path: "apps/web/src/components/SiteDetailClient.tsx", summary: "کنترل سایت: تایید دامنه، شروع خزش + رفرش خودکار ۳ثانیه‌ای، زمان‌بند و آپلود ZIP.", note: "خطای 413 حجم بالای ZIP را مدیریت می‌کند." },
  { id: "ui-gsc", label: "GscConnectionPanel", cluster: "ui", path: "apps/web/src/components/GscConnectionPanel.tsx", summary: "اتصال یک‌کلیکی گوگل، انتخاب Property، همگام‌سازی سرچ کنسول و لینک دعوت ۷۲ ساعته.", note: "نمایش کوئری‌های برتر، Quick Win، صفحات برتر و وضعیت ایندکس." },
  { id: "ui-gh", label: "GitHubConnectionPanel", cluster: "ui", path: "apps/web/src/components/GitHubConnectionPanel.tsx", summary: "اتصال OAuth یا اتصال مستقیم مخزن گیت‌هاب (عمومی/PAT) و اجرای تحلیل AST روی سرور.", note: "هم از OAuth و هم از مخزن مستقیم بدون نیاز به Client Secret پشتیبانی می‌کند." },
  { id: "ui-fix", label: "CodeFixProposalsPanel", cluster: "ui", path: "apps/web/src/components/CodeFixProposalsPanel.tsx", summary: "نمایش Unified Diff رنگی، کپی کد/Diff، تأیید یا رد دستی اصلاح و ساخت اختیاری Draft PR در GitHub.", note: "بدون تأیید دستی انسان هیچ تغییری ارسال نمی‌شود." },
  { id: "ui-wp", label: "WordPressCmsPanel", cluster: "ui", path: "apps/web/src/components/WordPressCmsPanel.tsx", summary: "اتصال زنده WordPress REST API (حالت اسکن عمومی بدون رمز یا Application Password) و اعمال تغییرات با تأیید دستی.", note: "Application Password هرگز در UI برگردانده نمی‌شود." },
  { id: "ui-comp", label: "CompetitorBenchmarkPanel", cluster: "ui", path: "apps/web/src/components/CompetitorBenchmarkPanel.tsx", summary: "مقایسه زنده صفحات رقیب با سایت خودی: شکاف محتوا، هدینگ، TTFB و اسکیمای Schema.org.", note: "فقط برای سایت‌های تاییدشده و با محافظ SSRF." },
  { id: "ui-cwv", label: "PageSpeedPanel", cluster: "ui", path: "apps/web/src/components/PageSpeedPanel.tsx", summary: "نمایش Core Web Vitals موبایل/دسکتاپ (LCP, CLS, INP/TBT, TTFB)، داده CrUX و پیشنهادهای سرعت Lighthouse.", note: "اتصال مستقیم به /api/sites/[siteId]/pagespeed." },
  { id: "ui-invite", label: "ConnectInviteClient (/connect)", cluster: "ui", path: "apps/web/src/components/ConnectInviteClient.tsx", summary: "صفحه عمومی و بدون لاگین برای صاحب سایت جهت دادن دسترسی فقط‌خواندنی GSC.", note: "از طریق توکن HMAC لینک /connect/[token] کار می‌کند." },
  { id: "ui-ai", label: "AiInsightsPanel", cluster: "ui", path: "apps/web/src/components/AiInsightsPanel.tsx", summary: "اجرای دستیار هوشمند و استراتژیست ارشد سئو (کد + خزش + GSC) همراه با نمایش سهمیه.", note: "۴ مد وظیفه شامل seo_strategist." },
  { id: "ui-health", label: "SiteHealthScorePanel", cluster: "ui", path: "apps/web/src/components/SiteHealthScorePanel.tsx", summary: "نمایش امتیاز سلامت ۰-۱۰۰ سئو، روند پیشرفت، نوار ۵ لایه و دکمه‌های دانلود Markdown/CSV/PDF.", note: "با window.print و کلاس no-print گزارش قابل چاپ می‌سازد." },
  { id: "ui-findings", label: "AuditFindingsList", cluster: "ui", path: "apps/web/src/components/AuditFindingsList.tsx", summary: "لیست یافته‌های فنی، کد و GSC با اولویت‌بندی هوشمند ترافیک، فیلتر تطبیق چندلایه و تغییر وضعیت.", note: "نمایش شواهد دقیق URL، خط فایل کد و ریسک کلیک/ایمپرشن GSC." },
  { id: "ui-notif", label: "NotificationCenter", cluster: "ui", path: "apps/web/src/components/NotificationCenter.tsx", summary: "مرکز اعلان‌های درون‌برنامه‌ای و مرورگر برای اتمام خزش و خطاهای بحرانی.", note: "متصل به /api/notifications." },

  // API
  { id: "api-http", label: "http.ts & runtime.ts", cluster: "api", path: "apps/web/src/lib/http.ts", summary: "لایه مرکزی Session Cookie، بررسی CSRF Origin (شامل VERCEL_PROJECT_PRODUCTION_URL) و DI سرویس‌ها.", note: "runtime.ts در اولین boot تابع runMigrations(conn) را صدا می‌زند." },
  { id: "api-auth", label: "/api/auth/* & /api/me", cluster: "api", path: "apps/web/src/app/api/auth/register/route.ts", summary: "ثبت‌نام، ورود، خروج و دریافت اطلاعات کاربر و فضای کاری جاری.", note: "کوکی HttpOnly + SameSite=Lax صادر می‌کند." },
  { id: "api-sites", label: "/api/sites/* & verify & report & cwv", cluster: "api", path: "apps/web/src/app/api/sites/[siteId]/report/route.ts", summary: "ثبت و حذف سایت، تایید دامنه، زمان‌بندی، خروجی گزارش Markdown/CSV/JSON و سنجش PageSpeed/CWV.", note: "maxDuration=300 روی /pagespeed و CSV دارای محافظ CSV Injection." },
  { id: "api-audits", label: "/api/sites/[id]/audits (after)", cluster: "api", path: "apps/web/src/app/api/sites/[siteId]/audits/route.ts", summary: "صف خزش سایت + اجرای درون‌برنامه‌ای after() در Vercel Fluid Compute (maxDuration=300).", note: "در محیط VERCEL=1 با claimById خزش را تا سقف 220s اجرا می‌کند." },
  { id: "api-zip", label: "/api/sites/[id]/code-snapshots", cluster: "api", path: "apps/web/src/app/api/sites/[siteId]/code-snapshots/route.ts", summary: "دریافت فایل ZIP سورس و اجرای تحلیل AST ایستا در حافظه/tmp.", note: "سقف بدنه در Vercel برابر 4.5MB و در workspace برابر 50MB است." },
  { id: "api-fix", label: "/api/sites/[id]/code-fixes*", cluster: "api", path: "apps/web/src/app/api/sites/[siteId]/code-fixes/draft-pr/route.ts", summary: "لیست پیشنهادهای اصلاح کد، ثبت تأیید/رد انسانی (PATCH) و ایجاد Draft PR در شاخه مجزا (POST /draft-pr).", note: "maxDuration=60 روی /draft-pr و بررسی CSRF Origin." },
  { id: "api-wp", label: "/api/sites/[id]/wp-cms*", cluster: "api", path: "apps/web/src/app/api/sites/[siteId]/wp-cms/route.ts", summary: "اتصال/قطع WordPress REST (عمومی یا با رمز)، اسکن زنده (/sync) و اعمال تک‌تک تغییرات CMS.", note: "چک هم‌زمانی مقدار قبلی (409) قبل از ارسال به وردپرس." },
  { id: "api-comp", label: "/api/sites/[id]/competitors*", cluster: "api", path: "apps/web/src/app/api/sites/[siteId]/competitors/route.ts", summary: "ثبت، مقایسه و حذف گزارش‌های مقایسه رقیب در مقایسه با آخرین خزش سایت.", note: "maxDuration=60 و مسدودسازی دامنه خودی یا آی‌پی داخلی." },
  { id: "api-gsc", label: "/api/sites/[id]/gsc* & callback", cluster: "api", path: "apps/web/src/app/api/integrations/gsc/callback/route.ts", summary: "شروع OAuth، بازگشت PKCE از گوگل، همگام‌سازی سرچ کنسول، لینک دعوت /invites و /connect/[token].", note: "maxDuration=300 روی /gsc/sync." },
  { id: "api-gh", label: "/api/sites/[id]/github* & callback", cluster: "api", path: "apps/web/src/app/api/sites/[siteId]/github/route.ts", summary: "اتصال OAuth یا مستقیم GitHub، دریافت لیست مخازن مجاز و تحلیل مستقیم zipball روی سرور.", note: "maxDuration=300 روی /github/analyze و کوکی امضاشده CSRF." },
  { id: "api-ai", label: "/api/audits/[id]/ai & findings", cluster: "api", path: "apps/web/src/app/api/audits/[auditId]/ai/route.ts", summary: "اجرای وظایف دستیار هوشمند، تحلیل مجدد قوانین و تغییر وضعیت یافته‌ها.", note: "maxDuration=300 روی /ai." },
  { id: "api-health", label: "/api/health", cluster: "api", path: "apps/web/src/app/api/health/route.ts", summary: "بررسی زنده اتصال دیتابیس (SELECT 1) و فلگ‌های قابلیت MVP.", note: "برای مانیتور Production استفاده می‌شود." },

  // CORE
  { id: "core-auth", label: "AuthService & TenantRepository", cluster: "core", path: "packages/core/src/tenants/repository.ts", summary: "ایزوله‌سازی کامل چندمشتری (workspaceId)، مدیریت نقش، سهمیه‌ها، scrypt و پاک‌سازی داده‌ها.", note: "Role viewer همیشه از تغییرات مسدود است." },
  { id: "core-verify", label: "DomainVerificationService", cluster: "core", path: "packages/core/src/sites/verification.ts", summary: "تایید اجباری مالکیت دامنه از طریق _seo-engine-verify TXT یا فایل well-known.", note: "خزش قبل از تایید مالکیت مسدود است." },
  { id: "core-ssrf", label: "safeFetch & SSRF Policy", cluster: "core", path: "packages/core/src/security/safe-fetch.ts", summary: "مسدودسازی IPهای خصوصی/لوکال/Metadata و تثبیت IP در تک‌تک Redirectها.", note: "ضد DNS Rebinding و محدودکننده حجم پاسخ." },
  { id: "core-crawl", label: "SeoCrawlerService & Click Depth", cluster: "core", path: "packages/core/src/crawler/crawl-service.ts", summary: "خزنده HTTP/HTML (پشتیبانی از robots.txt، sitemap.xml، URLهای فارسی، محاسبه کوتاه‌ترین فاصله کلیک BFS و اعتبارسنجی JSON-LD).", note: "عمق کلیک واقعی حتی برای صفحات حاضر در sitemap را محاسبه می‌کند." },
  { id: "core-zip", label: "AnalyzeZipService & safeZip", cluster: "core", path: "packages/core/src/code-analysis/analyze-zip-service.ts", summary: "استخراج امن ZIP (ضد Zip Bomb / Path Traversal / Symlink)، اجرای آداپتور کد و تولید پیشنهادهای اصلاح AST.", note: "بدون اجرای حتی یک خط از کد مشتری." },
  { id: "core-fix", label: "CodeFixService & fix-generator", cluster: "core", path: "packages/core/src/code-analysis/fix-generator.ts", summary: "تولید اصلاح‌های قطعیتی با تایید نحوی TypeScript و Unified Diff و گردش کار تأیید/رد انسانی.", note: "از تغییر فایل‌های \"use client\" برای متادیتا خودداری می‌کند." },
  { id: "core-gh", label: "GitHubAppService & Draft PR", cluster: "core", path: "packages/core/src/github/github-service.ts", summary: "اتصال GitHub App یا اتصال مستقیم مخزن عمومی/PAT، واکشی امن zipball و ساخت Draft Pull Request از اصلاح‌های تأییدشده.", note: "چک هم‌زمانی SHA فایل‌ها (409) و راهنمای دسترسی 403." },
  { id: "core-wp", label: "WordPressCmsService", cluster: "core", path: "packages/core/src/cms/wordpress-cms-service.ts", summary: "ادغام زنده WordPress REST API و WooCommerce (اسکن عمومی بدون رمز یا Application Password رمزگذاری‌شده).", note: "از safeFetch + AES-256-GCM استفاده می‌کند." },
  { id: "core-comp", label: "CompetitorBenchmarkService", cluster: "core", path: "packages/core/src/competitors/competitor-service.ts", summary: "استخراج متریک‌های سئو و اسکیمای صفحه رقیب و محاسبه امتیاز هم‌ترازی و شکاف رقابتی.", note: "نیازمند مالکیت تاییدشده دامنه است." },
  { id: "core-gsc", label: "GscOAuth / Sync / Onboarding", cluster: "core", path: "packages/core/src/gsc/sync-service.ts", summary: "جریان کامل PKCE OAuth، رمزگذاری AES-256-GCM توکن‌ها، لینک دعوت 72h و دریافت آمار/ایندکس گوگل.", note: "در صورت نبود APP_URL از VERCEL_PROJECT_PRODUCTION_URL می‌خواند." },
  { id: "core-cwv", label: "PageSpeedService & CrUX", cluster: "core", path: "packages/core/src/pagespeed/pagespeed-service.ts", summary: "اتصال به Google PageSpeed Insights v5، استخراج CrUX/Lighthouse و مقایسه رندر JS با HTML اولیه.", note: "فقط برای دامنه‌های تاییدشده و با کنترل SSRF اجرا می‌شود." },
  { id: "core-ai", label: "GuardedAiService & 7-Layer Guard", cluster: "core", path: "packages/core/src/ai/guard.ts", summary: "گارد ۷ لایه: فهرست سفید مدل Gemini 4، قرنطینه داده نامطمئن، راستی‌آزمایی خروجی JSON و کش DB.", note: "همبستگی هم‌زمان کد + خزش + GSC در حالت seo_strategist." },
  { id: "core-queue", label: "JobQueueService & Scheduler", cluster: "core", path: "packages/core/src/jobs/queue.ts", summary: "صف مبتنی بر PostgreSQL (FOR UPDATE SKIP LOCKED)، dedupKey، claimById اتمیک و بازیابی Lease.", note: "هم با apps/worker و هم با Vercel after() بدون تداخل کار می‌کند." },

  // RULES
  { id: "rule-engine", label: "RuleEngine & AuditAnalysisService", cluster: "rules", path: "packages/core/src/rules/audit-diff.ts", summary: "ارزیابی قوانین نسخه‌دار و مقایسه هوشمند یافته‌ها بین بررسی‌های متوالی (new/recurring/resolved).", note: "وضعیت ignored و done را بین خزش‌ها حفظ می‌کند." },
  { id: "rule-tech", label: "قوانین فنی و ایندکس (۱۰ قانون)", cluster: "rules", path: "packages/core/src/rules/technical-rules.ts", summary: "خطاهای 5xx/TLS/4xx، زنجیره ریدایرکت، بلاک شدن Sitemap در robots و تداخل Canonical/noindex.", note: "شامل TECH_* و INDEX_* و CANONICAL_CONFLICT_OR_MISSING." },
  { id: "rule-onpage", label: "قوانین محتوا و فارسی (۸ قانون)", cluster: "rules", path: "packages/core/src/rules/content-and-onpage-rules.ts", summary: "Title/Meta تکراری یا گم‌شده، H1، محتوای تکراری/ضعیف فارسی، alt تصاویر، JSON-LD و صفحات یتیم.", note: "نرمال‌سازی متن و URL فارسی در persian/normalize.ts." },
  { id: "rule-arch", label: "معماری لینک و Schema عمیق (۶ قانون)", cluster: "rules", path: "packages/core/src/rules/architecture-and-schema-rules.ts", summary: "عمق کلیک > ۳، صفحات گلوگاه ۱-لینکی، لینک‌های پارامتری UTM/فیلتر، لینک به غیرکانونیکال و نقص فیلدهای Product/Article/FAQ/Breadcrumb.", note: "به دسته فنی و محتوا در Health Score متصل است." },
  { id: "rule-gsc", label: "قوانین همبستگی GSC (۵ قانون)", cluster: "rules", path: "packages/core/src/rules/gsc-rules.ts", summary: "ایمپرشن بالا/CTR پایین، فرصت رتبه 4-20 (Striking Distance)، ناهماهنگی ایندکس، واگرایی کنونیکال و Cannibalization.", note: "روی داده‌های واقعی Search Analytics و URL Inspection اجرا می‌شوند." },
  { id: "rule-cwv", label: "قوانین Core Web Vitals و رندر JS (۵ قانون)", cluster: "rules", path: "packages/core/src/rules/cwv-rules.ts", summary: "بررسی آستانه‌های LCP، CLS، INP/TBT، TTFB و اختلاف ایندکس‌پذیری/کنونیکال در رندر JS.", note: "به دسته سرعت در Health Score و تطبیق چندلایه وصل است." },
  { id: "rule-ast", label: "NextJsCodeAnalyzerAdapter (۱۵ قانون)", cluster: "rules", path: "packages/core/src/code-analysis/nextjs-adapter.ts", summary: "تحلیل AST با TypeScript Compiler API روی App Router و Pages Router و تفکیک قالب مشترک از تک‌صفحه.", note: "بررسی robots.ts، sitemap.ts، next.config و html lang." },
  { id: "rule-wp", label: "WordPress & WooCommerce (۱۲ قانون)", cluster: "rules", path: "packages/core/src/code-analysis/wordpress-adapter.ts", summary: "تحلیل ایستا و ایمن قالب‌ها و افزونه‌های وردپرس و ووکامرس (noindex ثابت، wp_head، title-tag، canonical، H1 حلقه محصول و لینک‌های سبد/فیلتر).", note: "فایل‌های آپلود، کش و هسته wp-admin/wp-includes را به‌صورت ایمن نادیده می‌گیرد." },
  { id: "rule-health", label: "Health Score, Correlation & Reports", cluster: "rules", path: "packages/core/src/rules/health-and-report.ts", summary: "امتیاز سلامت سئو ۰-۱۰۰، روند تغییرات، همبستگی کد+خزش+ترافیک GSC و خروجی Markdown/CSV.", note: "مسیرهای داینامیک App/Pages Router را به نشانی‌های واقعی GSC نگاشت می‌کند." },

  // DB
  { id: "db-client", label: "db/client.ts & migrate.ts", cluster: "db", path: "packages/core/src/db/client.ts", summary: "مدیریت اتصال Postgres (DATABASE_URL یا POSTGRES_URL سوپابیس با SSL) + PGlite تنبل در dev/test.", note: "در Production بدون دیتابیس خارجی خطا می‌دهد." },
  { id: "db-core-tbl", label: "Auth & Tenant Tables (5)", cluster: "db", path: "packages/core/src/db/schema.ts", summary: "users, workspaces, workspace_members, sessions, sites (مرکز ایزوله‌سازی چندمشتری).", note: "دارای سهمیه‌های maxSites, maxPagesPerCrawl, maxAiCallsPerMonth." },
  { id: "db-audit-tbl", label: "Crawl, Code & AI Tables (5)", cluster: "db", path: "packages/core/src/db/schema.ts", summary: "audits, crawled_pages, findings, code_snapshots, ai_analyses.", note: "ذخیره شواهد خطا، کش AI بر اساس inputHash و اسنپ‌شات کد." },
  { id: "db-gsc-tbl", label: "GSC Tables (4)", cluster: "db", path: "packages/core/src/db/schema.ts", summary: "gsc_connections, site_onboarding_invites, gsc_search_metrics, gsc_url_inspections.", note: "توکن‌های OAuth به‌صورت رمزگذاری‌شده AES-256-GCM ذخیره می‌شوند." },
  { id: "db-gh-tbl", label: "github_connections (1)", cluster: "db", path: "packages/core/src/db/schema.ts", summary: "اتصال GitHub App یا اتصال مستقیم مخزن به ازای هر سایت و شاخه انتخاب‌شده.", note: "با migration 0006_stiff_scrambler.sql اضافه شده است." },
  { id: "db-cwv-tbl", label: "page_speed_metrics (1)", cluster: "db", path: "packages/core/src/db/schema.ts", summary: "ذخیره متریک‌های موبایل/دسکتاپ CrUX و Lighthouse (LCP, CLS, INP, TBT, TTFB) و پیشنهادهای سرعت.", note: "با migration 0007_fresh_scorpion.sql اضافه شده است." },
  { id: "db-fix-tbl", label: "code_fix_proposals (1)", cluster: "db", path: "packages/core/src/db/schema.ts", summary: "نگهداری پیشنهادهای اصلاح AST، متن قبل/بعد، Unified Diff، وضعیت بررسی انسان و لینک Draft PR.", note: "با migration 0008_stiff_unus.sql اضافه شده است." },
  { id: "db-wp-tbl", label: "WP CMS Tables (2)", cluster: "db", path: "packages/core/src/db/schema.ts", summary: "wp_cms_connections و wp_cms_change_proposals با رمزگذاری AES-256-GCM رمز اپلیکیشن.", note: "با migration 0010 اضافه شده است." },
  { id: "db-comp-tbl", label: "competitor_benchmarks (1)", cluster: "db", path: "packages/core/src/db/schema.ts", summary: "ذخیره اسنپ‌شات متریک‌های صفحه رقیب، JSON-LD و گزارش شکاف سئو.", note: "با migration 0010 اضافه شده است." },
  { id: "db-ops-tbl", label: "Ops & Security Tables (3)", cluster: "db", path: "packages/core/src/db/schema.ts", summary: "jobs, notifications, security_audit_logs + فایل‌های migration در packages/core/drizzle/.", note: "۲۳ جدول کامل در PostgreSQL." },

  // INFRA
  { id: "infra-worker", label: "apps/worker (runWorker)", cluster: "infra", path: "apps/worker/src/index.ts", summary: "پردازشگر مستقل صف کارها (crawl_site, analyze_zip, sync_gsc) به همراه SchedulerService.", note: "برای اجرا روی سرور دائمی یا اتصال لوکال به دیتابیس کلود." },
  { id: "infra-vercel", label: "Vercel Production & Tracing", cluster: "infra", path: "apps/web/next.config.ts", summary: "پروژه seo-engine روی Vercel با Fluid Compute 300s و trace شدن drizzle/.", note: "ssoProtection روی preview است و آدرس اصلی کاملاً عمومی است." },
  { id: "infra-supa", label: "Supabase Postgres (seo-engine-db)", cluster: "infra", path: "packages/core/drizzle/meta/_journal.json", summary: "دیتابیس PostgreSQL متصل روی Vercel با ۲۳ جدول مایگریت‌شده.", note: "پورت 6543 با تنظیم SSL بدون verify-full کار می‌کند." },
  { id: "infra-docs", label: "KNOWLEDGE_GRAPH & AGENTS.md", cluster: "infra", path: "KNOWLEDGE_GRAPH.md", summary: "نقشه متنی پرسرعت برای مراجعه اول ایجنت‌ها و قوانین ایمنی پروژه.", note: "تست‌ها و نقشه معماری مستقیماً از کد واقعی تولید و اعتبارسنجی می‌شوند." },
];

const ARCHITECTURAL_EDGES = [
  ["ui-auth", "api-auth"], ["ui-dash", "api-sites"], ["ui-dash", "ui-notif"], ["ui-notif", "api-sites"],
  ["ui-site", "api-sites"], ["ui-site", "api-audits"], ["ui-site", "api-zip"], ["ui-gsc", "api-gsc"],
  ["ui-gh", "api-gh"], ["ui-fix", "api-fix"], ["ui-wp", "api-wp"], ["ui-comp", "api-comp"],
  ["ui-cwv", "api-sites"], ["ui-cwv", "core-cwv"], ["ui-invite", "api-gsc"], ["ui-ai", "api-ai"],
  ["ui-health", "api-sites"], ["ui-health", "rule-health"], ["ui-findings", "api-ai"], ["ui-findings", "rule-health"],
  ["api-auth", "api-http"], ["api-sites", "api-http"], ["api-audits", "api-http"], ["api-zip", "api-http"],
  ["api-gsc", "api-http"], ["api-gh", "api-http"], ["api-fix", "api-http"], ["api-fix", "core-fix"],
  ["api-fix", "core-gh"], ["api-wp", "api-http"], ["api-wp", "core-wp"], ["api-comp", "api-http"],
  ["api-comp", "core-comp"], ["api-ai", "api-http"], ["api-health", "db-client"],
  ["api-http", "core-auth"], ["api-http", "db-client"], ["api-sites", "core-verify"],
  ["api-audits", "core-queue"], ["api-audits", "core-crawl"], ["api-zip", "core-zip"],
  ["api-gsc", "core-gsc"], ["api-gh", "core-gh"], ["api-ai", "core-ai"], ["api-ai", "rule-engine"],
  ["api-sites", "core-cwv"], ["api-sites", "rule-health"],
  ["core-wp", "core-ssrf"], ["core-wp", "db-wp-tbl"], ["core-wp", "db-ops-tbl"],
  ["core-comp", "core-ssrf"], ["core-comp", "db-comp-tbl"], ["core-comp", "db-audit-tbl"], ["core-comp", "db-ops-tbl"],
  ["core-gh", "core-zip"], ["core-gh", "core-ssrf"], ["core-gh", "db-gh-tbl"], ["core-gh", "db-ops-tbl"], ["core-gh", "db-fix-tbl"],
  ["core-auth", "db-core-tbl"], ["core-auth", "db-ops-tbl"], ["core-verify", "core-ssrf"], ["core-verify", "db-core-tbl"],
  ["core-crawl", "core-ssrf"], ["core-crawl", "rule-engine"], ["core-crawl", "db-audit-tbl"], ["core-crawl", "db-ops-tbl"],
  ["core-zip", "rule-ast"], ["core-zip", "rule-wp"], ["core-zip", "rule-engine"], ["core-zip", "core-fix"], ["core-zip", "db-audit-tbl"],
  ["core-fix", "rule-ast"], ["core-fix", "rule-wp"], ["core-fix", "db-fix-tbl"], ["core-fix", "db-ops-tbl"],
  ["core-gsc", "rule-gsc"], ["core-gsc", "db-gsc-tbl"], ["core-gsc", "db-audit-tbl"],
  ["core-cwv", "core-ssrf"], ["core-cwv", "rule-cwv"], ["core-cwv", "db-cwv-tbl"], ["core-cwv", "db-audit-tbl"], ["core-cwv", "db-ops-tbl"],
  ["core-ai", "db-audit-tbl"], ["core-ai", "db-gsc-tbl"], ["core-ai", "db-ops-tbl"], ["core-queue", "db-ops-tbl"],
  ["rule-cwv", "rule-engine"], ["rule-cwv", "rule-health"],
  ["rule-engine", "rule-tech"], ["rule-engine", "rule-onpage"], ["rule-engine", "rule-arch"], ["rule-engine", "db-audit-tbl"],
  ["rule-arch", "rule-health"], ["rule-ast", "rule-engine"], ["rule-wp", "rule-engine"], ["rule-wp", "rule-health"],
  ["rule-gsc", "rule-engine"], ["rule-health", "rule-engine"], ["rule-health", "db-audit-tbl"], ["rule-health", "db-gsc-tbl"],
  ["db-core-tbl", "db-client"], ["db-audit-tbl", "db-client"], ["db-gsc-tbl", "db-client"], ["db-gh-tbl", "db-client"],
  ["db-cwv-tbl", "db-client"], ["db-fix-tbl", "db-client"], ["db-wp-tbl", "db-client"], ["db-comp-tbl", "db-client"], ["db-ops-tbl", "db-client"],
  ["infra-worker", "core-queue"], ["infra-worker", "core-crawl"], ["infra-worker", "core-zip"], ["infra-worker", "core-gsc"],
  ["infra-vercel", "api-http"], ["infra-vercel", "api-audits"], ["infra-vercel", "infra-supa"],
  ["infra-supa", "db-client"], ["infra-docs", "infra-vercel"], ["infra-docs", "core-auth"],
];

function buildGraphSnapshot() {
  const testFiles = [
    ...walkFiles("packages/core/src/__tests__", (f) => f.endsWith(".test.ts")),
    ...walkFiles("apps/worker/src/__tests__", (f) => f.endsWith(".test.ts")),
    ...walkFiles("apps/web/src/__tests__", (f) => f.endsWith(".test.ts")),
  ];
  const testBodies = testFiles.map((abs) => ({
    file: relPath(abs),
    content: fs.readFileSync(abs, "utf8"),
  }));

  // Track all UI components on disk to detect any newly added component
  const uiFilesOnDisk = walkFiles("apps/web/src/components", (f) => f.endsWith(".tsx")).map(relPath);
  const knownPaths = new Set(BASE_NODES.map((n) => n.path));
  const nodesRaw = BASE_NODES.map((n) => ({ ...n }));

  for (const uiRel of uiFilesOnDisk) {
    if (!knownPaths.has(uiRel)) {
      const baseName = path.basename(uiRel, ".tsx");
      nodesRaw.push({
        id: `ui-${baseName.toLowerCase()}`,
        label: baseName,
        cluster: "ui",
        path: uiRel,
        summary: `کامپوننت کشف‌شده خودکار از کد منبع (${baseName}).`,
        note: "به‌صورت خودکار توسط Knowledge Graph Engine استخراج شده است.",
      });
      knownPaths.add(uiRel);
    }
  }

  // Enrich every node directly from real AST inspection & test coverage
  const pathToNodeId = new Map();
  for (const n of nodesRaw) {
    if (!pathToNodeId.has(n.path)) pathToNodeId.set(n.path, n.id);
  }

  const importedTargets = new Set();
  const astCache = new Map();
  for (const n of nodesRaw) {
    if (n.path.endsWith(".ts") || n.path.endsWith(".tsx")) {
      const ast = inspectTsFile(n.path);
      astCache.set(n.id, ast);
      for (const imp of ast.imports) {
        if (imp.specifier.startsWith(".")) {
          const resolvedNoExt = toPosix(path.normalize(path.join(path.dirname(n.path), imp.specifier.replace(/\.js$/, ""))));
          for (const ext of [".ts", ".tsx", "/index.ts"]) {
            const candidate = resolvedNoExt + ext;
            if (pathToNodeId.has(candidate)) {
              importedTargets.add(pathToNodeId.get(candidate));
            }
          }
        }
      }
    }
  }

  const enrichedNodes = nodesRaw.map((n) => {
    const exists = fileExists(n.path);
    const ast = astCache.get(n.id) || { exists, exports: [], imports: [], explicitStatus: null, lineCount: 0 };

    // Match test files referencing this file's exports or basename
    const baseToken = path.basename(n.path).replace(/\.(tsx?|json|md)$/, "");
    const matchedTests = [];
    for (const tf of testBodies) {
      const hitExport = ast.exports.some((sym) => sym.length > 3 && tf.content.includes(sym));
      const hitPath = baseToken !== "route" && baseToken !== "schema" && baseToken !== "index" && tf.content.includes(baseToken);
      if (hitExport || hitPath) {
        matchedTests.push(path.basename(tf.file));
      }
    }

    // Determine authoritative Implementation Status
    let status = "unverified";
    if (!exists) {
      status = "planned";
    } else if (ast.explicitStatus) {
      status = ast.explicitStatus;
    } else if (
      matchedTests.length > 0 ||
      importedTargets.has(n.id) ||
      n.cluster === "api" ||
      n.cluster === "ui" ||
      n.cluster === "db" ||
      n.cluster === "infra"
    ) {
      status = "implemented";
    } else if (ast.exports.length > 0) {
      status = "unverified";
    }

    return {
      id: n.id,
      label: n.label,
      cluster: n.cluster,
      path: n.path,
      summary: n.summary,
      note: n.note,
      status,
      fileExists: exists,
      lineCount: ast.lineCount || 0,
      symbols: ast.exports.slice(0, 12),
      testFiles: matchedTests.slice(0, 6),
    };
  });

  // Deduplicate & validate edges
  const nodeMap = new Map(enrichedNodes.map((n) => [n.id, n]));
  const edgeSet = new Set();
  const validEdges = [];
  const danglingEdges = [];

  for (const [s, t] of ARCHITECTURAL_EDGES) {
    if (!nodeMap.has(s) || !nodeMap.has(t)) {
      danglingEdges.push([s, t]);
      continue;
    }
    const key = `${s}->${t}`;
    if (!edgeSet.has(key)) {
      edgeSet.add(key);
      validEdges.push([s, t]);
    }
  }

  // Also add real AST relative import edges between core/rules/db nodes discovered from TS imports
  for (const n of enrichedNodes) {
    const ast = astCache.get(n.id);
    if (!ast) continue;
    for (const imp of ast.imports) {
      if (imp.specifier.startsWith(".")) {
        const resolvedNoExt = toPosix(path.normalize(path.join(path.dirname(n.path), imp.specifier.replace(/\.js$/, ""))));
        for (const ext of [".ts", ".tsx"]) {
          const targetId = pathToNodeId.get(resolvedNoExt + ext);
          if (targetId && targetId !== n.id && nodeMap.has(targetId)) {
            const key = `${n.id}->${targetId}`;
            if (!edgeSet.has(key)) {
              edgeSet.add(key);
              validEdges.push([n.id, targetId]);
            }
          }
        }
      }
    }
  }

  const dbTables = extractDbTablesFromSchema();
  const migrations = extractMigrations();
  const rulesCatalog = extractRulesFromCode();
  const missingFiles = enrichedNodes.filter((n) => !n.fileExists).map((n) => ({ id: n.id, path: n.path }));

  const statusCounts = {
    implemented: enrichedNodes.filter((n) => n.status === "implemented").length,
    in_progress: enrichedNodes.filter((n) => n.status === "in_progress").length,
    planned: enrichedNodes.filter((n) => n.status === "planned").length,
    deprecated: enrichedNodes.filter((n) => n.status === "deprecated").length,
    unverified: enrichedNodes.filter((n) => n.status === "unverified").length,
  };

  return {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    gitSha: getGitSha(),
    metrics: {
      nodeCount: enrichedNodes.length,
      edgeCount: validEdges.length,
      rulesCount: rulesCatalog.length,
      dbTablesCount: dbTables.length,
      migrationsCount: migrations.length,
      testFilesCount: testFiles.length,
      statusCounts,
    },
    validation: {
      valid: danglingEdges.length === 0 && missingFiles.length === 0,
      danglingEdges,
      missingFiles,
      checkedAt: new Date().toISOString(),
    },
    nodes: enrichedNodes,
    edges: validEdges,
    rulesCatalog,
    dbTables,
    migrations,
  };
}

function updateHistoryAndComputeDiff(snapshot) {
  let history = [];
  if (fs.existsSync(HISTORY_PATH)) {
    try {
      history = JSON.parse(fs.readFileSync(HISTORY_PATH, "utf8"));
      if (!Array.isArray(history)) history = [];
    } catch {
      history = [];
    }
  }

  const currentFingerprint = JSON.stringify({
    nodes: snapshot.nodes.map((n) => [n.id, n.status, n.cluster, n.symbols.length]).sort(),
    edges: [...snapshot.edges].sort(),
    rules: snapshot.rulesCatalog.length,
    tables: snapshot.dbTables.length,
  });

  const latest = history[history.length - 1];
  const prev = latest && latest.fingerprint === currentFingerprint ? history[history.length - 2] : latest;

  const diffFromPrevious = {
    hasPrevious: Boolean(prev),
    previousAt: prev?.generatedAt || null,
    previousSha: prev?.gitSha || null,
    addedNodes: [],
    removedNodes: [],
    statusChanged: [],
    addedEdgesCount: 0,
    removedEdgesCount: 0,
  };

  if (prev) {
    const prevNodeMap = new Map((prev.nodes || []).map((n) => [n.id, n]));
    const curNodeMap = new Map(snapshot.nodes.map((n) => [n.id, n]));
    for (const n of snapshot.nodes) {
      if (!prevNodeMap.has(n.id)) diffFromPrevious.addedNodes.push(n.id);
      else if (prevNodeMap.get(n.id).status !== n.status) {
        diffFromPrevious.statusChanged.push({
          id: n.id,
          from: prevNodeMap.get(n.id).status,
          to: n.status,
        });
      }
    }
    for (const pn of prev.nodes || []) {
      if (!curNodeMap.has(pn.id)) diffFromPrevious.removedNodes.push(pn.id);
    }
    const prevEdgeSet = new Set(prev.edgeKeys || []);
    const curEdgeSet = new Set(snapshot.edges.map(([s, t]) => `${s}->${t}`));
    for (const k of curEdgeSet) if (!prevEdgeSet.has(k)) diffFromPrevious.addedEdgesCount += 1;
    for (const k of prevEdgeSet) if (!curEdgeSet.has(k)) diffFromPrevious.removedEdgesCount += 1;
  }

  if (!CHECK_ONLY && (!latest || latest.fingerprint !== currentFingerprint)) {
    history.push({
      generatedAt: snapshot.generatedAt,
      gitSha: snapshot.gitSha,
      fingerprint: currentFingerprint,
      metrics: snapshot.metrics,
      nodes: snapshot.nodes.map((n) => ({ id: n.id, status: n.status, cluster: n.cluster })),
      edgeKeys: snapshot.edges.map(([s, t]) => `${s}->${t}`),
    });
    if (history.length > 15) history = history.slice(history.length - 15);
    fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2) + "\n", "utf8");
  }

  return {
    diffFromPrevious,
    historyTimeline: history.slice().reverse().map((h) => ({
      generatedAt: h.generatedAt,
      gitSha: h.gitSha,
      fingerprint: h.fingerprint,
      nodeCount: h.metrics?.nodeCount ?? h.nodes?.length ?? 0,
      edgeCount: h.metrics?.edgeCount ?? h.edgeKeys?.length ?? 0,
      rulesCount: h.metrics?.rulesCount ?? 0,
      dbTablesCount: h.metrics?.dbTablesCount ?? 0,
      nodes: h.nodes || [],
      edgeKeys: h.edgeKeys || [],
    })),
  };
}

function embedIntoHtml(fullData) {
  if (!fs.existsSync(HTML_PATH)) return false;
  const html = fs.readFileSync(HTML_PATH, "utf8");
  const startMarker = '<script type="application/json" id="embedded-graph-data">';
  const endMarker = "</script>";
  const startIdx = html.indexOf(startMarker);
  if (startIdx === -1) return false;
  const contentStart = startIdx + startMarker.length;
  const endIdx = html.indexOf(endMarker, contentStart);
  if (endIdx === -1) return false;

  const safeJson = JSON.stringify(fullData).replace(/</g, "\\u003c");
  const updated = html.slice(0, contentStart) + "\n" + safeJson + "\n  " + html.slice(endIdx);
  if (updated !== html) {
    fs.writeFileSync(HTML_PATH, updated, "utf8");
    return true;
  }
  return false;
}

function runBuild() {
  const snapshot = buildGraphSnapshot();
  const intel = updateHistoryAndComputeDiff(snapshot);
  const fullData = { ...snapshot, ...intel };

  if (CHECK_ONLY) {
    if (!fullData.validation.valid) {
      console.error("Graph validation FAILED:", JSON.stringify(fullData.validation, null, 2));
      process.exit(1);
    }
    if (!fs.existsSync(DATA_PATH)) {
      console.error("docs/knowledge-graph-data.json does not exist. Run `npm run graph:build`.");
      process.exit(1);
    }
    console.log(
      `Graph check OK: ${fullData.metrics.nodeCount} nodes, ${fullData.metrics.edgeCount} edges, ${fullData.metrics.rulesCount} rules, ${fullData.metrics.dbTablesCount} tables (0 dangling edges, 0 missing files).`,
    );
    process.exit(0);
  }

  fs.mkdirSync(DOCS_DIR, { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(fullData, null, 2) + "\n", "utf8");
  const embeddedUpdated = embedIntoHtml(fullData);

  console.log(
    `Built knowledge-graph-data.json: ${fullData.metrics.nodeCount} nodes, ${fullData.metrics.edgeCount} edges, ${fullData.metrics.rulesCount} rules, ${fullData.metrics.dbTablesCount} DB tables, ${fullData.metrics.migrationsCount} migrations, ${fullData.metrics.testFilesCount} test files. Valid=${fullData.validation.valid}, HTML embedded=${embeddedUpdated}`,
  );
}

runBuild();

if (WATCH_MODE) {
  const watchTargets = [
    path.join(ROOT, "packages", "core", "src"),
    path.join(ROOT, "apps", "web", "src"),
    path.join(ROOT, "apps", "worker", "src"),
    path.join(ROOT, "KNOWLEDGE_GRAPH.md"),
  ].filter((p) => fs.existsSync(p));

  let timer = null;
  const triggerRebuild = (changed) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      console.log(`[graph:watch] Change detected (${changed || "workspace"}), rebuilding...`);
      try {
        runBuild();
      } catch (err) {
        console.error("[graph:watch] Rebuild failed:", err);
      }
    }, 350);
  };

  for (const target of watchTargets) {
    const isDir = fs.statSync(target).isDirectory();
    fs.watch(target, { recursive: isDir }, (_eventType, filename) => {
      if (filename && (filename.includes("dist") || filename.includes("node_modules"))) return;
      triggerRebuild(filename || path.basename(target));
    });
  }
  console.log(`[graph:watch] Watching ${watchTargets.length} targets for automatic graph sync...`);
}
