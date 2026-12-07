import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  audits,
  AuthError,
  AuthService,
  createDatabaseConnection,
  InMemoryRateLimiter,
  JobQueueService,
  notifications,
  runMigrations,
  securityAuditLogs,
  sessions,
  TenantError,
  TenantRepository,
  users,
  workspaceMembers,
  workspaces,
  type DatabaseConnection,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("Authentication, Quotas, Retention, and Multi-Tenant Isolation", () => {
  let conn: DatabaseConnection;
  let authService: AuthService;
  let tenantRepo: TenantRepository;
  let jobQueue: JobQueueService;

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
    authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
      loginRateLimiter: new InMemoryRateLimiter(3, 60_000),
    });
    tenantRepo = new TenantRepository(conn.db);
    jobQueue = new JobQueueService(conn);
  });

  afterEach(async () => {
    await conn.close();
  });

  it("registers user securely without storing plaintext password or raw session token", async () => {
    const { token, context } = await authService.register(
      {
        email: "Ali@Example.IR",
        password: "StrongPassword123!",
        fullName: "علی رضایی",
        workspaceName: "آژانس سئو نمونه",
      },
      { ipAddress: "203.0.113.10", userAgent: "vitest" },
    );

    expect(context.user.email).toBe("ali@example.ir");
    expect(context.scope.role).toBe("owner");

    const [dbUser] = await conn.db
      .select()
      .from(users)
      .where(eq(users.id, context.user.id));
    expect(dbUser?.passwordHash).toMatch(/^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
    expect(dbUser?.passwordHash).not.toContain("StrongPassword123!");

    const [dbSession] = await conn.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, context.sessionId));
    expect(dbSession?.tokenHash).toBeTruthy();
    expect(dbSession?.tokenHash).not.toBe(token);

    const authenticated = await authService.authenticate(token);
    expect(authenticated?.user.id).toBe(context.user.id);
    expect(authenticated?.scope.workspaceId).toBe(context.workspace.id);
  });

  it("handles duplicate registration, wrong passwords, rate limits, and logout cleanly", async () => {
    await authService.register({
      email: "user@example.ir",
      password: "Password1234",
      fullName: "کاربر اول",
      workspaceName: "تیم اول",
    });

    await expect(
      authService.register({
        email: "USER@example.ir",
        password: "Password1234",
        fullName: "کاربر تکراری",
        workspaceName: "تیم دوم",
      }),
    ).rejects.toMatchObject({ code: "EMAIL_ALREADY_EXISTS", statusCode: 409 });

    // 3 failed login attempts trigger rate limiter on 4th attempt
    for (let i = 0; i < 3; i += 1) {
      await expect(
        authService.login(
          { email: "user@example.ir", password: "WrongPassword" },
          { ipAddress: "198.51.100.5" },
        ),
      ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", statusCode: 401 });
    }

    await expect(
      authService.login(
        { email: "user@example.ir", password: "Password1234" },
        { ipAddress: "198.51.100.5" },
      ),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", statusCode: 429 });

    // Different IP succeeds and logout revokes session
    const loggedIn = await authService.login(
      { email: "user@example.ir", password: "Password1234" },
      { ipAddress: "198.51.100.99" },
    );
    expect(await authService.authenticate(loggedIn.token)).not.toBeNull();

    await authService.logout(loggedIn.token);
    expect(await authService.authenticate(loggedIn.token)).toBeNull();
  });

  it("strictly isolates sites, audits, notifications, and workspace switching between tenants", async () => {
    const tenantA = await authService.register({
      email: "a@tenant.ir",
      password: "PasswordA123!",
      fullName: "مشتری الف",
      workspaceName: "فضای کاری الف",
    });
    const tenantB = await authService.register({
      email: "b@tenant.ir",
      password: "PasswordB123!",
      fullName: "مشتری ب",
      workspaceName: "فضای کاری ب",
    });

    const siteA = await tenantRepo.createSite(tenantA.context.scope, {
      baseUrl: "https://shop-alpha.ir",
      verificationMethod: "dns_txt",
    });

    // Tenant B cannot list, read, inspect audits, or delete Tenant A's site even with exact UUID
    const sitesB = await tenantRepo.listSites(tenantB.context.scope);
    expect(sitesB).toHaveLength(0);

    await expect(
      tenantRepo.getSite(tenantB.context.scope, siteA.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });

    await expect(
      tenantRepo.listAuditsForSite(tenantB.context.scope, siteA.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });

    await expect(
      tenantRepo.deleteSite(tenantB.context.scope, siteA.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });

    // Tenant B cannot switch active session into Tenant A's workspace
    await expect(
      authService.switchWorkspace(tenantB.token, tenantA.context.workspace.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    // Verify siteA is completely untouched and access denial was audited
    const stillExists = await tenantRepo.getSite(tenantA.context.scope, siteA.id);
    expect(stillExists.domain).toBe("shop-alpha.ir");

    const logsB = await tenantRepo.listSecurityAuditLogs(tenantB.context.scope);
    expect(logsB.some((l) => l.eventType === "tenant.access_denied")).toBe(true);
  });

  it("enforces role permissions, site quotas, and rejects SSRF site URLs", async () => {
    const owner = await authService.register({
      email: "owner@agency.ir",
      password: "OwnerPassword1!",
      fullName: "مدیر آژانس",
      workspaceName: "آژانس نمونه",
    });

    // Reject internal / loopback / metadata URLs on site registration
    await expect(
      tenantRepo.createSite(owner.context.scope, {
        baseUrl: "http://127.0.0.1:8080",
      }),
    ).rejects.toBeInstanceOf(TenantError);

    await expect(
      tenantRepo.createSite(owner.context.scope, {
        baseUrl: "http://169.254.169.254/latest/meta-data",
      }),
    ).rejects.toBeInstanceOf(TenantError);

    // Register up to maxSites (default 3), 4th fails with QUOTA_EXCEEDED
    await tenantRepo.createSite(owner.context.scope, { baseUrl: "https://one.ir" });
    await tenantRepo.createSite(owner.context.scope, { baseUrl: "https://two.ir" });
    await tenantRepo.createSite(owner.context.scope, { baseUrl: "https://three.ir" });

    await expect(
      tenantRepo.createSite(owner.context.scope, { baseUrl: "https://four.ir" }),
    ).rejects.toMatchObject({ code: "QUOTA_EXCEEDED", statusCode: 403 });

    // Viewer role cannot mutate sites, jobs, or delete workspace
    const viewerScope = { ...owner.context.scope, role: "viewer" as const };
    await expect(
      tenantRepo.createSite(viewerScope, { baseUrl: "https://five.ir" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    await expect(
      jobQueue.enqueue(viewerScope, {
        jobType: "crawl_site",
        dedupKey: "viewer-test",
        payload: {},
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    const adminScope = { ...owner.context.scope, role: "admin" as const };
    await expect(tenantRepo.deleteWorkspace(adminScope)).rejects.toMatchObject({
      code: "FORBIDDEN",
      statusCode: 403,
    });
  });

  it("cascades full customer data deletion while retaining redacted audit log", async () => {
    const reg = await authService.register({
      email: "delete-me@example.ir",
      password: "DeleteMe1234!",
      fullName: "حذف کامل",
      workspaceName: "شرکت آزمایشی",
    });

    const site = await tenantRepo.createSite(reg.context.scope, {
      baseUrl: "https://delete-target.ir",
    });

    await jobQueue.enqueue(reg.context.scope, {
      siteId: site.id,
      jobType: "crawl_site",
      dedupKey: `crawl:${site.id}`,
      payload: { siteId: site.id },
    });

    await tenantRepo.deleteWorkspace(reg.context.scope, "203.0.113.55");

    // Workspace, membership, sessions, sites, and jobs are deleted
    const wsRows = await conn.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, reg.context.workspace.id));
    expect(wsRows).toHaveLength(0);

    const memberRows = await conn.db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, reg.context.workspace.id));
    expect(memberRows).toHaveLength(0);

    expect(await authService.authenticate(reg.token)).toBeNull();

    // Redacted security audit trail survives deletion
    const deletedLogs = await conn.db
      .select()
      .from(securityAuditLogs)
      .where(eq(securityAuditLogs.targetId, reg.context.workspace.id));
    expect(
      deletedLogs.some((log) => log.eventType === "workspace.deleted"),
    ).toBe(true);
  });

  it("purges expired audits and notifications according to workspace retentionDays", async () => {
    const reg = await authService.register({
      email: "retention@example.ir",
      password: "Password1234!",
      fullName: "تست نگهداری",
      workspaceName: "نگهداری داده",
    });

    const site = await tenantRepo.createSite(reg.context.scope, {
      baseUrl: "https://retention-test.ir",
    });

    const oldDate = new Date("2025-01-01T00:00:00Z");
    const recentDate = new Date("2026-11-25T00:00:00Z");

    await conn.db.insert(audits).values([
      {
        workspaceId: reg.context.workspace.id,
        siteId: site.id,
        createdAt: oldDate,
      },
      {
        workspaceId: reg.context.workspace.id,
        siteId: site.id,
        createdAt: recentDate,
      },
    ]);

    await conn.db.insert(notifications).values([
      {
        workspaceId: reg.context.workspace.id,
        type: "audit_completed",
        title: "قدیمی",
        body: "قدیمی",
        createdAt: oldDate,
      },
      {
        workspaceId: reg.context.workspace.id,
        type: "audit_completed",
        title: "جدید",
        body: "جدید",
        createdAt: recentDate,
      },
    ]);

    const result = await tenantRepo.purgeExpiredAuditData(
      reg.context.scope,
      new Date("2026-11-30T00:00:00Z"),
    );

    expect(result.deletedAudits).toBe(1);
    expect(result.deletedNotifications).toBe(1);

    const remainingAudits = await tenantRepo.listAuditsForSite(
      reg.context.scope,
      site.id,
    );
    expect(remainingAudits).toHaveLength(1);
    const remainingNotifications = await tenantRepo.listNotifications(
      reg.context.scope,
    );
    expect(remainingNotifications).toHaveLength(1);
  });

  it("validates AuthError shape", () => {
    const err = new AuthError("خطا", "UNAUTHORIZED", 401);
    expect(err.statusCode).toBe(401);
    expect(err.code).toBe("UNAUTHORIZED");
  });
});
