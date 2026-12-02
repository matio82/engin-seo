import { afterEach, describe, expect, it } from "vitest";
import { AuthService } from "../auth/service.js";
import { createDatabaseConnection, type DatabaseConnection } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { audits, findings, gscSearchMetrics } from "../db/schema.js";
import {
  computeAuditHealthScore,
  extractRoutePatternFromSourceFile,
  formatSiteReportCsv,
  formatSiteReportMarkdown,
  prioritizeFindingsWithTrafficCorrelation,
  type HealthScoreFindingInput,
} from "../rules/health-and-report.js";
import { TenantRepository } from "../tenants/repository.js";

const TEST_SECRET = "stage11-health-score-report-test-secret-key-at-least-32-chars";

function makeFinding(
  overrides: Partial<HealthScoreFindingInput> & Pick<HealthScoreFindingInput, "id" | "ruleId">,
): HealthScoreFindingInput {
  return {
    ruleVersion: "1.0.0",
    title: `Finding ${overrides.id}`,
    description: "Test description",
    diagnosticLogic: "Test logic",
    impactScope: "single_page",
    affectedUrls: [],
    affectedFiles: [],
    confidence: "high",
    severity: "medium",
    seoImpact: "Medium impact",
    remediation: "Fix it",
    limitations: null,
    status: "open",
    statusReason: null,
    detectedState: "new",
    ...overrides,
  };
}

