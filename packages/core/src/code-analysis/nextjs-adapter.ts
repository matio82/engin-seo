import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import type {
  CodeAnalysisInput,
  CodeAnalysisResult,
  CodeAnalyzerAdapter,
  CodeRouteMapping,
} from "../domain/providers.js";
import type { AffectedFileRef, FindingDraft } from "../domain/types.js";
import { buildFindingFingerprint } from "../rules/types.js";

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function resolveNextJsProjectRoot(
  extractedDir: string,
): Promise<string> {
  const hasDirectPkg = await pathExists(path.join(extractedDir, "package.json"));
  const hasDirectApp =
    (await pathExists(path.join(extractedDir, "app"))) ||
    (await pathExists(path.join(extractedDir, "src", "app"))) ||
    (await pathExists(path.join(extractedDir, "pages"))) ||
    (await pathExists(path.join(extractedDir, "src", "pages")));

  if (hasDirectPkg || hasDirectApp) {
    return extractedDir;
  }

  // Handle standard GitHub/Finder single wrapper folder (e.g. my-app-main/)
  const entries = await fs.readdir(extractedDir, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory());
  if (dirs.length === 1) {
    const candidate = path.join(extractedDir, dirs[0]!.name);
    if (
      (await pathExists(path.join(candidate, "package.json"))) ||
      (await pathExists(path.join(candidate, "app"))) ||
      (await pathExists(path.join(candidate, "src", "app"))) ||
      (await pathExists(path.join(candidate, "pages"))) ||
      (await pathExists(path.join(candidate, "src", "pages")))
    ) {
      return candidate;
    }
  }

  return extractedDir;
}

async function collectFilesRecursively(
  dir: string,
  baseDir: string,
  out: string[] = [],
): Promise<string[]> {
  if (!(await pathExists(dir))) return out;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === "node_modules" ||
        entry.name === ".next" ||
        entry.name === ".git"
      ) {
        continue;
      }
      await collectFilesRecursively(full, baseDir, out);
    } else if (entry.isFile()) {
      out.push(path.relative(baseDir, full).replace(/\\/g, "/"));
    }
  }
  return out;
}

function getLineRange(
  sourceFile: ts.SourceFile,
  node: ts.Node,
): { lineStart: number; lineEnd: number } {
  const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
  return { lineStart: start.line + 1, lineEnd: end.line + 1 };
}

function segmentsToRoutePattern(segments: string[], isAppRouter: boolean): string {
  const filtered: string[] = [];
  for (const seg of segments) {
    // Next.js App Router route groups `(marketing)` do not affect URL path
    if (isAppRouter && /^\([^)]+\)$/.test(seg)) {
      continue;
    }
    // Parallel routes `@slot` are not direct URL segments
    if (isAppRouter && seg.startsWith("@")) {
      continue;
    }
    filtered.push(seg);
  }
  return filtered.length === 0 ? "/" : `/${filtered.join("/")}`;
}

function routePatternToRegex(routePattern: string): RegExp {
  if (routePattern === "/") {
    return /^\/?$/;
  }
  const parts = routePattern.split("/").filter(Boolean);
  const regexParts = parts.map((part) => {
    if (/^\[\[\.\.\.[^\]]+\]\]$/.test(part)) {
      return "(?:/.*)?";
    }
    if (/^\[\.\.\.[^\]]+\]$/.test(part)) {
      return "/.+";
    }
    if (/^\[[^\]]+\]$/.test(part)) {
      return "/[^/]+";
    }
    const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return `/${escaped}`;
  });
  return new RegExp(`^${regexParts.join("")}/?$`);
}

function matchCrawledUrlsForRoute(
  routePattern: string,
  crawledUrls: ReadonlyArray<string>,
): string[] {
  const regex = routePatternToRegex(routePattern);
  const matched: string[] = [];
  for (const rawUrl of crawledUrls) {
    try {
      const pathname = decodeURIComponent(new URL(rawUrl).pathname);
      if (regex.test(pathname)) {
        matched.push(rawUrl);
      }
    } catch {
      // ignore invalid URL
    }
  }
  return matched;
}

function extractPropertyName(propName: ts.PropertyName): string | null {
  if (ts.isIdentifier(propName) || ts.isStringLiteral(propName)) {
    return propName.text;
  }
  return null;
}

function findObjectProperty(
  obj: ts.ObjectLiteralExpression,
  targetName: string,
): ts.Expression | null {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop)) {
      if (extractPropertyName(prop.name) === targetName) {
        return prop.initializer;
      }
    }
  }
  return null;
}

function unwrapObjectLiteral(expr: ts.Expression): ts.ObjectLiteralExpression | null {
  if (ts.isObjectLiteralExpression(expr)) return expr;
  if (
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr) ||
    ts.isTypeAssertionExpression(expr) ||
    ts.isParenthesizedExpression(expr)
  ) {
    return unwrapObjectLiteral(expr.expression);
  }
  return null;
}

interface ParsedMetadataInfo {
  mode: "static" | "dynamic" | "missing" | "unknown";
  hasTitle: boolean;
  hasDescription: boolean;
  staticTitle: string | null;
  hasNoindex: boolean;
  staticCanonical: string | null;
  lineStart?: number;
  lineEnd?: number;
  symbolName?: string;
}

interface NextFileAstInspection {
  hasUseClient: boolean;
  metadata: ParsedMetadataInfo;
  hasHeadComponent: boolean;
  headHasTitle: boolean;
  headHasDescription: boolean;
  headHasNoindex: boolean;
  headHasCanonical: boolean;
  htmlMissingLang: boolean;
}

