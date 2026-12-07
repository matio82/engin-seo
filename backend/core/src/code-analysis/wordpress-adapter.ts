import fs from "node:fs/promises";
import path from "node:path";
import type {
  CodeAnalysisInput,
  CodeAnalysisResult,
  CodeAnalyzerAdapter,
  CodeRouteMapping,
} from "../domain/providers.js";
import type { AffectedFileRef, FindingDraft } from "../domain/types.js";
import { buildFindingFingerprint } from "../rules/types.js";

const MAX_SCANNED_FILES = 2500;
const MAX_READ_BYTES = 256 * 1024;

const IGNORED_DIRS = new Set([
  ".git",
  ".next",
  "node_modules",
  "vendor",
  "wp-admin",
  "wp-includes",
  "uploads",
  "cache",
  "upgrade",
  "languages",
]);

const SCANNABLE_EXTENSIONS = new Set([".php", ".html", ".htm", ".txt", ".css", ".json"]);

interface ScannedWordPressFile {
  relPath: string;
  content: string;
  strippedContent: string;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readSmallText(filePath: string): Promise<string | null> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) return null;
    return await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

function normalizeRel(baseDir: string, fullPath: string): string {
  return path.relative(baseDir, fullPath).replace(/\\/g, "/");
}

function getLineRangeFromIndex(
  text: string,
  startIndex: number,
  matchLength = 1,
): { lineStart: number; lineEnd: number } {
  const safeStart = Math.max(0, Math.min(startIndex, text.length));
  const safeEnd = Math.max(safeStart, Math.min(safeStart + matchLength, text.length));
  let lineStart = 1;
  for (let i = 0; i < safeStart; i += 1) {
    if (text.charCodeAt(i) === 10) lineStart += 1;
  }
  let lineEnd = lineStart;
  for (let i = safeStart; i < safeEnd; i += 1) {
    if (text.charCodeAt(i) === 10) lineEnd += 1;
  }
  return { lineStart, lineEnd };
}

/**
 * Strips HTML comments, block C-style comments, and full-line // or # comments
 * while preserving exact newline counts so reported line numbers stay accurate.
 */
function stripCommentsPreservingLines(raw: string): string {
  const preserveNewlines = (match: string) => match.replace(/[^\n]/g, " ");
  return raw
    .replace(/<!--[\s\S]*?-->/g, preserveNewlines)
    .replace(/\/\*[\s\S]*?\*\//g, preserveNewlines)
    .replace(/(^[ \t]*)(?:\/\/|#)[^\n]*/gm, (_m, indent: string) => indent);
}

function hasThemeHeader(styleCss: string): string | null {
  const match = styleCss.match(/^\s*Theme Name\s*:\s*([^\r\n]+)/im);
  return match?.[1]?.trim() || null;
}

function hasPluginHeader(phpContent: string): string | null {
  const headSlice = phpContent.slice(0, 8192);
  const match = headSlice.match(/^\s*(?:\*\s*)?Plugin Name\s*:\s*([^\r\n]+)/im);
  return match?.[1]?.trim() || null;
}

async function hasDirectWordPressMarkers(dir: string): Promise<boolean> {
  if (
    (await pathExists(path.join(dir, "wp-config.php"))) ||
    (await pathExists(path.join(dir, "wp-config-sample.php"))) ||
    (await pathExists(path.join(dir, "wp-content"))) ||
    (await pathExists(path.join(dir, "wp-includes"))) ||
    (await pathExists(path.join(dir, "wp-login.php")))
  ) {
    return true;
  }

  const styleContent = await readSmallText(path.join(dir, "style.css"));
  if (styleContent && hasThemeHeader(styleContent)) {
    return true;
  }

  if (
    (await pathExists(path.join(dir, "theme.json"))) &&
    (await pathExists(path.join(dir, "templates")))
  ) {
    return true;
  }

  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".php")) {
        const content = await readSmallText(path.join(dir, entry.name));
        if (content && (hasPluginHeader(content) || /\badd_action\s*\(/.test(content))) {
          return true;
        }
      }
    }
  } catch {
    return false;
  }

  return false;
}

/**
 * Resolves the effective WordPress/theme/plugin root directory inside an extracted archive
 * (handling GitHub/Finder single wrapper directories automatically).
 */
export async function resolveWordPressProjectRoot(
  extractedDir: string,
): Promise<string> {
  if (await hasDirectWordPressMarkers(extractedDir)) {
    return extractedDir;
  }

  try {
    const entries = await fs.readdir(extractedDir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith("."));
    if (dirs.length === 1) {
      const candidate = path.join(extractedDir, dirs[0]!.name);
      if (await hasDirectWordPressMarkers(candidate)) {
        return candidate;
      }
    }
  } catch {
    // keep extractedDir
  }

  return extractedDir;
}

async function collectWordPressFiles(
  projectRoot: string,
): Promise<{ files: ScannedWordPressFile[]; truncated: boolean }> {
  const collected: ScannedWordPressFile[] = [];
  let truncated = false;

  async function walk(currentDir: string): Promise<void> {
    if (collected.length >= MAX_SCANNED_FILES) {
      truncated = true;
      return;
    }

    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (collected.length >= MAX_SCANNED_FILES) {
        truncated = true;
        return;
      }

      const fullPath = path.join(currentDir, entry.name);
      const relPath = normalizeRel(projectRoot, fullPath);

      if (entry.isDirectory()) {
        if (
          IGNORED_DIRS.has(entry.name) ||
          relPath === "wp-content/uploads" ||
          relPath === "wp-content/cache" ||
          relPath === "wp-content/upgrade" ||
          relPath === "wp-content/languages"
        ) {
          continue;
        }
        await walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;

      const lowerName = entry.name.toLowerCase();
      const ext = path.extname(lowerName);
      if (lowerName !== ".htaccess" && !SCANNABLE_EXTENSIONS.has(ext)) {
        continue;
      }

      const content = await readSmallText(fullPath);
      if (content === null) continue;

      collected.push({
        relPath,
        content,
        strippedContent: stripCommentsPreservingLines(content),
      });
    }
  }

  await walk(projectRoot);
  return { files: collected, truncated };
}