describe("Stage 11: SEO Health Score, Traffic/Cross-Layer Priority & Report Exports", () => {
  const conns: DatabaseConnection[] = [];

  afterEach(async () => {
    while (conns.length > 0) {
      await conns.pop()!.close();
    }
  });

  it("computes deterministic 0-100 SEO Health Score, category scores, and trend deltas", () => {
    const clean = computeAuditHealthScore([], {
      completedLayers: { crawl: true, codeAst: true, gsc: false },
    });
    expect(clean.score).toBe(100);
    expect(clean.grade).toBe("A");
    expect(clean.categories.find((c) => c.category === "technical")?.score).toBe(100);
    expect(clean.categories.find((c) => c.category === "code_ast")?.score).toBe(100);
    expect(clean.categories.find((c) => c.category === "gsc")?.score).toBeNull();

    const prevCrawl = [
      makeFinding({
        id: "prev-1",
        ruleId: "TECH_5XX_ERRORS",
        severity: "critical",
        impactScope: "shared_template",
      }),
      makeFinding({
        id: "prev-2",
        ruleId: "META_MISSING_OR_DUPLICATE_TITLE",
        severity: "medium",
      }),
    ];
    const currMerged = [
      makeFinding({
        id: "curr-1",
        ruleId: "TECH_5XX_ERRORS",
        severity: "critical",
        impactScope: "shared_template",
        status: "done",
        detectedState: "resolved",
      }),
      makeFinding({
        id: "curr-2",
        ruleId: "META_MISSING_OR_DUPLICATE_TITLE",
        severity: "medium",
        status: "open",
        detectedState: "recurring",
      }),
      makeFinding({
        id: "curr-3",
        ruleId: "NEXTJS_PAGE_MISSING_METADATA",
        severity: "high",
        status: "open",
      }),
    ];

    const summary = computeAuditHealthScore(currMerged, {
      completedLayers: { crawl: true, codeAst: true, gsc: false },
      previousFindings: prevCrawl,
      previousComparisonLayerOnly: "crawl",
    });

    expect(summary.score).toBeGreaterThan(80);
    expect(summary.score).toBeLessThan(95);
    expect(summary.activeOpenCount).toBe(2);
    expect(summary.resolvedOrDoneCount).toBe(1);
    expect(summary.deltaFromPrevious).toBeGreaterThan(20);
  });

  it("correlates Next.js AST routes, crawled URLs, and GSC traffic and neutralizes CSV injection", () => {
    expect(extractRoutePatternFromSourceFile("src/app/(shop)/pricing/page.tsx")).toBe("/pricing");
    expect(extractRoutePatternFromSourceFile("app/blog/[slug]/page.tsx")).toBe("/blog/[slug]");
    expect(extractRoutePatternFromSourceFile("src/app/layout.tsx")).toBeNull();
    expect(extractRoutePatternFromSourceFile("pages/api/health.ts")).toBeNull();

    const highTrafficAstFinding = makeFinding({
      id: "ast-pricing",
      ruleId: "NEXTJS_PAGE_MISSING_METADATA",
      title: "متای صفحه قیمت گم شده",
      severity: "high",
      impactScope: "single_page",
      affectedFiles: [
        { filePath: "src/app/(marketing)/pricing/page.tsx", isSharedTemplate: false },
      ],
    });
    const zeroTrafficHighFinding = makeFinding({
      id: "crawl-orphan",
      ruleId: "TECH_BROKEN_INTERNAL_LINKS",
      title: "لینک شکسته در صفحه آرشیو قدیمی",
      severity: "high",
      impactScope: "single_page",
      affectedUrls: ["https://example.ir/old-archive"],
    });
    const crawlPricingFinding = makeFinding({
      id: "crawl-pricing",
      ruleId: "META_MISSING_OR_DUPLICATE_TITLE",
      title: "تایتل تکراری در صفحه قیمت",
      severity: "medium",
      affectedUrls: ["https://example.ir/pricing/"],
    });
    const maliciousCsvFormula = makeFinding({
      id: "csv-formula",
      ruleId: "CONTENT_THIN_HTML",
      title: "=cmd|'/C calc'!A0",
      remediation: "+SUM(1,2)",
      severity: "low",
    });

    const gscMetrics = [
      {
        id: "m1",
        workspaceId: "w1",
        siteId: "s1",
        syncBatchId: "b1",
        dateRangeStart: "2026-11-01",
        dateRangeEnd: "2026-11-30",
        pageUrl: "https://example.ir/pricing",
        normalizedUrl: "https://example.ir/pricing",
        query: null,
        clicks: 420,
        impressions: 12000,
        ctr: 0.035,
        position: 4.2,
        syncedAt: new Date(),
      },
    ];

    const prioritized = prioritizeFindingsWithTrafficCorrelation({
      findings: [
        zeroTrafficHighFinding,
        crawlPricingFinding,
        highTrafficAstFinding,
        maliciousCsvFormula,
      ],
      gscPageMetrics: gscMetrics,
    });

    expect(prioritized[0]!.id).toBe("ast-pricing");
    expect(prioritized[0]!.priority.correlatedLayers).toEqual(["code_ast", "crawl"]);
    expect(prioritized[0]!.priority.gscClicksAtRisk).toBe(420);
    expect(prioritized[0]!.priority.gscImpressionsAtRisk).toBe(12000);
    expect(prioritized[0]!.priority.priorityScore).toBeGreaterThan(
      prioritized.find((f) => f.id === "crawl-orphan")!.priority.priorityScore,
    );

    const health = computeAuditHealthScore(prioritized, {
      completedLayers: { crawl: true, codeAst: true, gsc: true },
    });
    const md = formatSiteReportMarkdown({
      domain: "example.ir",
      baseUrl: "https://example.ir",
      generatedAt: new Date("2026-12-02T12:00:00Z"),
      health,
      findings: prioritized,
      pagesCrawledCount: 25,
    });
    expect(md).toContain("example.ir");
    expect(md).toContain("420 کلیک");
    expect(md).toContain("NEXTJS_PAGE_MISSING_METADATA");

    const csv = formatSiteReportCsv({
      domain: "example.ir",
      baseUrl: "https://example.ir",
      generatedAt: new Date("2026-12-02T12:00:00Z"),
      health,
      findings: prioritized,
      pagesCrawledCount: 25,
    });
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain(`"'=cmd|'/C calc'!A0"`);
    expect(csv).toContain(`"'+SUM(1,2)"`);
  });

  it("loads unified report via TenantRepository with trend delta, GSC metrics & strict tenant isolation", async () => {
    const conn = await createDatabaseConnection({ nodeEnv: "test" });
    conns.push(conn);
    await runMigrations(conn);

    const auth = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    const tenantRepo = new TenantRepository(conn.db);

    const tenantA = await auth.register({
      email: "owner-a@example.ir",
      password: "StrongPassword!1",
      fullName: "Owner A",
      workspaceName: "Workspace A",
    });
    const tenantB = await auth.register({
      email: "owner-b@example.ir",
      password: "StrongPassword!2",
      fullName: "Owner B",
      workspaceName: "Workspace B",
    });

    const siteA = await tenantRepo.createSite(tenantA.context.scope, {
      baseUrl: "https://shop-example.ir",
      verificationMethod: "dns_txt",
    });

    const [auditOld] = await conn.db
      .insert(audits)
      .values({
        workspaceId: tenantA.context.workspace.id,
        siteId: siteA.id,
        triggerType: "manual",
        auditScope: "crawl",
        status: "completed",
        pagesCrawled: 10,
        createdAt: new Date("2026-12-01T10:00:00Z"),
      })
      .returning();

    const [auditNew] = await conn.db
      .insert(audits)
      .values({
        workspaceId: tenantA.context.workspace.id,
        siteId: siteA.id,
        triggerType: "manual",
        auditScope: "crawl",
        status: "completed",
        pagesCrawled: 12,
        createdAt: new Date("2026-12-02T10:00:00Z"),
      })
      .returning();

    const [auditZip] = await conn.db
      .insert(audits)
      .values({
        workspaceId: tenantA.context.workspace.id,
        siteId: siteA.id,
        triggerType: "manual",
        auditScope: "zip",
        status: "completed",
        pagesCrawled: 8,
        createdAt: new Date("2026-12-02T11:00:00Z"),
      })
      .returning();

    await conn.db.insert(findings).values([
      {
        workspaceId: tenantA.context.workspace.id,
        siteId: siteA.id,
        auditId: auditOld!.id,
        fingerprint: "fp-old-crit",
        ruleId: "TECH_5XX_ERRORS",
        ruleVersion: "1.0.0",
        title: "خطای 500",
        description: "خطا",
        diagnosticLogic: "5xx",
        impactScope: "shared_template",
        affectedUrls: ["https://shop-example.ir/products/phone"],
        affectedFiles: [],
        evidence: [],
        findingType: "definite",
        confidence: "high",
        severity: "critical",
        seoImpact: "high",
        remediation: "fix",
        limitations: null,
        status: "open",
        detectedState: "new",
      },
      {
        workspaceId: tenantA.context.workspace.id,
        siteId: siteA.id,
        auditId: auditNew!.id,
        fingerprint: "fp-new-med",
        ruleId: "META_MISSING_OR_DUPLICATE_TITLE",
        ruleVersion: "1.0.0",
        title: "متا تکراری",
        description: "تکراری",
        diagnosticLogic: "dup",
        impactScope: "single_page",
        affectedUrls: ["https://shop-example.ir/products/phone"],
        affectedFiles: [],
        evidence: [],
        findingType: "definite",
        confidence: "high",
        severity: "medium",
        seoImpact: "med",
        remediation: "fix title",
        limitations: null,
        status: "open",
        detectedState: "new",
      },
      {
        workspaceId: tenantA.context.workspace.id,
        siteId: siteA.id,
        auditId: auditZip!.id,
        fingerprint: "fp-ast-dyn",
        ruleId: "NEXTJS_PAGE_MISSING_METADATA",
        ruleVersion: "1.0.0",
        title: "نداشتن metadata داینامیک محصول",
        description: "AST",
        diagnosticLogic: "ast",
        impactScope: "shared_template",
        affectedUrls: [],
        affectedFiles: [
          {
            filePath: "src/app/products/[slug]/page.tsx",
            isSharedTemplate: true,
          },
        ],
        evidence: [],
        findingType: "definite",
        confidence: "high",
        severity: "high",
        seoImpact: "high",
        remediation: "generateMetadata",
        limitations: null,
        status: "open",
        detectedState: "new",
      },
    ]);

    await conn.db.insert(gscSearchMetrics).values({
      workspaceId: tenantA.context.workspace.id,
      siteId: siteA.id,
      syncBatchId: "11111111-1111-4111-8111-111111111111",
      dateRangeStart: "2026-11-01",
      dateRangeEnd: "2026-11-30",
      pageUrl: "https://shop-example.ir/products/phone",
      normalizedUrl: "https://shop-example.ir/products/phone",
      query: null,
      clicks: 310,
      impressions: 9500,
      ctr: 0.0326,
      position: 5.1,
    });

    const report = await tenantRepo.getSiteUnifiedReport(
      tenantA.context.scope,
      siteA.id,
    );

    expect(report.health.score).toBeGreaterThan(70);
    expect(report.health.deltaFromPrevious).toBeGreaterThan(0);
    expect(report.prioritizedFindings).toHaveLength(2);
    expect(report.prioritizedFindings[0]!.ruleId).toBe(
      "NEXTJS_PAGE_MISSING_METADATA",
    );
    expect(report.prioritizedFindings[0]!.priority.correlatedLayers).toEqual([
      "code_ast",
      "crawl",
    ]);
    expect(report.prioritizedFindings[0]!.priority.gscClicksAtRisk).toBe(310);

    await expect(
      tenantRepo.getSiteUnifiedReport(tenantB.context.scope, siteA.id),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
