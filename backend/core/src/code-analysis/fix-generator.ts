import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import type { CodeFixChangeType, FindingRow } from "../db/schema.js";
import type { FindingDraft } from "../domain/types.js";
import { resolveNextJsProjectRoot } from "./nextjs-adapter.js";
import { resolveWordPressProjectRoot } from "./wordpress-adapter.js";

const MAX_FIX_FILE_BYTES = 256 * 1024;
const MAX_GENERATED_FIXES_PER_SNAPSHOT = 15;

export interface CodeFixVerificationReport {
  /** True only when path, AST syntax, preserved exports, and total diff bounds pass static inspection. */
  verified: boolean;
  /** Distinguishes static AST validation from a full TypeScript + Next.js sandbox build. */
  verificationLevel: "static_ast" | "sandbox_build";
  sandboxBuildVerified: boolean;
  pathVerified: boolean;
  syntaxValid: boolean;
  exportsPreserved: boolean;
  minimalDiffOk: boolean;
  totalChangedLines: number;
  sideEffectWarnings: string[];
}

export interface CodeFixProposalDraft {
  findingId: string | null;
  ruleId: string;
  title: string;
  rationale: string;
  filePath: string;
  changeType: CodeFixChangeType;
  originalContent: string | null;
  proposedContent: string;
  unifiedDiff: string;
  baseContentSha256: string | null;
  verification?: CodeFixVerificationReport;
}

export function isSafeRelativeRepoPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/").trim();
  if (!normalized || normalized.startsWith("/") || normalized.includes("\0")) {
    return false;
  }
  const segments = normalized.split("/");
  return !segments.some(
    (s) =>
      s === "" ||
      s === "." ||
      s === ".." ||
      s === ".git" ||
      s === "node_modules" ||
      s === ".next",
  );
}

/**
 * Computes a readable Git-style unified diff between `before` and `after` strings.
 */