interface WordPressDetectionSummary {
  matched: boolean;
  reason: string;
  projectRoot: string;
  themeNames: string[];
  pluginNames: string[];
  hasWooCommerce: boolean;
  isBlockTheme: boolean;
  hasSeoPlugin: boolean;
}

async function inspectWordPressProject(
  extractedDir: string,
  preCollected?: ScannedWordPressFile[],
): Promise<WordPressDetectionSummary> {
  const projectRoot = await resolveWordPressProjectRoot(extractedDir);

  // Guard against Next.js projects accidentally matching generic files
  const pkgRaw = await readSmallText(path.join(projectRoot, "package.json"));
  const hasWpCore =
    (await pathExists(path.join(projectRoot, "wp-config.php"))) ||
    (await pathExists(path.join(projectRoot, "wp-config-sample.php"))) ||
    (await pathExists(path.join(projectRoot, "wp-content")));

  if (pkgRaw && !hasWpCore) {
    try {
      const pkg = JSON.parse(pkgRaw) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      if (pkg.dependencies?.["next"] || pkg.devDependencies?.["next"]) {
        return {
          matched: false,
          reason: "پروژه Next.js است و ساختار WordPress ندارد.",
          projectRoot,
          themeNames: [],
          pluginNames: [],
          hasWooCommerce: false,
          isBlockTheme: false,
          hasSeoPlugin: false,
        };
      }
    } catch {
      // ignore malformed package.json
    }
  }

  const files = preCollected ?? (await collectWordPressFiles(projectRoot)).files;
  const themeNames: string[] = [];
  const pluginNames: string[] = [];
  let hasWooCommerce = false;
  let isBlockTheme = false;
  let hasSeoPlugin = false;

  for (const file of files) {
    const lower = file.relPath.toLowerCase();
    if (lower === "style.css" || lower.endsWith("/style.css")) {
      const themeName = hasThemeHeader(file.content);
      if (themeName) themeNames.push(themeName);
    }
    if (lower.endsWith("theme.json")) {
      isBlockTheme = true;
    }
    if (
      lower.endsWith(".php") &&
      (lower.indexOf("/") === -1 || /^wp-content\/plugins\/[^/]+\/[^/]+\.php$/.test(lower))
    ) {
      const pluginName = hasPluginHeader(file.content);
      if (pluginName) pluginNames.push(pluginName);
    }
    if (
      lower.includes("woocommerce") ||
      /\bwoocommerce_|class_exists\s*\(\s*['"]WooCommerce['"]\s*\)/i.test(file.content)
    ) {
      hasWooCommerce = true;
    }
    if (
      lower.includes("wordpress-seo") ||
      lower.includes("seo-by-rank-math") ||
      lower.includes("all-in-one-seo") ||
      /\bWPSEO_|RANK_MATH_VERSION\b/.test(file.content)
    ) {
      hasSeoPlugin = true;
    }
  }

  const matched =
    hasWpCore || themeNames.length > 0 || pluginNames.length > 0;

  if (!matched) {
    return {
      matched: false,
      reason: "نشانگر قطعی WordPress یا WooCommerce در بسته یافت نشد.",
      projectRoot,
      themeNames: [],
      pluginNames: [],
      hasWooCommerce: false,
      isBlockTheme: false,
      hasSeoPlugin: false,
    };
  }

  const parts: string[] = ["WordPress"];
  if (hasWooCommerce) parts.push("WooCommerce");
  if (themeNames.length > 0) parts.push(`قالب: ${themeNames.slice(0, 2).join("، ")}`);
  else if (pluginNames.length > 0) parts.push(`افزونه: ${pluginNames.slice(0, 2).join("، ")}`);

  return {
    matched: true,
    reason: `ساختار ${parts.join(" · ")} شناسایی شد.`,
    projectRoot,
    themeNames,
    pluginNames,
    hasWooCommerce,
    isBlockTheme,
    hasSeoPlugin,
  };
}

function makeFileRef(
  filePath: string,
  text: string,
  matchIndex: number,
  matchLength: number,
  isSharedTemplate = true,
): AffectedFileRef {
  const { lineStart, lineEnd } = getLineRangeFromIndex(text, matchIndex, matchLength);
  return {
    filePath,
    lineStart,
    lineEnd,
    isSharedTemplate,
  };
}

function inferWpRouteForTemplate(relPath: string): {
  routePattern: string;
  isDynamic: boolean;
} | null {
  const normalized = relPath.toLowerCase();
  const base = path.posix.basename(normalized);

  if (normalized.includes("woocommerce/")) {
    if (base === "single-product.php" || base === "single-product.html") {
      return { routePattern: "/product/[slug]", isDynamic: true };
    }
    if (base === "archive-product.php" || base === "archive-product.html") {
      return { routePattern: "/shop", isDynamic: false };
    }
    if (base === "taxonomy-product_cat.php") {
      return { routePattern: "/product-category/[slug]", isDynamic: true };
    }
    if (base === "taxonomy-product_tag.php") {
      return { routePattern: "/product-tag/[slug]", isDynamic: true };
    }
  }

  if (base === "front-page.php" || base === "home.php" || base === "index.php") {
    return { routePattern: "/", isDynamic: false };
  }
  if (normalized.endsWith("templates/index.html") || normalized.endsWith("templates/home.html")) {
    return { routePattern: "/", isDynamic: false };
  }
  if (base === "single.php" || base === "singular.php" || normalized.endsWith("templates/single.html")) {
    return { routePattern: "/[post-slug]", isDynamic: true };
  }
  if (base === "page.php" || normalized.endsWith("templates/page.html")) {
    return { routePattern: "/[page-slug]", isDynamic: true };
  }
  if (base.startsWith("page-") && base.endsWith(".php")) {
    const slug = base.slice("page-".length, -".php".length);
    return { routePattern: `/${slug}`, isDynamic: false };
  }
  if (base === "category.php" || base === "archive.php" || base === "tag.php" || normalized.endsWith("templates/archive.html")) {
    return { routePattern: "/[archive]", isDynamic: true };
  }
  if (base === "search.php") {
    return { routePattern: "/?s=[query]", isDynamic: true };
  }
  if (base === "404.php") {
    return { routePattern: "/404", isDynamic: false };
  }
  return null;
}

function matchUrlsForPattern(
  routePattern: string,
  crawledUrls: ReadonlyArray<string>,
): string[] {
  if (crawledUrls.length === 0) return [routePattern];
  if (routePattern === "/") {
    const home = crawledUrls.find((u) => {
      try {
        return new URL(u).pathname === "/";
      } catch {
        return u === "/";
      }
    });
    return home ? [home] : ["/"];
  }
  if (routePattern === "/shop") {
    const shopMatches = crawledUrls.filter((u) => /\/(?:shop|store|فروشگاه)\/?$/i.test(u));
    return shopMatches.length > 0 ? shopMatches.slice(0, 10) : [routePattern];
  }
  return [routePattern];
}

function hasConditionalSearchOr404Guard(contextBeforeMatch: string): boolean {
  return /(?:is_search|is_404|is_cart|is_checkout|is_account_page|is_admin|is_preview)\s*\(/.test(
    contextBeforeMatch,
  );
}

/**
 * Static code analyzer adapter for WordPress themes, plugins, root configs, and WooCommerce stores.
 * Never executes PHP or shell commands; operates strictly on bounded source files.
 */
export class WordPressCodeAnalyzerAdapter implements CodeAnalyzerAdapter {
  readonly framework = "wordpress";

  async detect(
    extractedDir: string,
  ): Promise<{ matched: boolean; reason: string }> {
    const summary = await inspectWordPressProject(extractedDir);
    return { matched: summary.matched, reason: summary.reason };
  }

  async analyze(input: CodeAnalysisInput): Promise<CodeAnalysisResult> {
    const projectRoot = await resolveWordPressProjectRoot(input.extractedDir);
    const { files, truncated } = await collectWordPressFiles(projectRoot);
    const detection = await inspectWordPressProject(input.extractedDir, files);

    const warnings: string[] = [];
    if (truncated) {
      warnings.push(
        `بیش از ${MAX_SCANNED_FILES} فایل در بسته وجود داشت؛ اسکن پس از سقف ایمن متوقف شد (wp-admin/wp-includes/uploads نادیده گرفته شدند).`,
      );
    }

    const findings: FindingDraft[] = [];
    const seenFingerprints = new Set<string>();
    const addFindingOnce = (draft: FindingDraft) => {
      if (seenFingerprints.has(draft.fingerprint)) return;
      seenFingerprints.add(draft.fingerprint);
      findings.push(draft);
    };

    const headerFiles = files.filter(
      (f) => path.posix.basename(f.relPath.toLowerCase()) === "header.php",
    );
    const footerFiles = files.filter(
      (f) => path.posix.basename(f.relPath.toLowerCase()) === "footer.php",
    );
    const functionsFiles = files.filter(
      (f) => path.posix.basename(f.relPath.toLowerCase()) === "functions.php",
    );

    const hasTitleTagSupportAnywhere = files.some((f) =>
      /add_theme_support\s*\(\s*['"]title-tag['"]\s*\)/.test(f.strippedContent),
    );

    // Map discovered WordPress & WooCommerce routes
    const routes: CodeRouteMapping[] = [];
    const headerPaths = headerFiles.map((h) => h.relPath);
    for (const file of files) {
      const inferred = inferWpRouteForTemplate(file.relPath);
      if (!inferred) continue;

      const hasOwnTitle = /<title\b[^>]*>/.test(file.strippedContent);
      const metadataMode: CodeRouteMapping["metadataMode"] =
        hasTitleTagSupportAnywhere || detection.isBlockTheme || detection.hasSeoPlugin
          ? "dynamic"
          : hasOwnTitle
            ? "static"
            : "missing";

      routes.push({
        routePattern: inferred.routePattern,
        filePath: file.relPath,
        layoutFiles: headerPaths,
        isDynamic: inferred.isDynamic,
        metadataMode,
      });
    }

    const defaultAffectedUrls =
      input.crawledUrls.length > 0 ? input.crawledUrls.slice(0, 50) : ["/"];

    // 1. WP_HEADER_HARDCODED_NOINDEX & blog_public=0
    for (const file of files) {
      const lower = file.relPath.toLowerCase();
      if (!lower.endsWith(".php") && !lower.endsWith(".html") && !lower.endsWith(".htm")) {
        continue;
      }

      const metaNoindexRegex =
        /<meta\b[^>]*(?:name\s*=\s*["']robots["'][^>]*content\s*=\s*["'][^"']*\bnoindex\b|content\s*=\s*["'][^"']*\bnoindex\b[^>]*name\s*=\s*["']robots["'])[^>]*>/i;
      const metaMatch = metaNoindexRegex.exec(file.strippedContent);
      if (metaMatch) {
        const prefix = file.strippedContent.slice(
          Math.max(0, metaMatch.index - 350),
          metaMatch.index,
        );
        if (!hasConditionalSearchOr404Guard(prefix)) {
          addFindingOnce({
            fingerprint: buildFindingFingerprint("WP_HEADER_HARDCODED_NOINDEX", file.relPath),
            ruleId: "WP_HEADER_HARDCODED_NOINDEX",
            ruleVersion: "1.0.0",
            title: `تگ noindex ثابت در قالب وردپرس (${file.relPath}) مانع ایندکس سایت می‌شود`,
            description: `فایل ${file.relPath} به‌صورت مستقیم متا تگ robots با مقدار noindex را بدون شرط صفحاتی مانند سبد خرید یا جستجو تزریق کرده است.`,
            diagnosticLogic:
              "شناسایی متا تگ <meta name=\"robots\" content=\"...noindex...\"> بدون گارد شرطی در فایل‌های قالب یا افزونه.",
            impactScope: "shared_template",
            affectedUrls: defaultAffectedUrls,
            affectedFiles: [
              makeFileRef(file.relPath, file.content, metaMatch.index, metaMatch[0].length, true),
            ],
            evidence: [
              {
                kind: "ast",
                location: file.relPath,
                summary: "تگ meta robots noindex غیرشرطی در قالب پیدا شد.",
                rawSnippet: metaMatch[0].slice(0, 220),
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "critical",
            seoImpact:
              "موتورهای جستجو ممکن است صفحات اصلی، دسته‌بندی‌ها یا محصولات فروشگاه را به‌طور کامل از نتایج حذف کنند.",
            remediation:
              "متا تگ ثابت noindex را از قالب حذف کنید و مدیریت noindex صفحات غیرضروری (مثل سبد خرید/جستجو) را به وردپرس یا افزونه سئو (Yoast/RankMath) بسپارید.",
            limitations: null,
          });
        }
      }

      const blogPublicRegex =
        /(?:update_option\s*\(\s*['"]blog_public['"]\s*,\s*(?:0|['"]0['"]|false)\s*\)|add_filter\s*\(\s*['"]pre_option_blog_public['"]\s*,\s*['"]__return_zero['"]\s*\))/i;
      const blogPublicMatch = blogPublicRegex.exec(file.strippedContent);
      if (blogPublicMatch) {
        addFindingOnce({
          fingerprint: buildFindingFingerprint("WP_HEADER_HARDCODED_NOINDEX", file.relPath),
          ruleId: "WP_HEADER_HARDCODED_NOINDEX",
          ruleVersion: "1.0.0",
          title: `مسدودسازی سراسری ایندکس (blog_public = 0) در کد ${file.relPath}`,
          description: `در فایل ${file.relPath} گزینه blog_public به صفر تنظیم شده است که معادل فعال‌سازی «جلوگیری از ایندکس شدن سایت» در کل وردپرس است.`,
          diagnosticLogic:
            "تشخیص update_option('blog_public', 0) یا فیلتر __return_zero روی pre_option_blog_public در کد منبع.",
          impactScope: "shared_template",
          affectedUrls: defaultAffectedUrls,
          affectedFiles: [
            makeFileRef(
              file.relPath,
              file.content,
              blogPublicMatch.index,
              blogPublicMatch[0].length,
              true,
            ),
          ],
          evidence: [
            {
              kind: "config",
              location: file.relPath,
              summary: "غیرفعال‌سازی ایندکس کل سایت از طریق blog_public=0 در کد.",
              rawSnippet: blogPublicMatch[0].slice(0, 220),
            },
          ],
          findingType: "definite",
          confidence: "high",
          severity: "critical",
          seoImpact:
            "کل وب‌سایت برای ربات‌های گوگل تگ noindex دریافت می‌کند و از نتایج جستجو خارج می‌شود.",
          remediation:
            "فراخوانی اجباری blog_public=0 را از کد حذف کرده و در پیشخوان وردپرس -> تنظیمات -> خواندن تیک جلوگیری از نمایش به موتورهای جستجو را بردارید.",
          limitations: null,
        });
      }
    }

    // 2. WP_ROBOTS_DISALLOW_ALL
    for (const file of files) {
      if (path.posix.basename(file.relPath.toLowerCase()) !== "robots.txt") continue;
      const disallowAllMatch =
        /User-agent:\s*\*[\s\S]{0,240}?^[ \t]*Disallow:\s*\/\s*$/im.exec(
          file.strippedContent,
        );
      if (disallowAllMatch) {
        addFindingOnce({
          fingerprint: buildFindingFingerprint("WP_ROBOTS_DISALLOW_ALL", file.relPath),
          ruleId: "WP_ROBOTS_DISALLOW_ALL",
          ruleVersion: "1.0.0",
          title: `فایل ${file.relPath} خزش کل سایت وردپرسی را مسدود کرده است (Disallow: /)`,
          description: `فایل فیزیکی ${file.relPath} برای User-agent: * دستور Disallow: / دارد و حتی قبل از اجرای خروجی داینامیک وردپرس دسترسی ربات‌ها را می‌بندد.`,
          diagnosticLogic: "بررسی وجود قانون User-agent: * همراه با Disallow: / در robots.txt مخزن.",
          impactScope: "shared_template",
          affectedUrls: ["/robots.txt", ...defaultAffectedUrls.slice(0, 10)],
          affectedFiles: [
            makeFileRef(
              file.relPath,
              file.content,
              disallowAllMatch.index,
              disallowAllMatch[0].length,
              true,
            ),
          ],
          evidence: [
            {
              kind: "robots",
              location: file.relPath,
              summary: "قانون مسدودکننده Disallow: / برای تمام خزنده‌ها شناسایی شد.",
              rawSnippet: disallowAllMatch[0].slice(0, 220),
            },
          ],
          findingType: "definite",
          confidence: "high",
          severity: "critical",
          seoImpact:
            "ربات‌های موتور جستجو اجازه خزش هیچ صفحه، محصول یا مقاله‌ای را نخواهند داشت.",
          remediation:
            "فایل robots.txt را اصلاح کنید تا Allow: / فعال شود و فقط مسیر /wp-admin/ (به جز admin-ajax.php) محدود گردد.",
          limitations: null,
        });
      }
    }

    // 3. WP_HARDCODED_CANONICAL_IN_TEMPLATE
    for (const file of files) {
      const lower = file.relPath.toLowerCase();
      if (!lower.endsWith(".php") && !lower.endsWith(".html") && !lower.endsWith(".htm")) {
        continue;
      }
      const canonicalRegex = /<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*>/gi;
      let match: RegExpExecArray | null;
      while ((match = canonicalRegex.exec(file.strippedContent)) !== null) {
        const tag = match[0];
        const hrefMatch = tag.match(/\bhref\s*=\s*["']([^"']*)["']/i);
        const hrefVal = hrefMatch?.[1]?.trim() ?? "";
        const isDynamicPhpOrVar =
          hrefVal.includes("<?") ||
          hrefVal.includes("$") ||
          hrefVal.includes("{{");
        if (hrefVal && !isDynamicPhpOrVar) {
          addFindingOnce({
            fingerprint: buildFindingFingerprint(
              "WP_HARDCODED_CANONICAL_IN_TEMPLATE",
              file.relPath,
            ),
            ruleId: "WP_HARDCODED_CANONICAL_IN_TEMPLATE",
            ruleVersion: "1.0.0",
            title: `تگ Canonical ثابت در قالب (${file.relPath}) تمام صفحات را به یک نشانی هدایت می‌کند`,
            description: `در فایل ${file.relPath} تگ canonical با آدرس ایستا («${hrefVal}») بدون تابع داینامیک وردپرس نوشته شده است.`,
            diagnosticLogic:
              "شناسایی <link rel=\"canonical\"> با href ثابت (فاقد کد داینامیک PHP/Template).",
            impactScope: "shared_template",
            affectedUrls: defaultAffectedUrls,
            affectedFiles: [
              makeFileRef(file.relPath, file.content, match.index, tag.length, true),
            ],
            evidence: [
              {
                kind: "ast",
                location: file.relPath,
                summary: `آدرس canonical ثابت: ${hrefVal}`,
                rawSnippet: tag.slice(0, 220),
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "critical",
            seoImpact:
              "تمام مقالات و صفحات محصول به گوگل اعلام می‌کنند که نسخه کپی آدرس ثابت هستند و از ایندکس خارج می‌شوند.",
            remediation:
              "تگ ثابت canonical را از header.php حذف کنید تا وردپرس (rel_canonical) یا افزونه سئو برای هر صفحه canonical یکتا تولید کند.",
            limitations: null,
          });
          break;
        }
      }
    }

    // 4. WP_MISSING_WP_HEAD_OR_FOOTER
    for (const hdr of headerFiles) {
      const closeHeadIdx = hdr.strippedContent.search(/<\/head>/i);
      if (closeHeadIdx >= 0 && !/\bwp_head\s*\(/.test(hdr.strippedContent)) {
        addFindingOnce({
          fingerprint: buildFindingFingerprint("WP_MISSING_WP_HEAD_OR_FOOTER", hdr.relPath),
          ruleId: "WP_MISSING_WP_HEAD_OR_FOOTER",
          ruleVersion: "1.0.0",
          title: `نبود تابع wp_head() در فایل ${hdr.relPath} مانع تزریق متا و اسکیما می‌شود`,
          description: `قالب ${hdr.relPath} پیش از بسته‌شدن </head> تابع استاندارد wp_head() را فراخوانی نکرده است.`,
          diagnosticLogic: "بررسی وجود </head> در header.php بدون فراخوانی wp_head().",
          impactScope: "shared_template",
          affectedUrls: defaultAffectedUrls,
          affectedFiles: [makeFileRef(hdr.relPath, hdr.content, closeHeadIdx, 7, true)],
          evidence: [
            {
              kind: "ast",
              location: hdr.relPath,
              summary: "فراخوانی <?php wp_head(); ?> پیش از </head> یافت نشد.",
            },
          ],
          findingType: "definite",
          confidence: "high",
          severity: "high",
          seoImpact:
            "بدون wp_head() خروجی افزونه‌های سئو (Title، Meta Description، Canonical، Robots، OpenGraph و Schema JSON-LD) در صفحات رندر نمی‌شود.",
          remediation: "بلافاصله قبل از </head> عبارت `<?php wp_head(); ?>` را اضافه کنید.",
          limitations: null,
        });
      }
    }

    for (const ftr of footerFiles) {
      const closeBodyIdx = ftr.strippedContent.search(/<\/body>/i);
      if (closeBodyIdx >= 0 && !/\bwp_footer\s*\(/.test(ftr.strippedContent)) {
        addFindingOnce({
          fingerprint: buildFindingFingerprint("WP_MISSING_WP_HEAD_OR_FOOTER", ftr.relPath),
          ruleId: "WP_MISSING_WP_HEAD_OR_FOOTER",
          ruleVersion: "1.0.0",
          title: `نبود تابع wp_footer() در فایل ${ftr.relPath}`,
          description: `قالب ${ftr.relPath} پیش از بسته‌شدن </body> تابع wp_footer() را فراخوانی نکرده است.`,
          diagnosticLogic: "بررسی وجود </body> در footer.php بدون فراخوانی wp_footer().",
          impactScope: "shared_template",
          affectedUrls: defaultAffectedUrls,
          affectedFiles: [makeFileRef(ftr.relPath, ftr.content, closeBodyIdx, 7, true)],
          evidence: [
            {
              kind: "ast",
              location: ftr.relPath,
              summary: "فراخوانی <?php wp_footer(); ?> پیش از </body> یافت نشد.",
            },
          ],
          findingType: "definite",
          confidence: "high",
          severity: "high",
          seoImpact:
            "اسکریپت‌های ساختاریافته فوتر، اسکیماهای تزریق‌شده در فوتر و اسکریپت‌های کش/عملکردی وردپرس و WooCommerce اجرا نمی‌شوند.",
          remediation: "بلافاصله قبل از </body> عبارت `<?php wp_footer(); ?>` را قرار دهید.",
          limitations: null,
        });
      }
    }

    // 5. WP_THEME_MISSING_TITLE_TAG_SUPPORT
    if (!detection.isBlockTheme && !hasTitleTagSupportAnywhere && (functionsFiles.length > 0 || headerFiles.length > 0)) {
      const targetFunc = functionsFiles[0] ?? headerFiles[0]!;
      const hardcodedTitleInHeader = headerFiles.find((h) => /<title\b[^>]*>/.test(h.strippedContent));
      const evidenceFile = hardcodedTitleInHeader ?? targetFunc;
      addFindingOnce({
        fingerprint: buildFindingFingerprint(
          "WP_THEME_MISSING_TITLE_TAG_SUPPORT",
          evidenceFile.relPath,
        ),
        ruleId: "WP_THEME_MISSING_TITLE_TAG_SUPPORT",
        ruleVersion: "1.0.0",
        title: `قالب کلاسیک فاقد پشتیبانی add_theme_support('title-tag') است`,
        description: hardcodedTitleInHeader
          ? `فایل ${hardcodedTitleInHeader.relPath} تگ <title> را به‌صورت دستی چاپ کرده و پشتیبانی استاندارد title-tag در functions.php فعال نشده است.`
          : `در فایل ${evidenceFile.relPath} پشتیبانی add_theme_support('title-tag') ثبت نشده است.`,
        diagnosticLogic:
          "نبود add_theme_support('title-tag') در قالب کلاسیک دارای header.php / functions.php.",
        impactScope: "shared_template",
        affectedUrls: defaultAffectedUrls,
        affectedFiles: [makeFileRef(evidenceFile.relPath, evidenceFile.content, 0, 1, true)],
        evidence: [
          {
            kind: "ast",
            location: evidenceFile.relPath,
            summary: hardcodedTitleInHeader
              ? "تگ <title> دستی در header.php بدون پشتیبانی title-tag"
              : "عدم وجود add_theme_support('title-tag') در قالب",
          },
        ],
        findingType: "definite",
        confidence: "high",
        severity: "high",
        seoImpact:
          "افزونه‌های سئو و خود وردپرس نمی‌توانند <title> اختصاصی و بهینه برای هر محصول، برگه یا آرشیو تولید کنند.",
        remediation:
          "در functions.php داخل هوک `after_setup_theme` دستور `add_theme_support( 'title-tag' );` را اضافه و تگ <title> دستی را از header.php حذف کنید.",
        limitations: null,
      });
    }

    // 6. WP_THEME_MISSING_HTML_LANG
    for (const hdr of headerFiles) {
      const htmlTagMatch = /<html\b([^>]*)>/i.exec(hdr.strippedContent);
      if (htmlTagMatch) {
        const attrs = htmlTagMatch[1] ?? "";
        const hasLang =
          /\blanguage_attributes\s*\(/i.test(attrs) ||
          /\blang\s*=/i.test(attrs);
        if (!hasLang) {
          addFindingOnce({
            fingerprint: buildFindingFingerprint("WP_THEME_MISSING_HTML_LANG", hdr.relPath),
            ruleId: "WP_THEME_MISSING_HTML_LANG",
            ruleVersion: "1.0.0",
            title: `تگ <html> در ${hdr.relPath} فاقد language_attributes() یا ویژگی lang است`,
            description: `در فایل ${hdr.relPath} تگ ریشه <html> ویژگی زبان (lang) یا تابع وردپرسی language_attributes() را ندارد.`,
            diagnosticLogic: "بررسی <html ...> در header.php برای وجود language_attributes() یا lang=.",
            impactScope: "shared_template",
            affectedUrls: defaultAffectedUrls,
            affectedFiles: [
              makeFileRef(
                hdr.relPath,
                hdr.content,
                htmlTagMatch.index,
                htmlTagMatch[0].length,
                true,
              ),
            ],
            evidence: [
              {
                kind: "ast",
                location: hdr.relPath,
                summary: `تگ بدون lang: ${htmlTagMatch[0]}`,
                rawSnippet: htmlTagMatch[0],
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "medium",
            seoImpact:
              "تشخیص زبان فارسی و جهت راست‌به‌چپ (RTL) توسط گوگل و اسکرین‌ریدرها تضعیف می‌شود.",
            remediation:
              "تگ <html> را به `<html <?php language_attributes(); ?>>` تغییر دهید.",
            limitations: null,
          });
        }
      }
    }

    // 7. WP_HEADER_LOGO_USES_H1
    for (const hdr of headerFiles) {
      const h1Regex = /<h1\b[^>]*>[\s\S]{0,200}?<\/h1>/gi;
      let m: RegExpExecArray | null;
      while ((m = h1Regex.exec(hdr.strippedContent)) !== null) {
        const prefix = hdr.strippedContent.slice(
          Math.max(0, m.index - 450),
          m.index,
        );
        if (!/(?:is_front_page|is_home)\s*\(/.test(prefix)) {
          addFindingOnce({
            fingerprint: buildFindingFingerprint("WP_HEADER_LOGO_USES_H1", hdr.relPath),
            ruleId: "WP_HEADER_LOGO_USES_H1",
            ruleVersion: "1.0.0",
            title: `استفاده غیرشرطی از <h1> در هدر مشترک (${hdr.relPath}) باعث تکرار H1 در کل صفحات می‌شود`,
            description: `فایل ${hdr.relPath} بدون بررسی is_front_page() یا is_home() از تگ <h1> در هدر (معمولاً روی لوگو یا نام سایت) استفاده کرده است.`,
            diagnosticLogic:
              "شناسایی <h1 ...> درون header.php بدون شرط is_front_page() یا is_home() در محدوده قبل از آن.",
            impactScope: "shared_template",
            affectedUrls: defaultAffectedUrls,
            affectedFiles: [
              makeFileRef(hdr.relPath, hdr.content, m.index, m[0].length, true),
            ],
            evidence: [
              {
                kind: "ast",
                location: hdr.relPath,
                summary: "تگ <h1> دائمی داخل header.php (تداخل با H1 اصلی مقالات/محصولات)",
                rawSnippet: m[0].slice(0, 200),
              },
            ],
            findingType: "probable",
            confidence: "high",
            severity: "medium",
            seoImpact:
              "در تمام صفحات داخلی، نوشته‌ها و محصولات دو تگ <h1> ایجاد می‌شود که H1 لوگو بر موضوع اصلی صفحه سایه می‌اندازد.",
            remediation:
              "برای لوگوی هدر در صفحات داخلی از <span> یا <p> یا <a> استفاده کنید و فقط زمانی که `is_front_page() && is_home()` برقرار است از <h1> بهره ببرید.",
            limitations:
              "اگر قالب‌های صفحه تگ <h1> نداشته باشند این تکرار رخ نمی‌دهد، اما به‌طور استاندارد هدر نباید <h1> دائمی داشته باشد.",
          });
          break;
        }
      }
    }

    // 8. WP_HTACCESS_TEMPORARY_REDIRECT
    for (const file of files) {
      if (path.posix.basename(file.relPath.toLowerCase()) !== ".htaccess") continue;
      const tempRedirectMatch =
        /(?:\[[^\]]*\bR=302\b[^\]]*\]|^[ \t]*Redirect(?:Temp|\s+302)\b)/im.exec(
          file.strippedContent,
        );
      if (tempRedirectMatch) {
        addFindingOnce({
          fingerprint: buildFindingFingerprint("WP_HTACCESS_TEMPORARY_REDIRECT", file.relPath),
          ruleId: "WP_HTACCESS_TEMPORARY_REDIRECT",
          ruleVersion: "1.0.0",
          title: `ریدایرکت موقت ۳۰۲ در ${file.relPath} به‌جای ریدایرکت دائمی ۳۰۱`,
          description: `در فایل ${file.relPath} قوانین انتقال از وضعیت موقت 302 (R=302 یا Redirect 302) استفاده کرده‌اند.`,
          diagnosticLogic: "بررسی دستورهای R=302، Redirect 302 یا RedirectTemp در فایل .htaccess.",
          impactScope: "shared_template",
          affectedUrls: defaultAffectedUrls,
          affectedFiles: [
            makeFileRef(
              file.relPath,
              file.content,
              tempRedirectMatch.index,
              tempRedirectMatch[0].length,
              true,
            ),
          ],
          evidence: [
            {
              kind: "config",
              location: file.relPath,
              summary: `دستور انتقال موقت یافت شد: ${tempRedirectMatch[0]}`,
              rawSnippet: tempRedirectMatch[0].slice(0, 200),
            },
          ],
          findingType: "definite",
          confidence: "high",
          severity: "medium",
          seoImpact:
            "ریدایرکت موقت 302 سیگنال اعتبار و لینک‌سازی را به نشانی جدید منتقل نمی‌کند و نشانی قدیمی در ایندکس باقی می‌ماند.",
          remediation:
            "اگر انتقال مسیر همیشگی است مقدار `R=302` / `Redirect 302` را به `R=301` / `Redirect 301` تغییر دهید.",
          limitations: null,
        });
      }
    }

    // 9. WP_CONFIG_LOCALHOST_URL
    for (const file of files) {
      const base = path.posix.basename(file.relPath.toLowerCase());
      if (base !== "wp-config.php" && base !== "functions.php" && base !== "header.php") {
        continue;
      }
      const localhostMatch =
        /https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[^\s"']*)?/i.exec(
          file.strippedContent,
        );
      if (localhostMatch) {
        const prefix = file.strippedContent.slice(
          Math.max(0, localhostMatch.index - 220),
          localhostMatch.index,
        );
        if (!/(?:WP_DEBUG|WP_ENV|HTTP_HOST)/i.test(prefix)) {
          addFindingOnce({
            fingerprint: buildFindingFingerprint("WP_CONFIG_LOCALHOST_URL", file.relPath),
            ruleId: "WP_CONFIG_LOCALHOST_URL",
            ruleVersion: "1.0.0",
            title: `نشانی لوکال (${localhostMatch[0]}) به‌صورت ثابت در ${file.relPath} باقی مانده است`,
            description: `در فایل ${file.relPath} آدرس localhost یا 127.0.0.1 به‌صورت مستقیم ثبت شده که در محیط تولید باعث شکست لینک‌ها یا canonical می‌شود.`,
            diagnosticLogic:
              "شناسایی URL ثابت localhost/127.0.0.1 در wp-config.php، functions.php یا header.php بدون شرط محیط توسعه.",
            impactScope: "shared_template",
            affectedUrls: defaultAffectedUrls,
            affectedFiles: [
              makeFileRef(
                file.relPath,
                file.content,
                localhostMatch.index,
                localhostMatch[0].length,
                true,
              ),
            ],
            evidence: [
              {
                kind: "config",
                location: file.relPath,
                summary: `نشانی لوکال یافت‌شده: ${localhostMatch[0]}`,
                rawSnippet: localhostMatch[0].slice(0, 200),
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "high",
            seoImpact:
              "لینک‌های داخلی، فایل‌های استاتیک، اسکیما یا WP_HOME/WP_SITEURL در سایت واقعی به localhost اشاره کرده و از ایندکس خارج می‌شوند.",
            remediation:
              "نشانی اصلی https:// دامنه تولید را جایگزین کنید یا مقداردهی محلی را به شرط `WP_ENVIRONMENT_TYPE === 'local'` محدود نمایید.",
            limitations: null,
          });
        }
      }
    }

    // 10. WOO_LOOP_MULTIPLE_H1
    for (const file of files) {
      const lower = file.relPath.toLowerCase();
      if (!lower.endsWith(".php") && !lower.endsWith(".html")) continue;
      const isWooLoopFile =
        lower.includes("content-product") ||
        lower.includes("woocommerce/loop/") ||
        lower.includes("woocommerce/archive-product");
      if (!isWooLoopFile) continue;

      const loopH1Match = /<h1\b[^>]*>/i.exec(file.strippedContent);
      if (loopH1Match) {
        addFindingOnce({
          fingerprint: buildFindingFingerprint("WOO_LOOP_MULTIPLE_H1", file.relPath),
          ruleId: "WOO_LOOP_MULTIPLE_H1",
          ruleVersion: "1.0.0",
          title: `استفاده از تگ <h1> درون کارت محصول ووکامرس (${file.relPath})`,
          description: `قالب حلقه محصولات (${file.relPath}) برای عنوان هر کارت محصول از تگ <h1> استفاده کرده است؛ بنابراین در صفحات فروشگاه و دسته‌بندی ده‌ها تگ H1 تولید می‌شود.`,
          diagnosticLogic:
            "شناسایی تگ <h1 ...> درون قالب‌های حلقه ووکامرس (content-product*.php، loop/*، archive-product).",
          impactScope: "shared_template",
          affectedUrls: matchUrlsForPattern("/shop", input.crawledUrls),
          affectedFiles: [
            makeFileRef(
              file.relPath,
              file.content,
              loopH1Match.index,
              loopH1Match[0].length,
              true,
            ),
          ],
          evidence: [
            {
              kind: "ast",
              location: file.relPath,
              summary: "تگ <h1> در حلقه تکرارشونده محصولات ووکامرس",
              rawSnippet: loopH1Match[0],
            },
          ],
          findingType: "definite",
          confidence: "high",
          severity: "high",
          seoImpact:
            "تضعیف سلسله‌مراتب هدینگ صفحات دسته‌بندی فروشگاه و سردرگمی موتور جستجو بین عنوان دسته (H1) و نام تک‌تک محصولات.",
          remediation:
            "در کارت محصولات ووکامرس تگ <h1> را به <h2> یا <h3> تغییر دهید و تگ <h1> را فقط برای عنوان اصلی صفحه فروشگاه/دسته‌بندی نگه دارید.",
          limitations: null,
        });
      }
    }

    // 11. WOO_UNCAPPED_ADD_TO_CART_OR_FILTER_LINKS
    for (const file of files) {
      const lower = file.relPath.toLowerCase();
      if (!lower.endsWith(".php") && !lower.endsWith(".html")) continue;
      const anchorRegex =
        /<a\b[^>]*\bhref\s*=\s*["'][^"']*(?:\?|&amp;|&)(?:add-to-cart=|filter_|min_price=|max_price=|orderby=)[^"']*["'][^>]*>/gi;
      let m: RegExpExecArray | null;
      while ((m = anchorRegex.exec(file.strippedContent)) !== null) {
        const tag = m[0];
        if (!/\brel\s*=\s*["'][^"']*\bnofollow\b/i.test(tag)) {
          addFindingOnce({
            fingerprint: buildFindingFingerprint(
              "WOO_UNCAPPED_ADD_TO_CART_OR_FILTER_LINKS",
              file.relPath,
            ),
            ruleId: "WOO_UNCAPPED_ADD_TO_CART_OR_FILTER_LINKS",
            ruleVersion: "1.0.0",
            title: `لینک‌های پارامتری فیلتر/افزودن به سبد بدون rel="nofollow" در ${file.relPath}`,
            description: `در ${file.relPath} لینک‌هایی با پارامترهایی مانند add-to-cart=، filter_، min_price= یا orderby= بدون ویژگی rel="nofollow" رندر می‌شوند که باعث هدررفت بودجه خزش فروشگاه ووکامرس می‌شود.`,
            diagnosticLogic:
              "شناسایی تگ <a> با پارامترهای ووکامرس (add-to-cart / filter_ / min_price / orderby) فاقد rel=\"nofollow\".",
            impactScope: "shared_template",
            affectedUrls: matchUrlsForPattern("/shop", input.crawledUrls),
            affectedFiles: [
              makeFileRef(file.relPath, file.content, m.index, tag.length, true),
            ],
            evidence: [
              {
                kind: "ast",
                location: file.relPath,
                summary: "لینک پارامتری ووکامرس قابل دنبال‌کردن توسط ربات بدون nofollow",
                rawSnippet: tag.slice(0, 220),
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "high",
            seoImpact:
              "ربات گوگل هزاران URL تکراری فیلتر و افزودن به سبد را خزش می‌کند و بودجه خزش صفحات مهم محصولات هدر می‌رود.",
            remediation:
              "به لینک‌های سبد خرید و فیلتر/مرتب‌سازی `rel=\"nofollow\"` اضافه کنید و در robots.txt/canonical از ایندکس URLهای فیلترشده جلوگیری نمایید.",
            limitations: null,
          });
          break;
        }
      }
    }

    // 12. WOO_REMOVED_STRUCTURED_DATA_HOOK
    for (const file of files) {
      if (!file.relPath.toLowerCase().endsWith(".php")) continue;
      const removeSchemaMatch =
        /remove_action\s*\([^)]*(?:woocommerce_structured_data|WC_Structured_Data|generate_product_data|generate_website_data)[^)]*\)/i.exec(
          file.strippedContent,
        );
      if (removeSchemaMatch) {
        addFindingOnce({
          fingerprint: buildFindingFingerprint(
            "WOO_REMOVED_STRUCTURED_DATA_HOOK",
            file.relPath,
          ),
          ruleId: "WOO_REMOVED_STRUCTURED_DATA_HOOK",
          ruleVersion: "1.0.0",
          title: `حذف هوک داده‌های ساختاریافته ووکامرس (Product Schema) در ${file.relPath}`,
          description: `فایل ${file.relPath} با دستور remove_action خروجی JSON-LD اسکیماهای محصول ووکامرس را غیرفعال کرده است.`,
          diagnosticLogic:
            "تشخیص remove_action روی هوک‌های WC_Structured_Data / woocommerce_structured_data.",
          impactScope: "shared_template",
          affectedUrls: ["/product/[slug]"],
          affectedFiles: [
            makeFileRef(
              file.relPath,
              file.content,
              removeSchemaMatch.index,
              removeSchemaMatch[0].length,
              true,
            ),
          ],
          evidence: [
            {
              kind: "ast",
              location: file.relPath,
              summary: "غیرفعال‌سازی هوک Product JSON-LD ووکامرس شناسایی شد.",
              rawSnippet: removeSchemaMatch[0].slice(0, 220),
            },
          ],
          findingType: "probable",
          confidence: "high",
          severity: "high",
          seoImpact:
            "نمایش قیمت، موجودی و ستاره امتیاز محصولات در نتایج غنی گوگل (Rich Results / Merchant) ممکن است از دست برود.",
          remediation:
            "اگر افزونه سئو (مانند Yoast SEO / RankMath Pro) اسکیماهای محصول را جایگزین نمی‌کند، حذف هوک `woocommerce_structured_data` را بردارید.",
          limitations:
            "در صورتی که یک افزونه سئوی جایگزین به‌صورت عمدی اسکیماهای پیش‌فرض ووکامرس را غیرفعال و با Schema کامل‌تر جایگزین کرده باشد، این مورد را با وضعیت نادیده‌گرفتن مستند کنید.",
        });
      }
    }

    return {
      framework: this.framework,
      routes,
      findings,
      warnings,
    };
  }
}
