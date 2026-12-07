import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  audits,
  AuthService,
  crawledPages,
  createDatabaseConnection,
  decryptOAuthToken,
  encryptOAuthToken,
  findings,
  GeminiAIProvider,
  gscConnections,
  GscError,
  GscOAuthService,
  GscSyncService,
  GuardedAiService,
  matchGscPropertyForDomain,
  redactSensitiveData,
  runMigrations,
  securityAuditLogs,
  SiteOnboardingService,
  siteOnboardingInvites,
  sites,
  TenantError,
  type DatabaseConnection,
  type GeminiInteractionsTransport,
  type GscApiTransport,
  type TenantScope,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

function createFakeGscTransport(overrides?: {
  properties?: Array<{
    siteUrl: string;
    permissionLevel: "siteOwner" | "siteFullUser" | "siteRestrictedUser" | "siteUnverifiedUser";
  }>;
}): {
  transport: GscApiTransport;
  refreshCalls: number;
} {
  const state = { refreshCalls: 0 };
  const properties = overrides?.properties ?? [
    { siteUrl: "sc-domain:shop.example.ir", permissionLevel: "siteOwner" },
    { siteUrl: "https://other.example.ir/", permissionLevel: "siteFullUser" },
  ];

  const transport: GscApiTransport = {
    async exchangeCode() {
      return {
        access_token: "ya29.initial-access-token-value-12345",
        refresh_token: "1//fake-refresh-token-secret",
        expires_in: 3600,
        scope: "https://www.googleapis.com/auth/webmasters.readonly openid email",
      };
    },
    async refreshAccessToken() {
      state.refreshCalls += 1;
      return {
        access_token: "ya29.refreshed-access-token-67890",
        expires_in: 3600,
      };
    },
    async fetchUserEmail() {
      return "owner@shop.example.ir";
    },
    async listSites() {
      return properties;
    },
    async querySearchAnalytics(_token, _prop, body) {
      if (body.dimensions.includes("query")) {
        return [
          {
            keys: ["خرید کفش ورزشی", "https://shop.example.ir/shoes"],
            clicks: 42,
            impressions: 950,
            ctr: 0.044,
            position: 10.5,
          },
          {
            keys: ["کفش دویدن", "https://shop.example.ir/shoes"],
            clicks: 12,
            impressions: 240,
            ctr: 0.05,
            position: 7.2,
          },
          {
            keys: ["کفش دویدن", "https://shop.example.ir/running-guide"],
            clicks: 8,
            impressions: 180,
            ctr: 0.044,
            position: 12.1,
          },
        ];
      }
      return [
        {
          keys: ["https://shop.example.ir/shoes"],
          clicks: 15,
          impressions: 1400,
          ctr: 0.0107,
          position: 6.4,
        },
        {
          keys: ["https://shop.example.ir/running-guide"],
          clicks: 8,
          impressions: 220,
          ctr: 0.036,
          position: 11.8,
        },
      ];
    },
    async inspectUrl(_token, _prop, inspectionUrl) {
      if (inspectionUrl.endsWith("/shoes")) {
        return {
          inspectionResult: {
            indexStatusResult: {
              verdict: "FAIL",
              coverageState: "Crawled - currently not indexed",
              indexingState: "INDEXING_ALLOWED",
              robotsTxtState: "ALLOWED",
              googleCanonical: "https://shop.example.ir/all-shoes",
              userCanonical: "https://shop.example.ir/shoes",
              lastCrawlTime: "2026-11-30T10:00:00Z",
            },
          },
        };
      }
      return {
        inspectionResult: {
          indexStatusResult: {
            verdict: "PASS",
            coverageState: "Submitted and indexed",
            indexingState: "INDEXING_ALLOWED",
            robotsTxtState: "ALLOWED",
            googleCanonical: inspectionUrl,
            userCanonical: inspectionUrl,
          },
        },
      };
    },
  };

  return {
    transport,
    get refreshCalls() {
      return state.refreshCalls;
    },
  };
}

