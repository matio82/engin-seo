import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { isSafeRelativeRepoPath } from "../code-analysis/fix-generator.js";
import { AnalyzeZipService, type AnalyzeZipArchiveResult } from "../code-analysis/analyze-zip-service.js";
import type { AppDatabase } from "../db/client.js";
import {
  codeFixProposals,
  githubConnections,
  notifications,
  type GitHubConnectionRow,
  type GitHubRepoSummary,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import {
  OAuthStateValidationError,
  resolveAppBaseUrl,
  resolveOAuthSigningSecret,
  signOAuthStatePayload,
  verifyOAuthStatePayload,
} from "../security/oauth-state.js";
import { redactSensitiveData } from "../security/redaction.js";
import {
  decryptOAuthToken,
  encryptOAuthToken,
} from "../security/token-crypto.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";

const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;
const ALLOWED_GITHUB_HOSTS = new Set([
  "api.github.com",
  "codeload.github.com",
  "github.com",
]);

export type GitHubErrorCode =
  | "GITHUB_NOT_CONFIGURED"
  | "GITHUB_OAUTH_ERROR"
  | "GITHUB_NOT_CONNECTED"
  | "GITHUB_REPO_REQUIRED"
  | "GITHUB_PR_PERMISSION_DENIED"
  | "GITHUB_FIX_CONFLICT"
  | "GITHUB_API_ERROR";

export class GitHubError extends Error {
  constructor(
    message: string,
    public readonly code: GitHubErrorCode,
    public readonly statusCode: number = 400,
    public readonly redirectPath?: string,
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

export interface GitHubOAuthTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  token_type?: string;
  error?: string;
  error_description?: string;
}

export interface GitHubApiTransport {
  exchangeCode(params: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
  }): Promise<GitHubOAuthTokenResponse>;

  refreshAccessToken(params: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }): Promise<GitHubOAuthTokenResponse>;

  getAuthenticatedUser(accessToken: string): Promise<{ login: string }>;

  listUserInstallations(
    accessToken: string,
  ): Promise<Array<{ id: number; accountLogin: string }>>;

  listInstallationRepositories(
    accessToken: string,
    installationId: string,
  ): Promise<GitHubRepoSummary[]>;

  getRepositoryInfo?(
    accessToken: string,
    repoFullName: string,
  ): Promise<GitHubRepoSummary>;

  listRepoBranches(
    accessToken: string,
    repoFullName: string,
  ): Promise<Array<{ name: string; commitSha: string | null }>>;

  getBranchHeadSha(
    accessToken: string,
    repoFullName: string,
    branch: string,
  ): Promise<string | null>;

  downloadRepoZipball(
    accessToken: string,
    repoFullName: string,
    branch: string,
    maxBytes: number,
  ): Promise<Buffer>;

  getBranchRef?(
    accessToken: string,
    repoFullName: string,
    branch: string,
  ): Promise<{ sha: string }>;

  createBranchRef?(
    accessToken: string,
    repoFullName: string,
    newBranchName: string,
    fromSha: string,
  ): Promise<void>;

  getFileContent?(
    accessToken: string,
    repoFullName: string,
    filePath: string,
    branch: string,
  ): Promise<{ sha: string; content: string } | null>;

  upsertFileContent?(
    accessToken: string,
    repoFullName: string,
    params: {
      filePath: string;
      branch: string;
      message: string;
      contentBase64: string;
      sha?: string | undefined;
    },
  ): Promise<{ commitSha: string }>;

  createPullRequest?(
    accessToken: string,
    repoFullName: string,
    params: {
      title: string;
      body: string;
      head: string;
      base: string;
      draft: boolean;
    },
  ): Promise<{ number: number; htmlUrl: string }>;
}

function assertAllowedGitHubUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" || !ALLOWED_GITHUB_HOSTS.has(parsed.hostname)) {
    throw new GitHubError(
      "آدرس دانلود مخزن GitHub معتبر یا مجاز نیست.",
      "GITHUB_API_ERROR",
      400,
    );
  }
  return parsed;
}

async function githubJsonFetch<T>(
  url: string,
  options: {
    method?: "GET" | "POST" | "PUT";
    accessToken?: string;
    body?: string;
    contentType?: string;
  } = {},
): Promise<T> {
  assertAllowedGitHubUrl(url);
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "seo-engine-analyzer",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  if (options.contentType) {
    headers["Content-Type"] = options.contentType;
  }

  const res = await fetch(url, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined ? { body: options.body } : {}),
    signal: AbortSignal.timeout(20_000),
  });

  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const detail =
      parsed && typeof parsed === "object" && "message" in parsed
        ? String((parsed as { message?: unknown }).message ?? text)
        : text;
    throw new GitHubError(
      `خطا در ارتباط با API گیت‌هاب (${res.status}): ${detail.slice(0, 220)}`,
      "GITHUB_API_ERROR",
      res.status >= 400 && res.status < 500 ? res.status : 502,
    );
  }

  return parsed as T;
}