function inspectMetadataObjectLiteral(
  obj: ts.ObjectLiteralExpression,
  sourceFile: ts.SourceFile,
  symbolName: string,
): ParsedMetadataInfo {
  const { lineStart, lineEnd } = getLineRange(sourceFile, obj);
  const titleExpr = findObjectProperty(obj, "title");
  const descExpr = findObjectProperty(obj, "description");
  const robotsExpr = findObjectProperty(obj, "robots");
  const alternatesExpr = findObjectProperty(obj, "alternates");

  let staticTitle: string | null = null;
  if (titleExpr && ts.isStringLiteral(titleExpr)) {
    staticTitle = titleExpr.text;
  }

  let hasNoindex = false;
  if (robotsExpr) {
    if (ts.isStringLiteral(robotsExpr) && robotsExpr.text.toLowerCase().includes("noindex")) {
      hasNoindex = true;
    } else {
      const robotsObj = unwrapObjectLiteral(robotsExpr);
      if (robotsObj) {
        const indexProp = findObjectProperty(robotsObj, "index");
        if (indexProp && indexProp.kind === ts.SyntaxKind.FalseKeyword) {
          hasNoindex = true;
        }
      }
    }
  }

  let staticCanonical: string | null = null;
  if (alternatesExpr) {
    const altObj = unwrapObjectLiteral(alternatesExpr);
    if (altObj) {
      const canonProp = findObjectProperty(altObj, "canonical");
      if (canonProp && ts.isStringLiteral(canonProp)) {
        staticCanonical = canonProp.text;
      }
    }
  }

  return {
    mode: "static",
    hasTitle: titleExpr !== null,
    hasDescription: descExpr !== null,
    staticTitle,
    hasNoindex,
    staticCanonical,
    lineStart,
    lineEnd,
    symbolName,
  };
}

