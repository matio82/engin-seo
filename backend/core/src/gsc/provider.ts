import type { GscPermissionLevel, GscUrlVerdict } from "../db/schema.js";
import type {
  IndexStatusRecord,
  SearchConsoleProvider,
  SearchPerformanceRow,
} from "../domain/providers.js";
import { redactSensitiveData } from "../security/redaction.js";

export const GSC_READONLY_SCOPE =
  "https://www.googleapis.com/auth/webmasters.readonly";

export interface GscPropertySummary {
  siteUrl: string;
  permissionLevel: GscPermissionLevel;
}

export interface GscOAuthTokenResult {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
}

export interface GscSearchAnalyticsApiRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

export interface GscUrlInspectionApiResponse {
  inspectionResult?: {
    indexStatusResult?: {
      verdict?: string;
      coverageState?: string;
      indexingState?: string;
      robotsTxtState?: string;
      googleCanonical?: string;
      userCanonical?: string;
      lastCrawlTime?: string;
    };
  };
}

export interface GscApiTransport {
  exchangeCode(params: {
    clientId: string;
    clientSecret: string;
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<GscOAuthTokenResult>;
  refreshAccessToken(params: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }): Promise<GscOAuthTokenResult>;
  fetchUserEmail(accessToken: string): Promise<string>;
  listSites(accessToken: string): Promise<GscPropertySummary[]>;
  querySearchAnalytics(
    accessToken: string,
    propertyUrl: string,
    body: {
      startDate: string;
      endDate: string;
      dimensions: Array<"page" | "query">;
      rowLimit: number;
    },
  ): Promise<GscSearchAnalyticsApiRow[]>;
  inspectUrl(
    accessToken: string,
    propertyUrl: string,
    inspectionUrl: string,
  ): Promise<GscUrlInspectionApiResponse>;
}

const VALID_PERMISSION_LEVELS = new Set<GscPermissionLevel>([
  "siteOwner",
  "siteFullUser",
  "siteRestrictedUser",
  "siteUnverifiedUser",
  "unknown",
]);

function normalizePermissionLevel(raw: string | undefined): GscPermissionLevel {
  if (raw && VALID_PERMISSION_LEVELS.has(raw as GscPermissionLevel)) {
    return raw as GscPermissionLevel;
  }
  return "unknown";
}

function normalizeVerdict(raw: string | undefined): GscUrlVerdict {
  if (
    raw === "PASS" ||
    raw === "PARTIAL" ||
    raw === "FAIL" ||
    raw === "NEUTRAL"
  ) {
    return raw;
  }
  return "UNKNOWN";
}

async function parseGoogleJsonResponse<T>(
  response: Response,
  label: string,
): Promise<T> {
  const text = await response.text();
  if (!response.ok) {
    const safeText = String(redactSensitiveData(text)).slice(0, 300);
    throw new Error(`${label} failed (${response.status}): ${safeText}`);
  }
  return JSON.parse(text) as T;
}

export function createDefaultGscTransport(): GscApiTransport {
  return {
    async exchangeCode(params) {
      const form = new URLSearchParams({
        client_id: params.clientId,
        client_secret: params.clientSecret,
        code: params.code,
        code_verifier: params.codeVerifier,
        redirect_uri: params.redirectUri,
        grant_type: "authorization_code",
      });
      const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });
      return parseGoogleJsonResponse<GscOAuthTokenResult>(res, "OAuth token exchange");
    },

    async refreshAccessToken(params) {
      const form = new URLSearchParams({
        client_id: params.clientId,
        client_secret: params.clientSecret,
        refresh_token: params.refreshToken,
        grant_type: "refresh_token",
      });
      const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });
      return parseGoogleJsonResponse<GscOAuthTokenResult>(res, "OAuth token refresh");
    },

    async fetchUserEmail(accessToken) {
      const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await parseGoogleJsonResponse<{ email?: string }>(
        res,
        "Google userinfo",
      );
      if (!data.email) {
        throw new Error("Google userinfo response did not include an email address.");
      }
      return data.email;
    },

    async listSites(accessToken) {
      const res = await fetch(
        "https://searchconsole.googleapis.com/webmasters/v3/sites",
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      const data = await parseGoogleJsonResponse<{
        siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }>;
      }>(res, "Search Console listSites");

      return (data.siteEntry ?? [])
        .filter((entry): entry is { siteUrl: string; permissionLevel?: string } =>
          Boolean(entry.siteUrl),
        )
        .map((entry) => ({
          siteUrl: entry.siteUrl,
          permissionLevel: normalizePermissionLevel(entry.permissionLevel),
        }));
    },

    async querySearchAnalytics(accessToken, propertyUrl, body) {
      const encodedSite = encodeURIComponent(propertyUrl);
      const res = await fetch(
        `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodedSite}/searchAnalytics/query`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        },
      );
      const data = await parseGoogleJsonResponse<{
        rows?: GscSearchAnalyticsApiRow[];
      }>(res, "Search Analytics query");
      return data.rows ?? [];
    },

    async inspectUrl(accessToken, propertyUrl, inspectionUrl) {
      const res = await fetch(
        "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            inspectionUrl,
            siteUrl: propertyUrl,
            languageCode: "fa-IR",
          }),
        },
      );
      return parseGoogleJsonResponse<GscUrlInspectionApiResponse>(
        res,
        "URL Inspection",
      );
    },
  };
}

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