export function createDefaultGitHubTransport(): GitHubApiTransport {
  return {
    async exchangeCode({ clientId, clientSecret, code, redirectUri }) {
      const res = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": "seo-engine-analyzer",
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json()) as GitHubOAuthTokenResponse;
      if (!res.ok || json.error || !json.access_token) {
        throw new GitHubError(
          `دریافت توکن از GitHub ناموفق بود: ${json.error_description ?? json.error ?? res.statusText}`,
          "GITHUB_OAUTH_ERROR",
          400,
        );
      }
      return json;
    },

    async refreshAccessToken({ clientId, clientSecret, refreshToken }) {
      const res = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": "seo-engine-analyzer",
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json()) as GitHubOAuthTokenResponse;
      if (!res.ok || json.error || !json.access_token) {
        throw new GitHubError(
          "تمدید توکن دسترسی GitHub ناموفق بود؛ لطفاً دوباره متصل شوید.",
          "GITHUB_OAUTH_ERROR",
          401,
        );
      }
      return json;
    },

    async getAuthenticatedUser(accessToken) {
      const user = await githubJsonFetch<{ login?: string }>(
        "https://api.github.com/user",
        { accessToken },
      );
      if (!user.login) {
        throw new GitHubError(
          "نام کاربری حساب GitHub دریافت نشد.",
          "GITHUB_OAUTH_ERROR",
          502,
        );
      }
      return { login: user.login };
    },

    async listUserInstallations(accessToken) {
      const data = await githubJsonFetch<{
        installations?: Array<{
          id?: number;
          account?: { login?: string };
        }>;
      }>("https://api.github.com/user/installations?per_page=50", {
        accessToken,
      });
      return (data.installations ?? [])
        .filter((item) => typeof item.id === "number")
        .map((item) => ({
          id: item.id!,
          accountLogin: item.account?.login ?? "unknown",
        }));
    },

    async listInstallationRepositories(accessToken, installationId) {
      const data = await githubJsonFetch<{
        repositories?: Array<{
          id?: number;
          full_name?: string;
          default_branch?: string;
          private?: boolean;
        }>;
      }>(
        `https://api.github.com/user/installations/${encodeURIComponent(installationId)}/repositories?per_page=100`,
        { accessToken },
      );
      return (data.repositories ?? [])
        .filter((r) => typeof r.id === "number" && typeof r.full_name === "string")
        .map((r) => ({
          id: r.id!,
          fullName: r.full_name!,
          defaultBranch: r.default_branch || "main",
          private: Boolean(r.private),
        }));
    },

    async listRepoBranches(accessToken, repoFullName) {
      const [owner, repo] = repoFullName.split("/");
      if (!owner || !repo) {
        throw new GitHubError("نام مخزن معتبر نیست.", "GITHUB_API_ERROR", 400);
      }
      const data = await githubJsonFetch<
        Array<{ name?: string; commit?: { sha?: string } }>
      >(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=50`,
        { accessToken },
      );
      return data
        .filter((b) => typeof b.name === "string")
        .map((b) => ({
          name: b.name!,
          commitSha: b.commit?.sha ?? null,
        }));
    },

    async getRepositoryInfo(accessToken, repoFullName) {
      const [owner, repo] = repoFullName.split("/");
      if (!owner || !repo) {
        throw new GitHubError("نام مخزن معتبر نیست.", "GITHUB_API_ERROR", 400);
      }
      try {
        const data = await githubJsonFetch<{
          id?: number;
          full_name?: string;
          default_branch?: string;
          private?: boolean;
        }>(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
          accessToken ? { accessToken } : {},
        );
        if (!data.full_name) {
          throw new GitHubError("اطلاعات مخزن از GitHub دریافت نشد.", "GITHUB_API_ERROR", 502);
        }
        return {
          id: data.id ?? 0,
          fullName: data.full_name,
          defaultBranch: data.default_branch ?? "main",
          private: Boolean(data.private),
        };
      } catch (err) {
        if (
          !accessToken &&
          err instanceof GitHubError &&
          (err.statusCode === 403 || err.statusCode === 429)
        ) {
          // Fallback when unauthenticated api.github.com hits shared-IP rate limit on serverless hosts
          const probe = await fetch(
            `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
            {
              method: "HEAD",
              redirect: "follow",
              headers: { "User-Agent": "seo-engine-analyzer" },
              signal: AbortSignal.timeout(10_000),
            },
          );
          if (probe.ok) {
            return {
              id: 0,
              fullName: `${owner}/${repo}`,
              defaultBranch: "main",
              private: false,
            };
          }
        }
        throw err;
      }
    },

    async getBranchHeadSha(accessToken, repoFullName, branch) {
      const [owner, repo] = repoFullName.split("/");
      if (!owner || !repo) return null;
      try {
        const data = await githubJsonFetch<{ commit?: { sha?: string } }>(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(branch)}`,
          accessToken ? { accessToken } : {},
        );
        return data.commit?.sha ?? null;
      } catch {
        return null;
      }
    },

    async downloadRepoZipball(accessToken, repoFullName, branch, maxBytes) {
      const [owner, repo] = repoFullName.split("/");
      if (!owner || !repo) {
        throw new GitHubError("نام مخزن معتبر نیست.", "GITHUB_API_ERROR", 400);
      }

      const fetchZipFromUrl = async (initialUrl: string): Promise<Buffer> => {
        let currentUrl = initialUrl;
        let includeAuthHeader = Boolean(accessToken);
        let response: Response | null = null;

        for (let hop = 0; hop <= 5; hop += 1) {
          const parsed = assertAllowedGitHubUrl(currentUrl);
          const headers: Record<string, string> = {
            Accept: "application/vnd.github+json",
            "User-Agent": "seo-engine-analyzer",
            "X-GitHub-Api-Version": "2022-11-28",
          };
          if (accessToken && includeAuthHeader && parsed.hostname === "api.github.com") {
            headers.Authorization = `Bearer ${accessToken}`;
          }

          const res = await fetch(parsed.toString(), {
            method: "GET",
            headers,
            redirect: "manual",
            signal: AbortSignal.timeout(45_000),
          });

          if (res.status >= 300 && res.status < 400) {
            const location = res.headers.get("location");
            if (!location) {
              throw new GitHubError(
                "پاسخ تغییر مسیر GitHub برای دریافت سورس نامعتبر است.",
                "GITHUB_API_ERROR",
                502,
              );
            }
            const nextUrl = new URL(location, parsed);
            assertAllowedGitHubUrl(nextUrl.toString());
            if (nextUrl.hostname !== "api.github.com") {
              includeAuthHeader = false;
            }
            currentUrl = nextUrl.toString();
            continue;
          }

          response = res;
          break;
        }

        if (!response) {
          throw new GitHubError(
            "تعداد تغییر مسیرهای دانلود مخزن از حد مجاز گذشت.",
            "GITHUB_API_ERROR",
            502,
          );
        }

        if (!response.ok) {
          const msg = await response.text().catch(() => "");
          throw new GitHubError(
            `دریافت آرشیو مخزن از GitHub ناموفق بود (${response.status}): ${msg.slice(0, 180)}`,
            "GITHUB_API_ERROR",
            response.status >= 400 && response.status < 500 ? response.status : 502,
          );
        }

        const contentLengthHeader = response.headers.get("content-length");
        if (contentLengthHeader) {
          const len = Number.parseInt(contentLengthHeader, 10);
          if (Number.isFinite(len) && len > maxBytes) {
            throw new GitHubError(
              `حجم سورس مخزن (${Math.ceil(len / (1024 * 1024))}MB) از سقف مجاز فضای کاری بیشتر است.`,
              "GITHUB_API_ERROR",
              413,
            );
          }
        }

        const chunks: Buffer[] = [];
        let total = 0;
        const reader = response.body?.getReader();
        if (!reader) {
          const arr = await response.arrayBuffer();
          if (arr.byteLength > maxBytes) {
            throw new GitHubError(
              "حجم سورس مخزن از سقف مجاز فضای کاری بیشتر است.",
              "GITHUB_API_ERROR",
              413,
            );
          }
          return Buffer.from(arr);
        }

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBytes) {
              await reader.cancel().catch(() => {});
              throw new GitHubError(
                "حجم سورس مخزن از سقف مجاز فضای کاری بیشتر است.",
                "GITHUB_API_ERROR",
                413,
              );
            }
            chunks.push(Buffer.from(value));
          }
        }

        return Buffer.concat(chunks, total);
      };

      const apiZipUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zipball/${encodeURIComponent(branch)}`;
      if (!accessToken) {
        const codeloadUrl = `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/refs/heads/${encodeURIComponent(branch)}`;
        try {
          return await fetchZipFromUrl(codeloadUrl);
        } catch (err) {
          if (err instanceof GitHubError && err.statusCode === 404) {
            return await fetchZipFromUrl(apiZipUrl);
          }
          throw err;
        }
      }

      return fetchZipFromUrl(apiZipUrl);
    },

    async getBranchRef(accessToken, repoFullName, branch) {
      const [owner, repo] = repoFullName.split("/");
      if (!owner || !repo) {
        throw new GitHubError("نام مخزن معتبر نیست.", "GITHUB_API_ERROR", 400);
      }
      const data = await githubJsonFetch<{ object?: { sha?: string } }>(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`,
        { accessToken },
      );
      if (!data.object?.sha) {
        throw new GitHubError(
          `شناسه شاخه ${branch} در گیت‌هاب یافت نشد.`,
          "GITHUB_API_ERROR",
          404,
        );
      }
      return { sha: data.object.sha };
    },

    async createBranchRef(accessToken, repoFullName, newBranchName, fromSha) {
      const [owner, repo] = repoFullName.split("/");
      if (!owner || !repo) {
        throw new GitHubError("نام مخزن معتبر نیست.", "GITHUB_API_ERROR", 400);
      }
      await githubJsonFetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
        {
          method: "POST",
          accessToken,
          contentType: "application/json",
          body: JSON.stringify({
            ref: `refs/heads/${newBranchName}`,
            sha: fromSha,
          }),
        },
      );
    },

    async getFileContent(accessToken, repoFullName, filePath, branch) {
      const [owner, repo] = repoFullName.split("/");
      if (!owner || !repo) {
        throw new GitHubError("نام مخزن معتبر نیست.", "GITHUB_API_ERROR", 400);
      }
      const encodedPath = filePath
        .split("/")
        .map((s) => encodeURIComponent(s))
        .join("/");
      const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
      assertAllowedGitHubUrl(url);
      const res = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${accessToken}`,
          "User-Agent": "seo-engine-analyzer",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 404) {
        return null;
      }
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        throw new GitHubError(
          `خطا در خواندن فایل ${filePath} از گیت‌هاب (${res.status}): ${msg.slice(0, 180)}`,
          "GITHUB_API_ERROR",
          res.status >= 400 && res.status < 500 ? res.status : 502,
        );
      }
      const json = (await res.json()) as {
        sha?: string;
        content?: string;
        encoding?: string;
      };
      if (!json.sha || typeof json.content !== "string") {
        throw new GitHubError(
          `ساختار فایل ${filePath} از گیت‌هاب قابل خواندن نبود.`,
          "GITHUB_API_ERROR",
          502,
        );
      }
      const decoded = Buffer.from(
        json.content.replace(/\n/g, ""),
        "base64",
      ).toString("utf8");
      return { sha: json.sha, content: decoded };
    },

    async upsertFileContent(accessToken, repoFullName, params) {
      const [owner, repo] = repoFullName.split("/");
      if (!owner || !repo) {
        throw new GitHubError("نام مخزن معتبر نیست.", "GITHUB_API_ERROR", 400);
      }
      const encodedPath = params.filePath
        .split("/")
        .map((s) => encodeURIComponent(s))
        .join("/");
      const res = await githubJsonFetch<{ commit?: { sha?: string } }>(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`,
        {
          method: "PUT",
          accessToken,
          contentType: "application/json",
          body: JSON.stringify({
            message: params.message,
            content: params.contentBase64,
            branch: params.branch,
            ...(params.sha ? { sha: params.sha } : {}),
          }),
        },
      );
      return { commitSha: res.commit?.sha ?? "" };
    },

    async createPullRequest(accessToken, repoFullName, params) {
      const [owner, repo] = repoFullName.split("/");
      if (!owner || !repo) {
        throw new GitHubError("نام مخزن معتبر نیست.", "GITHUB_API_ERROR", 400);
      }
      const res = await githubJsonFetch<{ number?: number; html_url?: string }>(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
        {
          method: "POST",
          accessToken,
          contentType: "application/json",
          body: JSON.stringify({
            title: params.title,
            body: params.body,
            head: params.head,
            base: params.base,
            draft: params.draft,
          }),
        },
      );
      if (!res.number || !res.html_url) {
        throw new GitHubError(
          "ساخت Pull Request در گیت‌هاب پاسخ معتبری برنگرداند.",
          "GITHUB_API_ERROR",
          502,
        );
      }
      return { number: res.number, htmlUrl: res.html_url };
    },
  };
}

export interface GitHubAppConfig {
  appId?: string | undefined;
  appSlug?: string | undefined;
  clientId?: string | undefined;
  clientSecret?: string | undefined;
  redirectUri?: string | undefined;
  stateSecret?: string | undefined;
  tokenEncryptionKey?: string | undefined;
  transport?: GitHubApiTransport;
  analyzeZipService?: AnalyzeZipService;
}

export interface SerializedGitHubConnection {
  id: string;
  siteId: string;
  githubLogin: string;
  installationId: string | null;
  selectedRepoFullName: string | null;
  selectedBranch: string | null;
  availableRepos: GitHubRepoSummary[];
  lastCommitSha: string | null;
  status: string;
  lastAnalyzedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GitHubOverview {
  oauthConfigured: boolean;
  appSlug: string;
  installPageUrl: string;
  connection: SerializedGitHubConnection | null;
}

interface GitHubOAuthStatePayload {
  workspaceId: string;
  siteId: string;
  actorUserId: string;
  nonce: string;
  redirectPath: string;
  issuedAt: number;
}

function resolveSigningSecret(explicitSecret?: string): string {
  const raw = resolveOAuthSigningSecret(explicitSecret);
  if (raw.length < 32) {
    throw new GitHubError(
      "SESSION_SECRET (حداقل ۳۲ کاراکتر) برای امضای امنیتی OAuth گیت‌هاب الزامی است.",
      "GITHUB_NOT_CONFIGURED",
      503,
    );
  }
  return raw;
}

export function serializeGitHubConnection(
  row: GitHubConnectionRow,
): SerializedGitHubConnection {
  return {
    id: row.id,
    siteId: row.siteId,
    githubLogin: row.githubLogin,
    installationId: row.installationId,
    selectedRepoFullName: row.selectedRepoFullName,
    selectedBranch: row.selectedBranch,
    availableRepos: row.availableRepos,
    lastCommitSha: row.lastCommitSha,
    status: row.status,
    lastAnalyzedAt: row.lastAnalyzedAt ? row.lastAnalyzedAt.toISOString() : null,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class GitHubAppService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;
  private readonly transport: GitHubApiTransport;
  private readonly analyzeZipService: AnalyzeZipService;
  private readonly appId: string;
  private readonly appSlug: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;
  private readonly stateSecretOverride: string | undefined;
  private readonly tokenEncryptionKeyOverride: string | undefined;

  constructor(
    private readonly db: AppDatabase,
    config: GitHubAppConfig = {},
  ) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
    this.transport = config.transport ?? createDefaultGitHubTransport();
    this.analyzeZipService = config.analyzeZipService ?? new AnalyzeZipService(db);
    this.appId = (config.appId ?? process.env.GITHUB_APP_ID ?? "").trim();
    this.appSlug = (
      config.appSlug ??
      process.env.GITHUB_APP_SLUG ??
      "seo-engine-analyzer"
    ).trim();
    this.clientId = (config.clientId ?? process.env.GITHUB_CLIENT_ID ?? "").trim();
    this.clientSecret = (
      config.clientSecret ??
      process.env.GITHUB_CLIENT_SECRET ??
      ""
    ).trim();
    const baseAppUrl = resolveAppBaseUrl();
    this.redirectUri = (
      config.redirectUri ??
      (process.env.GITHUB_REDIRECT_URI?.trim() || undefined) ??
      `${baseAppUrl}/api/integrations/github/callback`
    ).trim();
    this.stateSecretOverride = config.stateSecret;
    this.tokenEncryptionKeyOverride = config.tokenEncryptionKey;
  }

  get isOAuthConfigured(): boolean {
    return this.clientId.length > 0 && this.clientSecret.length > 0;
  }

  getAppSlug(): string {
    return this.appSlug;
  }

  getRedirectUri(): string {
    return this.redirectUri;
  }

  async getSiteOverview(
    scope: TenantScope,
    siteId: string,
  ): Promise<GitHubOverview> {
    await this.tenantRepo.getSite(scope, siteId);
    const [row] = await this.db
      .select()
      .from(githubConnections)
      .where(
        and(
          eq(githubConnections.workspaceId, scope.workspaceId),
          eq(githubConnections.siteId, siteId),
        ),
      )
      .limit(1);

    return {
      oauthConfigured: this.isOAuthConfigured,
      appSlug: this.appSlug,
      installPageUrl: `https://github.com/apps/${encodeURIComponent(this.appSlug)}`,
      connection: row ? serializeGitHubConnection(row) : null,
    };
  }

  async createAuthorizationUrl(
    scope: TenantScope,
    siteId: string,
    options?: {
      mode?: "install" | "oauth";
      redirectPath?: string;
      ipAddress?: string | null;
    },
  ): Promise<{ authUrl: string; nonce: string }> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به اتصال GitHub نیست.",
        "FORBIDDEN",
        403,
      );
    }

    if (!this.isOAuthConfigured) {
      throw new GitHubError(
        "شناسه و کلید OAuth گیت‌هاب (GITHUB_CLIENT_ID و GITHUB_CLIENT_SECRET) هنوز در سرور تنظیم نشده است.",
        "GITHUB_NOT_CONFIGURED",
        503,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const signingSecret = resolveSigningSecret(this.stateSecretOverride);
    const nonce = crypto.randomBytes(16).toString("base64url");
    const safeRedirectPath =
      options?.redirectPath && options.redirectPath.startsWith("/")
        ? options.redirectPath
        : `/dashboard/sites/${site.id}`;

    const payload: GitHubOAuthStatePayload = {
      workspaceId: scope.workspaceId,
      siteId: site.id,
      actorUserId: scope.userId,
      nonce,
      redirectPath: safeRedirectPath,
      issuedAt: Date.now(),
    };

    const stateToken = signOAuthStatePayload(
      payload,
      "github-oauth-state",
      signingSecret,
    );

    const authUrlObj =
      options?.mode === "oauth"
        ? new URL("https://github.com/login/oauth/authorize")
        : new URL(
            `https://github.com/apps/${encodeURIComponent(this.appSlug)}/installations/new`,
          );

    if (options?.mode === "oauth") {
      authUrlObj.searchParams.set("client_id", this.clientId);
      authUrlObj.searchParams.set("redirect_uri", this.redirectUri);
    }
    authUrlObj.searchParams.set("state", stateToken);

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "github.oauth_started",
      targetType: "site",
      targetId: site.id,
      ipAddress: options?.ipAddress ?? null,
      metadata: {
        domain: site.domain,
        appId: this.appId || null,
        mode: options?.mode ?? "install",
      },
    });

    return {
      authUrl: authUrlObj.toString(),
      nonce,
    };
  }

  async completeCallback(params: {
    code: string;
    stateToken: string;
    expectedNonce: string;
    installationId?: string | null;
    ipAddress?: string | null;
  }): Promise<{
    connection: SerializedGitHubConnection;
    redirectPath: string;
  }> {
    if (!this.isOAuthConfigured) {
      throw new GitHubError(
        "تنظیمات GitHub App در سرور کامل نیست.",
        "GITHUB_NOT_CONFIGURED",
        503,
      );
    }

    const signingSecret = resolveSigningSecret(this.stateSecretOverride);
    let state: GitHubOAuthStatePayload;
    try {
      state = verifyOAuthStatePayload<GitHubOAuthStatePayload>(
        params.stateToken,
        "github-oauth-state",
        signingSecret,
        OAUTH_STATE_TTL_MS,
      );
    } catch (err) {
      if (err instanceof OAuthStateValidationError) {
        throw new GitHubError(err.message, "GITHUB_OAUTH_ERROR", 400);
      }
      throw err;
    }

    const redirectPath = state.redirectPath || `/dashboard/sites/${state.siteId}`;
    if (!params.expectedNonce || params.expectedNonce !== state.nonce) {
      throw new GitHubError(
        "نشست امنیتی بازگشت GitHub نامعتبر است؛ لطفاً دوباره اقدام کنید.",
        "GITHUB_OAUTH_ERROR",
        400,
        redirectPath,
      );
    }

    const tokenResp = await this.transport.exchangeCode({
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      code: params.code,
      redirectUri: this.redirectUri,
    });

    const user = await this.transport.getAuthenticatedUser(tokenResp.access_token);
    const installations = await this.transport.listUserInstallations(
      tokenResp.access_token,
    );

    const installationIds = new Set<string>();
    if (params.installationId && /^\d+$/.test(params.installationId.trim())) {
      installationIds.add(params.installationId.trim());
    }
    for (const inst of installations) {
      installationIds.add(String(inst.id));
    }

    const reposByName = new Map<string, GitHubRepoSummary>();
    for (const instId of installationIds) {
      try {
        const repos = await this.transport.listInstallationRepositories(
          tokenResp.access_token,
          instId,
        );
        for (const r of repos) {
          reposByName.set(r.fullName, r);
        }
      } catch {
        // Ignore an inaccessible installation while keeping other valid ones
      }
    }

    const availableRepos = Array.from(reposByName.values());
    const singleRepo = availableRepos.length === 1 ? availableRepos[0]! : null;
    const status = singleRepo ? "connected" : "pending_repo_selection";

    const encKey = this.tokenEncryptionKeyOverride ?? signingSecret;
    const encryptedAccessToken = encryptOAuthToken(tokenResp.access_token, encKey);
    const encryptedRefreshToken = tokenResp.refresh_token
      ? encryptOAuthToken(tokenResp.refresh_token, encKey)
      : null;
    const expiresAt =
      typeof tokenResp.expires_in === "number"
        ? new Date(Date.now() + tokenResp.expires_in * 1000)
        : null;
    const primaryInstallationId =
      params.installationId?.trim() ||
      (installations[0] ? String(installations[0].id) : null);
    const now = new Date();

    const [saved] = await this.db
      .insert(githubConnections)
      .values({
        workspaceId: state.workspaceId,
        siteId: state.siteId,
        githubLogin: user.login,
        installationId: primaryInstallationId,
        selectedRepoFullName: singleRepo ? singleRepo.fullName : null,
        selectedBranch: singleRepo ? singleRepo.defaultBranch : null,
        availableRepos,
        encryptedAccessToken,
        encryptedRefreshToken,
        accessTokenExpiresAt: expiresAt,
        status,
        lastError: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: githubConnections.siteId,
        set: {
          workspaceId: state.workspaceId,
          githubLogin: user.login,
          installationId: primaryInstallationId,
          selectedRepoFullName: singleRepo ? singleRepo.fullName : null,
          selectedBranch: singleRepo ? singleRepo.defaultBranch : null,
          availableRepos,
          encryptedAccessToken,
          encryptedRefreshToken,
          accessTokenExpiresAt: expiresAt,
          status,
          lastError: null,
          updatedAt: now,
        },
      })
      .returning();

    await this.auditLogger.record({
      workspaceId: state.workspaceId,
      actorUserId: state.actorUserId,
      eventType: "github.connected",
      targetType: "site",
      targetId: state.siteId,
      ipAddress: params.ipAddress ?? null,
      metadata: {
        githubLogin: user.login,
        reposCount: availableRepos.length,
        selectedRepo: singleRepo?.fullName ?? null,
      },
    });

    return {
      connection: serializeGitHubConnection(saved!),
      redirectPath,
    };
  }

  private async resolveValidAccessToken(
    connection: GitHubConnectionRow,
  ): Promise<string> {
    const encKey =
      this.tokenEncryptionKeyOverride ??
      resolveSigningSecret(this.stateSecretOverride);

    const needsRefresh =
      connection.accessTokenExpiresAt !== null &&
      connection.accessTokenExpiresAt.getTime() <= Date.now() + 60_000;

    if (!needsRefresh) {
      const tok = decryptOAuthToken(connection.encryptedAccessToken, encKey);
      return tok === "__PUBLIC_REPO__" ? "" : tok;
    }

    if (!connection.encryptedRefreshToken || !this.isOAuthConfigured) {
      return decryptOAuthToken(connection.encryptedAccessToken, encKey);
    }

    const rawRefresh = decryptOAuthToken(connection.encryptedRefreshToken, encKey);
    const refreshed = await this.transport.refreshAccessToken({
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      refreshToken: rawRefresh,
    });

    const newEncAccess = encryptOAuthToken(refreshed.access_token, encKey);
    const newEncRefresh = refreshed.refresh_token
      ? encryptOAuthToken(refreshed.refresh_token, encKey)
      : connection.encryptedRefreshToken;
    const newExpiresAt =
      typeof refreshed.expires_in === "number"
        ? new Date(Date.now() + refreshed.expires_in * 1000)
        : null;

    await this.db
      .update(githubConnections)
      .set({
        encryptedAccessToken: newEncAccess,
        encryptedRefreshToken: newEncRefresh,
        accessTokenExpiresAt: newExpiresAt,
        updatedAt: new Date(),
      })
      .where(eq(githubConnections.id, connection.id));

    return refreshed.access_token;
  }

  async selectRepository(
    scope: TenantScope,
    siteId: string,
    repoFullName: string,
    branch?: string,
  ): Promise<SerializedGitHubConnection> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به تغییر تنظیمات GitHub نیست.",
        "FORBIDDEN",
        403,
      );
    }

    await this.tenantRepo.getSite(scope, siteId);
    const [existing] = await this.db
      .select()
      .from(githubConnections)
      .where(
        and(
          eq(githubConnections.workspaceId, scope.workspaceId),
          eq(githubConnections.siteId, siteId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new GitHubError(
        "ابتدا اتصال GitHub را برقرار کنید.",
        "GITHUB_NOT_CONNECTED",
        400,
      );
    }

    const matched = existing.availableRepos.find(
      (r) => r.fullName === repoFullName.trim(),
    );
    if (!matched) {
      throw new GitHubError(
        "مخزن انتخاب‌شده در فهرست دسترسی‌های مجاز شما یافت نشد.",
        "GITHUB_REPO_REQUIRED",
        400,
      );
    }

    const cleanBranch = branch?.trim() || matched.defaultBranch || "main";
    const [updated] = await this.db
      .update(githubConnections)
      .set({
        selectedRepoFullName: matched.fullName,
        selectedBranch: cleanBranch,
        status: "connected",
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(githubConnections.id, existing.id))
      .returning();

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "github.repo_selected",
      targetType: "site",
      targetId: siteId,
      metadata: {
        repoFullName: matched.fullName,
        branch: cleanBranch,
      },
    });

    return serializeGitHubConnection(updated!);
  }

  async refreshRepositories(
    scope: TenantScope,
    siteId: string,
  ): Promise<SerializedGitHubConnection> {
    await this.tenantRepo.getSite(scope, siteId);
    const [existing] = await this.db
      .select()
      .from(githubConnections)
      .where(
        and(
          eq(githubConnections.workspaceId, scope.workspaceId),
          eq(githubConnections.siteId, siteId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new GitHubError(
        "اتصال فعالی به GitHub ثبت نشده است.",
        "GITHUB_NOT_CONNECTED",
        400,
      );
    }

    if (!existing.installationId) {
      return serializeGitHubConnection(existing);
    }
    const token = await this.resolveValidAccessToken(existing);
    if (!token) {
      return serializeGitHubConnection(existing);
    }
    const installations = await this.transport.listUserInstallations(token);
    const ids = new Set<string>();
    if (existing.installationId) ids.add(existing.installationId);
    for (const inst of installations) ids.add(String(inst.id));

    const reposByName = new Map<string, GitHubRepoSummary>();
    for (const instId of ids) {
      try {
        const repos = await this.transport.listInstallationRepositories(
          token,
          instId,
        );
        for (const r of repos) {
          reposByName.set(r.fullName, r);
        }
      } catch {
        // Skip unreachable installation
      }
    }

    const availableRepos = Array.from(reposByName.values());
    const [updated] = await this.db
      .update(githubConnections)
      .set({
        availableRepos,
        updatedAt: new Date(),
      })
      .where(eq(githubConnections.id, existing.id))
      .returning();

    return serializeGitHubConnection(updated!);
  }

  async connectDirectRepository(
    scope: TenantScope,
    siteId: string,
    input: {
      repoUrl: string;
      branch?: string | undefined;
      accessToken?: string | undefined;
      ipAddress?: string | null | undefined;
    },
  ): Promise<SerializedGitHubConnection> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به اتصال GitHub نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const raw = input.repoUrl.trim();
    let repoFullName = raw;
    if (/^https?:\/\//i.test(raw)) {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(raw);
      } catch {
        throw new GitHubError("آدرس مخزن GitHub معتبر نیست.", "GITHUB_API_ERROR", 400);
      }
      if (parsedUrl.hostname !== "github.com" && parsedUrl.hostname !== "www.github.com") {
        throw new GitHubError("فقط نشانی‌های github.com پشتیبانی می‌شوند.", "GITHUB_API_ERROR", 400);
      }
      const parts = parsedUrl.pathname.replace(/^\/+|\/+$/g, "").split("/");
      if (parts.length < 2) {
        throw new GitHubError("مسیر مخزن باید شامل مالک و نام مخزن (owner/repo) باشد.", "GITHUB_API_ERROR", 400);
      }
      repoFullName = `${parts[0]}/${parts[1]!.replace(/\.git$/i, "")}`;
    } else {
      const cleaned = raw.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
      const parts = cleaned.split("/");
      if (parts.length !== 2 || !parts[0] || !parts[1]) {
        throw new GitHubError("فرمت مخزن باید owner/repo یا لینک github.com باشد.", "GITHUB_API_ERROR", 400);
      }
      repoFullName = `${parts[0]}/${parts[1]}`;
    }

    const pat = input.accessToken?.trim() ?? "";
    const repoInfo: GitHubRepoSummary = this.transport.getRepositoryInfo
      ? await this.transport.getRepositoryInfo(pat, repoFullName)
      : {
          id: 0,
          fullName: repoFullName,
          defaultBranch: input.branch?.trim() || "main",
          private: Boolean(pat),
        };

    const chosenBranch = input.branch?.trim() || repoInfo.defaultBranch || "main";
    const encKey =
      this.tokenEncryptionKeyOverride ??
      resolveSigningSecret(this.stateSecretOverride);
    const encryptedAccessToken = encryptOAuthToken(
      pat || "__PUBLIC_REPO__",
      encKey,
    );

    const [existing] = await this.db
      .select()
      .from(githubConnections)
      .where(
        and(
          eq(githubConnections.workspaceId, scope.workspaceId),
          eq(githubConnections.siteId, site.id),
        ),
      )
      .limit(1);

    const now = new Date();
    const ownerLabel = repoInfo.fullName.split("/")[0] || "public";
    let saved: GitHubConnectionRow | undefined;

    if (existing) {
      [saved] = await this.db
        .update(githubConnections)
        .set({
          githubLogin: pat ? `${ownerLabel} (PAT)` : `${ownerLabel} (عمومی)`,
          installationId: null,
          encryptedAccessToken,
          encryptedRefreshToken: null,
          accessTokenExpiresAt: null,
          availableRepos: [repoInfo],
          selectedRepoFullName: repoInfo.fullName,
          selectedBranch: chosenBranch,
          status: "connected",
          updatedAt: now,
        })
        .where(eq(githubConnections.id, existing.id))
        .returning();
    } else {
      [saved] = await this.db
        .insert(githubConnections)
        .values({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          githubLogin: pat ? `${ownerLabel} (PAT)` : `${ownerLabel} (عمومی)`,
          installationId: null,
          encryptedAccessToken,
          encryptedRefreshToken: null,
          accessTokenExpiresAt: null,
          availableRepos: [repoInfo],
          selectedRepoFullName: repoInfo.fullName,
          selectedBranch: chosenBranch,
          status: "connected",
          createdAt: now,
          updatedAt: now,
        })
        .returning();
    }

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "github.connected",
      targetType: "site",
      targetId: site.id,
      ipAddress: input.ipAddress ?? null,
      metadata: {
        mode: pat ? "direct_pat" : "direct_public",
        selectedRepo: repoInfo.fullName,
        branch: chosenBranch,
      },
    });

    return serializeGitHubConnection(saved!);
  }

  async analyzeConnectedRepo(
    scope: TenantScope,
    siteId: string,
    options?: { ipAddress?: string | null; preferredFramework?: string },
  ): Promise<{
    analysis: AnalyzeZipArchiveResult;
    repoFullName: string;
    branch: string;
    commitSha: string | null;
  }> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به اجرای تحلیل مخزن نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const [existing] = await this.db
      .select()
      .from(githubConnections)
      .where(
        and(
          eq(githubConnections.workspaceId, scope.workspaceId),
          eq(githubConnections.siteId, site.id),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new GitHubError(
        "ابتدا مخزن GitHub خود را متصل کنید.",
        "GITHUB_NOT_CONNECTED",
        400,
      );
    }

    if (!existing.selectedRepoFullName) {
      throw new GitHubError(
        "لطفاً ابتدا مخزن مورد نظر را انتخاب و ذخیره کنید.",
        "GITHUB_REPO_REQUIRED",
        400,
      );
    }

    const branch = existing.selectedBranch || "main";
    const token = await this.resolveValidAccessToken(existing);

    try {
      const [commitSha, zipBuffer] = await Promise.all([
        this.transport.getBranchHeadSha(
          token,
          existing.selectedRepoFullName,
          branch,
        ),
        this.transport.downloadRepoZipball(
          token,
          existing.selectedRepoFullName,
          branch,
          50 * 1024 * 1024,
        ),
      ]);

      const analyzeOpts: { preferredFramework?: string; ipAddress?: string | null } =
        {
          ipAddress: options?.ipAddress ?? null,
        };
      if (options?.preferredFramework && options.preferredFramework !== "auto") {
        analyzeOpts.preferredFramework = options.preferredFramework;
      }

      const analysis = await this.analyzeZipService.analyzeArchiveBuffer(
        scope,
        site.id,
        zipBuffer,
        analyzeOpts,
      );

      await this.db
        .update(githubConnections)
        .set({
          lastCommitSha: commitSha,
          lastAnalyzedAt: new Date(),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(githubConnections.id, existing.id));

      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "github.repo_analyzed",
        targetType: "site",
        targetId: site.id,
        ipAddress: options?.ipAddress ?? null,
        metadata: {
          repoFullName: existing.selectedRepoFullName,
          branch,
          commitSha,
          snapshotId: analysis.snapshotId,
          routesCount: analysis.routesCount,
        },
      });

      return {
        analysis,
        repoFullName: existing.selectedRepoFullName,
        branch,
        commitSha,
      };
    } catch (err) {
      const safeErr = redactSensitiveData(err) as { message?: string };
      await this.db
        .update(githubConnections)
        .set({
          lastError: (safeErr.message ?? "GitHub analysis error").slice(0, 500),
          updatedAt: new Date(),
        })
        .where(eq(githubConnections.id, existing.id));
      throw err;
    }
  }

  /**
   * Creates a GitHub Draft Pull Request ONLY from explicitly human-approved code fix proposals,
   * onto a dedicated feature branch with file baseline SHA concurrency checks.
   */
  async createDraftPullRequestForFixes(
    scope: TenantScope,
    siteId: string,
    options: {
      fixIds: string[];
      baseBranch?: string | undefined;
      ipAddress?: string | null | undefined;
    },
  ): Promise<{
    prNumber: number;
    prUrl: string;
    branchName: string;
    repoFullName: string;
    filesCommitted: string[];
  }> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به ساخت Pull Request نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const uniqueFixIds = Array.from(new Set(options.fixIds.map((id) => id.trim()).filter(Boolean)));
    if (uniqueFixIds.length === 0 || uniqueFixIds.length > 10) {
      throw new GitHubError(
        "بین ۱ تا ۱۰ اصلاح تأییدشده برای ساخت Draft PR انتخاب کنید.",
        "GITHUB_API_ERROR",
        400,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const fixRows = await this.db
      .select()
      .from(codeFixProposals)
      .where(
        and(
          eq(codeFixProposals.workspaceId, scope.workspaceId),
          eq(codeFixProposals.siteId, site.id),
          inArray(codeFixProposals.id, uniqueFixIds),
        ),
      );

    if (fixRows.length !== uniqueFixIds.length) {
      throw new TenantError(
        "یکی از پیشنهادهای اصلاح انتخاب‌شده در این سایت یافت نشد.",
        "NOT_FOUND",
        404,
      );
    }

    const seenPaths = new Set<string>();
    for (const fix of fixRows) {
      if (fix.status !== "approved") {
        throw new GitHubError(
          `اصلاح «${fix.title}» هنوز تأیید دستی نشده یا قبلاً ارسال شده است (وضعیت فعلی: ${fix.status}).`,
          "GITHUB_API_ERROR",
          400,
        );
      }
      if (!isSafeRelativeRepoPath(fix.filePath)) {
        throw new GitHubError(
          `مسیر فایل «${fix.filePath}» از نظر امنیتی مجاز نیست.`,
          "GITHUB_API_ERROR",
          400,
        );
      }
      if (seenPaths.has(fix.filePath)) {
        throw new GitHubError(
          `فایل ${fix.filePath} بیش از یک بار در این PR انتخاب شده است.`,
          "GITHUB_API_ERROR",
          400,
        );
      }
      seenPaths.add(fix.filePath);
    }

    const [existing] = await this.db
      .select()
      .from(githubConnections)
      .where(
        and(
          eq(githubConnections.workspaceId, scope.workspaceId),
          eq(githubConnections.siteId, site.id),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new GitHubError(
        "ابتدا مخزن GitHub خود را متصل کنید.",
        "GITHUB_NOT_CONNECTED",
        400,
      );
    }
    if (!existing.selectedRepoFullName) {
      throw new GitHubError(
        "لطفاً ابتدا مخزن مورد نظر را انتخاب و ذخیره کنید.",
        "GITHUB_REPO_REQUIRED",
        400,
      );
    }

    if (
      !this.transport.getBranchRef ||
      !this.transport.createBranchRef ||
      !this.transport.getFileContent ||
      !this.transport.upsertFileContent ||
      !this.transport.createPullRequest
    ) {
      throw new GitHubError(
        "درگاه ساخت Pull Request در این محیط پیکربندی نشده است.",
        "GITHUB_API_ERROR",
        501,
      );
    }

    const repoFullName = existing.selectedRepoFullName;
    const baseBranch = options.baseBranch?.trim() || existing.selectedBranch || "main";
    const token = await this.resolveValidAccessToken(existing);
    if (!token) {
      throw new GitHubError(
        "این مخزن در حالت فقط‌خواندنی عمومی متصل شده است؛ برای ساخت Draft PR از اتصال OAuth یا توکن دسترسی (PAT) استفاده کنید. همچنین می‌توانید Diff و کد اصلاح‌شده را مستقیماً کپی کنید.",
        "GITHUB_PR_PERMISSION_DENIED",
        403,
      );
    }
    const branchName = `seo-engine/seo-fixes-${Date.now().toString(36)}`;

    try {
      // Pre-flight concurrency verification BEFORE creating branch or writing commits
      const preparedFiles: Array<{
        fix: (typeof fixRows)[number];
        liveSha?: string | undefined;
      }> = [];

      for (const fix of fixRows) {
        const liveFile = await this.transport.getFileContent(
          token,
          repoFullName,
          fix.filePath,
          baseBranch,
        );

        if (fix.changeType === "create") {
          if (liveFile !== null) {
            throw new GitHubError(
              `فایل ${fix.filePath} هم‌اکنون در شاخه ${baseBranch} وجود دارد؛ برای جلوگیری از بازنویسی ناخواسته، ابتدا مخزن را دوباره تحلیل کنید.`,
              "GITHUB_FIX_CONFLICT",
              409,
            );
          }
          preparedFiles.push({ fix });
        } else {
          if (liveFile === null) {
            throw new GitHubError(
              `فایل ${fix.filePath} در شاخه ${baseBranch} یافت نشد؛ لطفاً مخزن را دوباره تحلیل کنید.`,
              "GITHUB_FIX_CONFLICT",
              409,
            );
          }
          const liveNormalizedSha = crypto
            .createHash("sha256")
            .update(liveFile.content.replace(/\r\n/g, "\n"), "utf8")
            .digest("hex");
          const expectedNormalizedSha = crypto
            .createHash("sha256")
            .update((fix.originalContent ?? "").replace(/\r\n/g, "\n"), "utf8")
            .digest("hex");

          if (liveNormalizedSha !== expectedNormalizedSha) {
            throw new GitHubError(
              `فایل ${fix.filePath} پس از آخرین تحلیل در GitHub تغییر کرده است؛ برای پیشگیری از تداخل کد، مخزن را دوباره تحلیل کنید.`,
              "GITHUB_FIX_CONFLICT",
              409,
            );
          }
          preparedFiles.push({ fix, liveSha: liveFile.sha });
        }
      }

      const { sha: baseSha } = await this.transport.getBranchRef(
        token,
        repoFullName,
        baseBranch,
      );
      await this.transport.createBranchRef(
        token,
        repoFullName,
        branchName,
        baseSha,
      );

      for (const item of preparedFiles) {
        await this.transport.upsertFileContent(token, repoFullName, {
          filePath: item.fix.filePath,
          branch: branchName,
          message: `chore(seo): ${item.fix.ruleId.toLowerCase()} in ${item.fix.filePath}`,
          contentBase64: Buffer.from(item.fix.proposedContent, "utf8").toString(
            "base64",
          ),
          sha: item.liveSha,
        });
      }

      const prBodyLines = [
        `## اصلاحات کنترل‌شده سئو برای ${site.domain}`,
        "",
        "این Pull Request در حالت **Draft** و تنها پس از بررسی و تأیید دستی در داشبورد موتور سئو ساخته شده است:",
        "",
        ...fixRows.map(
          (f) => `- **\`${f.filePath}\`** (\`${f.ruleId}\`): ${f.title}`,
        ),
        "",
        "> لطفاً پیش از Merge تغییرات، Diff فایل‌ها را در GitHub بررسی و بیلد پروژه را تأیید کنید.",
      ];

      const pr = await this.transport.createPullRequest(token, repoFullName, {
        title: `fix(seo): apply ${fixRows.length} human-approved SEO fix${fixRows.length > 1 ? "es" : ""} for ${site.domain}`,
        body: prBodyLines.join("\n"),
        head: branchName,
        base: baseBranch,
        draft: true,
      });

      const now = new Date();
      await this.db
        .update(codeFixProposals)
        .set({
          status: "pr_created",
          prNumber: pr.number,
          prUrl: pr.htmlUrl,
          prBranch: branchName,
          updatedAt: now,
        })
        .where(inArray(codeFixProposals.id, uniqueFixIds));

      await this.db.insert(notifications).values({
        workspaceId: scope.workspaceId,
        userId: scope.userId,
        type: "github_pr",
        title: `Draft PR #${pr.number} در GitHub ایجاد شد`,
        body: `${fixRows.length} اصلاح تأییدشده برای ${site.domain} در شاخه ${branchName} ثبت شد.`,
        link: `/dashboard/sites/${site.id}`,
      });

      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "github.draft_pr_created",
        targetType: "site",
        targetId: site.id,
        ipAddress: options.ipAddress ?? null,
        metadata: {
          repoFullName,
          baseBranch,
          branchName,
          prNumber: pr.number,
          prUrl: pr.htmlUrl,
          files: Array.from(seenPaths),
        },
      });

      return {
        prNumber: pr.number,
        prUrl: pr.htmlUrl,
        branchName,
        repoFullName,
        filesCommitted: Array.from(seenPaths),
      };
    } catch (err) {
      if (err instanceof GitHubError && err.statusCode === 403) {
        throw new GitHubError(
          "اپلیکیشن گیت‌هاب فعلاً دسترسی فقط‌خواندنی دارد. برای ایجاد Draft PR در تنظیمات GitHub App بخش Permissions سطوح Contents و Pull requests را روی Read & write بگذارید. تا آن زمان می‌توانید کد اصلاح‌شده یا Diff را مستقیم کپی کنید.",
          "GITHUB_PR_PERMISSION_DENIED",
          403,
        );
      }
      throw err;
    }
  }

  async disconnect(
    scope: TenantScope,
    siteId: string,
    ipAddress?: string | null,
  ): Promise<void> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به قطع اتصال GitHub نیست.",
        "FORBIDDEN",
        403,
      );
    }

    await this.tenantRepo.getSite(scope, siteId);
    await this.db
      .delete(githubConnections)
      .where(
        and(
          eq(githubConnections.workspaceId, scope.workspaceId),
          eq(githubConnections.siteId, siteId),
        ),
      );

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "github.disconnected",
      targetType: "site",
      targetId: siteId,
      ipAddress: ipAddress ?? null,
    });
  }
}
