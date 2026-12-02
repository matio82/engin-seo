import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import yazl from "yazl";
import {
  AnalyzeZipService,
  AuthService,
  classifyDiagnosticLayer,
  classifyHealthCategory,
  CodeFixService,
  computeAuditHealthScore,
  createDatabaseConnection,
  NextJsCodeAnalyzerAdapter,
  runMigrations,
  TenantRepository,
  WordPressCodeAnalyzerAdapter,
  type DatabaseConnection,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

function buildZipBuffer(
  entries: Array<{ path: string; content: string }>,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const zipfile = new yazl.ZipFile();
    for (const entry of entries) {
      zipfile.addBuffer(Buffer.from(entry.content, "utf8"), entry.path);
    }
    const chunks: Buffer[] = [];
    zipfile.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zipfile.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zipfile.outputStream.on("error", reject);
    zipfile.end();
  });
}

describe("Stage 14: WordPress & WooCommerce Static Code Analyzer Adapter", () => {
  let conn: DatabaseConnection;
  let authService: AuthService;
  let tenantRepo: TenantRepository;
  let analyzeZipService: AnalyzeZipService;
  let codeFixService: CodeFixService;

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
    authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    tenantRepo = new TenantRepository(conn.db);
    analyzeZipService = new AnalyzeZipService(conn.db);
    codeFixService = new CodeFixService(conn.db);
  });

  afterEach(async () => {
    await conn.close();
  });

  it("detects all 12 WordPress/WooCommerce SEO rules accurately while avoiding false positives on Next.js or commented/guarded code", async () => {
    const wpAdapter = new WordPressCodeAnalyzerAdapter();
    const nextAdapter = new NextJsCodeAnalyzerAdapter();

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "seo-wp-test-"));
    const wpDir = path.join(tmpRoot, "wp-store-main");
    const nextDir = path.join(tmpRoot, "next-only");

    try {
      await fs.mkdir(path.join(wpDir, "wp-content", "themes", "shop-fa", "woocommerce"), {
        recursive: true,
      });
      await fs.mkdir(nextDir, { recursive: true });
      await fs.writeFile(
        path.join(nextDir, "package.json"),
        JSON.stringify({ name: "next-site", dependencies: { next: "16.0.0" } }),
        "utf8",
      );

      // WordPress must NOT falsely match pure Next.js
      expect((await wpAdapter.detect(nextDir)).matched).toBe(false);
      // Next.js must NOT falsely match WordPress
      expect((await nextAdapter.detect(wpDir)).matched).toBe(false);

      await fs.writeFile(
        path.join(wpDir, "wp-config.php"),
        `<?php\ndefine('WP_HOME', 'http://localhost:8080');\ndefine('WP_SITEURL', 'http://localhost:8080');\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(wpDir, "robots.txt"),
        `User-agent: *\nDisallow: /\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(wpDir, ".htaccess"),
        `RewriteEngine On\nRewriteRule ^old-product$ /new-product [R=302,L]\n`,
        "utf8",
      );

      const themeDir = path.join(wpDir, "wp-content", "themes", "shop-fa");
      await fs.writeFile(
        path.join(themeDir, "style.css"),
        `/*\nTheme Name: Shop Farsi\nVersion: 1.0.0\n*/\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(themeDir, "header.php"),
        `<!doctype html>
<html>
<head>
  <title>فروشگاه ثابت</title>
  <meta name="robots" content="noindex, nofollow" />
  <link rel="canonical" href="https://kala-wp.ir/" />
</head>
<body>
  <h1 class="site-logo"><a href="/">فروشگاه</a></h1>
`,
        "utf8",
      );
      await fs.writeFile(
        path.join(themeDir, "footer.php"),
        `<footer>کپی رایت</footer>\n</body>\n</html>\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(themeDir, "functions.php"),
        `<?php
add_action('init', function() {
  remove_action('wp_footer', array(WC_Structured_Data::class, 'output_structured_data'));
});
`,
        "utf8",
      );
      await fs.writeFile(
        path.join(themeDir, "front-page.php"),
        `<?php get_header(); ?><main>خانه</main><?php get_footer(); ?>`,
        "utf8",
      );
      await fs.writeFile(
        path.join(themeDir, "woocommerce", "archive-product.php"),
        `<?php get_header(); ?><section>فروشگاه</section><?php get_footer(); ?>`,
        "utf8",
      );
      await fs.writeFile(
        path.join(themeDir, "woocommerce", "single-product.php"),
        `<?php get_header(); ?><section>محصول</section><?php get_footer(); ?>`,
        "utf8",
      );
      await fs.writeFile(
        path.join(themeDir, "woocommerce", "content-product.php"),
        `<li class="product">
  <h1><?php the_title(); ?></h1>
  <a href="/shop/?add-to-cart=99" class="button">افزودن به سبد</a>
</li>
`,
        "utf8",
      );

      const detectRes = await wpAdapter.detect(wpDir);
      expect(detectRes.matched).toBe(true);
      expect(detectRes.reason).toContain("WordPress");
      expect(detectRes.reason).toContain("WooCommerce");

      const result = await wpAdapter.analyze({
        siteId: "site-1",
        workspaceId: "ws-1",
        extractedDir: wpDir,
        crawledUrls: ["https://kala-wp.ir/", "https://kala-wp.ir/shop"],
      });

      expect(result.framework).toBe("wordpress");
      expect(result.routes.length).toBeGreaterThanOrEqual(3);
      expect(result.routes.some((r) => r.routePattern === "/shop")).toBe(true);
      expect(result.routes.some((r) => r.routePattern === "/product/[slug]")).toBe(
        true,
      );

      const ruleIds = new Set(result.findings.map((f) => f.ruleId));
      const expectedRules = [
        "WP_HEADER_HARDCODED_NOINDEX",
        "WP_ROBOTS_DISALLOW_ALL",
        "WP_HARDCODED_CANONICAL_IN_TEMPLATE",
        "WP_MISSING_WP_HEAD_OR_FOOTER",
        "WP_THEME_MISSING_TITLE_TAG_SUPPORT",
        "WP_THEME_MISSING_HTML_LANG",
        "WP_HEADER_LOGO_USES_H1",
        "WP_HTACCESS_TEMPORARY_REDIRECT",
        "WP_CONFIG_LOCALHOST_URL",
        "WOO_LOOP_MULTIPLE_H1",
        "WOO_UNCAPPED_ADD_TO_CART_OR_FILTER_LINKS",
        "WOO_REMOVED_STRUCTURED_DATA_HOOK",
      ];
      for (const expected of expectedRules) {
        expect(ruleIds.has(expected), `Missing rule: ${expected}`).toBe(true);
      }

      // Check guard against commented / conditional false positives on a clean theme
      const cleanDir = path.join(tmpRoot, "wp-clean");
      await fs.mkdir(path.join(cleanDir, "woocommerce"), { recursive: true });
      await fs.writeFile(
        path.join(cleanDir, "style.css"),
        `/* Theme Name: Clean Shop */\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(cleanDir, "functions.php"),
        `<?php\nadd_action('after_setup_theme', function(){ add_theme_support('title-tag'); });\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(cleanDir, "header.php"),
        `<html <?php language_attributes(); ?>>
<head>
  <!-- <meta name="robots" content="noindex" /> -->
  <?php if ( is_search() ) : ?><meta name="robots" content="noindex" /><?php endif; ?>
  <?php wp_head(); ?>
</head>
<body>
  <?php if ( is_front_page() ) : ?><h1>لوگو</h1><?php endif; ?>
`,
        "utf8",
      );
      await fs.writeFile(
        path.join(cleanDir, "footer.php"),
        `<?php wp_footer(); ?></body></html>`,
        "utf8",
      );
      await fs.writeFile(
        path.join(cleanDir, "woocommerce", "content-product.php"),
        `<h2 class="loop-title"><?php the_title(); ?></h2><a href="?add-to-cart=5" rel="nofollow">سبد</a>`,
        "utf8",
      );

      const cleanRes = await wpAdapter.analyze({
        siteId: "site-2",
        workspaceId: "ws-1",
        extractedDir: cleanDir,
        crawledUrls: [],
      });
      expect(cleanRes.findings).toHaveLength(0);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("auto-detects WordPress ZIP uploads end-to-end, excludes uploads/, feeds code_ast health score, and creates reviewable WP fix diffs", async () => {
    const owner = await authService.register({
      email: "wp-owner@example.ir",
      password: "Password1234!",
      fullName: "مدیر سایت وردپرسی",
      workspaceName: "آژانس ووکامرس",
    });
    const site = await tenantRepo.createSite(owner.context.scope, {
      baseUrl: "https://kala-wp.ir",
    });

    const zipBuffer = await buildZipBuffer([
      {
        path: "wp-site-main/wp-content/themes/kala-theme/style.css",
        content: "/* Theme Name: Kala Theme */\n",
      },
      {
        path: "wp-site-main/wp-content/themes/kala-theme/functions.php",
        content: "<?php\nadd_action('after_setup_theme', function(){ add_theme_support('title-tag'); });\n",
      },
      {
        path: "wp-site-main/wp-content/themes/kala-theme/header.php",
        content:
          '<html>\n<head>\n  <meta name="robots" content="noindex" />\n</head>\n<body>\n',
      },
      {
        path: "wp-site-main/wp-content/themes/kala-theme/footer.php",
        content: "<footer>پایان</footer>\n</body>\n</html>\n",
      },
      {
        path: "wp-site-main/robots.txt",
        content: "User-agent: *\nDisallow: /\n",
      },
      {
        path: "wp-site-main/.htaccess",
        content: "RewriteRule ^legacy$ /modern [R=302,L]\n",
      },
      {
        // Must be ignored safely (media/cache exclusion)
        path: "wp-site-main/wp-content/uploads/cached.php",
        content: '<link rel="canonical" href="https://evil-upload-ignore.example/" />',
      },
    ]);

    // Auto-detect with no preferredFramework
    const analysis = await analyzeZipService.analyzeArchiveBuffer(
      owner.context.scope,
      site.id,
      zipBuffer,
    );

    expect(analysis.framework).toBe("wordpress");
    expect(
      analysis.findings.some((f) =>
        f.affectedFiles.some((af) => af.filePath.includes("uploads/")),
      ),
    ).toBe(false);
    expect(analysis.fixProposalsCount).toBeGreaterThanOrEqual(4);

    // Health score categorization recognizes WP_* and WOO_* as code_ast
    expect(classifyDiagnosticLayer("WP_ROBOTS_DISALLOW_ALL")).toBe("code_ast");
    expect(classifyDiagnosticLayer("WOO_LOOP_MULTIPLE_H1")).toBe("code_ast");
    expect(classifyHealthCategory("WP_ROBOTS_DISALLOW_ALL")).toBe("code_ast");
    expect(classifyHealthCategory("WOO_REMOVED_STRUCTURED_DATA_HOOK")).toBe(
      "code_ast",
    );

    const health = computeAuditHealthScore(
      analysis.findings.map((f) => ({
        ...f,
        status: f.status,
        detectedState: f.detectedState,
      })),
      { completedLayers: { crawl: false, codeAst: true, gsc: false } },
    );
    const codeAstCat = health.categories.find((c) => c.category === "code_ast");
    expect(codeAstCat?.activeIssuesCount).toBeGreaterThanOrEqual(4);
    expect(codeAstCat?.score).not.toBeNull();
    expect(codeAstCat!.score!).toBeLessThan(100);

    // Inspect generated WordPress fix proposals & verify diff quality
    const fixes = await codeFixService.listFixesForSite(
      owner.context.scope,
      site.id,
    );
    const byRule = new Map(fixes.map((p) => [p.ruleId, p]));

    expect(byRule.get("WP_THEME_MISSING_HTML_LANG")?.proposedContent).toContain(
      "<html <?php language_attributes(); ?>>",
    );
    expect(byRule.get("WP_ROBOTS_DISALLOW_ALL")?.proposedContent).toContain(
      "Allow: /",
    );
    expect(
      byRule.get("WP_HTACCESS_TEMPORARY_REDIRECT")?.proposedContent,
    ).toContain("R=301");
    expect(
      byRule.get("WP_HEADER_HARDCODED_NOINDEX")?.proposedContent,
    ).not.toContain('content="noindex"');
    expect(
      byRule.get("WP_MISSING_WP_HEAD_OR_FOOTER")?.proposedContent,
    ).toContain("<?php wp_head(); ?>");

    // Approve one proposal through human review workflow
    const langFix = byRule.get("WP_THEME_MISSING_HTML_LANG")!;
    const approved = await codeFixService.reviewFixProposal(
      owner.context.scope,
      site.id,
      langFix.id,
      { action: "approve" },
    );
    expect(approved.status).toBe("approved");
  });
});
