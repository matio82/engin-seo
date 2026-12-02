import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  gscConnections,
  siteOnboardingInvites,
  sites,
  type GscConnectionRow,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { redactSensitiveData } from "../security/redaction.js";
import {
  decryptOAuthToken,
  encryptOAuthToken,
} from "../security/token-crypto.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";
import {
  GSC_READONLY_SCOPE,
  createDefaultGscTransport,
  matchGscPropertyForDomain,
  type GscApiTransport,
  type GscPropertySummary,
} from "./provider.js";

const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;

export type GscErrorCode =
  | "GSC_NOT_CONFIGURED"
  | "GSC_OAUTH_ERROR"
  | "GSC_NOT_CONNECTED"
  | "GSC_PROPERTY_REQUIRED"
  | "INVITE_INVALID";

export class GscError extends Error {
  constructor(
    message: string,
    public readonly code: GscErrorCode,
    public readonly statusCode: number = 400,
    public readonly redirectPath?: string,
  ) {
    super(message);
    this.name = "GscError";
  }
}

export interface GscOAuthConfig {
  clientId?: string | undefined;
  clientSecret?: string | undefined;
  redirectUri?: string | undefined;
  stateSecret?: string | undefined;
  tokenEncryptionKey?: string | undefined;
  transport?: GscApiTransport;
}

export interface SerializedGscConnection {
  id: string;
  siteId: string;
  googleEmail: string;
  gscPropertyUrl: string | null;
  permissionLevel: string;
  availableProperties: GscPropertySummary[];
  status: string;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  createdAt: string;
  updatedAt: string;
}

interface GscOAuthStatePayload {
  workspaceId: string;
  siteId: string;
  actorUserId: string;
  nonce: string;
  codeVerifier: string;
  redirectPath: string;
  inviteId?: string;
  issuedAt: number;
}

function resolveSigningSecret(explicitSecret?: string): string {
  const raw =
    explicitSecret?.trim() ||
    process.env.GSC_TOKEN_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    "";
  if (raw.length < 32) {
    throw new GscError(
      "SESSION_SECRET یا GSC_TOKEN_ENCRYPTION_KEY (حداقل ۳۲ کاراکتر) برای امضای OAuth الزامی است.",
      "GSC_NOT_CONFIGURED",
      503,
    );
  }
  return raw;
}

function signStatePayload(payload: GscOAuthStatePayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`gsc-oauth-state:${encoded}`, "utf8")
    .digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyStatePayload(
  token: string,
  secret: string,
): GscOAuthStatePayload {
  const parts = token.split(".");
  if (parts.length !== 2) {
    throw new GscError("توکن وضعیت OAuth معتبر نیست.", "GSC_OAUTH_ERROR", 400);
  }
  const [encoded, providedSig] = parts as [string, string];
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`gsc-oauth-state:${encoded}`, "utf8")
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new GscError("امضای امنیتی OAuth نامعتبر است.", "GSC_OAUTH_ERROR", 400);
  }

  let parsed: GscOAuthStatePayload;
  try {
    parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as GscOAuthStatePayload;
  } catch {
    throw new GscError("قالب وضعیت OAuth نامعتبر است.", "GSC_OAUTH_ERROR", 400);
  }

  if (
    typeof parsed.issuedAt !== "number" ||
    Date.now() - parsed.issuedAt > OAUTH_STATE_TTL_MS
  ) {
    throw new GscError(
      "نشست احراز هویت گوگل منقضی شده است؛ لطفاً دوباره تلاش کنید.",
      "GSC_OAUTH_ERROR",
      400,
    );
  }

  return parsed;
}