export function buildUnifiedDiff(
  filePath: string,
  before: string | null,
  after: string,
): string {
  const beforeLines = before === null ? [] : before.replace(/\r\n/g, "\n").split("\n");
  const afterLines = after.replace(/\r\n/g, "\n").split("\n");

  const header = [
    before === null ? "--- /dev/null" : `--- a/${filePath}`,
    `+++ b/${filePath}`,
  ];

  if (before === null) {
    return [
      ...header,
      `@@ -0,0 +1,${afterLines.length} @@`,
      ...afterLines.map((l) => `+${l}`),
    ].join("\n");
  }

  let prefixLen = 0;
  const minLen = Math.min(beforeLines.length, afterLines.length);
  while (
    prefixLen < minLen &&
    beforeLines[prefixLen] === afterLines[prefixLen]
  ) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < beforeLines.length - prefixLen &&
    suffixLen < afterLines.length - prefixLen &&
    beforeLines[beforeLines.length - 1 - suffixLen] ===
      afterLines[afterLines.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const contextLines = 3;
  const hunkStartBefore = Math.max(0, prefixLen - contextLines);
  const hunkEndBefore = Math.min(
    beforeLines.length,
    beforeLines.length - suffixLen + contextLines,
  );
  const hunkStartAfter = Math.max(0, prefixLen - contextLines);
  const hunkEndAfter = Math.min(
    afterLines.length,
    afterLines.length - suffixLen + contextLines,
  );

  const lines: string[] = [
    ...header,
    `@@ -${hunkStartBefore + 1},${Math.max(0, hunkEndBefore - hunkStartBefore)} +${hunkStartAfter + 1},${Math.max(0, hunkEndAfter - hunkStartAfter)} @@`,
  ];

  for (let i = hunkStartBefore; i < prefixLen; i += 1) {
    lines.push(` ${beforeLines[i]}`);
  }
  for (let i = prefixLen; i < beforeLines.length - suffixLen; i += 1) {
    lines.push(`-${beforeLines[i]}`);
  }
  for (let i = prefixLen; i < afterLines.length - suffixLen; i += 1) {
    lines.push(`+${afterLines[i]}`);
  }
  for (let i = beforeLines.length - suffixLen; i < hunkEndBefore; i += 1) {
    lines.push(` ${beforeLines[i]}`);
  }

  return lines.join("\n");
}

function sha256Text(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function validateTypeScriptOrJsxSyntax(filePath: string, code: string): boolean {
  const ext = path.posix.extname(filePath).toLowerCase();
  if (![".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
    return true;
  }
  const scriptKind =
    ext === ".tsx"
      ? ts.ScriptKind.TSX
      : ext === ".jsx"
        ? ts.ScriptKind.JSX
        : ext === ".ts"
          ? ts.ScriptKind.TS
          : ts.ScriptKind.JS;

  const sf = ts.createSourceFile(
    filePath,
    code,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  ) as ts.SourceFile & { parseDiagnostics?: ReadonlyArray<ts.Diagnostic> };

  return !sf.parseDiagnostics || sf.parseDiagnostics.length === 0;
}

function extractTopLevelExportNames(filePath: string, code: string): Set<string> {
  const exportsSet = new Set<string>();
  const ext = path.posix.extname(filePath).toLowerCase();
  if (![".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
    return exportsSet;
  }
  const scriptKind =
    ext === ".tsx"
      ? ts.ScriptKind.TSX
      : ext === ".jsx"
        ? ts.ScriptKind.JSX
        : ext === ".ts"
          ? ts.ScriptKind.TS
          : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(
    filePath,
    code,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  for (const stmt of sf.statements) {
    const mods = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
    const hasExport = mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const hasDefault = mods?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
    if (hasDefault) exportsSet.add("default");
    if (!hasExport) continue;
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      exportsSet.add(stmt.name.text);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) exportsSet.add(decl.name.text);
      }
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      exportsSet.add(stmt.name.text);
    }
  }
  return exportsSet;
}

/**
 * Verifies patch safety invariants before persisting or approving a code fix proposal:
 * safe repo path, valid TypeScript/JSX AST syntax, preserved exports, minimal diff bounds,
 * and absence of high-risk side effects.
 */
export function verifyCodeFixProposalSafety(
  proposal: Pick<
    CodeFixProposalDraft,
    "filePath" | "changeType" | "originalContent" | "proposedContent" | "unifiedDiff"
  >,
  options?: { allowedProjectFiles?: ReadonlySet<string> },
): CodeFixVerificationReport {
  const sideEffectWarnings: string[] = [];
  const pathVerified =
    isSafeRelativeRepoPath(proposal.filePath) &&
    (!options?.allowedProjectFiles ||
      proposal.changeType === "create" ||
      options.allowedProjectFiles.has(proposal.filePath));

  if (!pathVerified) {
    sideEffectWarnings.push(`مسیر فایل (${proposal.filePath}) خارج از محدوده مجاز پروژه است.`);
  }

  const syntaxValid =
    proposal.proposedContent.trim().length > 0 &&
    validateTypeScriptOrJsxSyntax(proposal.filePath, proposal.proposedContent);
  if (!syntaxValid) {
    sideEffectWarnings.push("کد پیشنهادی از نظر نحوی (AST/Syntax) معتبر نیست.");
  }

  let exportsPreserved = true;
  if (proposal.changeType === "modify" && proposal.originalContent !== null) {
    const beforeExports = extractTopLevelExportNames(
      proposal.filePath,
      proposal.originalContent,
    );
    const afterExports = extractTopLevelExportNames(
      proposal.filePath,
      proposal.proposedContent,
    );
    for (const expName of beforeExports) {
      if (!afterExports.has(expName)) {
        exportsPreserved = false;
        sideEffectWarnings.push(
          `اثر جانبی مخرب: export «${expName}» از فایل ${proposal.filePath} حذف شده است.`,
        );
      }
    }
  }

  let minimalDiffOk = true;
  const diffLines = proposal.unifiedDiff.split(/\r?\n/);
  const removedCount = diffLines.filter(
    (l) => l.startsWith("-") && !l.startsWith("---"),
  ).length;
  const addedCount = diffLines.filter(
    (l) => l.startsWith("+") && !l.startsWith("+++"),
  ).length;
  const totalChangedLines = removedCount + addedCount;

  if (proposal.changeType === "modify") {
    if (proposal.originalContent === null || proposal.originalContent === proposal.proposedContent) {
      minimalDiffOk = false;
      sideEffectWarnings.push("تغییر مؤثری نسبت به فایل اصلی وجود ندارد.");
    } else {
      const origLineCount = proposal.originalContent.split(/\r?\n/).length;
      const maxAllowedRemovals = Math.max(15, Math.ceil(origLineCount * 0.45));
      const maxAllowedChangedLines = Math.max(40, Math.ceil(origLineCount * 0.85) + 15);
      const maxDiffChars = 24_000;
      if (removedCount > maxAllowedRemovals) {
        minimalDiffOk = false;
        sideEffectWarnings.push(
          `تعداد خطوط حذف‌شده (${removedCount}) فراتر از حد پچ مینیمال (${maxAllowedRemovals}) است.`,
        );
      } else if (totalChangedLines > maxAllowedChangedLines || proposal.unifiedDiff.length > maxDiffChars) {
        minimalDiffOk = false;
        sideEffectWarnings.push(
          `حجم کل تغییرات پچ (${totalChangedLines} خط / ${proposal.unifiedDiff.length} کاراکتر) فراتر از سقف مجاز است.`,
        );
      }
    }
  } else if (totalChangedLines > 250 || proposal.unifiedDiff.length > 24_000) {
    minimalDiffOk = false;
    sideEffectWarnings.push(
      `حجم فایل جدید (${totalChangedLines} خط) فراتر از سقف مجاز پچ است.`,
    );
  }

  if (
    proposal.originalContent !== null &&
    !/['"]use client['"]/.test(proposal.originalContent) &&
    /^\s*['"]use client['"]/m.test(proposal.proposedContent)
  ) {
    sideEffectWarnings.push("تبدیل غیرمجاز فایل سرور به 'use client' شناسایی شد.");
  }

  if (
    (proposal.originalContent === null || !/\beval\s*\(/.test(proposal.originalContent)) &&
    /\beval\s*\(/.test(proposal.proposedContent)
  ) {
    sideEffectWarnings.push("الگوی ناامن eval() در کد پیشنهادی مشاهده شد.");
  }

  return {
    verified:
      pathVerified &&
      syntaxValid &&
      exportsPreserved &&
      minimalDiffOk &&
      sideEffectWarnings.length === 0,
    verificationLevel: "static_ast",
    sandboxBuildVerified: false,
    pathVerified,
    syntaxValid,
    exportsPreserved,
    minimalDiffOk,
    totalChangedLines,
    sideEffectWarnings,
  };
}

function insertHtmlLangAttribute(
  filePath: string,
  code: string,
  targetTagName: "html" | "Html",
): string | null {
  const sf = ts.createSourceFile(
    filePath,
    code,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX,
  );

  let openingTag: ts.JsxOpeningLikeElement | null = null;

  function visit(node: ts.Node): void {
    if (openingTag) return;
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === targetTagName
    ) {
      openingTag = node;
      return;
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  if (!openingTag) return null;

  const el = openingTag as ts.JsxOpeningLikeElement;
  let hasLang = false;
  let hasDir = false;
  for (const attr of el.attributes.properties) {
    if (ts.isJsxAttribute(attr) && ts.isIdentifier(attr.name)) {
      if (attr.name.text === "lang") hasLang = true;
      if (attr.name.text === "dir") hasDir = true;
    }
  }
  if (hasLang) return null;

  const insertPos = el.tagName.getEnd();
  const attrText = hasDir ? ' lang="fa"' : ' lang="fa" dir="rtl"';
  const nextCode = `${code.slice(0, insertPos)}${attrText}${code.slice(insertPos)}`;
  return validateTypeScriptOrJsxSyntax(filePath, nextCode) ? nextCode : null;
}

function buildHumanRouteLabel(routeUrlOrPattern: string): string {
  try {
    const pathname = new URL(routeUrlOrPattern).pathname;
    if (pathname === "/" || pathname === "") return "صفحه اصلی";
    const lastSeg = decodeURIComponent(
      pathname.split("/").filter(Boolean).pop() ?? "",
    );
    return lastSeg.replace(/[-_]+/g, " ").trim() || "صفحه سایت";
  } catch {
    if (routeUrlOrPattern === "/" || routeUrlOrPattern === "") {
      return "صفحه اصلی";
    }
    const lastSeg = routeUrlOrPattern
      .split("/")
      .filter(Boolean)
      .pop()
      ?.replace(/\[|\]/g, "");
    return (lastSeg ?? "صفحه سایت").replace(/[-_]+/g, " ").trim() || "صفحه سایت";
  }
}

function insertPageMetadataExport(
  filePath: string,
  code: string,
  routeHint: string,
  siteDomain: string,
): string | null {
  if (/^\s*['"]use client['"]/m.test(code)) {
    return null;
  }

  const sf = ts.createSourceFile(
    filePath,
    code,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX,
  );

  for (const stmt of sf.statements) {
    if (
      ts.isVariableStatement(stmt) &&
      stmt.declarationList.declarations.some(
        (d) => ts.isIdentifier(d.name) && d.name.text === "metadata",
      )
    ) {
      return null;
    }
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === "generateMetadata") {
      return null;
    }
  }

  const isTs = filePath.endsWith(".ts") || filePath.endsWith(".tsx");
  const hasMetadataImport = /import\s+type\s*\{\s*Metadata\b|import\s*\{[^}]*\bMetadata\b/m.test(
    code,
  );
  const label = buildHumanRouteLabel(routeHint);
  const safeTitle = `${label} | ${siteDomain}`.replace(/"/g, '\\"');
  const safeDescription = `اطلاعات، خدمات و جزئیات مرتبط با ${label} در ${siteDomain}.`.replace(
    /"/g,
    '\\"',
  );

  const exportBlock = isTs
    ? `export const metadata: Metadata = {\n  title: "${safeTitle}",\n  description: "${safeDescription}",\n};\n\n`
    : `export const metadata = {\n  title: "${safeTitle}",\n  description: "${safeDescription}",\n};\n\n`;

  // Place import at very top (preserving any leading comment? after last import if imports exist)
  const importStmts = sf.statements.filter((s) => ts.isImportDeclaration(s));
  const lastImportEnd =
    importStmts.length > 0 ? importStmts[importStmts.length - 1]!.getEnd() : 0;

  let nextCode: string;
  if (lastImportEnd > 0) {
    const importLine =
      isTs && !hasMetadataImport ? '\nimport type { Metadata } from "next";' : "";
    nextCode = `${code.slice(0, lastImportEnd)}${importLine}\n\n${exportBlock}${code.slice(lastImportEnd).replace(/^\s*\n*/, "")}`;
  } else {
    const importLine =
      isTs && !hasMetadataImport ? 'import type { Metadata } from "next";\n\n' : "";
    nextCode = `${importLine}${exportBlock}${code}`;
  }

  return validateTypeScriptOrJsxSyntax(filePath, nextCode) ? nextCode : null;
}

function patchPermanentRedirectsInConfig(
  filePath: string,
  code: string,
): string | null {
  if (!/permanent\s*:\s*false/.test(code)) {
    return null;
  }
  const nextCode = code.replace(/(\bpermanent\s*:\s*)false\b/g, "$1true");
  if (nextCode === code) return null;
  return validateTypeScriptOrJsxSyntax(filePath, nextCode) ? nextCode : null;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readSafeRepoFile(
  projectRoot: string,
  relPath: string,
): Promise<string | null> {
  if (!isSafeRelativeRepoPath(relPath)) return null;
  const full = path.resolve(projectRoot, relPath);
  const relBack = path.relative(projectRoot, full);
  if (relBack.startsWith("..") || path.isAbsolute(relBack)) {
    return null;
  }
  try {
    const stat = await fs.stat(full);
    if (!stat.isFile() || stat.size > MAX_FIX_FILE_BYTES) return null;
    return await fs.readFile(full, "utf8");
  } catch {
    return null;
  }
}

/**
 * Generates deterministic, human-reviewable AST code fix proposals and unified diffs
 * directly from the extracted repository directory before temp cleanup.
 */
export async function generateNextJsFixProposals(params: {
  extractedDir: string;
  findings: ReadonlyArray<
    Pick<FindingDraft, "ruleId" | "affectedFiles" | "affectedUrls"> & {
      id?: string;
    }
  >;
  siteBaseUrl: string;
  discoveredRoutes?: ReadonlyArray<string> | undefined;
}): Promise<CodeFixProposalDraft[]> {
  const projectRoot = await resolveNextJsProjectRoot(params.extractedDir);
  const proposals: CodeFixProposalDraft[] = [];
  const seenTargets = new Set<string>();

  let origin = params.siteBaseUrl.replace(/\/+$/, "");
  let siteDomain = origin;
  try {
    const u = new URL(origin);
    origin = u.origin;
    siteDomain = u.hostname;
  } catch {
    // keep raw origin
  }

  const appPrefix = (await pathExists(path.join(projectRoot, "src", "app")))
    ? "src/app"
    : (await pathExists(path.join(projectRoot, "app")))
      ? "app"
      : null;

  for (const finding of params.findings) {
    if (proposals.length >= MAX_GENERATED_FIXES_PER_SNAPSHOT) break;

    const primaryFile = finding.affectedFiles[0]?.filePath;

    if (
      finding.ruleId === "NEXTJS_ROOT_LAYOUT_MISSING_HTML_LANG" &&
      primaryFile &&
      !seenTargets.has(`${finding.ruleId}:${primaryFile}`)
    ) {
      const original = await readSafeRepoFile(projectRoot, primaryFile);
      if (original !== null) {
        const updated = insertHtmlLangAttribute(primaryFile, original, "html");
        if (updated) {
          seenTargets.add(`${finding.ruleId}:${primaryFile}`);
          proposals.push({
            findingId: finding.id ?? null,
            ruleId: finding.ruleId,
            title: `افزودن ویژگی lang="fa" و dir="rtl" در ${primaryFile}`,
            rationale:
              "تنظیم صریح زبان و جهت در تگ ریشه <html> برای موتورهای جستجو و دسترسی‌پذیری الزامی است.",
            filePath: primaryFile,
            changeType: "modify",
            originalContent: original,
            proposedContent: updated,
            unifiedDiff: buildUnifiedDiff(primaryFile, original, updated),
            baseContentSha256: sha256Text(original),
          });
        }
      }
      continue;
    }

    if (
      finding.ruleId === "NEXTJS_DOCUMENT_MISSING_HTML_LANG" &&
      primaryFile &&
      !seenTargets.has(`${finding.ruleId}:${primaryFile}`)
    ) {
      const original = await readSafeRepoFile(projectRoot, primaryFile);
      if (original !== null) {
        const updated = insertHtmlLangAttribute(primaryFile, original, "Html");
        if (updated) {
          seenTargets.add(`${finding.ruleId}:${primaryFile}`);
          proposals.push({
            findingId: finding.id ?? null,
            ruleId: finding.ruleId,
            title: `افزودن ویژگی lang="fa" و dir="rtl" در ${primaryFile}`,
            rationale:
              "در Pages Router تگ <Html> در _document.tsx زبان پایه خروجی کل سایت را مشخص می‌کند.",
            filePath: primaryFile,
            changeType: "modify",
            originalContent: original,
            proposedContent: updated,
            unifiedDiff: buildUnifiedDiff(primaryFile, original, updated),
            baseContentSha256: sha256Text(original),
          });
        }
      }
      continue;
    }

    if (
      finding.ruleId === "NEXTJS_PAGE_MISSING_METADATA" &&
      primaryFile &&
      !seenTargets.has(`${finding.ruleId}:${primaryFile}`)
    ) {
      const original = await readSafeRepoFile(projectRoot, primaryFile);
      if (original !== null) {
        const updated = insertPageMetadataExport(
          primaryFile,
          original,
          finding.affectedUrls[0] ?? primaryFile,
          siteDomain,
        );
        if (updated) {
          seenTargets.add(`${finding.ruleId}:${primaryFile}`);
          proposals.push({
            findingId: finding.id ?? null,
            ruleId: finding.ruleId,
            title: `افزودن metadata اختصاصی (title و description) در ${primaryFile}`,
            rationale:
              "تعریف metadata اختصاصی در App Router مانع استفاده از عنوان و توضیحات پیش‌فرض یا تکراری در نتایج گوگل می‌شود.",
            filePath: primaryFile,
            changeType: "modify",
            originalContent: original,
            proposedContent: updated,
            unifiedDiff: buildUnifiedDiff(primaryFile, original, updated),
            baseContentSha256: sha256Text(original),
          });
        }
      }
      continue;
    }

    if (
      finding.ruleId === "NEXTJS_CONFIG_TEMPORARY_REDIRECT" &&
      primaryFile &&
      !seenTargets.has(`${finding.ruleId}:${primaryFile}`)
    ) {
      const original = await readSafeRepoFile(projectRoot, primaryFile);
      if (original !== null) {
        const updated = patchPermanentRedirectsInConfig(primaryFile, original);
        if (updated) {
          seenTargets.add(`${finding.ruleId}:${primaryFile}`);
          proposals.push({
            findingId: finding.id ?? null,
            ruleId: finding.ruleId,
            title: `تبدیل ریدایرکت موقت به دائمی (permanent: true) در ${primaryFile}`,
            rationale:
              "ریدایرکت‌های دائمی (308/301) اعتبار سئو را بهتر به نشانی مقصد منتقل می‌کنند.",
            filePath: primaryFile,
            changeType: "modify",
            originalContent: original,
            proposedContent: updated,
            unifiedDiff: buildUnifiedDiff(primaryFile, original, updated),
            baseContentSha256: sha256Text(original),
          });
        }
      }
      continue;
    }

    if (
      finding.ruleId === "NEXTJS_CODE_MISSING_ROBOTS" &&
      appPrefix &&
      !seenTargets.has(finding.ruleId)
    ) {
      const targetPath = `${appPrefix}/robots.ts`;
      const existing = await readSafeRepoFile(projectRoot, targetPath);
      if (existing === null) {
        const proposed = [
          'import type { MetadataRoute } from "next";',
          "",
          "export default function robots(): MetadataRoute.Robots {",
          "  return {",
          "    rules: [",
          "      {",
          '        userAgent: "*",',
          '        allow: "/",',
          '        disallow: ["/api/"],',
          "      },",
          "    ],",
          `    sitemap: "${origin}/sitemap.xml",`,
          "  };",
          "}",
          "",
        ].join("\n");
        if (validateTypeScriptOrJsxSyntax(targetPath, proposed)) {
          seenTargets.add(finding.ruleId);
          proposals.push({
            findingId: finding.id ?? null,
            ruleId: finding.ruleId,
            title: `ایجاد فایل ${targetPath} همراه با لینک Sitemap`,
            rationale:
              "فایل robots.ts استاندارد App Router مسیرهای مجاز خزش و آدرس نقشه سایت را به گوگل معرفی می‌کند.",
            filePath: targetPath,
            changeType: "create",
            originalContent: null,
            proposedContent: proposed,
            unifiedDiff: buildUnifiedDiff(targetPath, null, proposed),
            baseContentSha256: null,
          });
        }
      }
      continue;
    }

    if (
      finding.ruleId === "NEXTJS_CODE_MISSING_SITEMAP" &&
      appPrefix &&
      !seenTargets.has(finding.ruleId)
    ) {
      const targetPath = `${appPrefix}/sitemap.ts`;
      const existing = await readSafeRepoFile(projectRoot, targetPath);
      if (existing === null) {
        const staticRoutes = Array.from(
          new Set(
            ["/", ...(params.discoveredRoutes ?? [])].filter(
              (r) =>
                r.startsWith("/") &&
                !r.includes("[") &&
                !r.startsWith("/api"),
            ),
          ),
        ).slice(0, 30);

        const entriesCode = staticRoutes
          .map(
            (route) =>
              `    {\n      url: "${origin}${route === "/" ? "" : route}",\n      lastModified: new Date(),\n      changeFrequency: "weekly",\n      priority: ${route === "/" ? "1.0" : "0.7"},\n    }`,
          )
          .join(",\n");

        const proposed = [
          'import type { MetadataRoute } from "next";',
          "",
          "export default function sitemap(): MetadataRoute.Sitemap {",
          "  return [",
          entriesCode,
          "  ];",
          "}",
          "",
        ].join("\n");

        if (validateTypeScriptOrJsxSyntax(targetPath, proposed)) {
          seenTargets.add(finding.ruleId);
          proposals.push({
            findingId: finding.id ?? null,
            ruleId: finding.ruleId,
            title: `ایجاد فایل ${targetPath} برای تولید Sitemap استاندارد`,
            rationale: `شامل ${staticRoutes.length} مسیر استاتیک شناسایی‌شده در کد برای ایندکس سریع‌تر در سرچ کنسول.`,
            filePath: targetPath,
            changeType: "create",
            originalContent: null,
            proposedContent: proposed,
            unifiedDiff: buildUnifiedDiff(targetPath, null, proposed),
            baseContentSha256: null,
          });
        }
      }
      continue;
    }

    if (
      finding.ruleId === "NEXTJS_MISSING_CUSTOM_NOT_FOUND" &&
      appPrefix &&
      !seenTargets.has(finding.ruleId)
    ) {
      const targetPath = `${appPrefix}/not-found.tsx`;
      const existing = await readSafeRepoFile(projectRoot, targetPath);
      if (existing === null) {
        const proposed = [
          'import Link from "next/link";',
          "",
          "export default function NotFound() {",
          "  return (",
          '    <main style={{ maxWidth: "680px", margin: "64px auto", padding: "0 20px", textAlign: "center" }}>',
          "      <h1>صفحه مورد نظر یافت نشد (۴۰۴)</h1>",
          "      <p>نشانی واردشده وجود ندارد یا به مسیر جدیدی منتقل شده است.</p>",
          '      <Link href="/">بازگشت به صفحه اصلی</Link>',
          "    </main>",
          "  );",
          "}",
          "",
        ].join("\n");

        if (validateTypeScriptOrJsxSyntax(targetPath, proposed)) {
          seenTargets.add(finding.ruleId);
          proposals.push({
            findingId: finding.id ?? null,
            ruleId: finding.ruleId,
            title: `ایجاد صفحه اختصاصی ۴۰۴ در ${targetPath}`,
            rationale:
              "ارائه صفحه ۴۰۴ اختصاصی و لینک بازگشت به صفحه اصلی تجربه کاربر و پیمایش داخلی خزنده را بهبود می‌دهد.",
            filePath: targetPath,
            changeType: "create",
            originalContent: null,
            proposedContent: proposed,
            unifiedDiff: buildUnifiedDiff(targetPath, null, proposed),
            baseContentSha256: null,
          });
        }
      }
    }
  }

  return proposals
    .map((p) => ({ ...p, verification: verifyCodeFixProposalSafety(p) }))
    .filter((p) => p.verification?.verified);
}

/**
 * Generates deterministic, human-reviewable code fix proposals and unified diffs
 * for WordPress themes, `.htaccess`, `robots.txt`, and WooCommerce templates.
 */
export async function generateWordPressFixProposals(params: {
  extractedDir: string;
  findings: ReadonlyArray<
    Pick<FindingDraft, "ruleId" | "affectedFiles" | "affectedUrls"> & {
      id?: string;
    }
  >;
  siteBaseUrl: string;
}): Promise<CodeFixProposalDraft[]> {
  const projectRoot = await resolveWordPressProjectRoot(params.extractedDir);
  const proposals: CodeFixProposalDraft[] = [];
  const seenTargets = new Set<string>();

  const makeModifyProposal = (
    finding: { id?: string; ruleId: string },
    title: string,
    rationale: string,
    filePath: string,
    original: string,
    updated: string,
  ): CodeFixProposalDraft => ({
    findingId: finding.id ?? null,
    ruleId: finding.ruleId,
    title,
    rationale,
    filePath,
    changeType: "modify",
    originalContent: original,
    proposedContent: updated,
    unifiedDiff: buildUnifiedDiff(filePath, original, updated),
    baseContentSha256: sha256Text(original),
  });

  for (const finding of params.findings) {
    if (proposals.length >= MAX_GENERATED_FIXES_PER_SNAPSHOT) break;
    const primaryFile = finding.affectedFiles[0]?.filePath;
    if (!primaryFile || seenTargets.has(`${finding.ruleId}:${primaryFile}`)) {
      continue;
    }

    const original = await readSafeRepoFile(projectRoot, primaryFile);
    if (original === null) continue;

    if (finding.ruleId === "WP_THEME_MISSING_HTML_LANG") {
      const replacementAttr = primaryFile.toLowerCase().endsWith(".php")
        ? "<html <?php language_attributes(); ?>"
        : '<html lang="fa" dir="rtl"';
      const updated = original.replace(
        /<html(?=\s|>)(?![^>]*(?:\blang\s*=|\blanguage_attributes\s*\())/i,
        replacementAttr,
      );
      if (updated !== original) {
        seenTargets.add(`${finding.ruleId}:${primaryFile}`);
        proposals.push(
          makeModifyProposal(
            finding,
            `افزودن ویژگی زبان استاندارد به تگ <html> در ${primaryFile}`,
            "تنظیم language_attributes() / lang باعث شناسایی دقیق زبان فارسی و جهت RTL در موتورهای جستجو می‌شود.",
            primaryFile,
            original,
            updated,
          ),
        );
      }
      continue;
    }

    if (finding.ruleId === "WP_ROBOTS_DISALLOW_ALL") {
      const hasSitemap = /^\s*Sitemap:/im.test(original);
      const origin = params.siteBaseUrl.replace(/\/+$/, "");
      const updated = original.replace(
        /^(User-agent:\s*\*[\s\S]{0,200}?)^[ \t]*Disallow:\s*\/\s*$/im,
        (_m, prefix: string) =>
          `${prefix}Allow: /\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php${hasSitemap ? "" : `\nSitemap: ${origin}/sitemap_index.xml`}`,
      );
      if (updated !== original) {
        seenTargets.add(`${finding.ruleId}:${primaryFile}`);
        proposals.push(
          makeModifyProposal(
            finding,
            `رفع مسدودسازی خزنده و تنظیم استاندارد ${primaryFile}`,
            "حذف قانون Disallow: / تا خزنده‌های گوگل بتوانند برگه‌ها و محصولات فروشگاه را خزش و ایندکس کنند.",
            primaryFile,
            original,
            updated,
          ),
        );
      }
      continue;
    }

    if (finding.ruleId === "WP_HTACCESS_TEMPORARY_REDIRECT") {
      const updated = original
        .replace(/(\[[^\]]*\b)R=302(\b[^\]]*\])/gi, "$1R=301$2")
        .replace(/^([ \t]*Redirect)Temp\b/gim, "$1Permanent")
        .replace(/^([ \t]*Redirect\s+)302\b/gim, "$1 301");
      if (updated !== original) {
        seenTargets.add(`${finding.ruleId}:${primaryFile}`);
        proposals.push(
          makeModifyProposal(
            finding,
            `تبدیل ریدایرکت ۳۰۲ به ۳۰۱ دائمی در ${primaryFile}`,
            "انتقال اعتبار سئو در ریدایرکت‌های همیشگی مستلزم وضعیت 301 در .htaccess است.",
            primaryFile,
            original,
            updated,
          ),
        );
      }
      continue;
    }

    if (finding.ruleId === "WP_HEADER_HARDCODED_NOINDEX") {
      const updated = original.replace(
        /^[ \t]*<meta\b[^>\n]*(?:name\s*=\s*["']robots["'][^>\n]*content\s*=\s*["'][^"'\n]*\bnoindex\b|content\s*=\s*["'][^"'\n]*\bnoindex\b[^>\n]*name\s*=\s*["']robots["'])[^>\n]*>[ \t]*(?:\r?\n)?/im,
        "",
      );
      if (updated !== original && updated.trim().length > 0) {
        seenTargets.add(`${finding.ruleId}:${primaryFile}`);
        proposals.push(
          makeModifyProposal(
            finding,
            `حذف متا تگ ثابت noindex از ${primaryFile}`,
            "برداشتن تگ noindex اجباری از قالب مشترک تا صفحات اصلی و محصولات امکان ایندکس شدن داشته باشند.",
            primaryFile,
            original,
            updated,
          ),
        );
      }
      continue;
    }

    if (finding.ruleId === "WP_MISSING_WP_HEAD_OR_FOOTER") {
      const lowerBase = path.posix.basename(primaryFile.toLowerCase());
      let updated = original;
      if (lowerBase === "header.php" && !/\bwp_head\s*\(/.test(original)) {
        updated = original.replace(/([ \t]*)<\/head>/i, "$1<?php wp_head(); ?>\n$1</head>");
      } else if (lowerBase === "footer.php" && !/\bwp_footer\s*\(/.test(original)) {
        updated = original.replace(/([ \t]*)<\/body>/i, "$1<?php wp_footer(); ?>\n$1</body>");
      }
      if (updated !== original) {
        seenTargets.add(`${finding.ruleId}:${primaryFile}`);
        proposals.push(
          makeModifyProposal(
            finding,
            `افزودن هوک ضروری ${lowerBase === "header.php" ? "wp_head()" : "wp_footer()"} در ${primaryFile}`,
            "هوک‌های استاندارد وردپرس برای تزریق خودکار عنوان، متا، canonical و داده‌های ساختاریافته الزامی هستند.",
            primaryFile,
            original,
            updated,
          ),
        );
      }
    }
  }

  return proposals
    .map((p) => ({ ...p, verification: verifyCodeFixProposalSafety(p) }))
    .filter((p) => p.verification?.verified);
}

export function matchPersistedFindingsToProposals(
  proposals: ReadonlyArray<CodeFixProposalDraft>,
  persistedFindings: ReadonlyArray<Pick<FindingRow, "id" | "ruleId" | "affectedFiles">>,
): CodeFixProposalDraft[] {
  return proposals.map((p) => {
    if (p.findingId) return p;
    const match = persistedFindings.find((f) => {
      if (f.ruleId !== p.ruleId) return false;
      if (f.affectedFiles.length === 0) return true;
      return f.affectedFiles.some((af) => af.filePath === p.filePath);
    });
    return {
      ...p,
      findingId: match?.id ?? null,
    };
  });
}
