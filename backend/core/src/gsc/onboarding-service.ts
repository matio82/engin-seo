import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import {
  gscConnections,
  siteOnboardingInvites,
  sites,
  workspaces,
} from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { hashOpaqueInviteToken } from "../security/token-crypto.js";
import { DomainVerificationService } from "../sites/verification.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";
import { GscError, type GscOAuthService } from "./oauth-service.js";

export interface PublicOnboardingInviteView {
  inviteId: string;
  siteId: string;
  domain: string;
  baseUrl: string;
  workspaceName: string;
  recipientLabel: string | null;
  ownershipStatus: string;
  verificationMethod: "dns_txt" | "http_file";
  verificationToken: string;
  allowedScopes: string[];
  gscConnected: boolean;
  gscPropertyUrl: string | null;
  oauthConfigured: boolean;
  expiresAt: string;
  usedAt: string | null;
}

/**
 * Manages shareable customer onboarding links (`/connect/<token>`) so domain owners
 * can grant read-only Search Console access or verify DNS/HTTP without needing a workspace login.
 */
export class SiteOnboardingService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;
  private readonly verificationService: DomainVerificationService;
  private readonly tokenSecretOverride: string | undefined;

  constructor(
    private readonly db: AppDatabase,
    private readonly gscOAuthService: GscOAuthService,
    options: { tokenSecret?: string } = {},
  ) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
    this.verificationService = new DomainVerificationService(db);
    this.tokenSecretOverride = options.tokenSecret;
  }

  async createInvite(
    scope: TenantScope,
    siteId: string,
    options?: {
      recipientLabel?: string;
      expiresInHours?: number;
      ipAddress?: string | null;
    },
  ): Promise<{
    inviteId: string;
    rawToken: string;
    expiresAt: string;
    recipientLabel: string | null;
  }> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به ساخت لینک دعوت مالک سایت نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const rawToken = `scinv_${crypto.randomBytes(24).toString("base64url")}`;
    const tokenHash = hashOpaqueInviteToken(rawToken, this.tokenSecretOverride);
    const expiresInHours = Math.min(Math.max(options?.expiresInHours ?? 72, 1), 336);
    const expiresAt = new Date(Date.now() + expiresInHours * 3600 * 1000);
    const recipientLabel = options?.recipientLabel?.trim() || null;

    const [created] = await this.db
      .insert(siteOnboardingInvites)
      .values({
        workspaceId: scope.workspaceId,
        siteId: site.id,
        createdByUserId: scope.userId,
        tokenHash,
        recipientLabel,
        allowedScopes: ["gsc_connect", "verify_domain"],
        expiresAt,
      })
      .returning();

    if (!created) {
      throw new Error("Failed to create site onboarding invite.");
    }

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "onboarding.invite_created",
      targetType: "site",
      targetId: site.id,
      ipAddress: options?.ipAddress ?? null,
      metadata: {
        inviteId: created.id,
        domain: site.domain,
        expiresAt: expiresAt.toISOString(),
      },
    });

    return {
      inviteId: created.id,
      rawToken,
      expiresAt: expiresAt.toISOString(),
      recipientLabel,
    };
  }

  async listRecentInvites(scope: TenantScope, siteId: string) {
    await this.tenantRepo.getSite(scope, siteId);
    const rows = await this.db
      .select({
        id: siteOnboardingInvites.id,
        recipientLabel: siteOnboardingInvites.recipientLabel,
        expiresAt: siteOnboardingInvites.expiresAt,
        usedAt: siteOnboardingInvites.usedAt,
        revokedAt: siteOnboardingInvites.revokedAt,
        createdAt: siteOnboardingInvites.createdAt,
      })
      .from(siteOnboardingInvites)
      .where(
        and(
          eq(siteOnboardingInvites.workspaceId, scope.workspaceId),
          eq(siteOnboardingInvites.siteId, siteId),
        ),
      )
      .orderBy(desc(siteOnboardingInvites.createdAt))
      .limit(10);

    return rows.map((r) => ({
      id: r.id,
      recipientLabel: r.recipientLabel,
      expiresAt: r.expiresAt.toISOString(),
      usedAt: r.usedAt ? r.usedAt.toISOString() : null,
      revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private async loadValidInviteRecord(rawToken: string) {
    const trimmed = rawToken.trim();
    if (!trimmed.startsWith("scinv_") || trimmed.length < 20) {
      throw new GscError("لینک دعوت معتبر نیست.", "INVITE_INVALID", 404);
    }

    const tokenHash = hashOpaqueInviteToken(trimmed, this.tokenSecretOverride);
    const [row] = await this.db
      .select({
        invite: siteOnboardingInvites,
        site: sites,
        workspaceName: workspaces.name,
      })
      .from(siteOnboardingInvites)
      .innerJoin(sites, eq(siteOnboardingInvites.siteId, sites.id))
      .innerJoin(workspaces, eq(siteOnboardingInvites.workspaceId, workspaces.id))
      .where(eq(siteOnboardingInvites.tokenHash, tokenHash))
      .limit(1);

    if (!row) {
      throw new GscError(
        "لینک دعوت یافت نشد یا منقضی شده است.",
        "INVITE_INVALID",
        404,
      );
    }

    if (row.invite.revokedAt) {
      throw new GscError(
        "این لینک دعوت توسط مدیر فضای کاری لغو شده است.",
        "INVITE_INVALID",
        410,
      );
    }

    if (row.invite.expiresAt.getTime() < Date.now()) {
      throw new GscError(
        "مهلت استفاده از این لینک دعوت به پایان رسیده است.",
        "INVITE_INVALID",
        410,
      );
    }

    return row;
  }

  async getPublicInviteView(
    rawToken: string,
  ): Promise<PublicOnboardingInviteView> {
    const { invite, site, workspaceName } =
      await this.loadValidInviteRecord(rawToken);

    const [conn] = await this.db
      .select({
        status: gscConnections.status,
        gscPropertyUrl: gscConnections.gscPropertyUrl,
      })
      .from(gscConnections)
      .where(eq(gscConnections.siteId, site.id))
      .limit(1);

    return {
      inviteId: invite.id,
      siteId: site.id,
      domain: site.domain,
      baseUrl: site.baseUrl,
      workspaceName,
      recipientLabel: invite.recipientLabel,
      ownershipStatus: site.ownershipStatus,
      verificationMethod: site.verificationMethod,
      verificationToken: site.verificationToken,
      allowedScopes: invite.allowedScopes,
      gscConnected: conn?.status === "connected" || conn?.status === "pending_property_selection",
      gscPropertyUrl: conn?.gscPropertyUrl ?? null,
      oauthConfigured: this.gscOAuthService.isOAuthConfigured,
      expiresAt: invite.expiresAt.toISOString(),
      usedAt: invite.usedAt ? invite.usedAt.toISOString() : null,
    };
  }

  async startInviteGscOAuth(
    rawToken: string,
    ipAddress?: string | null,
  ): Promise<{ authUrl: string; nonce: string }> {
    const { invite, site } = await this.loadValidInviteRecord(rawToken);
    if (!invite.allowedScopes.includes("gsc_connect")) {
      throw new GscError(
        "این لینک مجوز اتصال به Search Console ندارد.",
        "INVITE_INVALID",
        403,
      );
    }

    const inviteScope: TenantScope = {
      workspaceId: invite.workspaceId,
      userId: invite.createdByUserId ?? "invite",
      role: "member",
    };

    return this.gscOAuthService.createAuthorizationUrl(inviteScope, site.id, {
      redirectPath: `/connect/${encodeURIComponent(rawToken.trim())}?gsc=connected`,
      inviteId: invite.id,
      ipAddress: ipAddress ?? null,
    });
  }

  async verifyDomainViaInvite(
    rawToken: string,
    ipAddress?: string | null,
  ) {
    const { invite, site } = await this.loadValidInviteRecord(rawToken);
    if (!invite.allowedScopes.includes("verify_domain")) {
      throw new GscError(
        "این لینک مجوز تأیید دامنه ندارد.",
        "INVITE_INVALID",
        403,
      );
    }

    const inviteScope: TenantScope = {
      workspaceId: invite.workspaceId,
      userId: invite.createdByUserId ?? "invite",
      role: "member",
    };

    const result = await this.verificationService.verifySiteOwnership(
      inviteScope,
      site.id,
      { ipAddress: ipAddress ?? null },
    );

    if (result.verified) {
      await this.db
        .update(siteOnboardingInvites)
        .set({ usedAt: new Date() })
        .where(eq(siteOnboardingInvites.id, invite.id));
    }

    return result;
  }
}
