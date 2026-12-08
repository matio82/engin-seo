import http from "node:http";
import { fileURLToPath } from "node:url";
import { loadWorkspaceEnvOnce, redactSensitiveData } from "@seo-engine/core";
import { getAllowedOrigins } from "./lib/http.js";
import { NextRequest } from "./lib/next-compat.js";

import * as auditByIdRoute from "./routes/audits/[auditId]/route.js";
import * as auditAiRoute from "./routes/audits/[auditId]/ai/route.js";
import * as auditReanalyzeRoute from "./routes/audits/[auditId]/reanalyze/route.js";
import * as authLoginRoute from "./routes/auth/login/route.js";
import * as authLogoutRoute from "./routes/auth/logout/route.js";
import * as authRegisterRoute from "./routes/auth/register/route.js";
import * as connectTokenRoute from "./routes/connect/[token]/route.js";
import * as dashboardRoute from "./routes/dashboard/route.js";
import * as demoAnalyzeRoute from "./routes/demo/analyze/route.js";
import * as findingStatusRoute from "./routes/findings/[findingId]/status/route.js";
import * as healthRoute from "./routes/health/route.js";
import * as githubCallbackRoute from "./routes/integrations/github/callback/route.js";
import * as gscCallbackRoute from "./routes/integrations/gsc/callback/route.js";
import * as meRoute from "./routes/me/route.js";
import * as notificationsRoute from "./routes/notifications/route.js";
import * as notificationReadAllRoute from "./routes/notifications/read-all/route.js";
import * as notificationReadRoute from "./routes/notifications/[notificationId]/read/route.js";
import * as sitesRoute from "./routes/sites/route.js";
import * as siteByIdRoute from "./routes/sites/[siteId]/route.js";
import * as siteAuditsRoute from "./routes/sites/[siteId]/audits/route.js";
import * as siteCodeFixesRoute from "./routes/sites/[siteId]/code-fixes/route.js";
import * as siteCodeFixByIdRoute from "./routes/sites/[siteId]/code-fixes/[fixId]/route.js";
import * as siteCodeFixesDraftPrRoute from "./routes/sites/[siteId]/code-fixes/draft-pr/route.js";
import * as siteCodeSnapshotsRoute from "./routes/sites/[siteId]/code-snapshots/route.js";
import * as siteCompetitorsRoute from "./routes/sites/[siteId]/competitors/route.js";
import * as siteCompetitorByIdRoute from "./routes/sites/[siteId]/competitors/[benchmarkId]/route.js";
import * as siteGithubRoute from "./routes/sites/[siteId]/github/route.js";
import * as siteGithubAnalyzeRoute from "./routes/sites/[siteId]/github/analyze/route.js";
import * as siteGscRoute from "./routes/sites/[siteId]/gsc/route.js";
import * as siteGscSyncRoute from "./routes/sites/[siteId]/gsc/sync/route.js";
import * as siteInvitesRoute from "./routes/sites/[siteId]/invites/route.js";
import * as siteOverviewRoute from "./routes/sites/[siteId]/overview/route.js";
import * as sitePageSpeedRoute from "./routes/sites/[siteId]/pagespeed/route.js";
import * as siteReportRoute from "./routes/sites/[siteId]/report/route.js";
import * as siteScheduleRoute from "./routes/sites/[siteId]/schedule/route.js";
import * as siteVerifyRoute from "./routes/sites/[siteId]/verify/route.js";
import * as siteWpCmsRoute from "./routes/sites/[siteId]/wp-cms/route.js";
import * as siteWpCmsProposalRoute from "./routes/sites/[siteId]/wp-cms/proposals/[proposalId]/route.js";
import * as siteWpCmsSyncRoute from "./routes/sites/[siteId]/wp-cms/sync/route.js";
import * as workspacesCurrentRoute from "./routes/workspaces/current/route.js";
import * as workspacesSwitchRoute from "./routes/workspaces/switch/route.js";

loadWorkspaceEnvOnce();

type RouteHandlerFn = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response>;

type RouteModule = Partial<
  Record<"GET" | "POST" | "PATCH" | "PUT" | "DELETE", RouteHandlerFn>
