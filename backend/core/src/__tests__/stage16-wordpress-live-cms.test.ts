import http from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AuthService,
  createDatabaseConnection,
  isBlockedIpAddress,
  MVP_CAPABILITY_FLAGS,
  notifications,
  redactSensitiveData,
  runMigrations,
  securityAuditLogs,
  TenantRepository,
  WordPressCmsService,
  wpCmsConnections,
  type DatabaseConnection,
} from "@seo-engine/core";

const TEST_SECRET = "test-only-32-plus-char-secret-key-0123456789abcdef";

describe("Stage 16: Live WordPress REST API & Controlled CMS Integration", () => {
  let server: http.Server;
  let wpOrigin: string;
  let postMetaDesc = "";
  let postSeoTitle = "راهنمای بسیار طولانی خرید کفش چرم دست‌دوز تبریز و نحوه نگهداری آن در تمام فصول سال ۱۴۰۵";
  let lastPostedAuthHeader = "";

  let conn: DatabaseConnection;
  let authService: AuthService;
  let tenantRepo: TenantRepository;
  let wpCmsService: WordPressCmsService;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const auth = req.headers.authorization ?? "";
      lastPostedAuthHeader = auth;
      const expectedAuth = `Basic ${Buffer.from("admin-wp:wp-app-pass-123456").toString("base64")}`;

      if (auth !== expectedAuth) {
        res.statusCode = 401;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ code: "rest_forbidden", message: "Unauthorized" }));
        return;
      }

      const urlObj = new URL(req.url ?? "/", "http://127.0.0.1");
      res.setHeader("Content-Type", "application/json; charset=utf-8");

      if (req.method === "GET" && urlObj.pathname === "/wp-json/") {
        res.end(
          JSON.stringify({
            name: "فروشگاه وردپرسی تست",
            namespaces: ["wp/v2", "yoast/v1", "wc/v3"],
          }),
        );
        return;
      }

      if (req.method === "GET" && urlObj.pathname === "/wp-json/wp/v2/users/me") {
        res.end(JSON.stringify({ id: 1, slug: "admin-wp", name: "مدیر وردپرس" }));
        return;
      }

      if (req.method === "GET" && urlObj.pathname === "/wp-json/wp/v2/posts") {
        res.end(
          JSON.stringify([
            {
              id: 101,
              link: `${wpOrigin}/guide-leather-shoes/`,
              title: { rendered: postSeoTitle },
              excerpt: { raw: "" },
              meta: {
                _yoast_wpseo_title: postSeoTitle,
                _yoast_wpseo_metadesc: postMetaDesc,
              },
            },
          ]),
        );
        return;
      }

      if (req.method === "GET" && urlObj.pathname === "/wp-json/wp/v2/pages") {
        res.end(JSON.stringify([]));
        return;
      }

      if (req.method === "GET" && urlObj.pathname === "/wp-json/wp/v2/product") {
        res.end(
          JSON.stringify([
            {
              id: 202,
              link: `${wpOrigin}/product/leather-boot/`,
              title: { rendered: "نیم‌بوت چرمی مردانه" },
              excerpt: { raw: "نیم‌بوت چرم طبیعی با کفی طبی مناسب پاییز و زمستان." },
              meta: {
                _yoast_wpseo_title: "نیم‌بوت چرمی",
                _yoast_wpseo_metadesc: "",
              },
            },
          ]),
        );
        return;
      }

      if (req.method === "GET" && urlObj.pathname === "/wp-json/wp/v2/posts/101") {
        res.end(
          JSON.stringify({
            id: 101,
            link: `${wpOrigin}/guide-leather-shoes/`,
            title: { rendered: postSeoTitle },
            excerpt: { raw: "" },
            meta: {
              _yoast_wpseo_title: postSeoTitle,
              _yoast_wpseo_metadesc: postMetaDesc,
            },
          }),
        );
        return;
      }

      if (req.method === "POST" && urlObj.pathname === "/wp-json/wp/v2/posts/101") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            meta?: { _yoast_wpseo_metadesc?: string; _yoast_wpseo_title?: string };
          };
          if (typeof parsed.meta?._yoast_wpseo_metadesc === "string") {
            postMetaDesc = parsed.meta._yoast_wpseo_metadesc;
          }
          if (typeof parsed.meta?._yoast_wpseo_title === "string") {
            postSeoTitle = parsed.meta._yoast_wpseo_title;
          }
          res.end(JSON.stringify({ id: 101, meta: parsed.meta }));
        });
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ code: "rest_no_route" }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    wpOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(async () => {
    postMetaDesc = "";
    postSeoTitle =
      "راهنمای بسیار طولانی خرید کفش چرم دست‌دوز تبریز و نحوه نگهداری آن در تمام فصول سال ۱۴۰۵";
    conn = await createDatabaseConnection({ nodeEnv: "test" });
    await runMigrations(conn);
    authService = new AuthService(conn.db, {
      sessionSecret: TEST_SECRET,
      nodeEnv: "test",
    });
    tenantRepo = new TenantRepository(conn.db);
    wpCmsService = new WordPressCmsService(conn.db, {
      tokenEncryptionKey: TEST_SECRET,
    });
  });

  afterEach(async () => {
    await conn.close();
  });

  it("encrypts/redacts credentials, enforces SSRF & tenant guards, syncs WP/Woo items, checks 409 conflicts, and applies only human-approved edits", async () => {
    expect(MVP_CAPABILITY_FLAGS.cmsIntegration).toBe(true);

    const redacted = redactSensitiveData({
      appPassword: "wp-app-pass-123456",
      authHeader: "Basic YWRtaW46c2VjcmV0",
    }) as Record<string, string>;
    expect(redacted.appPassword).toBe("[REDACTED]");
    expect(redacted.authHeader).toBe("Basic [REDACTED]");

    const ownerA = await authService.register({
      email: "cms-a@example.ir",
      password: "Password1234!",
      fullName: "مدیر اول",
      workspaceName: "تیم CMS اول",
    });
    const ownerB = await authService.register({
      email: "cms-b@example.ir",
      password: "Password1234!",
      fullName: "مدیر دوم",
      workspaceName: "تیم CMS دوم",
    });
    const siteA = await tenantRepo.createSite(ownerA.context.scope, {
      baseUrl: "https://wp-live-demo.ir",
    });

    // SSRF guard must block private IP when custom local override is absent
    await expect(
      wpCmsService.connect(ownerA.context.scope, siteA.id, {
        wpSiteUrl: "http://127.0.0.1/wp",
        username: "admin-wp",
        appPassword: "wp-app-pass-123456",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    const localFetchOpts = {
      validateInitialUrl: (raw: string) => new URL(raw),
      isBlockedIp: (ip: string) =>
        ip === "127.0.0.1" ? false : isBlockedIpAddress(ip),
    };

    const connection = await wpCmsService.connect(ownerA.context.scope, siteA.id, {
      wpSiteUrl: wpOrigin,
      username: "admin-wp",
      appPassword: "wp-app-pass-123456",
      fetchOptions: localFetchOpts,
    });
    expect(connection.status).toBe("connected");
    expect(connection.seoPlugin).toBe("yoast");
    expect(connection.woocommerceActive).toBe(true);

    // Ensure raw Application Password is NEVER stored plaintext in DB
    const [dbConnRow] = await conn.db
      .select()
      .from(wpCmsConnections)
      .where(eq(wpCmsConnections.siteId, siteA.id));
    expect(dbConnRow?.encryptedAppPassword).not.toContain("wp-app-pass");

    // Cross-tenant & viewer checks
    await expect(
      wpCmsService.getSiteOverview(ownerB.context.scope, siteA.id),
    ).rejects.toMatchObject({ statusCode: 404 });
    const viewerScope = { ...ownerA.context.scope, role: "viewer" as const };
    await expect(
      wpCmsService.syncAndPropose(viewerScope, siteA.id, {
        fetchOptions: localFetchOpts,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    // Live REST scan creates pending_review proposals for Yoast meta desc & long title & Woo product
    const syncRes = await wpCmsService.syncAndPropose(
      ownerA.context.scope,
      siteA.id,
      { fetchOptions: localFetchOpts },
    );
    expect(syncRes.scannedCount).toBe(2);
    expect(syncRes.newProposalsCount).toBeGreaterThanOrEqual(2);
    expect(lastPostedAuthHeader).toContain("Basic ");

    const descProposal = syncRes.overview.proposals.find(
      (p) => p.wpObjectId === 101 && p.fieldKey === "seo_description",
    )!;
    expect(descProposal).toBeDefined();
    expect(descProposal.status).toBe("pending_review");

    // Must refuse applying prior to human approval
    await expect(
      wpCmsService.applyApprovedProposal(
        ownerA.context.scope,
        siteA.id,
        descProposal.id,
        { fetchOptions: localFetchOpts },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    const approved = await wpCmsService.reviewProposal(
      ownerA.context.scope,
      siteA.id,
      descProposal.id,
      { action: "approve" },
    );
    expect(approved.status).toBe("approved");

    // Upstream conflict check: simulate another editor changing metadesc in WP
    postMetaDesc = "تغییر دستی همزمان در پیشخوان";
    await expect(
      wpCmsService.applyApprovedProposal(
        ownerA.context.scope,
        siteA.id,
        descProposal.id,
        { fetchOptions: localFetchOpts },
      ),
    ).rejects.toMatchObject({ code: "WP_CMS_CONFLICT", statusCode: 409 });

    // Restore original empty state and apply safely
    postMetaDesc = "";
    const applied = await wpCmsService.applyApprovedProposal(
      ownerA.context.scope,
      siteA.id,
      descProposal.id,
      { fetchOptions: localFetchOpts },
    );
    expect(applied.status).toBe("applied");
    expect(postMetaDesc).toBe(descProposal.proposedValue);

    const logs = await conn.db
      .select()
      .from(securityAuditLogs)
      .where(eq(securityAuditLogs.workspaceId, ownerA.context.workspace.id));
    expect(logs.some((l) => l.eventType === "wp_cms.change_applied")).toBe(true);

    const notifs = await conn.db
      .select()
      .from(notifications)
      .where(eq(notifications.workspaceId, ownerA.context.workspace.id));
    expect(notifs.some((n) => n.title.includes("وردپرس"))).toBe(true);
  });
});