function inspectNextJsSourceAst(
  filePath: string,
  code: string,
): NextFileAstInspection {
  const scriptKind =
    filePath.endsWith(".tsx")
      ? ts.ScriptKind.TSX
      : filePath.endsWith(".jsx")
        ? ts.ScriptKind.JSX
        : filePath.endsWith(".js") || filePath.endsWith(".mjs") || filePath.endsWith(".cjs")
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;

  const sourceFile = ts.createSourceFile(
    filePath,
    code,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );

  let hasUseClient = false;
  for (const stmt of sourceFile.statements) {
    if (
      ts.isExpressionStatement(stmt) &&
      ts.isStringLiteral(stmt.expression) &&
      stmt.expression.text === "use client"
    ) {
      hasUseClient = true;
    } else {
      break;
    }
  }

  let metadata: ParsedMetadataInfo = {
    mode: "missing",
    hasTitle: false,
    hasDescription: false,
    staticTitle: null,
    hasNoindex: false,
    staticCanonical: null,
  };

  let hasHeadComponent = false;
  let headHasTitle = false;
  let headHasDescription = false;
  let headHasNoindex = false;
  let headHasCanonical = false;
  let htmlMissingLang = false;

  const hasExportModifier = (node: ts.Node): boolean =>
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ??
      false);

  const visit = (node: ts.Node): void => {
    if (ts.isVariableStatement(node) && hasExportModifier(node)) {
      for (const decl of node.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.name.text === "metadata" &&
          decl.initializer
        ) {
          const obj = unwrapObjectLiteral(decl.initializer);
          if (obj) {
            metadata = inspectMetadataObjectLiteral(obj, sourceFile, "metadata");
          } else {
            const range = getLineRange(sourceFile, decl);
            metadata = {
              mode: "unknown",
              hasTitle: false,
              hasDescription: false,
              staticTitle: null,
              hasNoindex: false,
              staticCanonical: null,
              ...range,
              symbolName: "metadata",
            };
          }
        }
      }
    }

    if (
      ts.isFunctionDeclaration(node) &&
      hasExportModifier(node) &&
      node.name?.text === "generateMetadata"
    ) {
      const range = getLineRange(sourceFile, node);
      metadata = {
        mode: "dynamic",
        hasTitle: true,
        hasDescription: true,
        staticTitle: null,
        hasNoindex: false,
        staticCanonical: null,
        ...range,
        symbolName: "generateMetadata",
      };
    }

    // Check JSX elements for Pages Router <Head>, <Html>, and App Router <html>
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagNameNode = ts.isJsxElement(node)
        ? node.openingElement.tagName
        : node.tagName;
      const attrs = ts.isJsxElement(node)
        ? node.openingElement.attributes
        : node.attributes;

      const tagName = tagNameNode.getText(sourceFile);
      if (tagName === "Head") {
        hasHeadComponent = true;
      }

      const getAttrString = (attrName: string): string | null => {
        for (const prop of attrs.properties) {
          if (ts.isJsxAttribute(prop) && prop.name.getText(sourceFile) === attrName) {
            if (prop.initializer && ts.isStringLiteral(prop.initializer)) {
              return prop.initializer.text;
            }
          }
        }
        return null;
      };

      const hasAttr = (attrName: string): boolean =>
        attrs.properties.some(
          (p) => ts.isJsxAttribute(p) && p.name.getText(sourceFile) === attrName,
        );

      if (tagName === "html" || tagName === "Html") {
        if (!hasAttr("lang")) {
          htmlMissingLang = true;
        }
      }

      if (tagName === "title") {
        headHasTitle = true;
      }
      if (tagName === "meta") {
        const nameAttr = getAttrString("name")?.toLowerCase();
        const contentAttr = getAttrString("content")?.toLowerCase() ?? "";
        if (nameAttr === "description") headHasDescription = true;
        if (nameAttr === "robots" && contentAttr.includes("noindex")) {
          headHasNoindex = true;
        }
      }
      if (tagName === "link") {
        const relAttr = getAttrString("rel")?.toLowerCase();
        if (relAttr === "canonical") {
          headHasCanonical = true;
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  return {
    hasUseClient,
    metadata,
    hasHeadComponent,
    headHasTitle,
    headHasDescription,
    headHasNoindex,
    headHasCanonical,
    htmlMissingLang,
  };
}

function makeFileRef(
  filePath: string,
  isSharedTemplate: boolean,
  info?: { lineStart?: number; lineEnd?: number; symbolName?: string },
): AffectedFileRef {
  const ref: AffectedFileRef = { filePath, isSharedTemplate };
  if (info?.symbolName) ref.symbolName = info.symbolName;
  if (info?.lineStart !== undefined) ref.lineStart = info.lineStart;
  if (info?.lineEnd !== undefined) ref.lineEnd = info.lineEnd;
  return ref;
}

/**
 * Pure static AST code analyzer for Next.js (App Router & Pages Router).
 * Never executes customer code.
 */
export class NextJsCodeAnalyzerAdapter implements CodeAnalyzerAdapter {
  readonly framework = "nextjs";

  async detect(
    extractedDir: string,
  ): Promise<{ matched: boolean; reason: string }> {
    const projectRoot = await resolveNextJsProjectRoot(extractedDir);
    const pkgPath = path.join(projectRoot, "package.json");
    let hasNextDep = false;

    if (await pathExists(pkgPath)) {
      try {
        const pkg = JSON.parse(await fs.readFile(pkgPath, "utf8")) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        hasNextDep = Boolean(
          pkg.dependencies?.next || pkg.devDependencies?.next,
        );
      } catch {
        hasNextDep = false;
      }
    }

    let topNames = new Set<string>();
    try {
      const topEntries = await fs.readdir(projectRoot);
      topNames = new Set(topEntries);
    } catch {
      topNames = new Set();
    }

    const hasNextConfig =
      topNames.has("next.config.ts") ||
      topNames.has("next.config.mjs") ||
      topNames.has("next.config.js") ||
      topNames.has("next.config.cjs");

    const hasRouterDirs =
      topNames.has("app") ||
      topNames.has("pages") ||
      (await pathExists(path.join(projectRoot, "src", "app"))) ||
      (await pathExists(path.join(projectRoot, "src", "pages")));

    if ((hasNextDep || hasNextConfig) && hasRouterDirs) {
      return {
        matched: true,
        reason: "پروژه Next.js بر اساس package.json/next.config و ساختار مسیرها (app/pages) شناسایی شد.",
      };
    }

    return {
      matched: false,
      reason: "شواهد ساختار کامل Next.js (وابستگی next یا next.config به همراه app/pages) یافت نشد.",
    };
  }

  async analyze(input: CodeAnalysisInput): Promise<CodeAnalysisResult> {
    const projectRoot = await resolveNextJsProjectRoot(input.extractedDir);
    const allRelFiles = await collectFilesRecursively(projectRoot, projectRoot);

    const appDirPrefix = (await pathExists(path.join(projectRoot, "src", "app")))
      ? "src/app"
      : (await pathExists(path.join(projectRoot, "app")))
        ? "app"
        : null;

    const pagesDirPrefix = (await pathExists(path.join(projectRoot, "src", "pages")))
      ? "src/pages"
      : (await pathExists(path.join(projectRoot, "pages")))
        ? "pages"
        : null;

    const routes: CodeRouteMapping[] = [];
    const findings: FindingDraft[] = [];
    const warnings: string[] = [];

    // 1. Inspect App Router layouts & pages
    interface LayoutNode {
      filePath: string;
      dirPrefix: string;
      ast: NextFileAstInspection;
      coveredRoutes: string[];
      coveredCrawledUrls: string[];
    }

    const layouts: LayoutNode[] = [];
    const appPages: Array<{
      filePath: string;
      routePattern: string;
      isDynamic: boolean;
      ast: NextFileAstInspection;
      matchedUrls: string[];
    }> = [];

    if (appDirPrefix) {
      const appFiles = allRelFiles.filter((f) =>
        f.startsWith(`${appDirPrefix}/`),
      );

      for (const relPath of appFiles) {
        const ext = path.posix.extname(relPath);
        if (!CODE_EXTENSIONS.has(ext)) continue;

        const baseName = path.posix.basename(relPath, ext);
        const insideApp = relPath.slice(`${appDirPrefix}/`.length);
        const dirParts = path.posix.dirname(insideApp).split("/").filter((p) => p !== ".");

        if (baseName === "layout") {
          const code = await fs.readFile(path.join(projectRoot, relPath), "utf8");
          const ast = inspectNextJsSourceAst(relPath, code);
          const dirPrefix = path.posix.dirname(relPath);
          layouts.push({
            filePath: relPath,
            dirPrefix,
            ast,
            coveredRoutes: [],
            coveredCrawledUrls: [],
          });
        } else if (baseName === "page") {
          const code = await fs.readFile(path.join(projectRoot, relPath), "utf8");
          const ast = inspectNextJsSourceAst(relPath, code);
          const routePattern = segmentsToRoutePattern(dirParts, true);
          const isDynamic = routePattern.includes("[");
          const matchedUrls = matchCrawledUrlsForRoute(
            routePattern,
            input.crawledUrls,
          );
          appPages.push({
            filePath: relPath,
            routePattern,
            isDynamic,
            ast,
            matchedUrls,
          });
        }
      }

      // Map each layout to all pages beneath its directory
      for (const page of appPages) {
        const matchingLayouts = layouts
          .filter(
            (l) =>
              page.filePath.startsWith(`${l.dirPrefix}/`) ||
              l.dirPrefix === appDirPrefix,
          )
          .sort((a, b) => a.dirPrefix.length - b.dirPrefix.length);

        for (const layout of matchingLayouts) {
          layout.coveredRoutes.push(page.routePattern);
          for (const u of page.matchedUrls) {
            if (!layout.coveredCrawledUrls.includes(u)) {
              layout.coveredCrawledUrls.push(u);
            }
          }
        }

        const effectiveTargets =
          page.matchedUrls.length > 0 ? page.matchedUrls : [page.routePattern];

        const hasParentMetadata = matchingLayouts.some(
          (l) => l.ast.metadata.hasTitle || l.ast.metadata.mode === "dynamic",
        );

        routes.push({
          routePattern: page.routePattern,
          filePath: page.filePath,
          layoutFiles: matchingLayouts.map((l) => l.filePath),
          isDynamic: page.isDynamic,
          metadataMode: page.ast.metadata.mode,
        });

        // Bug A: "use client" on App Router page.tsx prevents metadata export
        if (page.ast.hasUseClient && page.ast.metadata.mode === "missing") {
          findings.push({
            fingerprint: buildFindingFingerprint(
              "NEXTJS_USE_CLIENT_PAGE_NO_METADATA",
              page.filePath,
            ),
            ruleId: "NEXTJS_USE_CLIENT_PAGE_NO_METADATA",
            ruleVersion: "1.0.0",
            title: `صفحه «${page.routePattern}» در Next.js با "use client" مانع تعریف metadata شده است`,
            description: `فایل ${page.filePath} دارای دستور "use client" است؛ در App Router صفحات Client Component نمی‌توانند metadata یا generateMetadata صادر کنند و به قالب مادر متکی می‌شوند.`,
            diagnosticLogic:
              'تشخیص دستور "use client" در سطح بالای page.tsx همراه با نبود metadata/generateMetadata.',
            impactScope: page.isDynamic ? "shared_template" : "single_page",
            affectedUrls: effectiveTargets,
            affectedFiles: [makeFileRef(page.filePath, page.isDynamic)],
            evidence: [
              {
                kind: "ast",
                location: page.filePath,
                summary: `الگوی مسیر: ${page.routePattern} | حالت متادیتا: ${page.ast.metadata.mode}`,
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "high",
            seoImpact:
              "عنوان و توضیحات اختصاصی در سمت سرور تولید نمی‌شوند و تمام صفحات این مسیر از متادیتای عمومی layout استفاده می‌کنند.",
            remediation:
              "بخش تعاملی صفحه را به یک Client Component جدا منتقل کنید تا خود page.tsx به‌صورت Server Component باقی بماند و metadata یا generateMetadata را export کند.",
            limitations: null,
          });
        } else if (
          page.isDynamic &&
          page.ast.metadata.mode === "static" &&
          page.ast.metadata.staticTitle
        ) {
          // Bug B: Dynamic route `[slug]/page.tsx` using static hardcoded `metadata.title`
          findings.push({
            fingerprint: buildFindingFingerprint(
              "NEXTJS_DYNAMIC_ROUTE_STATIC_METADATA",
              page.filePath,
            ),
            ruleId: "NEXTJS_DYNAMIC_ROUTE_STATIC_METADATA",
            ruleVersion: "1.0.0",
            title: `مسیر پویا «${page.routePattern}» از metadata ثابت استفاده می‌کند (عنوان تکراری مشترک)`,
            description: `فایل قالب مسیر ${page.filePath} به‌جای generateMetadata از export const metadata با عنوان ثابت («${page.ast.metadata.staticTitle}») استفاده می‌کند که باعث یکسان‌شدن عنوان همه صفحات این الگو می‌شود.`,
            diagnosticLogic:
              "تشخیص مسیر داینامیک دارای براکت [] که به‌جای generateMetadata دارای static metadata.title است.",
            impactScope: "shared_template",
            affectedUrls: effectiveTargets,
            affectedFiles: [makeFileRef(page.filePath, true, page.ast.metadata)],
            evidence: [
              {
                kind: "ast",
                location: page.filePath,
                summary: `عنوان ثابت روی مسیر پویا: «${page.ast.metadata.staticTitle}» | تعداد صفحات تطبیق‌یافته: ${effectiveTargets.length}`,
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "high",
            seoImpact:
              "تمام صفحات محصول یا مقاله تحت این مسیر عنوان سئوی یکسان می‌گیرند که به رقابت داخلی و افت CTR منجر می‌شود.",
            remediation:
              "export const metadata را با async function generateMetadata({ params }) جایگزین کنید تا عنوان و توضیحات متناسب با هر آیتم تولید شود.",
            limitations: null,
          });
        } else if (
          page.ast.metadata.mode === "missing" &&
          !hasParentMetadata
        ) {
          findings.push({
            fingerprint: buildFindingFingerprint(
              "NEXTJS_PAGE_MISSING_METADATA",
              page.filePath,
            ),
            ruleId: "NEXTJS_PAGE_MISSING_METADATA",
            ruleVersion: "1.0.0",
            title: `نبود metadata در مسیر «${page.routePattern}» و قالب‌های والد آن`,
            description: `نه فایل ${page.filePath} و نه layoutهای بالادستی آن متادیتای سئو (metadata/generateMetadata) تعریف نکرده‌اند.`,
            diagnosticLogic:
              "بررسی AST فایل صفحه و تمام layoutهای والد برای وجود metadata یا generateMetadata.",
            impactScope: page.isDynamic ? "shared_template" : "single_page",
            affectedUrls: effectiveTargets,
            affectedFiles: [makeFileRef(page.filePath, page.isDynamic)],
            evidence: [
              {
                kind: "ast",
                location: page.filePath,
                summary: `بدون metadata در فایل و layoutها: ${matchingLayouts.map((l) => l.filePath).join(", ") || "هیچ"}`,
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "medium",
            seoImpact:
              "صفحات بدون title و description مشخص وارد نتایج جستجو می‌شوند.",
            remediation:
              "در همین صفحه metadata یا generateMetadata تعریف کنید تا عنوان و توضیحات اختصاصی تولید شود.",
            limitations: null,
          });
        }

        if (page.ast.metadata.hasNoindex) {
          findings.push({
            fingerprint: buildFindingFingerprint(
              "NEXTJS_PAGE_NOINDEX_IN_CODE",
              page.filePath,
            ),
            ruleId: "NEXTJS_PAGE_NOINDEX_IN_CODE",
            ruleVersion: "1.0.0",
            title: `تنظیم noindex در کد صفحه «${page.routePattern}»`,
            description: `در فایل ${page.filePath} مقدار robots روی index: false / noindex تنظیم شده است.`,
            diagnosticLogic:
              "تشخیص robots.index = false یا robots = 'noindex' در metadata.",
            impactScope: page.isDynamic ? "shared_template" : "single_page",
            affectedUrls: effectiveTargets,
            affectedFiles: [
              makeFileRef(page.filePath, page.isDynamic, page.ast.metadata),
            ],
            evidence: [
              {
                kind: "ast",
                location: page.filePath,
                summary: "robots: index=false / noindex در metadata",
              },
            ],
            findingType: "needs_human_review",
            confidence: "high",
            severity: page.routePattern === "/" ? "critical" : "medium",
            seoImpact:
              "صفحات مطابق این فایل توسط موتور جستجو ایندکس نخواهند شد.",
            remediation:
              "اگر این مسیر باید در گوگل ایندکس شود، تنظیم noindex را از metadata این فایل بردارید.",
            limitations:
              "برای صفحات غیرعمومی (مثل پنل کاربری یا سبد خرید) ممکن است noindex عمدی باشد.",
          });
        }
      }

      // Check shared template (layout) level issues and aggregate ALL affected pages under each layout
      for (const layout of layouts) {
        const affectedTargets =
          layout.coveredCrawledUrls.length > 0
            ? layout.coveredCrawledUrls
            : layout.coveredRoutes;

        if (layout.ast.metadata.hasNoindex) {
          findings.push({
            fingerprint: buildFindingFingerprint(
              "NEXTJS_LAYOUT_SHARED_NOINDEX",
              layout.filePath,
            ),
            ruleId: "NEXTJS_LAYOUT_SHARED_NOINDEX",
            ruleVersion: "1.0.0",
            title: `مسدودسازی ایندکس در قالب مشترک (${layout.filePath})`,
            description: `قالب مشترک ${layout.filePath} دارای تنظیم robots noindex است که روی ${layout.coveredRoutes.length} مسیر زیرمجموعه اعمال می‌شود.`,
            diagnosticLogic:
              "تشخیص robots noindex در فایل layout مشترک و نگاشت تمام routeهای زیرمجموعه آن.",
            impactScope: "shared_template",
            affectedUrls: affectedTargets,
            affectedFiles: [makeFileRef(layout.filePath, true, layout.ast.metadata)],
            evidence: [
              {
                kind: "ast",
                location: layout.filePath,
                summary: `تأثیر مشترک روی مسیرها: ${layout.coveredRoutes.join(", ") || layout.dirPrefix}`,
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "critical",
            seoImpact:
              "تنظیم noindex در layout مشترک می‌تواند کل بخش یا تمام سایت را از نتایج جستجو حذف کند.",
            remediation:
              "noindex را از قالب مشترک حذف کنید؛ در صورت نیاز فقط روی مسیرهای خصوصی جداگانه اعمال شود.",
            limitations: null,
          });
        }

        if (layout.ast.metadata.staticCanonical) {
          findings.push({
            fingerprint: buildFindingFingerprint(
              "NEXTJS_LAYOUT_HARDCODED_CANONICAL",
              layout.filePath,
            ),
            ruleId: "NEXTJS_LAYOUT_HARDCODED_CANONICAL",
            ruleVersion: "1.0.0",
            title: `Canonical ثابت در قالب مشترک (${layout.filePath})`,
            description: `در قالب مشترک ${layout.filePath} مقدار alternates.canonical به‌صورت ثابت («${layout.ast.metadata.staticCanonical}») تعریف شده و به همه صفحات زیرمجموعه به ارث می‌رسد.`,
            diagnosticLogic:
              "وجود alternates.canonical رشته‌ای ثابت در فایل layout مشترک.",
            impactScope: "shared_template",
            affectedUrls: affectedTargets,
            affectedFiles: [makeFileRef(layout.filePath, true, layout.ast.metadata)],
            evidence: [
              {
                kind: "ast",
                location: layout.filePath,
                summary: `canonical ثابت: ${layout.ast.metadata.staticCanonical} | مسیرهای متأثر: ${layout.coveredRoutes.length}`,
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "high",
            seoImpact:
              "تمام صفحات زیرمجموعه این قالب، آدرس canonical خود را به یک صفحه ثابت ارجاع می‌دهند و ممکن است از ایندکس خارج شوند.",
            remediation:
              "canonical ثابت را از layout مشترک بردارید و از metadataBase همراه با canonical اختصاصی در هر صفحه یا مسیر پویا استفاده کنید.",
            limitations: null,
          });
        }

        const isRootLayout = layout.dirPrefix === appDirPrefix;
        if (isRootLayout && layout.ast.htmlMissingLang) {
          findings.push({
            fingerprint: buildFindingFingerprint(
              "NEXTJS_ROOT_LAYOUT_MISSING_HTML_LANG",
              layout.filePath,
            ),
            ruleId: "NEXTJS_ROOT_LAYOUT_MISSING_HTML_LANG",
            ruleVersion: "1.0.0",
            title: `نبود ویژگی lang روی تگ <html> در قالب ریشه (${layout.filePath})`,
            description: `در قالب ریشه ${layout.filePath} تگ <html> بدون ویژگی lang (مثل lang="fa") تعریف شده است.`,
            diagnosticLogic:
              "بررسی JSX عنصر <html> در root layout بدون attribute lang.",
            impactScope: "shared_template",
            affectedUrls: affectedTargets,
            affectedFiles: [makeFileRef(layout.filePath, true)],
            evidence: [
              {
                kind: "ast",
                location: layout.filePath,
                summary: "تگ <html> فاقد lang در root layout",
              },
            ],
            findingType: "definite",
            confidence: "high",
            severity: "medium",
            seoImpact:
              "تأثیر بر تشخیص زبان صفحه در موتورهای جستجو و ابزارهای دسترسی‌پذیری در تمام صفحات سایت.",
            remediation:
              'در فایل root layout ویژگی <html lang="fa" dir="rtl"> را برای صفحات فارسی اضافه کنید.',
            limitations: null,
          });
        }
      }
    }

    // 2. Inspect Pages Router (`pages/`) if present
    if (pagesDirPrefix) {
      const pageFiles = allRelFiles.filter((f) =>
        f.startsWith(`${pagesDirPrefix}/`),
      );
      for (const relPath of pageFiles) {
        const ext = path.posix.extname(relPath);
        if (!CODE_EXTENSIONS.has(ext)) continue;

        const insidePages = relPath.slice(`${pagesDirPrefix}/`.length);
        if (insidePages.startsWith("api/")) continue;

        const code = await fs.readFile(path.join(projectRoot, relPath), "utf8");
        const ast = inspectNextJsSourceAst(relPath, code);
        const baseNoExt = insidePages.slice(0, -ext.length);

        if (baseNoExt === "_app" || baseNoExt === "_document" || baseNoExt === "404" || baseNoExt === "500") {
          if (baseNoExt === "_document" && ast.htmlMissingLang) {
            findings.push({
              fingerprint: buildFindingFingerprint(
                "NEXTJS_DOCUMENT_MISSING_HTML_LANG",
                relPath,
              ),
              ruleId: "NEXTJS_DOCUMENT_MISSING_HTML_LANG",
              ruleVersion: "1.0.0",
                title: `نبود ویژگی lang در ${relPath}`,
              description: `فایل مشترک ${relPath} تگ <Html> را بدون ویژگی lang رندر می‌کند.`,
              diagnosticLogic: "بررسی <Html> بدون prop lang در _document.",
              impactScope: "shared_template",
              affectedUrls: input.crawledUrls.length > 0 ? [...input.crawledUrls] : ["/"],
              affectedFiles: [makeFileRef(relPath, true)],
              evidence: [
                {
                  kind: "ast",
                  location: relPath,
                  summary: "<Html> بدون ویژگی lang",
                },
              ],
              findingType: "definite",
              confidence: "high",
              severity: "medium",
              seoImpact: "کاهش شفافیت زبان در کل صفحات Pages Router.",
              remediation: 'ویژگی lang="fa" و dir="rtl" را روی <Html> قرار دهید.',
              limitations: null,
            });
          }
          continue;
        }

        const segs = baseNoExt.split("/");
        if (segs[segs.length - 1] === "index") {
          segs.pop();
        }
        const routePattern = segmentsToRoutePattern(segs, false);
        const isDynamic = routePattern.includes("[");
        const matchedUrls = matchCrawledUrlsForRoute(
          routePattern,
          input.crawledUrls,
        );
        const effectiveTargets =
          matchedUrls.length > 0 ? matchedUrls : [routePattern];

        routes.push({
          routePattern,
          filePath: relPath,
          layoutFiles: [],
          isDynamic,
          metadataMode: ast.hasHeadComponent ? "static" : "unknown",
        });

        if (ast.headHasNoindex) {
          findings.push({
            fingerprint: buildFindingFingerprint(
              "NEXTJS_PAGES_HEAD_NOINDEX",
              relPath,
            ),
            ruleId: "NEXTJS_PAGES_HEAD_NOINDEX",
            ruleVersion: "1.0.0",
            title: `تگ noindex درون <Head> در فایل ${relPath}`,
            description: `در فایل ${relPath} متاتگ robots با مقدار noindex دیده شد.`,
            diagnosticLogic: "تشخیص <meta name='robots' content='...noindex...'> درون JSX.",
            impactScope: isDynamic ? "shared_template" : "single_page",
            affectedUrls: effectiveTargets,
            affectedFiles: [makeFileRef(relPath, isDynamic)],
            evidence: [
              {
                kind: "ast",
                location: relPath,
                summary: `مسیر ${routePattern} دارای meta robots noindex`,
              },
            ],
            findingType: "needs_human_review",
            confidence: "high",
            severity: routePattern === "/" ? "critical" : "medium",
            seoImpact: "مانع ایندکس‌شدن صفحات متناظر این فایل می‌شود.",
            remediation: "در صورت عمومی بودن صفحه، مقدار noindex را حذف کنید.",
            limitations: null,
          });
        }
      }
    }

    // 3. Check robots.ts / public/robots.txt and sitemap.ts / public/sitemap.xml
    const robotsFile = allRelFiles.find(
      (f) =>
        f === "src/app/robots.ts" ||
        f === "src/app/robots.js" ||
        f === "app/robots.ts" ||
        f === "app/robots.js",
    );
    const hasPublicRobots = allRelFiles.includes("public/robots.txt");

    if (robotsFile) {
      const code = await fs.readFile(path.join(projectRoot, robotsFile), "utf8");
      if (/disallow\s*:\s*['"]\/['"]/i.test(code)) {
        findings.push({
          fingerprint: buildFindingFingerprint(
            "NEXTJS_CODE_ROBOTS_DISALLOW_ALL",
            robotsFile,
          ),
          ruleId: "NEXTJS_CODE_ROBOTS_DISALLOW_ALL",
          ruleVersion: "1.0.0",
          title: `مسدودسازی کل سایت در ${robotsFile}`,
          description: `فایل ${robotsFile} قانون disallow: "/" را برای خزنده‌ها برمی‌گرداند.`,
          diagnosticLogic: 'تشخیص disallow: "/" در کد تولیدکننده robots.txt.',
          impactScope: "shared_template",
          affectedUrls: input.crawledUrls.length > 0 ? [...input.crawledUrls] : ["/"],
          affectedFiles: [makeFileRef(robotsFile, true)],
          evidence: [
            {
              kind: "config",
              location: robotsFile,
              summary: 'قانون disallow: "/" در کد robots یافت شد.',
            },
          ],
          findingType: "definite",
          confidence: "high",
          severity: "critical",
          seoImpact: "تمامی موتورهای جستجو از خزش سایت منع می‌شوند.",
          remediation:
            "قانون disallow: '/' را به مسیرهای خصوصی (مثل /api/ یا /admin/) محدود کنید.",
          limitations:
            "اگر robots.ts بر اساس متغیر محیطی (مثلاً فقط در staging) شرطی نوشته شده باشد، تنظیمات محیط تولید را بررسی کنید.",
        });
      }
    } else if (!hasPublicRobots) {
      findings.push({
        fingerprint: buildFindingFingerprint(
          "NEXTJS_CODE_MISSING_ROBOTS",
          "missing-robots-code",
        ),
        ruleId: "NEXTJS_CODE_MISSING_ROBOTS",
        ruleVersion: "1.0.0",
        title: "نبود فایل robots.ts یا public/robots.txt در کد منبع",
        description:
          "در پروژه Next.js هیچ فایل app/robots.ts یا public/robots.txt یافت نشد.",
        diagnosticLogic: "جستجوی robots.{ts,js} در app/ و robots.txt در public/.",
        impactScope: "shared_template",
        affectedUrls: ["/robots.txt"],
        affectedFiles: [],
        evidence: [
          {
            kind: "config",
            location: "app/robots.ts | public/robots.txt",
            summary: "هیچ منبع تولید robots.txt در بسته کد یافت نشد.",
          },
        ],
        findingType: "probable",
        confidence: "high",
        severity: "low",
        seoImpact: "فقدان کنترل مسیرهای خزش و معرفی نقشه سایت.",
        remediation:
          "فایل app/robots.ts (یا public/robots.txt) را به پروژه اضافه کنید.",
        limitations: null,
      });
    }

    const hasSitemapCode =
      allRelFiles.some(
        (f) =>
          f === "src/app/sitemap.ts" ||
          f === "src/app/sitemap.js" ||
          f === "app/sitemap.ts" ||
          f === "app/sitemap.js" ||
          f === "public/sitemap.xml",
      );

    if (!hasSitemapCode) {
      findings.push({
        fingerprint: buildFindingFingerprint(
          "NEXTJS_CODE_MISSING_SITEMAP",
          "missing-sitemap-code",
        ),
        ruleId: "NEXTJS_CODE_MISSING_SITEMAP",
        ruleVersion: "1.0.0",
        title: "نبود منبع تولید Sitemap در کد پروژه Next.js",
        description:
          "هیچ فایل app/sitemap.ts یا public/sitemap.xml در کد منبع وجود ندارد.",
        diagnosticLogic: "جستجوی sitemap.{ts,js} در app/ و sitemap.xml در public/.",
        impactScope: "shared_template",
        affectedUrls: ["/sitemap.xml"],
        affectedFiles: [],
        evidence: [
          {
            kind: "config",
            location: "app/sitemap.ts | public/sitemap.xml",
            summary: "فایل تولیدکننده sitemap در پروژه یافت نشد.",
          },
        ],
        findingType: "probable",
        confidence: "medium",
        severity: "medium",
        seoImpact: "کشف کندتر صفحات جدید در موتورهای جستجو.",
        remediation:
          "فایل app/sitemap.ts را برای خروجی داینامیک صفحات قابل ایندکس پیاده‌سازی کنید.",
        limitations:
          "در صورت تولید sitemap در یک سرویس جداگانه یا سرور پروکسی (Nginx)، این هشدار قابل نادیده‌گرفتن است.",
      });
    }

    // 4. Check next.config.* for noindex headers or non-permanent redirects
    const nextConfigFile = allRelFiles.find((f) =>
      /^next\.config\.(ts|mjs|js|cjs)$/.test(f),
    );
    if (nextConfigFile) {
      const cfgCode = await fs.readFile(
        path.join(projectRoot, nextConfigFile),
        "utf8",
      );
      if (/x-robots-tag[\s\S]{0,120}noindex/i.test(cfgCode)) {
        findings.push({
          fingerprint: buildFindingFingerprint(
            "NEXTJS_CONFIG_X_ROBOTS_NOINDEX",
            nextConfigFile,
          ),
          ruleId: "NEXTJS_CONFIG_X_ROBOTS_NOINDEX",
          ruleVersion: "1.0.0",
          title: `هدر X-Robots-Tag: noindex در پیکربندی ${nextConfigFile}`,
          description: `در فایل ${nextConfigFile} پیکربندی هدر X-Robots-Tag شامل noindex شناسایی شد.`,
          diagnosticLogic: "بررسی هدرهای خروجی در next.config.*",
          impactScope: "shared_template",
          affectedUrls: input.crawledUrls.length > 0 ? [...input.crawledUrls] : ["/*"],
          affectedFiles: [makeFileRef(nextConfigFile, true)],
          evidence: [
            {
              kind: "config",
              location: nextConfigFile,
              summary: "هدر X-Robots-Tag همراه با noindex در next.config یافت شد.",
            },
          ],
          findingType: "needs_human_review",
          confidence: "medium",
          severity: "high",
          seoImpact:
            "در صورت اعمال روی مسیرهای عمومی، باعث حذف صفحات از ایندکس گوگل می‌شود.",
          remediation:
            "محدوده source مربوط به این هدر را بررسی کنید تا فقط روی مسیرهای غیرعمومی اعمال شود.",
          limitations: null,
        });
      }

      if (/redirects\s*\([\s\S]{0,400}permanent\s*:\s*false/i.test(cfgCode)) {
        findings.push({
          fingerprint: buildFindingFingerprint(
            "NEXTJS_CONFIG_TEMPORARY_REDIRECT",
            nextConfigFile,
          ),
          ruleId: "NEXTJS_CONFIG_TEMPORARY_REDIRECT",
          ruleVersion: "1.0.0",
          title: `استفاده از ریدایرکت موقت (permanent: false) در ${nextConfigFile}`,
          description: `در تنظیمات redirects فایل ${nextConfigFile} حداقل یک ریدایرکت با permanent: false (کد 307) تعریف شده است.`,
          diagnosticLogic: "تشخیص permanent: false درون redirects() فایل next.config.",
          impactScope: "shared_template",
          affectedUrls: ["/"],
          affectedFiles: [makeFileRef(nextConfigFile, true)],
          evidence: [
            {
              kind: "config",
              location: nextConfigFile,
              summary: "permanent: false در تنظیمات redirects یافت شد.",
            },
          ],
          findingType: "needs_human_review",
          confidence: "high",
          severity: "low",
          seoImpact:
            "ریدایرکت موقت (307) سیگنال انتقال اعتبار دائمی به آدرس جدید را مانند 308/301 منتقل نمی‌کند.",
          remediation:
            "اگر تغییر مسیر دائمی است، permanent: true را تنظیم کنید.",
          limitations: null,
        });
      }
    }

    // 5. Check custom 404 page presence
    const hasCustom404 = allRelFiles.some(
      (f) =>
        f === "src/app/not-found.tsx" ||
        f === "src/app/not-found.jsx" ||
        f === "app/not-found.tsx" ||
        f === "app/not-found.jsx" ||
        f === "src/pages/404.tsx" ||
        f === "pages/404.tsx",
    );
    if (!hasCustom404) {
      findings.push({
        fingerprint: buildFindingFingerprint(
          "NEXTJS_MISSING_CUSTOM_NOT_FOUND",
          "missing-not-found",
        ),
        ruleId: "NEXTJS_MISSING_CUSTOM_NOT_FOUND",
        ruleVersion: "1.0.0",
        title: "نبود صفحه اختصاصی 404 (not-found.tsx)",
        description:
          "فایل اختصاصی not-found.tsx یا pages/404.tsx در پروژه یافت نشد.",
        diagnosticLogic: "بررسی وجود app/not-found.* یا pages/404.*",
        impactScope: "shared_template",
        affectedUrls: ["/404"],
        affectedFiles: [],
        evidence: [
          {
            kind: "config",
            location: "app/not-found.tsx",
            summary: "صفحه خطای 404 اختصاصی در پروژه تعریف نشده است.",
          },
        ],
        findingType: "probable",
        confidence: "high",
        severity: "low",
        seoImpact:
          "کاربرانی که به لینک شکسته می‌رسند راهنمای بازگشت به دسته‌بندی‌ها یا صفحه اصلی را از دست می‌دهند.",
        remediation:
          "یک فایل app/not-found.tsx فارسی همراه با لینک به صفحات اصلی سایت ایجاد کنید.",
        limitations: null,
      });
    }

    return {
      framework: this.framework,
      routes,
      findings,
      warnings,
    };
  }
}
