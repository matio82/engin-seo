import { and, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  notifications,
  wpCmsChangeProposals,
  wpCmsConnections,
  type WpCmsChangeProposalRow,
  type WpCmsConnectionRow,
  type WpCmsFieldKey,
  type WpCmsProposalStatus,
  type WpCmsResourceType,
  type WpSeoPlugin,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { redactSensitiveData } from "../security/redaction.js";
import { safeFetch, type SafeFetchOptions } from "../security/safe-fetch.js";
import { assertPublicHttpUrl } from "../security/ssrf-policy.js";
import { decryptOAuthToken, encryptOAuthToken } from "../security/token-crypto.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";

export type WordPressCmsErrorCode =
  | "WP_CMS_NOT_CONNECTED"
  | "WP_CMS_AUTH_FAILED"
  | "WP_CMS_API_ERROR"
  | "WP_CMS_CONFLICT"
  | "WP_CMS_READONLY"
  | "WP_CMS_VALIDATION";

export class WordPressCmsError extends Error {
  constructor(
    message: string,
    public readonly code: WordPressCmsErrorCode,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = "WordPressCmsError";
  }
}

export interface WpRestDiscoveryInfo {
  siteName: string | null;
  namespaces: string[];
  seoPlugin: WpSeoPlugin;
  woocommerceActive: boolean;
  userLogin: string;
}

export interface WpRestItemRecord {
  id: number;
  resourceType: WpCmsResourceType;
  url: string;
  title: string;
  excerptText: string;
  seoTitle: string | null;
  seoDescription: string | null;
}

export interface WordPressRestTransport {
  verifyAndDiscover(params: {
    wpSiteUrl: string;
    username: string;
    appPassword: string;
    fetchOptions?: SafeFetchOptions | undefined;
  }): Promise<WpRestDiscoveryInfo>;
  listItems(params: {
    wpSiteUrl: string;
    username: string;
    appPassword: string;
    resourceType: WpCmsResourceType;
    limit: number;
    fetchOptions?: SafeFetchOptions | undefined;
  }): Promise<WpRestItemRecord[]>;
  getItem(params: {
    wpSiteUrl: string;
    username: string;
    appPassword: string;
    resourceType: WpCmsResourceType;
    wpObjectId: number;
    fetchOptions?: SafeFetchOptions | undefined;
  }): Promise<WpRestItemRecord | null>;
  updateItemField(params: {
    wpSiteUrl: string;
    username: string;
    appPassword: string;
    resourceType: WpCmsResourceType;
    wpObjectId: number;
    seoPlugin: WpSeoPlugin;
    fieldKey: WpCmsFieldKey;
    value: string;
    fetchOptions?: SafeFetchOptions | undefined;
  }): Promise<void>;
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeWpSiteOrigin(rawUrl: string): string {
  const parsed = assertPublicHttpUrl(rawUrl.trim());
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

function buildBasicAuthHeader(username: string, appPassword: string): string {
  const raw = `${username}:${appPassword}`;
  return `Basic ${Buffer.from(raw, "utf8").toString("base64")}`;
}

function endpointSegmentForResource(resourceType: WpCmsResourceType): string {
  if (resourceType === "post") return "posts";
  if (resourceType === "page") return "pages";
  return "product";
}

function detectPluginFromNamespaces(namespaces: string[]): {
  seoPlugin: WpSeoPlugin;
  woocommerceActive: boolean;
} {
  const lower = namespaces.map((n) => n.toLowerCase());
  let seoPlugin: WpSeoPlugin = "native";
  if (lower.some((n) => n.startsWith("yoast/"))) seoPlugin = "yoast";
  else if (lower.some((n) => n.startsWith("rankmath/"))) seoPlugin = "rankmath";

  const woocommerceActive = lower.some((n) => n.startsWith("wc/"));
  return { seoPlugin, woocommerceActive };
}

function parseWpItemJson(
  raw: Record<string, unknown>,
  resourceType: WpCmsResourceType,
  fallbackUrl: string,
): WpRestItemRecord {
  const id = typeof raw.id === "number" ? raw.id : 0;
  const link = typeof raw.link === "string" && raw.link ? raw.link : fallbackUrl;

  const titleObj = raw.title as Record<string, unknown> | undefined;
  const rawTitle =
    typeof titleObj?.rendered === "string"
      ? stripHtmlTags(titleObj.rendered)
      : typeof titleObj?.raw === "string"
        ? stripHtmlTags(titleObj.raw)
        : `#${id}`;

  const excerptObj = raw.excerpt as Record<string, unknown> | undefined;
  const rawExcerpt =
    typeof excerptObj?.raw === "string"
      ? stripHtmlTags(excerptObj.raw)
      : typeof excerptObj?.rendered === "string"
        ? stripHtmlTags(excerptObj.rendered)
        : "";

  const meta = (raw.meta ?? {}) as Record<string, unknown>;
  const yoastJson = (raw.yoast_head_json ?? {}) as Record<string, unknown>;

  const seoTitle =
    (typeof meta._yoast_wpseo_title === "string" && meta._yoast_wpseo_title.trim()) ||
    (typeof meta.rank_math_title === "string" && meta.rank_math_title.trim()) ||
    (typeof yoastJson.title === "string" && yoastJson.title.trim()) ||
    null;

  const seoDescription =
    (typeof meta._yoast_wpseo_metadesc === "string" && meta._yoast_wpseo_metadesc.trim()) ||
    (typeof meta.rank_math_description === "string" && meta.rank_math_description.trim()) ||
    (typeof yoastJson.description === "string" && yoastJson.description.trim()) ||
    null;

  return {
    id,
    resourceType,
    url: link,
    title: rawTitle || `#${id}`,
    excerptText: rawExcerpt,
    seoTitle,
    seoDescription,
  };
}

export function createDefaultWordPressRestTransport(): WordPressRestTransport {
  async function wpJsonFetch(
    url: string,
    options: {
      method?: "GET" | "POST";
      username: string;
      appPassword: string;
      body?: Record<string, unknown>;
      fetchOptions?: SafeFetchOptions | undefined;
    },
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (options.username && options.appPassword) {
      headers.Authorization = buildBasicAuthHeader(options.username, options.appPassword);
    }
    let serializedBody: string | undefined;
    if (options.body) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(options.body);
    }

    const res = await safeFetch(url, {
      ...options.fetchOptions,
      method: options.method ?? "GET",
      headers,
      body: serializedBody,
      maxRedirects: 2,
      timeoutMs: 12_000,
      maxBytes: 4 * 1024 * 1024,
      accept: "application/json",
    });

    if (res.statusCode === 401 || res.statusCode === 403) {
      throw new WordPressCmsError(
        "احراز هویت در WordPress REST API ناموفق بود؛ نام کاربری یا Application Password و دسترسی ویرایش را بررسی کنید.",
        "WP_CMS_AUTH_FAILED",
        401,
      );
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new WordPressCmsError(
        `پاسخ ناموفق از WordPress REST API (کد ${res.statusCode}).`,
        "WP_CMS_API_ERROR",
        res.statusCode === 404 ? 404 : 502,
      );
    }

    try {
      return JSON.parse(res.body.toString("utf8")) as unknown;
    } catch {
      throw new WordPressCmsError(
        "پاسخ WordPress REST API فرمت JSON معتبر نداشت.",
        "WP_CMS_API_ERROR",
        502,
      );
    }
  }

  return {
    async verifyAndDiscover(params) {
      const base = params.wpSiteUrl.replace(/\/+$/, "");
      const hasAuth = Boolean(params.username && params.appPassword);
      const [indexPayload, mePayload] = await Promise.all([
        wpJsonFetch(`${base}/wp-json/`, {
          username: params.username,
          appPassword: params.appPassword,
          fetchOptions: params.fetchOptions,
        }),
        hasAuth
          ? wpJsonFetch(`${base}/wp-json/wp/v2/users/me?context=edit`, {
              username: params.username,
              appPassword: params.appPassword,
              fetchOptions: params.fetchOptions,
            })
          : wpJsonFetch(`${base}/wp-json/wp/v2/posts?per_page=1&_fields=id`, {
              username: "",
              appPassword: "",
              fetchOptions: params.fetchOptions,
            }),
      ]);

      const idxObj = (indexPayload ?? {}) as Record<string, unknown>;
      const meObj = (!Array.isArray(mePayload) && mePayload ? mePayload : {}) as Record<string, unknown>;
      const namespaces = Array.isArray(idxObj.namespaces)
        ? idxObj.namespaces.filter((n): n is string => typeof n === "string")
        : [];
      const detected = detectPluginFromNamespaces(namespaces);

      return {
        siteName: typeof idxObj.name === "string" ? idxObj.name : null,
        namespaces,
        seoPlugin: detected.seoPlugin,
        woocommerceActive: detected.woocommerceActive,
        userLogin: hasAuth
          ? typeof meObj.slug === "string"
            ? meObj.slug
            : typeof meObj.name === "string"
              ? meObj.name
              : params.username
          : "__public_readonly__",
      };
    },

    async listItems(params) {
      const base = params.wpSiteUrl.replace(/\/+$/, "");
      const seg = endpointSegmentForResource(params.resourceType);
      const hasAuth = Boolean(params.username && params.appPassword);
      const url = `${base}/wp-json/wp/v2/${seg}?per_page=${Math.min(Math.max(params.limit, 1), 25)}&status=publish${hasAuth ? "&context=edit" : ""}`;
      const payload = await wpJsonFetch(url, {
        username: params.username,
        appPassword: params.appPassword,
        fetchOptions: params.fetchOptions,
      });
      if (!Array.isArray(payload)) return [];
      return payload
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object"))
        .map((row) => parseWpItemJson(row, params.resourceType, base));
    },

    async getItem(params) {
      const base = params.wpSiteUrl.replace(/\/+$/, "");
      const seg = endpointSegmentForResource(params.resourceType);
      const hasAuth = Boolean(params.username && params.appPassword);
      try {
        const payload = await wpJsonFetch(
          `${base}/wp-json/wp/v2/${seg}/${params.wpObjectId}${hasAuth ? "?context=edit" : ""}`,
          {
            username: params.username,
            appPassword: params.appPassword,
            fetchOptions: params.fetchOptions,
          },
        );
        if (!payload || typeof payload !== "object") return null;
        return parseWpItemJson(
          payload as Record<string, unknown>,
          params.resourceType,
          base,
        );
      } catch (err) {
        if (err instanceof WordPressCmsError && err.statusCode === 404) {
          return null;
        }
        throw err;
      }
    },

    async updateItemField(params) {
      const base = params.wpSiteUrl.replace(/\/+$/, "");
      const seg = endpointSegmentForResource(params.resourceType);
      const payloadBody: Record<string, unknown> = {};

      if (params.fieldKey === "title") {
        payloadBody.title = params.value;
      } else if (params.fieldKey === "excerpt") {
        payloadBody.excerpt = params.value;
      } else if (params.fieldKey === "seo_title") {
        if (params.seoPlugin === "yoast") {
          payloadBody.meta = { _yoast_wpseo_title: params.value };
        } else if (params.seoPlugin === "rankmath") {
          payloadBody.meta = { rank_math_title: params.value };
        } else {
          payloadBody.title = params.value;
        }
      } else if (params.fieldKey === "seo_description") {
        if (params.seoPlugin === "yoast") {
          payloadBody.meta = { _yoast_wpseo_metadesc: params.value };
        } else if (params.seoPlugin === "rankmath") {
          payloadBody.meta = { rank_math_description: params.value };
        } else {
          payloadBody.excerpt = params.value;
        }
      }

      await wpJsonFetch(`${base}/wp-json/wp/v2/${seg}/${params.wpObjectId}`, {
        method: "POST",
        username: params.username,
        appPassword: params.appPassword,
        body: payloadBody,
        fetchOptions: params.fetchOptions,
      });
    },
  };
}

export interface SerializedWpCmsConnection {
  id: string;
  siteId: string;
  wpSiteUrl: string;
  username: string;
  seoPlugin: WpSeoPlugin;
  woocommerceActive: boolean;
  status: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SerializedWpCmsProposal {
  id: string;
  siteId: string;
  resourceType: WpCmsResourceType;
  wpObjectId: number;
  resourceUrl: string;
  resourceTitle: string;
  fieldKey: WpCmsFieldKey;
  originalValue: string | null;
  proposedValue: string;
  rationale: string;
  status: WpCmsProposalStatus;
  reviewedAt: string | null;
  appliedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface WpCmsOverview {
  connection: SerializedWpCmsConnection | null;
  proposals: SerializedWpCmsProposal[];
}

function serializeConnection(row: WpCmsConnectionRow): SerializedWpCmsConnection {
  return {
    id: row.id,
    siteId: row.siteId,
    wpSiteUrl: row.wpSiteUrl,
    username: row.username,
    seoPlugin: row.seoPlugin,
    woocommerceActive: row.woocommerceActive,
    status: row.status,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeProposal(row: WpCmsChangeProposalRow): SerializedWpCmsProposal {
  return {
    id: row.id,
    siteId: row.siteId,
    resourceType: row.resourceType,
    wpObjectId: row.wpObjectId,
    resourceUrl: row.resourceUrl,
    resourceTitle: row.resourceTitle,
    fieldKey: row.fieldKey,
    originalValue: row.originalValue,
    proposedValue: row.proposedValue,
    rationale: row.rationale,
    status: row.status,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    appliedAt: row.appliedAt ? row.appliedAt.toISOString() : null,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
  };
}

function extractCurrentFieldValue(
  item: WpRestItemRecord,
  fieldKey: WpCmsFieldKey,
): string | null {
  switch (fieldKey) {
    case "title":
      return item.title;
    case "excerpt":
      return item.excerptText || null;
    case "seo_title":
      return item.seoTitle;
    case "seo_description":
      return item.seoDescription;
  }
}

export class WordPressCmsService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;
  private readonly transport: WordPressRestTransport;
  private readonly tokenEncryptionKey: string | undefined;

  constructor(
    private readonly db: AppDatabase,
    options?: {
      transport?: WordPressRestTransport;
      tokenEncryptionKey?: string | undefined;
    },
  ) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
    this.transport = options?.transport ?? createDefaultWordPressRestTransport();
    this.tokenEncryptionKey = options?.tokenEncryptionKey;
  }

  async getSiteOverview(
    scope: TenantScope,
    siteId: string,
  ): Promise<WpCmsOverview> {
    const site = await this.tenantRepo.getSite(scope, siteId);

    const [conn] = await this.db
      .select()
      .from(wpCmsConnections)
      .where(
        and(
          eq(wpCmsConnections.workspaceId, scope.workspaceId),
          eq(wpCmsConnections.siteId, site.id),
        ),
      )
      .limit(1);

    const proposals = await this.db
      .select()
      .from(wpCmsChangeProposals)
      .where(
        and(
          eq(wpCmsChangeProposals.workspaceId, scope.workspaceId),
          eq(wpCmsChangeProposals.siteId, site.id),
        ),
      )
      .orderBy(desc(wpCmsChangeProposals.createdAt))
      .limit(40);

    return {
      connection: conn ? serializeConnection(conn) : null,
      proposals: proposals.map(serializeProposal),
    };
  }

  async connect(
    scope: TenantScope,
    siteId: string,
    input: {
      wpSiteUrl?: string | undefined;
      username?: string | undefined;
      appPassword?: string | undefined;
      ipAddress?: string | null | undefined;
      fetchOptions?: SafeFetchOptions | undefined;
    },
  ): Promise<SerializedWpCmsConnection> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به اتصال WordPress REST API نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const targetRawUrl = input.wpSiteUrl?.trim() || site.baseUrl;
    let wpSiteUrl: string;
    try {
      wpSiteUrl = input.fetchOptions?.validateInitialUrl
        ? input.fetchOptions.validateInitialUrl(targetRawUrl).origin
        : normalizeWpSiteOrigin(targetRawUrl);
    } catch (err) {
      throw new WordPressCmsError(
        err instanceof Error
          ? err.message
          : "نشانی سایت وردپرس معتبر یا عمومی نیست.",
        "WP_CMS_VALIDATION",
        400,
      );
    }

    const rawUsername = input.username?.trim() ?? "";
    const rawPassword = input.appPassword?.trim() ?? "";
    const isPublicReadOnly = !rawUsername && !rawPassword;
    if (!isPublicReadOnly && (!rawUsername || rawPassword.length < 6)) {
      throw new WordPressCmsError(
        "در صورت وارد کردن اطلاعات ورود، نام کاربری و Application Password (حداقل ۶ کاراکتر) الزامی است؛ یا هر دو را خالی بگذارید تا اسکن عمومی انجام شود.",
        "WP_CMS_VALIDATION",
        400,
      );
    }

    const discovery = await this.transport.verifyAndDiscover({
      wpSiteUrl,
      username: rawUsername,
      appPassword: rawPassword,
      fetchOptions: input.fetchOptions,
    });

    const username = isPublicReadOnly ? "__public_readonly__" : rawUsername;
    const encryptedAppPassword = encryptOAuthToken(
      isPublicReadOnly ? "__PUBLIC_READONLY__" : rawPassword,
      this.tokenEncryptionKey,
    );
    const now = new Date();

    const [existing] = await this.db
      .select()
      .from(wpCmsConnections)
      .where(
        and(
          eq(wpCmsConnections.workspaceId, scope.workspaceId),
          eq(wpCmsConnections.siteId, site.id),
        ),
      )
      .limit(1);

    let saved: WpCmsConnectionRow | undefined;
    if (existing) {
      [saved] = await this.db
        .update(wpCmsConnections)
        .set({
          wpSiteUrl,
          username,
          encryptedAppPassword,
          seoPlugin: discovery.seoPlugin,
          woocommerceActive: discovery.woocommerceActive,
          status: "connected",
          lastError: null,
          updatedAt: now,
        })
        .where(eq(wpCmsConnections.id, existing.id))
        .returning();
    } else {
      [saved] = await this.db
        .insert(wpCmsConnections)
        .values({
          workspaceId: scope.workspaceId,
          siteId: site.id,
          wpSiteUrl,
          username,
          encryptedAppPassword,
          seoPlugin: discovery.seoPlugin,
          woocommerceActive: discovery.woocommerceActive,
          status: "connected",
        })
        .returning();
    }

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "wp_cms.connected",
      targetType: "site",
      targetId: site.id,
      ipAddress: input.ipAddress ?? null,
      metadata: {
        wpSiteUrl,
        seoPlugin: discovery.seoPlugin,
        woocommerceActive: discovery.woocommerceActive,
      },
    });

    return serializeConnection(saved!);
  }

  async syncAndPropose(
    scope: TenantScope,
    siteId: string,
    options?: {
      limit?: number | undefined;
      ipAddress?: string | null | undefined;
      fetchOptions?: SafeFetchOptions | undefined;
    },
  ): Promise<{
    scannedCount: number;
    newProposalsCount: number;
    overview: WpCmsOverview;
  }> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به همگام‌سازی CMS نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const [conn] = await this.db
      .select()
      .from(wpCmsConnections)
      .where(
        and(
          eq(wpCmsConnections.workspaceId, scope.workspaceId),
          eq(wpCmsConnections.siteId, site.id),
        ),
      )
      .limit(1);

    if (!conn || conn.status === "disconnected") {
      throw new WordPressCmsError(
        "ابتدا اتصال WordPress REST API را برقرار کنید.",
        "WP_CMS_NOT_CONNECTED",
        400,
      );
    }

    const rawToken = decryptOAuthToken(
      conn.encryptedAppPassword,
      this.tokenEncryptionKey,
    );
    const effectiveUsername = conn.username === "__public_readonly__" ? "" : conn.username;
    const appPassword = rawToken === "__PUBLIC_READONLY__" ? "" : rawToken;
    const perTypeLimit = Math.min(Math.max(options?.limit ?? 10, 1), 20);

    try {
      const resourceTypes: WpCmsResourceType[] = conn.woocommerceActive
        ? ["post", "page", "product"]
        : ["post", "page"];

      const allItems: WpRestItemRecord[] = [];
      for (const rt of resourceTypes) {
        try {
          const batch = await this.transport.listItems({
            wpSiteUrl: conn.wpSiteUrl,
            username: effectiveUsername,
            appPassword,
            resourceType: rt,
            limit: perTypeLimit,
            fetchOptions: options?.fetchOptions,
          });
          allItems.push(...batch);
        } catch (err) {
          // Product CPT might not expose wp/v2/product even if WooCommerce namespace exists
          if (rt === "product" && err instanceof WordPressCmsError && err.statusCode === 404) {
            continue;
          }
          throw err;
        }
      }

      const existingProposals = await this.db
        .select()
        .from(wpCmsChangeProposals)
        .where(
          and(
            eq(wpCmsChangeProposals.workspaceId, scope.workspaceId),
            eq(wpCmsChangeProposals.siteId, site.id),
          ),
        );

      const activeKeySet = new Set(
        existingProposals
          .filter((p) => p.status === "pending_review" || p.status === "approved")
          .map((p) => `${p.resourceType}:${p.wpObjectId}:${p.fieldKey}`),
      );

      const newDrafts: Array<typeof wpCmsChangeProposals.$inferInsert> = [];
      const domainLabel = site.domain;

      for (const item of allItems) {
        if (newDrafts.length >= 15) break;

        // 1. Missing SEO Description / Meta Description
        const hasSeoPlugin = conn.seoPlugin === "yoast" || conn.seoPlugin === "rankmath";
        const descField: WpCmsFieldKey = hasSeoPlugin ? "seo_description" : "excerpt";
        const currentDesc = hasSeoPlugin ? item.seoDescription : item.excerptText || null;

        if (!currentDesc || currentDesc.trim().length < 40) {
          const dedupKey = `${item.resourceType}:${item.id}:${descField}`;
          if (!activeKeySet.has(dedupKey)) {
            activeKeySet.add(dedupKey);
            const fallbackSummary = item.excerptText
              ? item.excerptText.slice(0, 130)
              : `${item.title} — مشاهده جزئیات کامل، بررسی تخصصی و اطلاعات به‌روز در ${domainLabel}.`;
            newDrafts.push({
              workspaceId: scope.workspaceId,
              siteId: site.id,
              connectionId: conn.id,
              resourceType: item.resourceType,
              wpObjectId: item.id,
              resourceUrl: item.url,
              resourceTitle: item.title,
              fieldKey: descField,
              originalValue: currentDesc,
              proposedValue: fallbackSummary.slice(0, 155),
              rationale: hasSeoPlugin
                ? `فیلد توضیحات متای سئو (${conn.seoPlugin}) خالی یا کوتاه‌تر از ۴۰ کاراکتر است.`
                : "چکیده صفحه (Excerpt) برای نمایش اسنیپت استاندارد خالی یا بسیار کوتاه است.",
              status: "pending_review",
            });
          }
        }

        // 2. Overlong SEO / Post Title (> 65 chars)
        const titleField: WpCmsFieldKey = hasSeoPlugin ? "seo_title" : "title";
        const activeTitle = (item.seoTitle || item.title).trim();
        if (activeTitle.length > 65) {
          const dedupKey = `${item.resourceType}:${item.id}:${titleField}`;
          if (!activeKeySet.has(dedupKey)) {
            activeKeySet.add(dedupKey);
            const shortened = `${activeTitle.slice(0, 58).trim()} | ${domainLabel}`.slice(
              0,
              64,
            );
            newDrafts.push({
              workspaceId: scope.workspaceId,
              siteId: site.id,
              connectionId: conn.id,
              resourceType: item.resourceType,
              wpObjectId: item.id,
              resourceUrl: item.url,
              resourceTitle: item.title,
              fieldKey: titleField,
              originalValue: activeTitle,
              proposedValue: shortened,
              rationale: `طول عنوان (${activeTitle.length} کاراکتر) از حدود ۶۵ کاراکتر نتایج گوگل بیشتر است و بریده می‌شود.`,
              status: "pending_review",
            });
          }
        }
      }

      if (newDrafts.length > 0) {
        await this.db.insert(wpCmsChangeProposals).values(newDrafts);
      }

      await this.db
        .update(wpCmsConnections)
        .set({
          status: "connected",
          lastSyncedAt: new Date(),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(wpCmsConnections.id, conn.id));

      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "wp_cms.synced",
        targetType: "site",
        targetId: site.id,
        ipAddress: options?.ipAddress ?? null,
        metadata: {
          scannedCount: allItems.length,
          newProposalsCount: newDrafts.length,
        },
      });

      return {
        scannedCount: allItems.length,
        newProposalsCount: newDrafts.length,
        overview: await this.getSiteOverview(scope, site.id),
      };
    } catch (err) {
      const safeMsg = (redactSensitiveData(err) as { message?: string }).message;
      await this.db
        .update(wpCmsConnections)
        .set({
          status: "error",
          lastError: (safeMsg ?? "WordPress sync error").slice(0, 500),
          updatedAt: new Date(),
        })
        .where(eq(wpCmsConnections.id, conn.id));
      throw err;
    }
  }

  async reviewProposal(
    scope: TenantScope,
    siteId: string,
    proposalId: string,
    input: {
      action: "approve" | "reject";
      ipAddress?: string | null | undefined;
    },
  ): Promise<SerializedWpCmsProposal> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به تأیید یا رد تغییرات وردپرس نیست.",
        "FORBIDDEN",
        403,
      );
    }

    await this.tenantRepo.getSite(scope, siteId);

    const [existing] = await this.db
      .select()
      .from(wpCmsChangeProposals)
      .where(
        and(
          eq(wpCmsChangeProposals.id, proposalId),
          eq(wpCmsChangeProposals.workspaceId, scope.workspaceId),
          eq(wpCmsChangeProposals.siteId, siteId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new TenantError("پیشنهاد تغییر وردپرس یافت نشد.", "NOT_FOUND", 404);
    }

    if (existing.status === "applied") {
      throw new WordPressCmsError(
        "این تغییر قبلاً روی سایت وردپرسی اعمال شده و قابل تغییر وضعیت نیست.",
        "WP_CMS_CONFLICT",
        409,
      );
    }

    const nextStatus: WpCmsProposalStatus =
      input.action === "approve" ? "approved" : "rejected";
    const now = new Date();

    const [updated] = await this.db
      .update(wpCmsChangeProposals)
      .set({
        status: nextStatus,
        reviewedByUserId: scope.userId,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(wpCmsChangeProposals.id, existing.id))
      .returning();

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "wp_cms.proposal_reviewed",
      targetType: "wp_cms_proposal",
      targetId: existing.id,
      ipAddress: input.ipAddress ?? null,
      metadata: {
        siteId,
        wpObjectId: existing.wpObjectId,
        fieldKey: existing.fieldKey,
        nextStatus,
      },
    });

    return serializeProposal(updated!);
  }

  async applyApprovedProposal(
    scope: TenantScope,
    siteId: string,
    proposalId: string,
    options?: {
      ipAddress?: string | null | undefined;
      fetchOptions?: SafeFetchOptions | undefined;
    },
  ): Promise<SerializedWpCmsProposal> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به اعمال تغییر در وردپرس نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const [proposal] = await this.db
      .select()
      .from(wpCmsChangeProposals)
      .where(
        and(
          eq(wpCmsChangeProposals.id, proposalId),
          eq(wpCmsChangeProposals.workspaceId, scope.workspaceId),
          eq(wpCmsChangeProposals.siteId, site.id),
        ),
      )
      .limit(1);

    if (!proposal) {
      throw new TenantError("پیشنهاد تغییر وردپرس یافت نشد.", "NOT_FOUND", 404);
    }

    if (proposal.status !== "approved") {
      throw new WordPressCmsError(
        `ابتدا باید این پیشنهاد را به‌صورت دستی تأیید کنید (وضعیت فعلی: ${proposal.status}).`,
        "WP_CMS_VALIDATION",
        400,
      );
    }

    const [conn] = await this.db
      .select()
      .from(wpCmsConnections)
      .where(eq(wpCmsConnections.id, proposal.connectionId))
      .limit(1);

    if (!conn || conn.status === "disconnected") {
      throw new WordPressCmsError(
        "اتصال فعالی به WordPress REST API وجود ندارد.",
        "WP_CMS_NOT_CONNECTED",
        400,
      );
    }

    const appPassword = decryptOAuthToken(
      conn.encryptedAppPassword,
      this.tokenEncryptionKey,
    );
    if (conn.username === "__public_readonly__" || appPassword === "__PUBLIC_READONLY__") {
      throw new WordPressCmsError(
        "این اتصال در حالت اسکن عمومی (فقط‌خواندنی) است؛ برای اعمال مستقیم تغییرات روی وردپرس، نام کاربری و Application Password را ثبت کنید.",
        "WP_CMS_READONLY",
        400,
      );
    }

    const liveItem = await this.transport.getItem({
      wpSiteUrl: conn.wpSiteUrl,
      username: conn.username,
      appPassword,
      resourceType: proposal.resourceType,
      wpObjectId: proposal.wpObjectId,
      fetchOptions: options?.fetchOptions,
    });

    if (!liveItem) {
      throw new WordPressCmsError(
        "آیتم مورد نظر در سایت وردپرسی دیگر یافت نشد؛ مجدداً همگام‌سازی کنید.",
        "WP_CMS_CONFLICT",
        409,
      );
    }

    const liveFieldValue = extractCurrentFieldValue(liveItem, proposal.fieldKey);
    if ((liveFieldValue ?? "") !== (proposal.originalValue ?? "")) {
      throw new WordPressCmsError(
        `مقدار فیلد ${proposal.fieldKey} پس از آخرین همگام‌سازی در وردپرس تغییر کرده است؛ برای جلوگیری از بازنویسی، دوباره همگام‌سازی کنید.`,
        "WP_CMS_CONFLICT",
        409,
      );
    }

    try {
      await this.transport.updateItemField({
        wpSiteUrl: conn.wpSiteUrl,
        username: conn.username,
        appPassword,
        resourceType: proposal.resourceType,
        wpObjectId: proposal.wpObjectId,
        seoPlugin: conn.seoPlugin,
        fieldKey: proposal.fieldKey,
        value: proposal.proposedValue,
        fetchOptions: options?.fetchOptions,
      });

      const now = new Date();
      const [updated] = await this.db
        .update(wpCmsChangeProposals)
        .set({
          status: "applied",
          appliedByUserId: scope.userId,
          appliedAt: now,
          errorMessage: null,
          updatedAt: now,
        })
        .where(eq(wpCmsChangeProposals.id, proposal.id))
        .returning();

      await this.db.insert(notifications).values({
        workspaceId: scope.workspaceId,
        userId: scope.userId,
        type: "system",
        title: `تغییر وردپرس برای «${proposal.resourceTitle}» اعمال شد`,
        body: `فیلد ${proposal.fieldKey} با تأیید شما روی ${conn.wpSiteUrl} به‌روزرسانی شد.`,
        link: `/dashboard/sites/${site.id}`,
      });

      await this.auditLogger.record({
        workspaceId: scope.workspaceId,
        actorUserId: scope.userId,
        eventType: "wp_cms.change_applied",
        targetType: "wp_cms_proposal",
        targetId: proposal.id,
        ipAddress: options?.ipAddress ?? null,
        metadata: {
          siteId: site.id,
          wpObjectId: proposal.wpObjectId,
          fieldKey: proposal.fieldKey,
        },
      });

      return serializeProposal(updated!);
    } catch (err) {
      const safeMsg = (redactSensitiveData(err) as { message?: string }).message;
      await this.db
        .update(wpCmsChangeProposals)
        .set({
          status: "failed",
          errorMessage: (safeMsg ?? "Apply failed").slice(0, 400),
          updatedAt: new Date(),
        })
        .where(eq(wpCmsChangeProposals.id, proposal.id));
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
        "کاربر مشاهده‌گر مجاز به قطع اتصال WordPress نیست.",
        "FORBIDDEN",
        403,
      );
    }

    await this.tenantRepo.getSite(scope, siteId);
    await this.db
      .delete(wpCmsConnections)
      .where(
        and(
          eq(wpCmsConnections.workspaceId, scope.workspaceId),
          eq(wpCmsConnections.siteId, siteId),
        ),
      );

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "wp_cms.disconnected",
      targetType: "site",
      targetId: siteId,
      ipAddress: ipAddress ?? null,
    });
  }
}
