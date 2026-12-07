import http from "node:http";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  audits,
  AuthService,
  buildSanitizedAiInput,
  buildUnifiedDiff,
  BUILTIN_SEO_RULES,
  codeFixProposals,
  CodeFixService,
  codeSnapshots,
  crawledPages,
  createDatabaseConnection,
  findings,
  GeminiAIProvider,
  GuardedAiService,
  isBlockedIpAddress,
  JobQueueService,
  parseAndFactCheckAiOutput,
  RuleEngine,
  runMigrations,
  safeFetch,
  SeoCrawlerService,
  sites,
  TenantRepository,
  verifyCodeFixProposalSafety,
  type DatabaseConnection,
  type GeminiInteractionsTransport,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("Phase 3-5 Resilience, AI Retries/Contradictions/Cost, CodeFix Safety & Failure Tests", () => {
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

  it("validates raw built-in SEO rule definitions directly without normalization defaults", () => {
    expect(BUILTIN_SEO_RULES.length).toBeGreaterThanOrEqual(19);
    for (const rawRule of BUILTIN_SEO_RULES) {
      expect(rawRule.id.length).toBeGreaterThan(3);
      expect(rawRule.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(rawRule.description?.trim().length ?? 0).toBeGreaterThan(5);
      expect(rawRule.preconditions?.length ?? 0).toBeGreaterThan(0);
      expect(rawRule.detectionLogic?.trim().length ?? 0).toBeGreaterThan(5);
      expect(rawRule.falsePositiveConditions?.length ?? 0).toBeGreaterThan(0);
    }

    // Also verify normalized engine rules match count
    const engine = new RuleEngine();
    expect(engine.getRegisteredRules().length).toBe(BUILTIN_SEO_RULES.length);
  });

  it("enforces Rule -> Finding -> Allowed URLs/Files relationship mapping in AI fact-checker", () => {
    const { evidenceContext } = buildSanitizedAiInput({
      taskType: "interpret_audit",
      site: {
        baseUrl: "https://example.ir",
        siteType: "corporate",
        languages: ["fa"],
      },
      audit: {
        id: "audit-1",
        auditScope: "crawl",
        status: "completed",
        pagesCrawled: 2,
        summaryCounts: { critical: 0, high: 1, medium: 1, low: 0, newCount: 2, recurringCount: 0, resolvedCount: 0 },
      },
      findings: [
        {
          id: "finding-1",
          workspaceId: "ws-1",
          siteId: "site-1",
          auditId: "audit-1",
          fingerprint: "fp-1",
          ruleId: "TECH_MISSING_TITLE",
          ruleVersion: "1.0.0",
          title: "عنوان صفحه خالی است",
          severity: "high",
          confidence: "high",
          findingType: "definite",
          impactScope: "single_page",
          status: "open",
          detectedState: "new",
          description: "صفحه اول فاقد تگ title است.",
          diagnosticLogic: "title empty",
          seoImpact: "افت CTR",
          remediation: "افزودن عنوان",
          limitations: null,
          affectedUrls: ["https://example.ir/a"],
          affectedFiles: [],
          evidence: [
            {
              kind: "html_tag",
              location: "https://example.ir/a",
              summary: "title tag missing",
            },
          ],
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: "finding-2",
          workspaceId: "ws-1",
          siteId: "site-1",
          auditId: "audit-1",
          fingerprint: "fp-2",
          ruleId: "ONPAGE_DUPLICATE_TITLE",
          ruleVersion: "1.0.0",
          title: "عنوان تکراری",
          severity: "medium",
          confidence: "high",
          findingType: "definite",
          impactScope: "shared_template",
          status: "open",
          detectedState: "new",
          description: "صفحه دوم عنوان تکراری دارد.",
          diagnosticLogic: "duplicate title",
          seoImpact: "رقابت داخلی",
          remediation: "یکتاسازی عنوان",
          limitations: null,
          affectedUrls: ["https://example.ir/b"],
          affectedFiles: [],
          evidence: [
            {
              kind: "html_tag",
              location: "https://example.ir/b",
              summary: "duplicate title",
            },
          ],
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ] as unknown as Parameters<typeof buildSanitizedAiInput>[0]["findings"],
      pages: [
        {
          url: "https://example.ir/a",
          statusCode: 200,
          indexability: "indexable",
          title: null,
          metaDescription: "توضیحات الف",
          wordCount: 300,
          headings: { h1: ["الف"], h2: [], h3Count: 0 },
        },
        {
          url: "https://example.ir/b",
          statusCode: 200,
          indexability: "indexable",
          title: "تکراری",
          metaDescription: "توضیحات ب",
          wordCount: 300,
          headings: { h1: ["ب"], h2: [], h3Count: 0 },
        },
      ] as unknown as Parameters<typeof buildSanitizedAiInput>[0]["pages"],
      gscConnected: false,
      gscMetrics: [],
      gscInspections: [],
    });

    const checked = parseAndFactCheckAiOutput(
      "interpret_audit",
      JSON.stringify({
        executiveSummaryFa: "خلاصه وضعیت فنی صفحات بررسی‌شده.",
        prioritizedActions: [
          {
            priorityRank: 1,
            ruleId: "TECH_MISSING_TITLE",
            targetPathOrUrl: "https://example.ir/b", // exists globally, but belongs to ONPAGE_DUPLICATE_TITLE!
            remediationStepFa: "افزودن عنوان یکتا برای صفحه",
            rationaleFa: "صفحه فاقد عنوان است.",
            caveatsFa: "نیاز به بررسی دستی دارد",
          },
        ],
        riskHighlightsFa: ["خطر افت رتبه‌بندی به دلیل نبود عنوان"],
        groundingNoticeFa: "فقط مستند به شواهد بررسی‌شده",
      }),
      evidenceContext,
    );

    expect(checked.data.prioritizedActions[0]?.targetPathOrUrl).toBeNull();
    expect(checked.guardWarnings.some((w) => w.includes("گارد رابطه شواهد"))).toBe(true);
  });

  it("retries malformed AI JSON once, accumulates tokens & cost, detects contradictions, and marks stale AI analyses", async () => {
    const { context } = await authService.register({
      email: "ai-resilience@example.ir",
      password: "Password1234!",
      fullName: "تست هوش مصنوعی",
      workspaceName: "تیم هوش مصنوعی",
    });
    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://ai-guard-demo.ir",
    });

    const [audit] = await conn.db
      .insert(audits)
      .values({
        workspaceId: context.scope.workspaceId,
        siteId: site.id,
        auditScope: "crawl",
        status: "completed",
        pagesCrawled: 2,
      })
      .returning();

    await conn.db.insert(crawledPages).values([
      {
        workspaceId: context.scope.workspaceId,
        siteId: site.id,
        auditId: audit!.id,
        url: "https://ai-guard-demo.ir/",
        normalizedUrl: "https://ai-guard-demo.ir/",
        requestedUrl: "https://ai-guard-demo.ir/",
        statusCode: 200,
        indexability: "indexable",
        title: "صفحه اصلی",
        wordCount: 300,
      },
      {
        workspaceId: context.scope.workspaceId,
        siteId: site.id,
        auditId: audit!.id,
        url: "https://ai-guard-demo.ir/shoes",
        normalizedUrl: "https://ai-guard-demo.ir/shoes",
        requestedUrl: "https://ai-guard-demo.ir/shoes",
        statusCode: 200,
        indexability: "indexable",
        title: "کفش",
        wordCount: 250,
      },
    ]);

    await conn.db.insert(findings).values({
      workspaceId: context.scope.workspaceId,
      siteId: site.id,
      auditId: audit!.id,
      fingerprint: "fp-canon-1",
      ruleId: "CANONICAL_CONFLICT_OR_MISSING",
      ruleVersion: "2.0.0",
      title: "مشکل Canonical",
      description: "توضیح تست",
      diagnosticLogic: "منطق تست",
      impactScope: "single_page",
      affectedUrls: ["https://ai-guard-demo.ir/shoes"],
      affectedFiles: [],
      evidence: [{ kind: "html", location: "https://ai-guard-demo.ir/shoes", summary: "missing canonical" }],
      findingType: "definite",
      confidence: "high",
      severity: "high",
      seoImpact: "افت سئو",
      remediation: "تنظیم canonical",
      limitations: null,
    });

    let calls = 0;
    const transport: GeminiInteractionsTransport = {
      async createInteraction(params) {
        calls += 1;
        if (calls === 1) {
          return {
            id: "int-1",
            model: params.model,
            output_text: "{broken-json",
            usage: { total_input_tokens: 100, total_output_tokens: 20 },
          };
        }
        return {
          id: "int-2",
          model: params.model,
          output_text: JSON.stringify({
            executiveSummaryFa: "خلاصه تحلیلی بررسی سئو برای صفحه کفش با تکیه بر شواهد.",
            prioritizedActions: [
              {
                ruleId: "CANONICAL_CONFLICT_OR_MISSING",
                priorityRank: 1,
                rationaleFa: "تگ canonical در صفحه /shoes وجود ندارد.",
                remediationStepFa: "افزودن canonical خودارجاع در متادیتای صفحه",
                caveatsFa: "نیاز به بررسی قالب دارد",
                targetPathOrUrl: "https://ai-guard-demo.ir/shoes",
              },
            ],
            riskHighlightsFa: ["تکراری شدن سیگنال ایندکس در نبود canonical"],
            groundingNoticeFa: "تمام موارد بر اساس شواهد واقعی خزش هستند.",
          }),
          usage: { total_input_tokens: 150, total_output_tokens: 90 },
        };
      },
    };

    const aiSvc = new GuardedAiService(conn.db, {
      provider: new GeminiAIProvider({ defaultModel: "gemini-4-hydrogen", transport }),
      guardEnabled: true,
    });

    const result = await aiSvc.runTask(context.scope, audit!.id, "interpret_audit");
    expect(calls).toBe(2);
    expect(result.analysis.inputTokens).toBe(250);
    expect(result.analysis.outputTokens).toBe(110);
    expect(result.analysis.estimatedCostUsd).toBeGreaterThan(0);
    expect(result.analysis.isStale).toBe(false);
    expect(result.analysis.guardWarnings.some((w) => w.includes("تلاش دوم"))).toBe(true);

    const out = result.analysis.output as {
      prioritizedActions: Array<{ requiresHumanApproval?: boolean; confidence?: string }>;
    };
    expect(out.prioritizedActions[0]?.requiresHumanApproval).toBe(true);
    expect(out.prioritizedActions[0]?.confidence).toBe("high");

    // Mutate audit findings -> prior AI analysis becomes stale
    await conn.db.insert(findings).values({
      workspaceId: context.scope.workspaceId,
      siteId: site.id,
      auditId: audit!.id,
      fingerprint: "fp-meta-2",
      ruleId: "META_MISSING_OR_DUPLICATE_TITLE",
      ruleVersion: "1.0.0",
      title: "عنوان تکراری",
      description: "توضیح جدید",
      diagnosticLogic: "منطق",
      impactScope: "single_page",
      affectedUrls: ["https://ai-guard-demo.ir/"],
      affectedFiles: [],
      evidence: [{ kind: "html", location: "https://ai-guard-demo.ir/", summary: "dup" }],
      findingType: "definite",
      confidence: "high",
      severity: "medium",
      seoImpact: "افت سئو",
      remediation: "عنوان یکتا",
      limitations: null,
    });

    const listed = await aiSvc.listAnalysesForAudit(context.scope, audit!.id);
    expect(listed.analyses[0]?.isStale).toBe(true);

    // Contradiction detection in suggest_meta (duplicate suggested titles across 2 URLs)
    const metaCheck = parseAndFactCheckAiOutput(
      "suggest_meta",
      JSON.stringify({
        summaryFa: "خلاصه پیشنهادهای متای صفحات هدف",
        suggestions: [
          {
            targetUrl: "https://ai-guard-demo.ir/",
            currentTitle: "صفحه اصلی",
            suggestedTitleFa: "عنوان یکسان پیشنهادی فروشگاه کفش",
            suggestedMetaDescriptionFa: "توضیحات متای کامل و کاربردی برای صفحه اول فروشگاه کفش با تنوع بالا.",
            suggestedH1Fa: "فروشگاه کفش",
            rationaleFa: "بهبود CTR صفحه اصلی",
            relatedRuleIds: ["META_MISSING_OR_DUPLICATE_TITLE"],
          },
          {
            targetUrl: "https://ai-guard-demo.ir/shoes",
            currentTitle: "کفش",
            suggestedTitleFa: "عنوان یکسان پیشنهادی فروشگاه کفش",
            suggestedMetaDescriptionFa: "توضیحات متای کامل و کاربردی برای صفحه دسته کفش ورزشی و چرمی.",
            suggestedH1Fa: "کفش چرم",
            rationaleFa: "بهبود عنوان محصول",
            relatedRuleIds: ["META_MISSING_OR_DUPLICATE_TITLE"],
          },
        ],
      }),
      {
        validRuleIds: new Set(["META_MISSING_OR_DUPLICATE_TITLE"]),
        validUrls: new Set(["https://ai-guard-demo.ir/", "https://ai-guard-demo.ir/shoes"]),
        validFilePaths: new Set(),
        validQueries: new Set(),
        hasConnectedGsc: false,
        findingsCount: 1,
      },
    );
    expect(metaCheck.contradictions.length).toBeGreaterThan(0);
    expect(metaCheck.guardWarnings.some((w) => w.includes("تعارض سئو"))).toBe(true);
  });

  it("enforces CodeFix path membership, AST export preservation, minimal diff bounds, and blocks unsafe approval", async () => {
    const safeBefore = `import type { Metadata } from "next";\nexport default function Page() { return <main>Hi</main>; }\n`;
    const safeAfter = `import type { Metadata } from "next";\nexport const metadata: Metadata = { title: "Home" };\nexport default function Page() { return <main>Hi</main>; }\n`;

    const okReport = verifyCodeFixProposalSafety(
      {
        filePath: "src/app/page.tsx",
        changeType: "modify",
        originalContent: safeBefore,
        proposedContent: safeAfter,
        unifiedDiff: buildUnifiedDiff("src/app/page.tsx", safeBefore, safeAfter),
      },
      { allowedProjectFiles: new Set(["src/app/page.tsx"]) },
    );
    expect(okReport.verified).toBe(true);

    // Reject dropping export default
    const droppedExportAfter = `export const metadata = { title: "Home" };\n`;
    const droppedReport = verifyCodeFixProposalSafety({
      filePath: "src/app/page.tsx",
      changeType: "modify",
      originalContent: safeBefore,
      proposedContent: droppedExportAfter,
      unifiedDiff: buildUnifiedDiff("src/app/page.tsx", safeBefore, droppedExportAfter),
    });
    expect(droppedReport.verified).toBe(false);
    expect(droppedReport.exportsPreserved).toBe(false);

    // Reject path traversal & eval injection
    const traversalReport = verifyCodeFixProposalSafety({
      filePath: "../outside/evil.ts",
      changeType: "modify",
      originalContent: "export const a = 1;",
      proposedContent: "export const a = eval('1');",
      unifiedDiff: buildUnifiedDiff("../outside/evil.ts", "export const a = 1;", "export const a = eval('1');"),
    });
    expect(traversalReport.verified).toBe(false);
    expect(traversalReport.pathVerified).toBe(false);

    // CodeFixService refuses to approve an unsafe persisted proposal
    const { context } = await authService.register({
      email: "fix-guard@example.ir",
      password: "Password1234!",
      fullName: "تست اصلاح",
      workspaceName: "تیم اصلاح",
    });
    const site = await tenantRepo.createSite(context.scope, {
      baseUrl: "https://fix-guard.ir",
    });
    const [audit] = await conn.db
      .insert(audits)
      .values({ workspaceId: context.scope.workspaceId, siteId: site.id, auditScope: "zip", status: "completed" })
      .returning();
    const [snap] = await conn.db
      .insert(codeSnapshots)
      .values({
        workspaceId: context.scope.workspaceId,
        siteId: site.id,
        framework: "nextjs",
        archiveSha256: "deadbeef0123456789",
        fileCount: 1,
        totalUncompressedBytes: 512,
      })
      .returning();
    const [unsafeFix] = await conn.db
      .insert(codeFixProposals)
      .values({
        workspaceId: context.scope.workspaceId,
        siteId: site.id,
        auditId: audit!.id,
        snapshotId: snap!.id,
        ruleId: "NEXTJS_PAGE_MISSING_METADATA",
        title: "Unsafe",
        rationale: "test",
        filePath: "src/app/page.tsx",
        changeType: "modify",
        originalContent: safeBefore,
        proposedContent: droppedExportAfter,
        unifiedDiff: buildUnifiedDiff("src/app/page.tsx", safeBefore, droppedExportAfter),
      })
      .returning();

    const fixSvc = new CodeFixService(conn.db);
    await expect(
      fixSvc.reviewFixProposal(context.scope, site.id, unsafeFix!.id, { action: "approve" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 422 });
  });

  it("survives mid-crawl drops, malformed sitemap, infinite redirect loops, oversized response cutoff, DNS errors, site deletion race, and worker race", async () => {
    let origin = "";
    const server = http.createServer((req, res) => {
      const p = (req.url ?? "/").split("?")[0] ?? "/";
      if (p === "/robots.txt") {
        res.setHeader("Content-Type", "text/plain");
        res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
        return;
      }
      if (p === "/sitemap.xml") {
        res.setHeader("Content-Type", "application/xml");
        res.end(`<urlset><broken-unclosed-xml`); // Malformed XML sitemap
        return;
      }
      if (p === "/drop") {
        req.socket.destroy(); // Mid-crawl abrupt disconnect
        return;
      }
      if (p === "/loop-a") {
        res.statusCode = 302;
        res.setHeader("Location", `${origin}/loop-b`);
        res.end();
        return;
      }
      if (p === "/loop-b") {
        res.statusCode = 302;
        res.setHeader("Location", `${origin}/loop-a`);
        res.end();
        return;
      }
      if (p === "/huge") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html");
        res.end("A".repeat(200_000));
        return;
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<html><head><title>Resilience</title><link rel="canonical" href="${origin}/"/></head>
        <body><h1>Root</h1><a href="/drop">Drop</a><a href="/loop-a">Loop</a></body></html>`);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    origin = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 80}`;

    try {
      const localFetch = {
        validateInitialUrl: (raw: string) => new URL(raw),
        isBlockedIp: (ip: string) => (ip === "127.0.0.1" ? false : isBlockedIpAddress(ip)),
        dnsLookup: async () => [{ address: "127.0.0.1", family: 4 as const }],
      };

      // Oversized response cutoff
      await expect(
        safeFetch(`${origin}/huge`, { ...localFetch, maxBytes: 1024, maxRetries: 0 }),
      ).rejects.toThrow();

      // DNS failure handling
      await expect(
        safeFetch(`${origin}/`, {
          validateInitialUrl: (raw: string) => new URL(raw),
          dnsLookup: async () => {
            throw new Error("ENOTFOUND mock-invalid.ir");
          },
          maxRetries: 0,
        }),
      ).rejects.toThrow("ENOTFOUND");

      const { context } = await authService.register({
        email: "chaos-crawl@example.ir",
        password: "Password1234!",
        fullName: "تست خطا",
        workspaceName: "تیم پایداری",
      });
      const site = await tenantRepo.createSite(context.scope, {
        baseUrl: "https://chaos-demo.ir",
      });
      await conn.db
        .update(sites)
        .set({ baseUrl: origin, ownershipStatus: "verified", verifiedAt: new Date() })
        .where(eq(sites.id, site.id));

      // Crawl handles drop, redirect loop, and malformed sitemap without crashing
      const crawler = new SeoCrawlerService(conn.db);
      const res = await crawler.crawlSite(context.scope, site.id, {
        maxDepth: 2,
        politenessDelayMs: 0,
        fetchOptions: { ...localFetch, maxRetries: 0, timeoutMs: 3000 },
      });
      expect(res.pagesCrawled).toBe(3); // "/", "/drop", "/loop-a"
      const auditFindings = await tenantRepo.listFindingsForAudit(context.scope, res.auditId);
      const ruleIds = new Set(auditFindings.map((f) => f.ruleId));
      expect(ruleIds.has("TECH_CONNECTION_OR_TLS_ERRORS")).toBe(true);
      expect(ruleIds.has("TECH_REDIRECT_LOOP_OR_LONG_CHAIN")).toBe(true);
      expect(ruleIds.has("INDEX_MISSING_OR_MALFORMED_SITEMAP_OR_ROBOTS")).toBe(true);

      // Concurrent 4-worker claimNext collision on 1 job -> exactly 1 winner
      const queue = new JobQueueService(conn);
      await queue.enqueue(context.scope, {
        siteId: site.id,
        jobType: "crawl_site",
        dedupKey: `race:${site.id}`,
        payload: { siteId: site.id },
      });
      const claims = await Promise.all([
        queue.claimNext("w1"),
        queue.claimNext("w2"),
        queue.claimNext("w3"),
        queue.claimNext("w4"),
      ]);
      expect(claims.filter(Boolean)).toHaveLength(1);

      // Delete site while audit exists -> subsequent crawl rejects cleanly with NOT_FOUND
      await tenantRepo.deleteSite(context.scope, site.id);
      await expect(
        crawler.crawlSite(context.scope, site.id, { politenessDelayMs: 0 }),
      ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