>;

interface CompiledRoute {
  pattern: string;
  paramNames: string[];
  regex: RegExp;
  mod: RouteModule;
}

function compileRoute(pattern: string, rawMod: unknown): CompiledRoute {
  const mod = rawMod as RouteModule;
  const paramNames: string[] = [];
  const regexSource = pattern
    .split("/")
    .map((segment) => {
      if (segment.startsWith(":")) {
        paramNames.push(segment.slice(1));
        return "([^/]+)";
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");

  return {
    pattern,
    paramNames,
    regex: new RegExp(`^${regexSource}/?$`),
    mod,
  };
}

const ROUTES: CompiledRoute[] = [
  compileRoute("/api/health", healthRoute),
  compileRoute("/api/demo/analyze", demoAnalyzeRoute),
  compileRoute("/api/me", meRoute),
  compileRoute("/api/dashboard", dashboardRoute),
  compileRoute("/api/auth/login", authLoginRoute),
  compileRoute("/api/auth/logout", authLogoutRoute),
  compileRoute("/api/auth/register", authRegisterRoute),
  compileRoute("/api/workspaces/current", workspacesCurrentRoute),
  compileRoute("/api/workspaces/switch", workspacesSwitchRoute),
  compileRoute("/api/notifications", notificationsRoute),
  compileRoute("/api/notifications/read-all", notificationReadAllRoute),
  compileRoute("/api/notifications/:notificationId/read", notificationReadRoute),
  compileRoute("/api/connect/:token", connectTokenRoute),
  compileRoute("/api/integrations/github/callback", githubCallbackRoute),
  compileRoute("/api/integrations/gsc/callback", gscCallbackRoute),
  compileRoute("/api/findings/:findingId/status", findingStatusRoute),
  compileRoute("/api/audits/:auditId", auditByIdRoute),
  compileRoute("/api/audits/:auditId/ai", auditAiRoute),
  compileRoute("/api/audits/:auditId/reanalyze", auditReanalyzeRoute),
  compileRoute("/api/sites", sitesRoute),
  compileRoute("/api/sites/:siteId", siteByIdRoute),
  compileRoute("/api/sites/:siteId/overview", siteOverviewRoute),
  compileRoute("/api/sites/:siteId/verify", siteVerifyRoute),
  compileRoute("/api/sites/:siteId/audits", siteAuditsRoute),
  compileRoute("/api/sites/:siteId/schedule", siteScheduleRoute),
  compileRoute("/api/sites/:siteId/report", siteReportRoute),
  compileRoute("/api/sites/:siteId/pagespeed", sitePageSpeedRoute),
  compileRoute("/api/sites/:siteId/invites", siteInvitesRoute),
  compileRoute("/api/sites/:siteId/gsc", siteGscRoute),
  compileRoute("/api/sites/:siteId/gsc/sync", siteGscSyncRoute),
  compileRoute("/api/sites/:siteId/github", siteGithubRoute),
  compileRoute("/api/sites/:siteId/github/analyze", siteGithubAnalyzeRoute),
  compileRoute("/api/sites/:siteId/code-snapshots", siteCodeSnapshotsRoute),
  compileRoute("/api/sites/:siteId/code-fixes", siteCodeFixesRoute),
  compileRoute("/api/sites/:siteId/code-fixes/draft-pr", siteCodeFixesDraftPrRoute),
  compileRoute("/api/sites/:siteId/code-fixes/:fixId", siteCodeFixByIdRoute),
  compileRoute("/api/sites/:siteId/competitors", siteCompetitorsRoute),
  compileRoute("/api/sites/:siteId/competitors/:benchmarkId", siteCompetitorByIdRoute),
  compileRoute("/api/sites/:siteId/wp-cms", siteWpCmsRoute),
  compileRoute("/api/sites/:siteId/wp-cms/sync", siteWpCmsSyncRoute),
  compileRoute("/api/sites/:siteId/wp-cms/proposals/:proposalId", siteWpCmsProposalRoute),
];

function matchRoute(pathname: string): {
  route: CompiledRoute;
  params: Record<string, string>;
} | null {
  for (const route of ROUTES) {
    const match = route.regex.exec(pathname);
    if (!match) continue;
    const params: Record<string, string> = {};
    route.paramNames.forEach((name, idx) => {
      const raw = match[idx + 1] ?? "";
      try {
        params[name] = decodeURIComponent(raw);
      } catch {
        params[name] = raw;
      }
    });
    return { route, params };
  }
  return null;
}

function applyCorsHeaders(
  response: Response,
  request: NextRequest,
): void {
  const origin = request.headers.get("origin");
  if (!origin) return;
  try {
    const normalized = new URL(origin).origin;
    if (getAllowedOrigins(request).has(normalized)) {
      response.headers.set("Access-Control-Allow-Origin", normalized);
      response.headers.set("Access-Control-Allow-Credentials", "true");
      response.headers.set(
        "Access-Control-Allow-Methods",
        "GET, POST, PATCH, PUT, DELETE, OPTIONS",
      );
      response.headers.set(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, X-Requested-With",
      );
      response.headers.append("Vary", "Origin");
    }
  } catch {
    // ignore invalid Origin header
  }
}

export async function dispatchApiRequest(request: NextRequest): Promise<Response> {
  if (request.method.toUpperCase() === "OPTIONS") {
    const preflight = new Response(null, { status: 204 });
    applyCorsHeaders(preflight, request);
    return preflight;
  }

  const matched = matchRoute(request.nextUrl.pathname);
  if (!matched) {
    const notFound = new Response(
      JSON.stringify({ error: "مسیر API یافت نشد.", code: "NOT_FOUND" }),
      {
        status: 404,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
    applyCorsHeaders(notFound, request);
    return notFound;
  }

  const method = request.method.toUpperCase() as keyof RouteModule;
  const handler = matched.route.mod[method];
  if (!handler) {
    const methodNotAllowed = new Response(
      JSON.stringify({
        error: `متد ${method} برای این مسیر پشتیبانی نمی‌شود.`,
        code: "METHOD_NOT_ALLOWED",
      }),
      {
        status: 405,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
    applyCorsHeaders(methodNotAllowed, request);
    return methodNotAllowed;
  }

  const response = await handler(request, {
    params: Promise.resolve(matched.params),
  });
  applyCorsHeaders(response, request);
  return response;
}

async function readIncomingBody(req: http.IncomingMessage): Promise<Buffer | undefined> {
  const method = (req.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") {
    return undefined;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

export async function handleNodeHttpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const host = req.headers.host ?? "localhost:4000";
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof protoHeader === "string"
      ? protoHeader.split(",")[0]?.trim() || "http"
      : "http";
  const url = new URL(req.url ?? "/", `${proto}://${host}`);

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else if (typeof value === "string") {
      headers.set(key, value);
    }
  }

  const body = await readIncomingBody(req);
  const nextReq = new NextRequest(url, {
    method: req.method ?? "GET",
    headers,
    ...(body ? { body: new Uint8Array(body) } : {}),
  });

  const webRes = await dispatchApiRequest(nextReq);
  res.statusCode = webRes.status;

  const setCookies =
    typeof webRes.headers.getSetCookie === "function"
      ? webRes.headers.getSetCookie()
      : [];
  webRes.headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    res.setHeader(key, value);
  });
  if (setCookies.length > 0) {
    res.setHeader("set-cookie", setCookies);
  }

  const outBuf = Buffer.from(await webRes.arrayBuffer());
  res.end(outBuf);
}

export function startApiServer(port = Number(process.env.PORT ?? 4000)): http.Server {
  const server = http.createServer((req, res) => {
    void handleNodeHttpRequest(req, res).catch((err) => {
      console.error("[api] Unhandled request error:", redactSensitiveData(err));
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: "خطای داخلی سرور رخ داد.", code: "INTERNAL_ERROR" }));
      } else {
        res.end();
      }
    });
  });

  server.listen(port, () => {
    console.log(`[api] Standalone SEO Engine API listening on http://localhost:${port}`);
  });
  return server;
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const srv = startApiServer();
  const shutdown = () => {
    srv.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
