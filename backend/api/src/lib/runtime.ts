import {
  AnalyzeZipService,
  AuditAnalysisService,
  AuthService,
  CodeFixService,
  CompetitorBenchmarkService,
  createDatabaseConnection,
  DataForSeoDemoService,
  DomainVerificationService,
  GitHubAppService,
  GscOAuthService,
  GscSyncService,
  GuardedAiService,
  JobQueueService,
  loadWorkspaceEnvOnce,
  PageSpeedService,
  runMigrations,
  SiteOnboardingService,
  TenantRepository,
  WordPressCmsService,
  type DatabaseConnection,
} from "@seo-engine/core";

loadWorkspaceEnvOnce();

interface GlobalRuntime {
  connPromise?: Promise<DatabaseConnection>;
}

const globalForRuntime = globalThis as typeof globalThis & {
  __seoEngineRuntime?: GlobalRuntime;
};

function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET;
  if (envSecret && envSecret.trim().length >= 32) {
    return envSecret.trim();
  }
  throw new Error(
    "SESSION_SECRET is missing or shorter than 32 characters. Copy .env.example to .env and set a strong SESSION_SECRET.",
  );
}

export async function getDbConnection(): Promise<DatabaseConnection> {
  if (!globalForRuntime.__seoEngineRuntime) {
    globalForRuntime.__seoEngineRuntime = {};
  }

  if (!globalForRuntime.__seoEngineRuntime.connPromise) {
    globalForRuntime.__seoEngineRuntime.connPromise = (async () => {
      const conn = await createDatabaseConnection();
      await runMigrations(conn);
      return conn;
    })();
  }

  return globalForRuntime.__seoEngineRuntime.connPromise;
}

export async function getServices() {
  const conn = await getDbConnection();
  const sessionSecret = getSessionSecret();
  const analyzeZipService = new AnalyzeZipService(conn.db);
  const gscOAuthService = new GscOAuthService(conn.db);
  return {
    conn,
    authService: new AuthService(conn.db, { sessionSecret }),
    tenantRepo: new TenantRepository(conn.db),
    jobQueue: new JobQueueService(conn),
    verificationService: new DomainVerificationService(conn.db),
    analysisService: new AuditAnalysisService(conn.db),
    analyzeZipService,
    guardedAiService: new GuardedAiService(conn.db),
    gscOAuthService,
    gscSyncService: new GscSyncService(conn.db, gscOAuthService),
    siteOnboardingService: new SiteOnboardingService(conn.db, gscOAuthService),
    githubAppService: new GitHubAppService(conn.db, { analyzeZipService }),
    pageSpeedService: new PageSpeedService(conn.db),
    codeFixService: new CodeFixService(conn.db),
    wpCmsService: new WordPressCmsService(conn.db),
    competitorService: new CompetitorBenchmarkService(conn.db),
    demoService: new DataForSeoDemoService(conn.db),
  };
}
