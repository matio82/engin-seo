import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  audits,
  AuthService,
  createDatabaseConnection,
  DomainVerificationService,
  findings,
  jobs,
  notifications,
  runMigrations,
  SchedulerService,
  TenantRepository,
  type DatabaseConnection,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("Stage 5: Finding Status Management, Notifications, and Simple Scheduler", () => {
  let conn: DatabaseConnection;
  let authService: AuthService;
  let tenantRepo: TenantRepository;
  let verifier: DomainVerificationService;
  let scheduler: SchedulerService;

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
    authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    tenantRepo = new TenantRepository(conn.db);
    verifier = new DomainVerificationService(conn.db);
    scheduler = new SchedulerService(conn);
  });

  afterEach(async () => {
    await conn.close();
  });

  it("manages finding status transitions with required ignore reason and strict tenant/role isolation", async () => {
    const tenantA = await authService.register({
      email: "status-a@example.ir",
      password: "Password1234!",
      fullName: "کاربر الف",
      workspaceName: "فضای الف",
    });
    const tenantB = await authService.register({
      email: "status-b@example.ir",
      password: "Password1234!",
      fullName: "کاربر ب",
      workspaceName: "فضای ب",
    });

    const site = await tenantRepo.createSite(tenantA.context.scope, {
      baseUrl: "https://status-test.ir",
    });

    const [audit] = await conn.db
      .insert(audits)
      .values({
        workspaceId: tenantA.context.workspace.id,
        siteId: site.id,
        status: "completed",
      })
      .returning();

    const [openFinding] = await conn.db
      .insert(findings)
      .values({
        workspaceId: tenantA.context.workspace.id,
        siteId: site.id,
        auditId: audit!.id,
        fingerprint: "fp-1",
        ruleId: "META_MISSING_OR_DUPLICATE_TITLE",
        ruleVersion: "1.0.0",
        title: "عنوان تکراری",
        description: "توضیح",
        diagnosticLogic: "منطق",
        impactScope: "multi_page",
        findingType: "definite",
        confidence: "high",
        severity: "medium",
        seoImpact: "اثر",
        remediation: "اصلاح",
        detectedState: "new",
      })
      .returning();

    const [resolvedFinding] = await conn.db
      .insert(findings)
      .values({
        workspaceId: tenantA.context.workspace.id,
        siteId: site.id,
        auditId: audit!.id,
        fingerprint: "fp-2",
        ruleId: "TECH_5XX_ERRORS",
        ruleVersion: "1.0.0",
        title: "خطای رفع‌شده",
        description: "توضیح",
        diagnosticLogic: "منطق",
        impactScope: "single_page",
        findingType: "definite",
        confidence: "high",
        severity: "critical",
        seoImpact: "اثر",
        remediation: "اصلاح",
        status: "done",
        detectedState: "resolved",
      })
      .returning();

    // Ignoring without reason fails validation
    await expect(
      tenantRepo.updateFindingStatus(tenantA.context.scope, openFinding!.id, {
        status: "ignored",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    // Cross-tenant attempt fails with 404
    await expect(
      tenantRepo.updateFindingStatus(tenantB.context.scope, openFinding!.id, {
        status: "done",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });

    // Viewer cannot mutate status
    await expect(
      tenantRepo.updateFindingStatus(
        { ...tenantA.context.scope, role: "viewer" },
        openFinding!.id,
        { status: "done" },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    // Resolved snapshot cannot be manually mutated
    await expect(
      tenantRepo.updateFindingStatus(
        tenantA.context.scope,
        resolvedFinding!.id,
        { status: "open" },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    // Valid ignore with reason succeeds, then done & open transitions succeed
    const ignored = await tenantRepo.updateFindingStatus(
      tenantA.context.scope,
      openFinding!.id,
      { status: "ignored", statusReason: "در حال بازطراحی قالب" },
    );
    expect(ignored.status).toBe("ignored");
    expect(ignored.statusReason).toBe("در حال بازطراحی قالب");

    const done = await tenantRepo.updateFindingStatus(
      tenantA.context.scope,
      openFinding!.id,
      { status: "done", statusReason: "برطرف شد" },
    );
    expect(done.status).toBe("done");

    const reopened = await tenantRepo.updateFindingStatus(
      tenantA.context.scope,
      openFinding!.id,
      { status: "open" },
    );
    expect(reopened.status).toBe("open");
    expect(reopened.statusReason).toBeNull();
  });

  it("handles notification read states with tenant isolation", async () => {
    const tenantA = await authService.register({
      email: "notif-a@example.ir",
      password: "Password1234!",
      fullName: "اعلان الف",
      workspaceName: "تیم الف",
    });
    const tenantB = await authService.register({
      email: "notif-b@example.ir",
      password: "Password1234!",
      fullName: "اعلان ب",
      workspaceName: "تیم ب",
    });

    const inserted = await conn.db
      .insert(notifications)
      .values([
        {
          workspaceId: tenantA.context.workspace.id,
          type: "audit_completed",
          title: "اعلان ۱",
          body: "متن ۱",
        },
        {
          workspaceId: tenantA.context.workspace.id,
          type: "new_critical_findings",
          title: "اعلان ۲",
          body: "متن ۲",
        },
      ])
      .returning();

    const summary1 = await tenantRepo.getNotificationSummary(
      tenantA.context.scope,
    );
    expect(summary1.unreadCount).toBe(2);

    // Tenant B cannot mark Tenant A's notification read
    await expect(
      tenantRepo.markNotificationRead(tenantB.context.scope, inserted[0]!.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });

    await tenantRepo.markNotificationRead(
      tenantA.context.scope,
      inserted[0]!.id,
    );
    const summary2 = await tenantRepo.getNotificationSummary(
      tenantA.context.scope,
    );
    expect(summary2.unreadCount).toBe(1);

    const markedCount = await tenantRepo.markAllNotificationsRead(
      tenantA.context.scope,
    );
    expect(markedCount).toBe(1);

    const summary3 = await tenantRepo.getNotificationSummary(
      tenantA.context.scope,
    );
    expect(summary3.unreadCount).toBe(0);
  });

  it("schedules daily/weekly crawls only for verified sites without duplicate dispatching", async () => {
    const { context } = await authService.register({
      email: "sched@example.ir",
      password: "Password1234!",
      fullName: "تست زمان‌بند",
      workspaceName: "تیم زمان‌بند",
    });

    const unverifiedSite = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://unverified-sched.ir",
      verificationMethod: "dns_txt",
    });
    const verifiedSite = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://verified-sched.ir",
      verificationMethod: "dns_txt",
    });

    await verifier.verifySiteOwnership(context.scope, verifiedSite.id, {
      resolveTxt: async () => [[verifiedSite.verificationToken]],
    });

    const updatedUnverified = await tenantRepo.updateSiteSchedule(
      context.scope,
      unverifiedSite.id,
      { scheduleInterval: "daily" },
    );
    expect(updatedUnverified.nextScheduledRunAt).not.toBeNull();

    await tenantRepo.updateSiteSchedule(context.scope, verifiedSite.id, {
      scheduleInterval: "weekly",
    });

    // Simulate due timestamps for both sites
    const pastDue = new Date(Date.now() - 60_000);
    await conn.executeRawSql(
      `UPDATE sites SET next_scheduled_run_at = $1`,
      [pastDue],
    );

    const dispatch1 = await scheduler.dispatchDueScheduledAudits(new Date());
    expect(dispatch1.checked).toBe(1); // Only verified site eligible
    expect(dispatch1.enqueued).toBe(1);

    const queuedJobs = await conn.db
      .select()
      .from(jobs)
      .where(eq(jobs.siteId, verifiedSite.id));
    expect(queuedJobs).toHaveLength(1);

    const queuedAudits = await conn.db
      .select()
      .from(audits)
      .where(eq(audits.siteId, verifiedSite.id));
    expect(queuedAudits[0]?.triggerType).toBe("scheduled");

    // Immediate second tick must not double-dispatch
    const dispatch2 = await scheduler.dispatchDueScheduledAudits(new Date());
    expect(dispatch2.checked).toBe(0);
    expect(dispatch2.enqueued).toBe(0);
  });
});