const PERMISSION_RANK: Record<GscPermissionLevel, number> = {
  siteOwner: 4,
  siteFullUser: 3,
  siteRestrictedUser: 2,
  unknown: 1,
  siteUnverifiedUser: 0,
};

/**
 * Matches the registered site domain/baseUrl against verified Google Search Console properties
 * (`sc-domain:` domain properties preferred, followed by exact URL-prefix match).
 */
export function matchGscPropertyForDomain(
  properties: ReadonlyArray<GscPropertySummary>,
  domain: string,
  baseUrl: string,
): {
  matched: GscPropertySummary | null;
  verifiedCandidates: GscPropertySummary[];
} {
  const normalizedTargetRoot = stripWww(domain);
  const verifiedProperties = properties.filter(
    (p) => p.permissionLevel !== "siteUnverifiedUser",
  );

  const candidates = verifiedProperties.filter((prop) => {
    if (prop.siteUrl.startsWith("sc-domain:")) {
      const propHost = stripWww(prop.siteUrl.slice("sc-domain:".length));
      return (
        propHost === normalizedTargetRoot ||
        normalizedTargetRoot.endsWith(`.${propHost}`)
      );
    }
    try {
      const propUrl = new URL(prop.siteUrl);
      return stripWww(propUrl.hostname) === normalizedTargetRoot;
    } catch {
      return false;
    }
  });

  candidates.sort((a, b) => {
    const aDomainScore = a.siteUrl.startsWith("sc-domain:") ? 2 : 0;
    const bDomainScore = b.siteUrl.startsWith("sc-domain:") ? 2 : 0;
    const aExactBase =
      a.siteUrl.replace(/\/+$/, "").toLowerCase() ===
      baseUrl.replace(/\/+$/, "").toLowerCase()
        ? 1
        : 0;
    const bExactBase =
      b.siteUrl.replace(/\/+$/, "").toLowerCase() ===
      baseUrl.replace(/\/+$/, "").toLowerCase()
        ? 1
        : 0;
    const permDiff =
      PERMISSION_RANK[b.permissionLevel] - PERMISSION_RANK[a.permissionLevel];
    if (bDomainScore + bExactBase !== aDomainScore + aExactBase) {
      return bDomainScore + bExactBase - (aDomainScore + aExactBase);
    }
    return permDiff;
  });

  return {
    matched: candidates[0] ?? null,
    verifiedCandidates: candidates.length > 0 ? candidates : verifiedProperties,
  };
}

export interface ExtendedUrlInspectionResult extends IndexStatusRecord {
  indexingState: string | null;
  robotsTxtState: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
}

/**
 * Official Google Search Console API implementation of `SearchConsoleProvider`.
 */
export class GoogleSearchConsoleProvider implements SearchConsoleProvider {
  readonly providerName = "google-search-console-v1";

  constructor(
    private readonly accessToken: string,
    private readonly transport: GscApiTransport = createDefaultGscTransport(),
  ) {}

  async fetchPerformance(params: {
    siteUrl: string;
    startDate: string;
    endDate: string;
    includeQueries?: boolean;
    rowLimit?: number;
  }): Promise<SearchPerformanceRow[]> {
    const dimensions: Array<"page" | "query"> = params.includeQueries
      ? ["query", "page"]
      : ["page"];

    const rows = await this.transport.querySearchAnalytics(
      this.accessToken,
      params.siteUrl,
      {
        startDate: params.startDate,
        endDate: params.endDate,
        dimensions,
        rowLimit: params.rowLimit ?? 250,
      },
    );

    return rows
      .filter((row) => Array.isArray(row.keys) && row.keys.length > 0)
      .map((row) => {
        const mapped: SearchPerformanceRow = {
          url: params.includeQueries ? row.keys![1] ?? "" : row.keys![0] ?? "",
          clicks: row.clicks ?? 0,
          impressions: row.impressions ?? 0,
          ctr: row.ctr ?? 0,
          position: row.position ?? 0,
          dateRange: { start: params.startDate, end: params.endDate },
        };
        if (params.includeQueries && row.keys![0]) {
          mapped.query = row.keys![0];
        }
        return mapped;
      })
      .filter((item) => item.url.length > 0);
  }

  async inspectUrlIndexStatus(params: {
    siteUrl: string;
    inspectionUrl: string;
  }): Promise<ExtendedUrlInspectionResult> {
    const res = await this.transport.inspectUrl(
      this.accessToken,
      params.siteUrl,
      params.inspectionUrl,
    );
    const idx = res.inspectionResult?.indexStatusResult;

    const record: ExtendedUrlInspectionResult = {
      url: params.inspectionUrl,
      verdict: normalizeVerdict(idx?.verdict),
      coverageState: idx?.coverageState ?? "وضعیت توسط Search Console گزارش نشد",
      indexingState: idx?.indexingState ?? null,
      robotsTxtState: idx?.robotsTxtState ?? null,
      googleCanonical: idx?.googleCanonical ?? null,
      userCanonical: idx?.userCanonical ?? null,
    };
    if (idx?.lastCrawlTime) {
      record.lastCrawlTime = idx.lastCrawlTime;
    }
    return record;
  }
}
