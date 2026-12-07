import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import {
  sessions,
  users,
  workspaceMembers,
  workspaces,
} from "../db/schema.js";
import {
  DEFAULT_WORKSPACE_QUOTAS,
  type TenantScope,
  type WorkspaceRole,
} from "../domain/types.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import {
  hashRateLimitKey,
  PostgresRateLimiter,
  type RateLimiter,
} from "../security/rate-limit.js";
import { assertValidSessionSecret } from "../security/redaction.js";
import {
  hashPassword,
  performDummyPasswordCheck,
  validatePasswordStrength,
  verifyPassword,
} from "./password.js";
import {
  generateSessionToken,
  hashSessionToken,
  SESSION_TTL_MS,
} from "./session.js";

export const RegisterInputSchema = z.object({
  email: z.string().trim().email("ایمیل معتبر نیست.").max(255),
  password: z.string().min(8, "رمز عبور باید حداقل ۸ کاراکتر باشد.").max(128),
  fullName: z.string().trim().min(2, "نام کامل حداقل ۲ کاراکتر است.").max(120),
  workspaceName: z
    .string()
    .trim()
    .min(2, "نام فضای کاری حداقل ۲ کاراکتر است.")
    .max(100),
});

export const LoginInputSchema = z.object({
  email: z.string().trim().email("ایمیل معتبر نیست.").max(255),
  password: z.string().min(1, "رمز عبور الزامی است.").max(128),
});

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_CREDENTIALS"
      | "EMAIL_ALREADY_EXISTS"
      | "RATE_LIMITED"
      | "UNAUTHORIZED"
      | "FORBIDDEN"
      | "VALIDATION_ERROR",
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export interface AuthenticatedSessionContext {
  user: {
    id: string;
    email: string;
    fullName: string;
  };
  workspace: {
    id: string;
    name: string;
    slug: string;
    maxSites: number;
    maxPagesPerCrawl: number;
    maxZipSizeMb: number;
    retentionDays: number;
    maxConcurrentJobs: number;
  };
  scope: TenantScope;
  sessionId: string;
  expiresAt: Date;
}

export interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

