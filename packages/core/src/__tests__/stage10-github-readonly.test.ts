import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import yazl from "yazl";
import {
  AuthService,
  createDatabaseConnection,
  GitHubAppService,
  githubConnections,
  redactSensitiveData,
  runMigrations,
  TenantRepository,
  type DatabaseConnection,
  type GitHubApiTransport,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

function buildMockNextJsZipBuffer(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const zipfile = new yazl.ZipFile();
    zipfile.addBuffer(
      Buffer.from(
        JSON.stringify({ name: "demo-next", dependencies: { next: "16.0.0" } }),
        "utf8",
      ),
      "demo/package.json",
    );
    zipfile.addBuffer(
      Buffer.from(
        `export default function RootLayout({ children }: { children: React.ReactNode }) {
          return <html><body>{children}</body></html>;
        }`,
        "utf8",
      ),
      "demo/app/layout.tsx",
    );
    zipfile.addBuffer(
      Buffer.from(
        `export default function HomePage() { return <main>سلام</main>; }`,
        "utf8",
      ),
      "demo/app/page.tsx",
    );
    zipfile.end();

    const chunks: Buffer[] = [];
    zipfile.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zipfile.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zipfile.outputStream.on("error", reject);
  });
}

describe("Stage 10: Read-Only GitHub App Integration & Repo AST Analysis", () => {
  let conn: DatabaseConnection;
  let authService: AuthService;
  let tenantRepo: TenantRepository;

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
    authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    tenantRepo = new TenantRepository(conn.db);
  });

  afterEach(async () => {
    await conn.close();
  });

  it("encrypts and redacts GitHub OAuth tokens and rejects forged callback state", async () => {
    const redacted = redactSensitiveData({
      accessToken: "ghu_1234567890abcdefghijklmnop",
      msg: "Authorization: Bearer ghs_secretTokenValue1234567890",
      pem: "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
    }) as Record<string, string>;

    expect(redacted.accessToken).toBe("[REDACTED]");
    expect(redacted.msg).not.toContain("ghs_");
    expect(redacted.pem).toBe("[REDACTED_PRIVATE_KEY]");

    const ghService = new GitHubAppService(conn.db, {
      appId: "6024984",
      appSlug: "seo-engine-analyzer",
      clientId: "Iv23liTestClient",
      clientSecret: "gh_secret_1234567890",
      stateSecret: TEST_SECRET,
      tokenEncryptionKey: TEST_SECRET,
    });

    await expect(
      ghService.completeCallback({
        code: "code-1",
        stateToken: "invalid.state",
        expectedNonce: "nonce-1",
      }),
    ).rejects.toMatchObject({ code: "GITHUB_OAUTH_ERROR", statusCode: 400 });
  });

  it("connects via install/OAuth callback, enforces repo allowlist, refreshes tokens, and runs read-only AST analysis", async () => {
    const { context } = await authService.register({
      email: "gh-owner@example.ir",
      password: "Password1234!",
      fullName: "مالک ریپو",
      workspaceName: "تست گیت‌هاب",
    });

    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://gh-demo.ir",
    });

    const zipBuffer = await buildMockNextJsZipBuffer();
    let refreshCalled = false;

    const mockTransport: GitHubApiTransport = {
      async exchangeCode() {
        return {
          access_token: "ghu_initial_secret_token_9999999999",
          refresh_token: "ghr_refresh_secret_token_9999999999",
          expires_in: -10, // force immediate refresh during analysis
        };
      },
      async refreshAccessToken() {
        refreshCalled = true;
        return {
          access_token: "ghu_refreshed_secret_token_8888888888",
          refresh_token: "ghr_refresh_secret_token_new_888888",
          expires_in: 3600,
        };
      },
      async getAuthenticatedUser() {
        return { login: "matio82" };
      },
      async listUserInstallations() {
        return [{ id: 9001, accountLogin: "matio82" }];
      },
      async listInstallationRepositories() {
        return [
          {
            id: 1,
            fullName: "matio82/site-one",
            defaultBranch: "main",
            private: true,
          },
          {
            id: 2,
            fullName: "matio82/site-two",
            defaultBranch: "develop",
            private: false,
          },
        ];
      },
      async listRepoBranches() {
        return [{ name: "main", commitSha: "abc1234567" }];
      },
      async getBranchHeadSha() {
        return "deadbeef1234567890";
      },
      async downloadRepoZipball() {
        return zipBuffer;
      },
    };

    const ghService = new GitHubAppService(conn.db, {
      appId: "6024984",
      appSlug: "seo-engine-analyzer",
      clientId: "Iv23liTestClient",
      clientSecret: "gh_secret_1234567890",
      stateSecret: TEST_SECRET,
      tokenEncryptionKey: TEST_SECRET,
      transport: mockTransport,
    });

    const { authUrl, nonce } = await ghService.createAuthorizationUrl(
      context.scope,
      site.id,
      { mode: "install" },
    );
    const parsedAuthUrl = new URL(authUrl);
    expect(parsedAuthUrl.pathname).toBe(
      "/apps/seo-engine-analyzer/installations/new",
    );
    const state = parsedAuthUrl.searchParams.get("state")!;

    const cbRes = await ghService.completeCallback({
      code: "oauth-code-1",
      stateToken: state,
      expectedNonce: nonce,
      installationId: "9001",
    });
    expect(cbRes.connection.status).toBe("pending_repo_selection");
    expect(cbRes.connection.availableRepos).toHaveLength(2);

    // Encrypted tokens in DB must never contain raw token string
    const [dbRow] = await conn.db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.siteId, site.id));
    expect(dbRow?.encryptedAccessToken).not.toContain("ghu_initial");
    expect(dbRow?.encryptedRefreshToken).not.toContain("ghr_refresh");

    // Block choosing unauthorized repo outside installation allowlist
    await expect(
      ghService.selectRepository(context.scope, site.id, "other-org/secret-repo"),
    ).rejects.toMatchObject({ code: "GITHUB_REPO_REQUIRED", statusCode: 400 });

    const selected = await ghService.selectRepository(
      context.scope,
      site.id,
      "matio82/site-one",
      "main",
    );
    expect(selected.status).toBe("connected");
    expect(selected.selectedRepoFullName).toBe("matio82/site-one");

    const run = await ghService.analyzeConnectedRepo(context.scope, site.id);
    expect(refreshCalled).toBe(true);
    expect(run.commitSha).toBe("deadbeef1234567890");
    expect(run.analysis.framework).toBe("nextjs");
    expect(run.analysis.routesCount).toBeGreaterThanOrEqual(1);
    expect(run.analysis.findings.length).toBeGreaterThan(0);

    const overview = await ghService.getSiteOverview(context.scope, site.id);
    expect(overview.connection?.lastCommitSha).toBe("deadbeef1234567890");
    expect(overview.connection?.lastAnalyzedAt).not.toBeNull();
  });

  it("supports direct public repository connection and analysis even when GITHUB_CLIENT_SECRET is missing", async () => {
    const { context } = await authService.register({
      email: "gh-direct@example.ir",
      password: "Password1234!",
      fullName: "کاربر مستقیم گیت‌هاب",
      workspaceName: "تست اتصال مستقیم",
    });

    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://gh-direct-demo.ir",
    });

    const zipBuffer = await buildMockNextJsZipBuffer();
    const observedTokens: string[] = [];

    const directTransport: GitHubApiTransport = {
      async exchangeCode() {
        throw new Error("exchangeCode must not be called without OAuth secret");
      },
      async refreshAccessToken() {
        throw new Error("refreshAccessToken must not be called for direct repos");
      },
      async getAuthenticatedUser() {
        throw new Error("getAuthenticatedUser must not be called for public repos");
      },
      async listUserInstallations() {
        throw new Error("listUserInstallations must not be called without installationId");
      },
      async listInstallationRepositories() {
        throw new Error("listInstallationRepositories must not be called on direct connections");
      },
      async listRepoBranches() {
        return [{ name: "main", commitSha: "feedface1234" }];
      },
      async getRepositoryInfo(accessToken, repoFullName) {
        observedTokens.push(`info:${accessToken}:${repoFullName}`);
        return {
          id: 42,
          fullName: repoFullName,
          defaultBranch: "main",
          private: false,
        };
      },
      async getBranchHeadSha(accessToken, repoFullName, branch) {
        observedTokens.push(`sha:${accessToken}:${repoFullName}:${branch}`);
        return "feedface1234567890";
      },
      async downloadRepoZipball(accessToken, repoFullName, branch) {
        observedTokens.push(`zip:${accessToken}:${repoFullName}:${branch}`);
        return zipBuffer;
      },
    };

    const ghService = new GitHubAppService(conn.db, {
      appId: "6024984",
      appSlug: "seo-engine-analyzer",
      clientId: "Iv23liTestClient",
      clientSecret: "",
      stateSecret: TEST_SECRET,
      tokenEncryptionKey: TEST_SECRET,
      transport: directTransport,
    });

    expect(ghService.isOAuthConfigured).toBe(false);

    const initialOverview = await ghService.getSiteOverview(context.scope, site.id);
    expect(initialOverview.oauthConfigured).toBe(false);
    expect(initialOverview.connection).toBeNull();

    const connected = await ghService.connectDirectRepository(
      context.scope,
      site.id,
      {
        repoUrl: "https://github.com/matio82/public-demo",
        branch: "main",
      },
    );
    expect(connected.status).toBe("connected");
    expect(connected.selectedRepoFullName).toBe("matio82/public-demo");
    expect(connected.selectedBranch).toBe("main");
    expect(connected.installationId).toBeNull();

    const refreshed = await ghService.refreshRepositories(context.scope, site.id);
    expect(refreshed.selectedRepoFullName).toBe("matio82/public-demo");

    const run = await ghService.analyzeConnectedRepo(context.scope, site.id);
    expect(run.repoFullName).toBe("matio82/public-demo");
    expect(run.branch).toBe("main");
    expect(run.commitSha).toBe("feedface1234567890");
    expect(run.analysis.framework).toBe("nextjs");
    expect(run.analysis.findings.length).toBeGreaterThan(0);
    expect(observedTokens).toEqual([
      "info::matio82/public-demo",
      "sha::matio82/public-demo:main",
      "zip::matio82/public-demo:main",
    ]);
  });
});