export function serializeGscConnection(
  row: GscConnectionRow,
): SerializedGscConnection {
  return {
    id: row.id,
    siteId: row.siteId,
    googleEmail: row.googleEmail,
    gscPropertyUrl: row.gscPropertyUrl,
    permissionLevel: row.permissionLevel,
    availableProperties: row.availableProperties.map((p) => ({
      siteUrl: p.siteUrl,
      permissionLevel:
        p.permissionLevel as SerializedGscConnection["availableProperties"][number]["permissionLevel"],
    })),
    status: row.status,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    lastSyncError: row.lastSyncError,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Handles Google Search Console OAuth 2.0 PKCE consent flow, encrypted token storage,
 * domain verification via GSC property ownership, and property selection.
 */
export class GscOAuthService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;
  private readonly transport: GscApiTransport;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;
  private readonly stateSecretOverride: string | undefined;
  private readonly tokenEncryptionKeyOverride: string | undefined;

  constructor(
    private readonly db: AppDatabase,
    config: GscOAuthConfig = {},
  ) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
    this.transport = config.transport ?? createDefaultGscTransport();
    this.clientId = (config.clientId ?? process.env.GOOGLE_CLIENT_ID ?? "").trim();
    this.clientSecret = (
      config.clientSecret ??
      process.env.GOOGLE_CLIENT_SECRET ??
      ""
    ).trim();
    const explicitAppUrl = process.env.APP_URL?.trim();
    const vercelProdHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
    const vercelHost = process.env.VERCEL_URL?.trim();
    const rawBaseAppUrl =
      explicitAppUrl ||
      (vercelProdHost ? `https://${vercelProdHost}` : "") ||
      (vercelHost ? `https://${vercelHost}` : "") ||
      "http://localhost:3000";
    const baseAppUrl = rawBaseAppUrl.replace(/\/+$/, "");
    this.redirectUri = (
      config.redirectUri ??
      (process.env.GOOGLE_GSC_REDIRECT_URI?.trim() || undefined) ??
      `${baseAppUrl}/api/integrations/gsc/callback`
    ).trim();
    this.stateSecretOverride = config.stateSecret;
    this.tokenEncryptionKeyOverride = config.tokenEncryptionKey;
  }

  get isOAuthConfigured(): boolean {
    return this.clientId.length > 0 && this.clientSecret.length > 0;
  }

  getRedirectUri(): string {
    return this.redirectUri;
  }

  async createAuthorizationUrl(
    scope: TenantScope,
    siteId: string,
    options?: {
      redirectPath?: string;
      inviteId?: string;
      ipAddress?: string | null;
    },
  ): Promise<{
    authUrl: string;
    nonce: string;
  }> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به اتصال Search Console نیست.",
        "FORBIDDEN",
        403,
      );
    }

    if (!this.isOAuthConfigured) {
      throw new GscError(
        "شناسه OAuth گوگل (GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET) در تنظیمات سرور ثبت نشده است.",
        "GSC_NOT_CONFIGURED",
        503,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const signingSecret = resolveSigningSecret(this.stateSecretOverride);

    const nonce = crypto.randomBytes(16).toString("base64url");
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const codeChallenge = crypto
      .createHash("sha256")
      .update(codeVerifier, "ascii")
      .digest("base64url");

    const safeRedirectPath =
      options?.redirectPath && options.redirectPath.startsWith("/")
        ? options.redirectPath
        : `/dashboard/sites/${site.id}`;

    const statePayload: GscOAuthStatePayload = {
      workspaceId: scope.workspaceId,
      siteId: site.id,
      actorUserId: scope.userId,
      nonce,
      codeVerifier,
      redirectPath: safeRedirectPath,
      issuedAt: Date.now(),
    };
    if (options?.inviteId) {
      statePayload.inviteId = options.inviteId;
    }

    const stateToken = signStatePayload(statePayload, signingSecret);

    const authUrlObj = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrlObj.searchParams.set("client_id", this.clientId);
    authUrlObj.searchParams.set("redirect_uri", this.redirectUri);
    authUrlObj.searchParams.set("response_type", "code");
    authUrlObj.searchParams.set(
      "scope",
      `${GSC_READONLY_SCOPE} openid email`,
    );
    authUrlObj.searchParams.set("access_type", "offline");
    authUrlObj.searchParams.set("prompt", "consent");
    authUrlObj.searchParams.set("include_granted_scopes", "true");
    authUrlObj.searchParams.set("state", stateToken);
    authUrlObj.searchParams.set("code_challenge", codeChallenge);
    authUrlObj.searchParams.set("code_challenge_method", "S256");

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "gsc.oauth_started",
      targetType: "site",
      targetId: site.id,
      ipAddress: options?.ipAddress ?? null,
      metadata: {
        domain: site.domain,
        viaInvite: Boolean(options?.inviteId),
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
    ipAddress?: string | null;
  }): Promise<{
    connection: SerializedGscConnection;
    redirectPath: string;
    ownershipVerifiedByGsc: boolean;
  }> {
    if (!this.isOAuthConfigured) {
      throw new GscError(
        "تنظیمات OAuth گوگل در سرور کامل نیست.",
        "GSC_NOT_CONFIGURED",
        503,
      );
    }

    const signingSecret = resolveSigningSecret(this.stateSecretOverride);
    const payload = verifyStatePayload(params.stateToken, signingSecret);

    const expectedBuf = Buffer.from(params.expectedNonce, "utf8");
    const actualBuf = Buffer.from(payload.nonce, "utf8");
    if (
      !params.expectedNonce ||
      expectedBuf.length !== actualBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      throw new GscError(
        "عدم تطابق نشست CSRF در بازگشت از گوگل (لطفاً دوباره روی اتصال کلیک کنید).",
        "GSC_OAUTH_ERROR",
        400,
        payload.redirectPath,
      );
    }

    const [site] = await this.db
      .select()
      .from(sites)
      .where(
        and(
          eq(sites.id, payload.siteId),
          eq(sites.workspaceId, payload.workspaceId),
        ),
      )
      .limit(1);

    if (!site) {
      throw new TenantError("سایت مرتبط یافت نشد.", "NOT_FOUND", 404);
    }

    let tokens;
    let googleEmail: string;
    let properties: GscPropertySummary[];
    try {
      tokens = await this.transport.exchangeCode({
        clientId: this.clientId,
        clientSecret: this.clientSecret,
        code: params.code,
        codeVerifier: payload.codeVerifier,
        redirectUri: this.redirectUri,
      });
      googleEmail = await this.transport.fetchUserEmail(tokens.access_token);
      properties = await this.transport.listSites(tokens.access_token);
    } catch (err) {
      const safeErr = redactSensitiveData(err) as { message?: string };
      throw new GscError(
        `خطا در دریافت دسترسی از گوگل: ${safeErr.message ?? "خطای نامشخص"}`,
        "GSC_OAUTH_ERROR",
        502,
        payload.redirectPath,
      );
    }

    const [existing] = await this.db
      .select()
      .from(gscConnections)
      .where(eq(gscConnections.siteId, site.id))
      .limit(1);

    const refreshToken =
      tokens.refresh_token?.trim() ||
      (existing
        ? decryptOAuthToken(
            existing.encryptedRefreshToken,
            this.tokenEncryptionKeyOverride,
          )
        : "");

    if (!refreshToken) {
      throw new GscError(
        "گوگل Refresh Token برنگرداند. لطفاً دسترسی قبلی را در اکانت گوگل لغو کرده و دوباره با گزینه موافقت کامل متصل شوید.",
        "GSC_OAUTH_ERROR",
        400,
        payload.redirectPath,
      );
    }

    const encryptedRefreshToken = encryptOAuthToken(
      refreshToken,
      this.tokenEncryptionKeyOverride,
    );
    const encryptedAccessToken = encryptOAuthToken(
      tokens.access_token,
      this.tokenEncryptionKeyOverride,
    );
    const accessTokenExpiresAt = new Date(
      Date.now() + Math.max((tokens.expires_in ?? 3600) - 60, 60) * 1000,
    );

    const { matched, verifiedCandidates } = matchGscPropertyForDomain(
      properties,
      site.domain,
      site.baseUrl,
    );

    const now = new Date();
    const status = matched ? "connected" : "pending_property_selection";
    const permissionLevel = matched?.permissionLevel ?? "unknown";
    const propertyUrl = matched?.siteUrl ?? null;

    let savedRow: GscConnectionRow | undefined;
    if (existing) {
      [savedRow] = await this.db
        .update(gscConnections)
        .set({
          googleEmail,
          gscPropertyUrl: propertyUrl,
          permissionLevel,
          availableProperties: verifiedCandidates,
          encryptedRefreshToken,
          encryptedAccessToken,
          accessTokenExpiresAt,
          scopes: tokens.scope ?? GSC_READONLY_SCOPE,
          status,
          lastSyncError: null,
          updatedAt: now,
        })
        .where(eq(gscConnections.id, existing.id))
        .returning();
    } else {
      [savedRow] = await this.db
        .insert(gscConnections)
        .values({
          workspaceId: payload.workspaceId,
          siteId: site.id,
          googleEmail,
          gscPropertyUrl: propertyUrl,
          permissionLevel,
          availableProperties: verifiedCandidates,
          encryptedRefreshToken,
          encryptedAccessToken,
          accessTokenExpiresAt,
          scopes: tokens.scope ?? GSC_READONLY_SCOPE,
          status,
        })
        .returning();
    }

    if (!savedRow) {
      throw new Error("Failed to persist GSC OAuth connection.");
    }

    let ownershipVerifiedByGsc = false;
    if (
      matched &&
      matched.permissionLevel !== "siteUnverifiedUser" &&
      site.ownershipStatus !== "verified"
    ) {
      await this.db
        .update(sites)
        .set({
          ownershipStatus: "verified",
          verifiedAt: now,
          updatedAt: now,
        })
        .where(eq(sites.id, site.id));
      ownershipVerifiedByGsc = true;

      await this.auditLogger.record({
        workspaceId: payload.workspaceId,
        actorUserId: payload.actorUserId !== "invite" ? payload.actorUserId : null,
        eventType: "site.verification_attempted",
        targetType: "site",
        targetId: site.id,
        ipAddress: params.ipAddress ?? null,
        metadata: {
          domain: site.domain,
          method: "gsc_oauth",
          verified: true,
          gscPropertyUrl: matched.siteUrl,
        },
      });
    }

    if (payload.inviteId) {
      await this.db
        .update(siteOnboardingInvites)
        .set({ usedAt: now })
        .where(
          and(
            eq(siteOnboardingInvites.id, payload.inviteId),
            eq(siteOnboardingInvites.workspaceId, payload.workspaceId),
          ),
        );

      await this.auditLogger.record({
        workspaceId: payload.workspaceId,
        actorUserId: null,
        eventType: "onboarding.completed",
        targetType: "site",
        targetId: site.id,
        ipAddress: params.ipAddress ?? null,
        metadata: {
          inviteId: payload.inviteId,
          gscPropertyUrl: propertyUrl,
          googleEmail,
        },
      });
    }

    await this.auditLogger.record({
      workspaceId: payload.workspaceId,
      actorUserId: payload.actorUserId !== "invite" ? payload.actorUserId : null,
      eventType: "gsc.connected",
      targetType: "site",
      targetId: site.id,
      ipAddress: params.ipAddress ?? null,
      metadata: {
        googleEmail,
        gscPropertyUrl: propertyUrl,
        permissionLevel,
        status,
        propertiesCount: verifiedCandidates.length,
      },
    });

    return {
      connection: serializeGscConnection(savedRow),
      redirectPath: payload.redirectPath,
      ownershipVerifiedByGsc,
    };
  }

  async getConnectionSummary(
    scope: TenantScope,
    siteId: string,
  ): Promise<SerializedGscConnection | null> {
    await this.tenantRepo.getSite(scope, siteId);
    const [row] = await this.db
      .select()
      .from(gscConnections)
      .where(
        and(
          eq(gscConnections.workspaceId, scope.workspaceId),
          eq(gscConnections.siteId, siteId),
        ),
      )
      .limit(1);

    return row ? serializeGscConnection(row) : null;
  }

  async selectProperty(
    scope: TenantScope,
    siteId: string,
    propertyUrl: string,
  ): Promise<SerializedGscConnection> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به انتخاب Property سرچ کنسول نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const [existing] = await this.db
      .select()
      .from(gscConnections)
      .where(
        and(
          eq(gscConnections.workspaceId, scope.workspaceId),
          eq(gscConnections.siteId, site.id),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new GscError(
        "ابتدا باید حساب گوگل را متصل کنید.",
        "GSC_NOT_CONNECTED",
        404,
      );
    }

    const chosen = existing.availableProperties.find(
      (p) => p.siteUrl === propertyUrl,
    );
    if (!chosen) {
      throw new GscError(
        "Property انتخاب‌شده در فهرست دارایی‌های مجاز این حساب گوگل نیست.",
        "GSC_PROPERTY_REQUIRED",
        400,
      );
    }

    const now = new Date();
    const [updated] = await this.db
      .update(gscConnections)
      .set({
        gscPropertyUrl: chosen.siteUrl,
        permissionLevel:
          chosen.permissionLevel as GscConnectionRow["permissionLevel"],
        status: "connected",
        lastSyncError: null,
        updatedAt: now,
      })
      .where(eq(gscConnections.id, existing.id))
      .returning();

    if (site.ownershipStatus !== "verified") {
      await this.db
        .update(sites)
        .set({ ownershipStatus: "verified", verifiedAt: now, updatedAt: now })
        .where(eq(sites.id, site.id));
    }

    return serializeGscConnection(updated!);
  }

  async disconnect(
    scope: TenantScope,
    siteId: string,
    ipAddress?: string | null,
  ): Promise<void> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به قطع اتصال سرچ کنسول نیست.",
        "FORBIDDEN",
        403,
      );
    }

    await this.tenantRepo.getSite(scope, siteId);
    await this.db
      .delete(gscConnections)
      .where(
        and(
          eq(gscConnections.workspaceId, scope.workspaceId),
          eq(gscConnections.siteId, siteId),
        ),
      );

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "gsc.disconnected",
      targetType: "site",
      targetId: siteId,
      ipAddress: ipAddress ?? null,
    });
  }

  /**
   * Returns a valid fresh access_token for internal backend GSC sync calls only.
   */
  async resolveValidAccessToken(
    scope: TenantScope,
    siteId: string,
  ): Promise<{
    connection: GscConnectionRow;
    accessToken: string;
  }> {
    const [row] = await this.db
      .select()
      .from(gscConnections)
      .where(
        and(
          eq(gscConnections.workspaceId, scope.workspaceId),
          eq(gscConnections.siteId, siteId),
        ),
      )
      .limit(1);

    if (!row || row.status === "revoked") {
      throw new GscError(
        "اتصال Google Search Console برای این سایت برقرار نشده است.",
        "GSC_NOT_CONNECTED",
        400,
      );
    }

    if (!row.gscPropertyUrl || row.status === "pending_property_selection") {
      throw new GscError(
        "حساب گوگل متصل شد اما Property مربوط به دامنه هنوز انتخاب نشده است.",
        "GSC_PROPERTY_REQUIRED",
        400,
      );
    }

    if (
      row.encryptedAccessToken &&
      row.accessTokenExpiresAt &&
      row.accessTokenExpiresAt.getTime() > Date.now() + 30_000
    ) {
      return {
        connection: row,
        accessToken: decryptOAuthToken(
          row.encryptedAccessToken,
          this.tokenEncryptionKeyOverride,
        ),
      };
    }

    if (!this.isOAuthConfigured) {
      throw new GscError(
        "تنظیمات OAuth گوگل برای تمدید توکن در سرور کامل نیست.",
        "GSC_NOT_CONFIGURED",
        503,
      );
    }

    const refreshToken = decryptOAuthToken(
      row.encryptedRefreshToken,
      this.tokenEncryptionKeyOverride,
    );

    try {
      const refreshed = await this.transport.refreshAccessToken({
        clientId: this.clientId,
        clientSecret: this.clientSecret,
        refreshToken,
      });

      const encryptedAccessToken = encryptOAuthToken(
        refreshed.access_token,
        this.tokenEncryptionKeyOverride,
      );
      const accessTokenExpiresAt = new Date(
        Date.now() + Math.max((refreshed.expires_in ?? 3600) - 60, 60) * 1000,
      );

      const [updated] = await this.db
        .update(gscConnections)
        .set({
          encryptedAccessToken,
          accessTokenExpiresAt,
          status: "connected",
          lastSyncError: null,
          updatedAt: new Date(),
        })
        .where(eq(gscConnections.id, row.id))
        .returning();

      return {
        connection: updated ?? row,
        accessToken: refreshed.access_token,
      };
    } catch (err) {
      const safeErr = redactSensitiveData(err) as { message?: string };
      await this.db
        .update(gscConnections)
        .set({
          status: "error",
          lastSyncError: safeErr.message ?? "OAuth refresh failed",
          updatedAt: new Date(),
        })
        .where(eq(gscConnections.id, row.id));

      throw new GscError(
        "تمدید توکن Google Search Console ناموفق بود؛ ممکن است دسترسی از طرف صاحب سایت لغو شده باشد.",
        "GSC_OAUTH_ERROR",
        401,
      );
    }
  }
}