describe("Stage 9: Google Search Console OAuth, Onboarding Invites, GSC Rules & Proactive SEO Strategist", () => {
  let conn: DatabaseConnection;
  let authService: AuthService;

  beforeEach(async () => {
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
    authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
  });

  afterEach(async () => {
    await conn.close();
  });

  async function seedSiteFixture() {
    const reg = await authService.register({
      email: `gsc-owner-${Math.random().toString(16).slice(2)}@example.ir`,
      password: "StrongPassword123!",
      fullName: "مالک سایت سئو",
      workspaceName: "آژانس تست GSC",
    });
    const scope = reg.context.scope;
    const [site] = await conn.db
      .insert(sites)
      .values({
        workspaceId: scope.workspaceId,
        domain: "shop.example.ir",
        baseUrl: "https://shop.example.ir",
        verificationMethod: "dns_txt",
        verificationToken: "seo-engine-verify=abc123",
        ownershipStatus: "pending",
      })
      .returning();

    return { scope, site: site! };
  }

  it("encrypts OAuth tokens with AES-256-GCM and redacts Google OAuth secrets", () => {
    const encrypted = encryptOAuthToken("1//refresh-token-value", TEST_SECRET);
    expect(encrypted.startsWith("v1.")).toBe(true);
    expect(encrypted).not.toContain("refresh-token-value");
    expect(decryptOAuthToken(encrypted, TEST_SECRET)).toBe("1//refresh-token-value");
    expect(() => decryptOAuthToken(encrypted, "wrong-key-material-32-chars-minimum-xxx")).toThrow();

    const scrubbed = redactSensitiveData({
      msg: "OAuth failed GOCSPX-secretValue123456 ya29.accessTokenValue1234567890",
      encryptedRefreshToken: encrypted,
    }) as { msg: string; encryptedRefreshToken: string };
    expect(scrubbed.msg).toContain("[REDACTED_SECRET]");
    expect(scrubbed.msg).toContain("[REDACTED_TOKEN]");
    expect(scrubbed.encryptedRefreshToken).toBe("[REDACTED]");
  });

  it("completes PKCE OAuth flow, auto-verifies domain ownership, syncs GSC metrics/inspections, and triggers all 5 GSC rules", async () => {
    const { scope, site } = await seedSiteFixture();
    const fakeGsc = createFakeGscTransport();

    const oauthService = new GscOAuthService(conn.db, {
      clientId: "test-client.apps.googleusercontent.com",
      clientSecret: "GOCSPX-test-secret-012345",
      redirectUri: "http://localhost:3000/api/integrations/gsc/callback",
      stateSecret: TEST_SECRET,
      tokenEncryptionKey: TEST_SECRET,
      transport: fakeGsc.transport,
    });

    // Viewer cannot start OAuth
    const viewerScope: TenantScope = { ...scope, role: "viewer" };
    await expect(
      oauthService.createAuthorizationUrl(viewerScope, site.id),
    ).rejects.toBeInstanceOf(TenantError);

    // Owner initiates PKCE OAuth
    const { authUrl, nonce } = await oauthService.createAuthorizationUrl(scope, site.id);
    const parsedUrl = new URL(authUrl);
    expect(parsedUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsedUrl.searchParams.get("scope")).toContain("webmasters.readonly");
    const stateToken = parsedUrl.searchParams.get("state")!;

    // Rejects wrong CSRF nonce
    await expect(
      oauthService.completeCallback({
        code: "auth-code",
        stateToken,
        expectedNonce: "wrong-nonce",
      }),
    ).rejects.toBeInstanceOf(GscError);

    // Completes valid callback & matches sc-domain:shop.example.ir
    const completed = await oauthService.completeCallback({
      code: "auth-code",
      stateToken,
      expectedNonce: nonce,
    });
    expect(completed.connection.status).toBe("connected");
    expect(completed.connection.gscPropertyUrl).toBe("sc-domain:shop.example.ir");
    expect(completed.ownershipVerifiedByGsc).toBe(true);

    // Verify encrypted storage in DB (never raw tokens)
    const [dbConn] = await conn.db
      .select()
      .from(gscConnections)
      .where(eq(gscConnections.siteId, site.id));
    expect(dbConn?.encryptedRefreshToken).not.toContain("1//fake-refresh-token");

    // Seed a completed HTTP crawl showing /shoes was indexable
    const [crawlAudit] = await conn.db
      .insert(audits)
      .values({
        workspaceId: scope.workspaceId,
        siteId: site.id,
        auditScope: "crawl",
        status: "completed",
        pagesCrawled: 1,
      })
      .returning();

    await conn.db.insert(crawledPages).values({
      workspaceId: scope.workspaceId,
      siteId: site.id,
      auditId: crawlAudit!.id,
      url: "https://shop.example.ir/shoes",
      normalizedUrl: "https://shop.example.ir/shoes",
      requestedUrl: "https://shop.example.ir/shoes",
      statusCode: 200,
      indexability: "indexable",
      title: "کفش ورزشی",
      metaDescription: "خرید کفش",
      headings: { h1: ["کفش"], h2: [], h3Count: 0 },
      wordCount: 400,
    });

    // Force expired access_token to verify transparent refresh_token flow
    await conn.db
      .update(gscConnections)
      .set({ accessTokenExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(gscConnections.id, dbConn!.id));

    const syncService = new GscSyncService(conn.db, oauthService, fakeGsc.transport);
    const syncRes = await syncService.syncSite(scope, site.id, { inspectLimit: 5 });

    expect(fakeGsc.refreshCalls).toBe(1);
    expect(syncRes.metricsCount).toBe(5);
    expect(syncRes.inspectionsCount).toBeGreaterThanOrEqual(2);
    expect(syncRes.overview.totals.clicks).toBe(23);
    expect(syncRes.overview.totals.impressions).toBe(1620);

    const gscFindings = await conn.db
      .select()
      .from(findings)
      .where(eq(findings.auditId, syncRes.auditId));
    const ruleIds = gscFindings.map((f) => f.ruleId);
    expect(ruleIds).toContain("GSC_HIGH_IMPRESSION_LOW_CTR");
    expect(ruleIds).toContain("GSC_STRIKING_DISTANCE_OPPORTUNITY");
    expect(ruleIds).toContain("GSC_INDEXABILITY_MISMATCH");
    expect(ruleIds).toContain("GSC_CANONICAL_DIVERGENCE");
    expect(ruleIds).toContain("GSC_KEYWORD_CANNIBALIZATION");
  });

  it("supports customer onboarding invite links without workspace login and feeds GSC+Code+Crawl into SEO Strategist AI", async () => {
    const { scope, site } = await seedSiteFixture();
    const fakeGsc = createFakeGscTransport({
      properties: [
        { siteUrl: "https://shop.example.ir/", permissionLevel: "siteFullUser" },
        { siteUrl: "https://blog.shop.example.ir/", permissionLevel: "siteFullUser" },
      ],
    });

    const oauthService = new GscOAuthService(conn.db, {
      clientId: "client-id",
      clientSecret: "GOCSPX-secret",
      redirectUri: "http://localhost:3000/api/integrations/gsc/callback",
      stateSecret: TEST_SECRET,
      tokenEncryptionKey: TEST_SECRET,
      transport: fakeGsc.transport,
    });
    const onboarding = new SiteOnboardingService(conn.db, oauthService, {
      tokenSecret: TEST_SECRET,
    });

    const invite = await onboarding.createInvite(scope, site.id, {
      recipientLabel: "تیم فنی مشتری",
      expiresInHours: 48,
    });
    expect(invite.rawToken.startsWith("scinv_")).toBe(true);

    // Invite token is stored only hashed
    const [dbInvite] = await conn.db
      .select()
      .from(siteOnboardingInvites)
      .where(eq(siteOnboardingInvites.id, invite.inviteId));
    expect(dbInvite?.tokenHash).not.toBe(invite.rawToken);

    const publicView = await onboarding.getPublicInviteView(invite.rawToken);
    expect(publicView.domain).toBe("shop.example.ir");
    expect(publicView.gscConnected).toBe(false);

    // Owner clicks OAuth from the public onboarding link
    const { authUrl, nonce } = await onboarding.startInviteGscOAuth(invite.rawToken);
    const stateToken = new URL(authUrl).searchParams.get("state")!;
    const callbackRes = await oauthService.completeCallback({
      code: "invite-auth-code",
      stateToken,
      expectedNonce: nonce,
    });
    expect(callbackRes.connection.gscPropertyUrl).toBe("https://shop.example.ir/");

    const updatedInviteView = await onboarding.getPublicInviteView(invite.rawToken);
    expect(updatedInviteView.gscConnected).toBe(true);
    expect(updatedInviteView.usedAt).not.toBeNull();

    // Also test property selection & matching rank
    const matchRes = matchGscPropertyForDomain(
      [
        { siteUrl: "https://shop.example.ir/", permissionLevel: "siteFullUser" },
        { siteUrl: "sc-domain:shop.example.ir", permissionLevel: "siteOwner" },
      ],
      "shop.example.ir",
      "https://shop.example.ir",
    );
    expect(matchRes.matched?.siteUrl).toBe("sc-domain:shop.example.ir");

    // Seed a ZIP audit finding (shared_template) + sync GSC metrics
    const [zipAudit] = await conn.db
      .insert(audits)
      .values({
        workspaceId: scope.workspaceId,
        siteId: site.id,
        auditScope: "zip",
        status: "completed",
        pagesCrawled: 3,
      })
      .returning();

    await conn.db.insert(findings).values({
      workspaceId: scope.workspaceId,
      siteId: site.id,
      auditId: zipAudit!.id,
      fingerprint: "fp-nextjs-canonical",
      ruleId: "NEXTJS_LAYOUT_HARDCODED_CANONICAL",
      ruleVersion: "1.0.0",
      title: "کنونیکال هاردکد در app/layout.tsx",
      description: "کنونیکال ثابت در لایه مشترک قرار گرفته است.",
      diagnosticLogic: "static canonical in RootLayout",
      impactScope: "shared_template",
      affectedUrls: ["https://shop.example.ir/shoes"],
      affectedFiles: [{ filePath: "app/layout.tsx", isSharedTemplate: true }],
      evidence: [
        { kind: "ast", location: "app/layout.tsx", summary: "hardcoded canonical" },
      ],
      findingType: "definite",
      confidence: "high",
      severity: "critical",
      seoImpact: "تمام صفحات روی یک URL کنونیکال می‌شوند.",
      remediation: "استفاده از generateMetadata داینامیک در هر مسیر",
      limitations: null,
      status: "open",
      detectedState: "new",
    });

    const syncService = new GscSyncService(conn.db, oauthService, fakeGsc.transport);
    const syncRes = await syncService.syncSite(scope, site.id);

    let capturedInput = "";
    const aiTransport: GeminiInteractionsTransport = {
      async createInteraction(params) {
        capturedInput = params.input;
        return {
          id: "int-strat-1",
          model: "gemini-4-hydrogen",
          output_text: JSON.stringify({
            diagnosisSummaryFa:
              "کنونیکال ثابت در app/layout.tsx علت اصلی خطای ایندکس گوگل روی صفحه /shoes است.",
            strategicMoves: [
              {
                moveTitleFa: "اصلاح کنونیکال مشترک در app/layout.tsx و آزادسازی صفحه /shoes",
                leverageCategory: "indexation_blocker",
                relatedRuleId: "NEXTJS_LAYOUT_HARDCODED_CANONICAL",
                targetUrlOrFile: "app/layout.tsx",
                targetQuery: "خرید کفش ورزشی",
                rootCauseFa:
                  "کنونیکال اشتباه باعث شده صفحه با وجود ۱۴۰۰ نمایش، توسط گوگل ایندکس نشود.",
                exactExecutionPlanFa:
                  "کنونیکال ثابت را از app/layout.tsx حذف و در generateMetadata هر صفحه تنظیم کنید.",
                expectedImpactFa: "حل اختلاف کنونیکال و رشد کلیک عبارت خرید کفش ورزشی",
              },
              {
                moveTitleFa: "حمله به صفحه خیالی (باید توسط گارد حذف شود)",
                leverageCategory: "quick_win_ctr",
                relatedRuleId: "FAKE_RULE",
                targetUrlOrFile: "https://shop.example.ir/nonexistent",
                targetQuery: "کفش خیالی",
                rootCauseFa: "باید به دلیل وجود نداشتن آدرس حذف شود.",
                exactExecutionPlanFa: "حذف خودکار توسط گارد",
                expectedImpactFa: "عدم اعمال تغییر اشتباه روی آدرس ناموجود",
              },
            ],
            stopDoingOrWatchoutsFa: ["از تگ canonical تکراری در Layout خودداری کنید."],
            evidenceBoundaryNoticeFa:
              "تحلیل بر پایه داده‌های واقعی کد Next.js، خزش و Search Console انجام شده است.",
          }),
          usage: { total_input_tokens: 450, total_output_tokens: 210 },
        };
      },
    };

    const aiService = new GuardedAiService(conn.db, {
      provider: new GeminiAIProvider({
        defaultModel: "gemini-4-hydrogen",
        transport: aiTransport,
      }),
      guardEnabled: true,
    });

    const strategistRes = await aiService.runTask(
      scope,
      syncRes.auditId,
      "seo_strategist",
    );

    expect(capturedInput).toContain("NEXTJS_LAYOUT_HARDCODED_CANONICAL");
    expect(capturedInput).toContain("خرید کفش ورزشی");
    expect(capturedInput).toContain("gscSignals");

    const output = strategistRes.analysis.output as {
      strategicMoves: Array<{ targetUrlOrFile: string; targetQuery: string | null }>;
    };
    expect(output.strategicMoves).toHaveLength(1);
    expect(output.strategicMoves[0]!.targetUrlOrFile).toBe("app/layout.tsx");
    expect(output.strategicMoves[0]!.targetQuery).toBe("خرید کفش ورزشی");
    expect(
      strategistRes.analysis.guardWarnings.some((w) =>
        w.includes("nonexistent"),
      ),
    ).toBe(true);

    const logs = await conn.db
      .select()
      .from(securityAuditLogs)
      .where(eq(securityAuditLogs.workspaceId, scope.workspaceId));
    const events = logs.map((l) => l.eventType);
    expect(events).toContain("onboarding.invite_created");
    expect(events).toContain("onboarding.completed");
    expect(events).toContain("gsc.connected");
    expect(events).toContain("gsc.synced");
  });
});
