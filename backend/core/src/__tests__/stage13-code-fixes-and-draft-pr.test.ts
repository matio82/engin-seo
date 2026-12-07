import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import yazl from "yazl";
import {
  AnalyzeZipService,
  AuthService,
  codeFixProposals,
  CodeFixService,
  createDatabaseConnection,
  generateNextJsFixProposals,
  GitHubAppService,
  GitHubError,
  isSafeRelativeRepoPath,
  MVP_CAPABILITY_FLAGS,
  notifications,
  runMigrations,
  securityAuditLogs,
  TenantError,
  TenantRepository,
  type DatabaseConnection,
  type GitHubApiTransport,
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

describe("Stage 13: Controlled AST Code Fix Proposals & Human-Approved Draft PRs", () => {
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

  it("generates syntax-verified Next.js AST fixes and unified diffs while blocking unsafe paths and client components", async () => {
    expect(MVP_CAPABILITY_FLAGS.controlledCodeEdits).toBe(true);
    expect(isSafeRelativeRepoPath("../etc/passwd")).toBe(false);
    expect(isSafeRelativeRepoPath(".git/config")).toBe(false);
    expect(isSafeRelativeRepoPath("/abs/path.ts")).toBe(false);
    expect(isSafeRelativeRepoPath("src/app/layout.tsx")).toBe(true);

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "seo-stage13-ast-"));
    try {
      await fs.mkdir(path.join(tmpRoot, "src", "app", "client-panel"), {
        recursive: true,
      });
      await fs.writeFile(
        path.join(tmpRoot, "package.json"),
        JSON.stringify({ name: "stage13-demo", dependencies: { next: "16.0.0" } }),
        "utf8",
      );
      await fs.writeFile(
        path.join(tmpRoot, "src", "app", "layout.tsx"),
        `export default function RootLayout({ children }: { children: React.ReactNode }) {\n  return (\n    <html>\n      <body>{children}</body>\n    </html>\n  );\n}\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(tmpRoot, "src", "app", "page.tsx"),
        `export default function HomePage() {\n  return <main><h1>صفحه اصلی</h1></main>;\n}\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(tmpRoot, "src", "app", "client-panel", "page.tsx"),
        `"use client";\nexport default function ClientPanelPage() {\n  return <section>پنل تعاملی</section>;\n}\n`,
        "utf8",
      );
      await fs.writeFile(
        path.join(tmpRoot, "next.config.mjs"),
        `export default {\n  async redirects() {\n    return [{ source: "/old", destination: "/new", permanent: false }];\n  },\n};\n`,
        "utf8",
      );

      const proposals = await generateNextJsFixProposals({
        extractedDir: tmpRoot,
        siteBaseUrl: "https://fix-demo.ir",
        discoveredRoutes: ["/", "/services"],
        findings: [
          {
            ruleId: "NEXTJS_ROOT_LAYOUT_MISSING_HTML_LANG",
            affectedUrls: ["/"],
            affectedFiles: [
              { filePath: "src/app/layout.tsx", lineStart: 3, isSharedTemplate: true },
            ],
          },
          {
            ruleId: "NEXTJS_PAGE_MISSING_METADATA",
            affectedUrls: ["/"],
            affectedFiles: [
              { filePath: "src/app/page.tsx", lineStart: 1, isSharedTemplate: false },
            ],
          },
          {
            ruleId: "NEXTJS_PAGE_MISSING_METADATA",
            affectedUrls: ["/client-panel"],
            affectedFiles: [
              {
                filePath: "src/app/client-panel/page.tsx",
                lineStart: 1,
                isSharedTemplate: false,
              },
            ],
          },
          {
            ruleId: "NEXTJS_CONFIG_TEMPORARY_REDIRECT",
            affectedUrls: ["/old"],
            affectedFiles: [
              { filePath: "next.config.mjs", lineStart: 3, isSharedTemplate: true },
            ],
          },
          {
            ruleId: "NEXTJS_CODE_MISSING_ROBOTS",
            affectedUrls: ["/robots.txt"],
            affectedFiles: [],
          },
          {
            ruleId: "NEXTJS_CODE_MISSING_SITEMAP",
            affectedUrls: ["/sitemap.xml"],
            affectedFiles: [],
          },
          {
            ruleId: "NEXTJS_MISSING_CUSTOM_NOT_FOUND",
            affectedUrls: ["/404"],
            affectedFiles: [],
          },
        ],
      });

      const byRule = new Map(proposals.map((p) => [`${p.ruleId}:${p.filePath}`, p]));

      const layoutFix = byRule.get(
        "NEXTJS_ROOT_LAYOUT_MISSING_HTML_LANG:src/app/layout.tsx",
      );
      expect(layoutFix?.changeType).toBe("modify");
      expect(layoutFix?.proposedContent).toContain('<html lang="fa" dir="rtl">');
      expect(layoutFix?.unifiedDiff).toContain("--- a/src/app/layout.tsx");
      expect(layoutFix?.unifiedDiff).toContain('+    <html lang="fa" dir="rtl">');

      const pageFix = byRule.get("NEXTJS_PAGE_MISSING_METADATA:src/app/page.tsx");
      expect(pageFix?.proposedContent).toContain('import type { Metadata } from "next";');
      expect(pageFix?.proposedContent).toContain("export const metadata: Metadata =");
      expect(pageFix?.proposedContent).toContain("fix-demo.ir");

      // Client components must NEVER receive an invalid `export const metadata`
      expect(
        byRule.has("NEXTJS_PAGE_MISSING_METADATA:src/app/client-panel/page.tsx"),
      ).toBe(false);

      const redirectFix = byRule.get(
        "NEXTJS_CONFIG_TEMPORARY_REDIRECT:next.config.mjs",
      );
      expect(redirectFix?.proposedContent).toContain("permanent: true");
      expect(redirectFix?.proposedContent).not.toContain("permanent: false");

      const robotsFix = byRule.get("NEXTJS_CODE_MISSING_ROBOTS:src/app/robots.ts");
      expect(robotsFix?.changeType).toBe("create");
      expect(robotsFix?.proposedContent).toContain(
        'sitemap: "https://fix-demo.ir/sitemap.xml"',
      );

      const sitemapFix = byRule.get("NEXTJS_CODE_MISSING_SITEMAP:src/app/sitemap.ts");
      expect(sitemapFix?.changeType).toBe("create");
      expect(sitemapFix?.proposedContent).toContain("https://fix-demo.ir/services");

      const notFoundFix = byRule.get(
        "NEXTJS_MISSING_CUSTOM_NOT_FOUND:src/app/not-found.tsx",
      );
      expect(notFoundFix?.changeType).toBe("create");
      expect(notFoundFix?.proposedContent).toContain('href="/"');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("persists fix proposals from ZIP analysis, isolates tenants/viewers, and records human review decisions", async () => {
    const ownerA = await authService.register({
      email: "fix-owner-a@example.ir",
      password: "Password1234!",
      fullName: "مالک اول",
      workspaceName: "تیم اول",
    });
    const ownerB = await authService.register({
      email: "fix-owner-b@example.ir",
      password: "Password1234!",
      fullName: "مالک دوم",
      workspaceName: "تیم دوم",
    });

    const siteA = await tenantRepo.createSite(ownerA.context.scope, {
      baseUrl: "https://store-a.ir",
    });

    const zipBuffer = await buildZipBuffer([
      {
        path: "repo-wrap/package.json",
        content: JSON.stringify({ name: "store-a", dependencies: { next: "16.0.0" } }),
      },
      {
        path: "repo-wrap/app/layout.tsx",
        content: `export default function RootLayout({ children }: { children: React.ReactNode }) {\n  return <html><body>{children}</body></html>;\n}`,
      },
      {
        path: "repo-wrap/app/page.tsx",
        content: `export default function HomePage() { return <main>سلام</main>; }`,
      },
      {
        path: "repo-wrap/next.config.mjs",
        content: `export default {\n  async redirects() {\n    return [{ source: "/old", destination: "/new", permanent: false }];\n  },\n};\n`,
      },
    ]);

    const analysis = await analyzeZipService.analyzeArchiveBuffer(
      ownerA.context.scope,
      siteA.id,
      zipBuffer,
    );
    expect(analysis.framework).toBe("nextjs");
    expect(analysis.fixProposalsCount).toBeGreaterThanOrEqual(3);

    const listed = await codeFixService.listFixesForSite(
      ownerA.context.scope,
      siteA.id,
    );
    expect(listed.length).toBe(analysis.fixProposalsCount);
    expect(listed.every((p) => p.status === "pending_review")).toBe(true);
    expect(listed.some((p) => p.findingId !== null)).toBe(true);

    // Cross-tenant isolation check
    await expect(
      codeFixService.listFixesForSite(ownerB.context.scope, siteA.id),
    ).rejects.toMatchObject({ statusCode: 404 });

    const firstFix = listed[0]!;
    await expect(
      codeFixService.reviewFixProposal(ownerB.context.scope, siteA.id, firstFix.id, {
        action: "approve",
      }),
    ).rejects.toBeInstanceOf(TenantError);

    // Viewer role restriction check
    const viewerScope = { ...ownerA.context.scope, role: "viewer" as const };
    await expect(
      codeFixService.reviewFixProposal(viewerScope, siteA.id, firstFix.id, {
        action: "approve",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    // Human approve & reject workflow + audit log check
    const approved = await codeFixService.reviewFixProposal(
      ownerA.context.scope,
      siteA.id,
      firstFix.id,
      { action: "approve", ipAddress: "127.0.0.1" },
    );
    expect(approved.status).toBe("approved");
    expect(approved.reviewedAt).not.toBeNull();

    const secondFix = listed[1]!;
    const rejected = await codeFixService.reviewFixProposal(
      ownerA.context.scope,
      siteA.id,
      secondFix.id,
      { action: "reject", reason: "فعلاً نیازی به تغییر نیست" },
    );
    expect(rejected.status).toBe("rejected");
    expect(rejected.rejectionReason).toBe("فعلاً نیازی به تغییر نیست");

    const logs = await conn.db
      .select()
      .from(securityAuditLogs)
      .where(eq(securityAuditLogs.workspaceId, ownerA.context.workspace.id));
    expect(logs.some((l) => l.eventType === "code.fix_reviewed")).toBe(true);
  });

  it("blocks unapproved fixes, enforces 409 SHA conflict guard, reports read-only 403 cleanly, and opens a Draft PR on a feature branch", async () => {
    const owner = await authService.register({
      email: "pr-owner@example.ir",
      password: "Password1234!",
      fullName: "مالک PR",
      workspaceName: "تیم PR",
    });
    const site = await tenantRepo.createSite(owner.context.scope, {
      baseUrl: "https://pr-demo.ir",
    });

    const layoutOriginal = `export default function RootLayout({ children }: { children: React.ReactNode }) {\n  return <html><body>{children}</body></html>;\n}`;
    const zipBuffer = await buildZipBuffer([
      {
        path: "pr-repo/package.json",
        content: JSON.stringify({ name: "pr-repo", dependencies: { next: "16.0.0" } }),
      },
      {
        path: "pr-repo/app/layout.tsx",
        content: layoutOriginal,
      },
      {
        path: "pr-repo/app/page.tsx",
        content: `export default function HomePage() { return <main>صفحه تست</main>; }`,
      },
    ]);

    let simulateConflict = false;
    let simulateReadOnly403 = false;
    let branchCreated = false;
    let capturedPrInput:
      | {
          title: string;
          body: string;
          head: string;
          base: string;
          draft: boolean;
        }
      | null = null;
    const upsertedFiles: Array<{
      filePath: string;
      branch: string;
      sha?: string | undefined;
    }> = [];

    const transport: GitHubApiTransport = {
      async exchangeCode() {
        return {
          access_token: "ghu_stage13_secret_token_0000000000",
          refresh_token: "ghr_stage13_refresh_token_00000000",
          expires_in: 3600,
        };
      },
      async refreshAccessToken() {
        return {
          access_token: "ghu_stage13_refreshed_0000000000",
          expires_in: 3600,
        };
      },
      async getAuthenticatedUser() {
        return { login: "matio82" };
      },
      async listUserInstallations() {
        return [{ id: 777, accountLogin: "matio82" }];
      },
      async listInstallationRepositories() {
        return [
          {
            id: 77,
            fullName: "matio82/pr-repo",
            defaultBranch: "main",
            private: true,
          },
        ];
      },
      async listRepoBranches() {
        return [{ name: "main", commitSha: "basecommit123456" }];
      },
      async getBranchHeadSha() {
        return "basecommit123456";
      },
      async downloadRepoZipball() {
        return zipBuffer;
      },
      async getBranchRef() {
        return { sha: "basecommit123456" };
      },
      async createBranchRef(_token, _repo, branchName) {
        if (simulateReadOnly403) {
          throw new GitHubError(
            "Resource not accessible by integration",
            "GITHUB_API_ERROR",
            403,
          );
        }
        branchCreated = branchName.startsWith("seo-engine/seo-fixes-");
      },
      async getFileContent(_token, _repo, filePath) {
        if (filePath === "app/layout.tsx") {
          return {
            sha: "blob-layout-sha-1",
            content: simulateConflict
              ? `${layoutOriginal}\n// changed on main`
              : layoutOriginal,
          };
        }
        return null;
      },
      async upsertFileContent(_token, _repo, input) {
        upsertedFiles.push({
          filePath: input.filePath,
          branch: input.branch,
          sha: input.sha,
        });
        return { commitSha: `commit-${upsertedFiles.length}` };
      },
      async createPullRequest(_token, _repo, input) {
        capturedPrInput = input;
        return {
          number: 42,
          htmlUrl: "https://github.com/matio82/pr-repo/pull/42",
        };
      },
    };

    const ghService = new GitHubAppService(conn.db, {
      appId: "6024984",
      appSlug: "seo-engine-analyzer",
      clientId: "Iv23liTestClient",
      clientSecret: "gh_secret_1234567890",
      stateSecret: TEST_SECRET,
      tokenEncryptionKey: TEST_SECRET,
      analyzeZipService,
      transport,
    });

    const { authUrl, nonce } = await ghService.createAuthorizationUrl(
      owner.context.scope,
      site.id,
      { mode: "install" },
    );
    const state = new URL(authUrl).searchParams.get("state")!;
    await ghService.completeCallback({
      code: "code-ok",
      stateToken: state,
      expectedNonce: nonce,
      installationId: "777",
    });
    await ghService.selectRepository(
      owner.context.scope,
      site.id,
      "matio82/pr-repo",
      "main",
    );

    const analysisRun = await ghService.analyzeConnectedRepo(
      owner.context.scope,
      site.id,
    );
    expect(analysisRun.analysis.fixProposalsCount).toBeGreaterThanOrEqual(2);

    const fixes = await codeFixService.listFixesForSite(
      owner.context.scope,
      site.id,
    );
    const layoutFix = fixes.find(
      (f) => f.ruleId === "NEXTJS_ROOT_LAYOUT_MISSING_HTML_LANG",
    )!;
    const robotsFix = fixes.find(
      (f) => f.ruleId === "NEXTJS_CODE_MISSING_ROBOTS",
    )!;
    expect(layoutFix).toBeDefined();
    expect(robotsFix).toBeDefined();

    // Unapproved fix cannot be turned into a PR
    await expect(
      ghService.createDraftPullRequestForFixes(owner.context.scope, site.id, {
        fixIds: [layoutFix.id],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Human-approve both fixes
    await codeFixService.reviewFixProposal(
      owner.context.scope,
      site.id,
      layoutFix.id,
      { action: "approve" },
    );
    await codeFixService.reviewFixProposal(
      owner.context.scope,
      site.id,
      robotsFix.id,
      { action: "approve" },
    );

    // Concurrency guard: upstream change in GitHub blocks PR before creating branch
    simulateConflict = true;
    await expect(
      ghService.createDraftPullRequestForFixes(owner.context.scope, site.id, {
        fixIds: [layoutFix.id, robotsFix.id],
      }),
    ).rejects.toMatchObject({ code: "GITHUB_FIX_CONFLICT", statusCode: 409 });
    expect(branchCreated).toBe(false);
    simulateConflict = false;

    // Read-only GitHub App permission error returns actionable guidance
    simulateReadOnly403 = true;
    await expect(
      ghService.createDraftPullRequestForFixes(owner.context.scope, site.id, {
        fixIds: [layoutFix.id, robotsFix.id],
      }),
    ).rejects.toMatchObject({
      code: "GITHUB_PR_PERMISSION_DENIED",
      statusCode: 403,
    });
    simulateReadOnly403 = false;

    // Happy path: creates Draft PR on dedicated branch
    const prResult = await ghService.createDraftPullRequestForFixes(
      owner.context.scope,
      site.id,
      { fixIds: [layoutFix.id, robotsFix.id], ipAddress: "127.0.0.1" },
    );
    expect(branchCreated).toBe(true);
    expect(prResult.prNumber).toBe(42);
    expect(prResult.prUrl).toBe("https://github.com/matio82/pr-repo/pull/42");
    expect(prResult.branchName.startsWith("seo-engine/seo-fixes-")).toBe(true);
    expect(prResult.filesCommitted).toEqual(["app/layout.tsx", "app/robots.ts"]);
    expect(capturedPrInput).toMatchObject({
      draft: true,
      base: "main",
      head: prResult.branchName,
    });
    expect(upsertedFiles).toHaveLength(2);
    expect(upsertedFiles[0]?.sha).toBe("blob-layout-sha-1");
    expect(upsertedFiles[1]?.sha).toBeUndefined();

    // DB rows transitioned to `pr_created` and cannot be re-reviewed
    const [updatedLayoutRow] = await conn.db
      .select()
      .from(codeFixProposals)
      .where(eq(codeFixProposals.id, layoutFix.id));
    expect(updatedLayoutRow?.status).toBe("pr_created");
    expect(updatedLayoutRow?.prNumber).toBe(42);

    await expect(
      codeFixService.reviewFixProposal(
        owner.context.scope,
        site.id,
        layoutFix.id,
        { action: "reject" },
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });

    const notifs = await conn.db
      .select()
      .from(notifications)
      .where(eq(notifications.workspaceId, owner.context.workspace.id));
    expect(notifs.some((n) => n.type === "github_pr")).toBe(true);

    const auditEntries = await conn.db
      .select()
      .from(securityAuditLogs)
      .where(eq(securityAuditLogs.workspaceId, owner.context.workspace.id));
    expect(auditEntries.some((a) => a.eventType === "github.draft_pr_created")).toBe(
      true,
    );
  });
});