function buildWorkspaceSlug(name: string): string {
  const asciiPart = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${asciiPart || "workspace"}-${suffix}`;
}

export interface AuthServiceOptions {
  sessionSecret: string;
  nodeEnv?: string;
  loginRateLimiter?: RateLimiter;
  ipRateLimiter?: RateLimiter;
  accountRateLimiter?: RateLimiter;
}

export class AuthService {
  private readonly sessionSecret: string;
  private readonly nodeEnv: string | undefined;
  private readonly ipLimiter: RateLimiter;
  private readonly accountLimiter: RateLimiter;
  private readonly auditLogger: SecurityAuditLogger;

  constructor(
    private readonly db: AppDatabase,
    options: AuthServiceOptions,
  ) {
    this.nodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
    this.sessionSecret = assertValidSessionSecret(
      options.sessionSecret,
      this.nodeEnv,
    );
    this.ipLimiter =
      options.ipRateLimiter ??
      options.loginRateLimiter ??
      new PostgresRateLimiter(db, 15, 15 * 60 * 1000);
    this.accountLimiter =
      options.accountRateLimiter ??
      new PostgresRateLimiter(db, 10, 15 * 60 * 1000);
    this.auditLogger = new SecurityAuditLogger(db);
  }

  async register(
    rawInput: z.input<typeof RegisterInputSchema>,
    meta: RequestMeta = {},
  ): Promise<{ token: string; context: AuthenticatedSessionContext }> {
    const parsed = RegisterInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AuthError(
        parsed.error.issues[0]?.message ?? "اطلاعات ثبت‌نام معتبر نیست.",
        "VALIDATION_ERROR",
        400,
      );
    }

    const email = parsed.data.email.toLowerCase();
    validatePasswordStrength(parsed.data.password);

    const existing = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing.length > 0) {
      throw new AuthError(
        "حسابی با این ایمیل قبلاً ثبت شده است.",
        "EMAIL_ALREADY_EXISTS",
        409,
      );
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(
      rawToken,
      this.sessionSecret,
      this.nodeEnv,
    );
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    const workspaceSlug = buildWorkspaceSlug(parsed.data.workspaceName);

    const created = await this.db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email,
          passwordHash,
          fullName: parsed.data.fullName,
        })
        .returning();

      const [workspace] = await tx
        .insert(workspaces)
        .values({
          name: parsed.data.workspaceName,
          slug: workspaceSlug,
          maxSites: DEFAULT_WORKSPACE_QUOTAS.maxSites,
          maxPagesPerCrawl: DEFAULT_WORKSPACE_QUOTAS.maxPagesPerCrawl,
          maxZipSizeMb: DEFAULT_WORKSPACE_QUOTAS.maxZipSizeMb,
          retentionDays: DEFAULT_WORKSPACE_QUOTAS.retentionDays,
          maxConcurrentJobs: DEFAULT_WORKSPACE_QUOTAS.maxConcurrentJobs,
        })
        .returning();

      if (!user || !workspace) {
        throw new Error("Failed to create user or workspace.");
      }

      await tx.insert(workspaceMembers).values({
        workspaceId: workspace.id,
        userId: user.id,
        role: "owner",
      });

      const [session] = await tx
        .insert(sessions)
        .values({
          userId: user.id,
          activeWorkspaceId: workspace.id,
          tokenHash,
          expiresAt,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent ?? null,
        })
        .returning();

      if (!session) {
        throw new Error("Failed to create session.");
      }

      return { user, workspace, session };
    });

    await this.auditLogger.record({
      workspaceId: created.workspace.id,
      actorUserId: created.user.id,
      eventType: "auth.registered",
      targetType: "user",
      targetId: created.user.id,
      metadata: { email: created.user.email },
      ipAddress: meta.ipAddress ?? null,
    });

    await this.auditLogger.record({
      workspaceId: created.workspace.id,
      actorUserId: created.user.id,
      eventType: "workspace.created",
      targetType: "workspace",
      targetId: created.workspace.id,
      metadata: { slug: created.workspace.slug },
      ipAddress: meta.ipAddress ?? null,
    });

    return {
      token: rawToken,
      context: {
        user: {
          id: created.user.id,
          email: created.user.email,
          fullName: created.user.fullName,
        },
        workspace: {
          id: created.workspace.id,
          name: created.workspace.name,
          slug: created.workspace.slug,
          maxSites: created.workspace.maxSites,
          maxPagesPerCrawl: created.workspace.maxPagesPerCrawl,
          maxZipSizeMb: created.workspace.maxZipSizeMb,
          retentionDays: created.workspace.retentionDays,
          maxConcurrentJobs: created.workspace.maxConcurrentJobs,
        },
        scope: {
          workspaceId: created.workspace.id,
          userId: created.user.id,
          role: "owner",
        },
        sessionId: created.session.id,
        expiresAt: created.session.expiresAt,
      },
    };
  }

  async login(
    rawInput: z.input<typeof LoginInputSchema>,
    meta: RequestMeta = {},
  ): Promise<{ token: string; context: AuthenticatedSessionContext }> {
    const parsed = LoginInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AuthError(
        parsed.error.issues[0]?.message ?? "اطلاعات ورود معتبر نیست.",
        "VALIDATION_ERROR",
        400,
      );
    }

    const email = parsed.data.email.toLowerCase();
    const accountLimitKey = hashRateLimitKey(
      "login:acct",
      email,
      this.sessionSecret,
    );
    const ipLimitKey = meta.ipAddress
      ? hashRateLimitKey("login:ip", meta.ipAddress, this.sessionSecret)
      : null;

    const ipDecision = ipLimitKey
      ? await this.ipLimiter.consume(ipLimitKey)
      : { allowed: true, remaining: 1, retryAfterSeconds: 0 };
    const accountDecision = await this.accountLimiter.consume(accountLimitKey);

    if (!ipDecision.allowed || !accountDecision.allowed) {
      const retryAfterSeconds = Math.max(
        ipDecision.allowed ? 0 : ipDecision.retryAfterSeconds,
        accountDecision.allowed ? 0 : accountDecision.retryAfterSeconds,
      );
      await this.auditLogger.record({
        eventType: "auth.rate_limited",
        metadata: {
          email,
          retryAfterSeconds,
          limitedBy: !ipDecision.allowed && !accountDecision.allowed
            ? "ip_and_account"
            : !ipDecision.allowed
              ? "ip"
              : "account",
        },
        ipAddress: meta.ipAddress ?? null,
      });
      throw new AuthError(
        `تعداد تلاش‌های ورود بیش از حد مجاز است. لطفاً ${retryAfterSeconds} ثانیه دیگر تلاش کنید.`,
        "RATE_LIMITED",
        429,
      );
    }

    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user) {
      await performDummyPasswordCheck(parsed.data.password);
      await this.auditLogger.record({
        eventType: "auth.login_failed",
        metadata: { email, reason: "user_not_found" },
        ipAddress: meta.ipAddress ?? null,
      });
      throw new AuthError(
        "ایمیل یا رمز عبور اشتباه است.",
        "INVALID_CREDENTIALS",
        401,
      );
    }

    const passwordOk = await verifyPassword(
      parsed.data.password,
      user.passwordHash,
    );
    if (!passwordOk) {
      await this.auditLogger.record({
        actorUserId: user.id,
        eventType: "auth.login_failed",
        metadata: { email, reason: "wrong_password" },
        ipAddress: meta.ipAddress ?? null,
      });
      throw new AuthError(
        "ایمیل یا رمز عبور اشتباه است.",
        "INVALID_CREDENTIALS",
        401,
      );
    }

    const memberships = await this.db
      .select({
        role: workspaceMembers.role,
        workspace: workspaces,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(eq(workspaceMembers.userId, user.id))
      .limit(1);

    const primaryMembership = memberships[0];
    if (!primaryMembership) {
      throw new AuthError(
        "هیچ فضای کاری فعالی برای این کاربر یافت نشد.",
        "FORBIDDEN",
        403,
      );
    }

    await this.accountLimiter.reset(accountLimitKey);

    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(
      rawToken,
      this.sessionSecret,
      this.nodeEnv,
    );
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    const [session] = await this.db
      .insert(sessions)
      .values({
        userId: user.id,
        activeWorkspaceId: primaryMembership.workspace.id,
        tokenHash,
        expiresAt,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      })
      .returning();

    if (!session) {
      throw new Error("Failed to insert login session.");
    }

    await this.auditLogger.record({
      workspaceId: primaryMembership.workspace.id,
      actorUserId: user.id,
      eventType: "auth.login_succeeded",
      targetType: "session",
      targetId: session.id,
      ipAddress: meta.ipAddress ?? null,
    });

    return {
      token: rawToken,
      context: {
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
        },
        workspace: {
          id: primaryMembership.workspace.id,
          name: primaryMembership.workspace.name,
          slug: primaryMembership.workspace.slug,
          maxSites: primaryMembership.workspace.maxSites,
          maxPagesPerCrawl: primaryMembership.workspace.maxPagesPerCrawl,
          maxZipSizeMb: primaryMembership.workspace.maxZipSizeMb,
          retentionDays: primaryMembership.workspace.retentionDays,
          maxConcurrentJobs: primaryMembership.workspace.maxConcurrentJobs,
        },
        scope: {
          workspaceId: primaryMembership.workspace.id,
          userId: user.id,
          role: primaryMembership.role,
        },
        sessionId: session.id,
        expiresAt: session.expiresAt,
      },
    };
  }

  async authenticate(
    rawToken: string | undefined | null,
  ): Promise<AuthenticatedSessionContext | null> {
    if (!rawToken || rawToken.trim().length === 0) {
      return null;
    }

    const tokenHash = hashSessionToken(
      rawToken,
      this.sessionSecret,
      this.nodeEnv,
    );
    const now = new Date();

    const rows = await this.db
      .select({
        session: sessions,
        user: users,
        workspace: workspaces,
        role: workspaceMembers.role,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .innerJoin(workspaces, eq(sessions.activeWorkspaceId, workspaces.id))
      .innerJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, sessions.activeWorkspaceId),
          eq(workspaceMembers.userId, sessions.userId),
        ),
      )
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);

    const row = rows[0];
    if (!row) {
      return null;
    }

    return {
      user: {
        id: row.user.id,
        email: row.user.email,
        fullName: row.user.fullName,
      },
      workspace: {
        id: row.workspace.id,
        name: row.workspace.name,
        slug: row.workspace.slug,
        maxSites: row.workspace.maxSites,
        maxPagesPerCrawl: row.workspace.maxPagesPerCrawl,
        maxZipSizeMb: row.workspace.maxZipSizeMb,
        retentionDays: row.workspace.retentionDays,
        maxConcurrentJobs: row.workspace.maxConcurrentJobs,
      },
      scope: {
        workspaceId: row.workspace.id,
        userId: row.user.id,
        role: row.role as WorkspaceRole,
      },
      sessionId: row.session.id,
      expiresAt: row.session.expiresAt,
    };
  }

  async switchWorkspace(
    rawToken: string,
    targetWorkspaceId: string,
    meta: RequestMeta = {},
  ): Promise<AuthenticatedSessionContext> {
    const current = await this.authenticate(rawToken);
    if (!current) {
      throw new AuthError("نشست کاربری معتبر نیست.", "UNAUTHORIZED", 401);
    }

    const membership = await this.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, targetWorkspaceId),
          eq(workspaceMembers.userId, current.user.id),
        ),
      )
      .limit(1);

    if (!membership[0]) {
      await this.auditLogger.record({
        workspaceId: current.scope.workspaceId,
        actorUserId: current.user.id,
        eventType: "tenant.access_denied",
        targetType: "workspace",
        targetId: targetWorkspaceId,
        ipAddress: meta.ipAddress ?? null,
      });
      throw new AuthError(
        "دسترسی به این فضای کاری مجاز نیست.",
        "FORBIDDEN",
        403,
      );
    }

    await this.db
      .update(sessions)
      .set({ activeWorkspaceId: targetWorkspaceId })
      .where(eq(sessions.id, current.sessionId));

    await this.auditLogger.record({
      workspaceId: targetWorkspaceId,
      actorUserId: current.user.id,
      eventType: "workspace.switched",
      targetType: "workspace",
      targetId: targetWorkspaceId,
      ipAddress: meta.ipAddress ?? null,
    });

    const refreshed = await this.authenticate(rawToken);
    if (!refreshed) {
      throw new AuthError("نشست کاربری معتبر نیست.", "UNAUTHORIZED", 401);
    }
    return refreshed;
  }

  async logout(
    rawToken: string | undefined | null,
    meta: RequestMeta = {},
  ): Promise<void> {
    if (!rawToken) return;
    const current = await this.authenticate(rawToken);
    const tokenHash = hashSessionToken(
      rawToken,
      this.sessionSecret,
      this.nodeEnv,
    );

    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));

    if (current) {
      await this.auditLogger.record({
        workspaceId: current.scope.workspaceId,
        actorUserId: current.user.id,
        eventType: "auth.logout",
        targetType: "session",
        targetId: current.sessionId,
        ipAddress: meta.ipAddress ?? null,
      });
    }
  }
}
