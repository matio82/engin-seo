# Knowledge Graph — SEO Engine (`d:\SEO`)

> **Rule of Use:** Always consult this file **first** before searching or reading source files. Locate the relevant **Node (Domain / Feature)** -> follow **UI -> API -> Core Service -> DB Tables -> Tests**, then open only the exact file and line range needed.  
> **Visual Interactive Neural Graph:** Open [`docs/knowledge-graph.html`](./docs/knowledge-graph.html) in a browser for the live physics neural network map.

---

## 1. System Architecture Graph

```mermaid
flowchart LR
  subgraph Client["Web UI (frontend)"]
    AuthUI["AuthForm.tsx (/login, /register)"]
    DashUI["DashboardClient.tsx (/dashboard)"]
    SiteUI["SiteDetailClient.tsx (/dashboard/sites/[siteId])"]
    GscUI["GscConnectionPanel.tsx"]
    GhUI["GitHubConnectionPanel.tsx"]
    CwvUI["PageSpeedPanel.tsx"]
    FixUI["CodeFixProposalsPanel.tsx"]
    WpUI["WordPressCmsPanel.tsx"]
    CompUI["CompetitorBenchmarkPanel.tsx"]
    InviteUI["ConnectInviteClient.tsx (/connect/[token])"]
    AiUI["AiInsightsPanel.tsx"]
    HealthUI["SiteHealthScorePanel.tsx"]
    FindUI["AuditFindingsList.tsx"]
  end

  subgraph Api["Next.js App Router API (backend/api/src/routes)"]
    AuthAPI["/api/auth/* & /api/me"]
    WsAPI["/api/workspaces/*"]
    SiteAPI["/api/sites/* (audits, verify, schedule, code-snapshots, code-fixes*, wp-cms*, competitors*, report, pagespeed)"]
    GscAPI["/api/sites/[id]/gsc*, /invites, /api/integrations/gsc/callback, /api/connect/[token]"]
    GhAPI["/api/sites/[id]/github*, /api/integrations/github/callback"]
    AuditAPI["/api/audits/[id]/* (reanalyze, ai), /api/findings/[id]/status"]
    HealthAPI["/api/health"]
  end

  subgraph Core["@seo-engine/core (backend/core/src)"]
    AuthSvc["AuthService & TenantRepository"]
    VerifySvc["DomainVerificationService"]
    CrawlSvc["SeoCrawlerService + RuleEngine + AuditAnalysisService + rules/health-and-report.ts"]
    ZipSvc["AnalyzeZipService + NextJsCodeAnalyzerAdapter + WordPressCodeAnalyzerAdapter + fix-generator.ts + CodeFixService"]
    GhSvc["GitHubAppService (Repo AST + Draft PR) + security/oauth-state.ts"]
    CmsSvc["WordPressCmsService (REST API + App Password AES-256-GCM)"]
    CompSvc["CompetitorBenchmarkService"]
    GscSvc["GscOAuthService + SiteOnboardingService + GscSyncService"]
    CwvSvc["PageSpeedService + rules/cwv-rules.ts"]
    AiSvc["GuardedAiService + ai/guard.ts + GeminiAIProvider"]
    QueueSvc["JobQueueService + SchedulerService"]
    DbLayer["db/client.ts + db/migrate.ts + db/schema.ts (25 tables)"]
  end

  subgraph Runtime["Execution & Storage"]
    Worker["@seo-engine/worker (runWorker polling)"]
    VercelAfter["Vercel Fluid Compute after() fallback"]
    PgProd["Production PostgreSQL (Supabase POSTGRES_URL)"]
    PgLocal["Dev/Test PGlite or Docker PostgreSQL"]
  end

  AuthUI --> AuthAPI --> AuthSvc
  DashUI --> WsAPI --> AuthSvc
  DashUI --> SiteAPI
  SiteUI --> SiteAPI
  GscUI --> GscAPI --> GscSvc
  GhUI --> GhAPI --> GhSvc
  CwvUI --> SiteAPI --> CwvSvc
  FixUI --> SiteAPI --> ZipSvc
  WpUI --> SiteAPI --> CmsSvc
  CompUI --> SiteAPI --> CompSvc
  SiteAPI -->|Draft PR| GhSvc
  InviteUI --> GscAPI
  AiUI --> AuditAPI --> AiSvc
  HealthUI --> SiteAPI --> AuthSvc
  FindUI --> AuditAPI --> AuthSvc
  SiteAPI -->|enqueue / after| CrawlSvc
  SiteAPI -->|ZIP buffer| ZipSvc
  GhSvc -->|GitHub zipball| ZipSvc
  Worker -->|claimNext| QueueSvc --> CrawlSvc
  VercelAfter -->|claimById| QueueSvc
  AuthSvc & VerifySvc & CrawlSvc & ZipSvc & GhSvc & CmsSvc & CompSvc & GscSvc & CwvSvc & AiSvc & QueueSvc --> DbLayer
  DbLayer -->|NODE_ENV=production| PgProd
  DbLayer -->|dev/test fallback| PgLocal
```

---

## 2. Fast Task-to-File Jump Table

| Task / Feature Area | UI Component / Page | API Route(s) | Core Module(s) & Key Symbols | DB Tables | Companion Test(s) |
|---|---|---|---|---|---|
| **Auth, Sessions, CSRF, Cookies** | `frontend/src/components/AuthForm.tsx`, `app/login/page.tsx`, `app/register/page.tsx` | `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/me`, `src/lib/http.ts` (`verifySameOrigin`, `shouldUseSecureCookies`, `getServerSession`) | `backend/core/src/auth/service.ts` (`AuthService`), `auth/password.ts` (`hashPassword`), `auth/session.ts`, `security/rate-limit.ts` (`PostgresRateLimiter`) | `users`, `sessions`, `workspaces`, `workspace_members`, `rate_limits` | `backend/core/src/__tests__/auth-and-isolation.test.ts`, `phase1-reliability.test.ts`, `backend/api/src/__tests__/http.test.ts` |
| **Multi-Tenant, Quotas, Retention, Delete** | `frontend/src/components/DashboardClient.tsx`, `app/dashboard/page.tsx` | `/api/workspaces/switch`, `/api/workspaces/current`, `/api/sites` | `backend/core/src/tenants/repository.ts` (`TenantRepository`: `deleteWorkspace`, `purgeExpiredAuditData`), `domain/types.ts` (`DEFAULT_WORKSPACE_QUOTAS`) | `workspaces`, `workspace_members`, `sites`, `security_audit_logs` | `auth-and-isolation.test.ts` |
| **Site Ownership Verification (`DNS TXT` / HTTP)** | `SiteDetailClient.tsx`, `app/dashboard/sites/[siteId]/page.tsx` | `/api/sites/[siteId]/verify`, `/api/sites/[siteId]` | `backend/core/src/sites/verification.ts` (`DomainVerificationService`), `security/ssrf-policy.ts` | `sites`, `security_audit_logs` | `crawler-and-verification.test.ts`, `ssrf-and-fetch.test.ts` |
| **Web Crawler, Robots, Sitemaps, SSRF** | `SiteDetailClient.tsx` (`handleStartCrawl` + 3s poll), `page.tsx` (depth & schema cols) | `/api/sites/[siteId]/audits`, `/api/audits/[auditId]` | `crawler/crawl-service.ts` (`SeoCrawlerService`, `recomputeShortestClickDepths`), `crawler/technical-profile.ts` (`buildSiteTechnicalSnapshot`), `crawler/robots.ts`, `crawler/sitemap.ts`, `crawler/html-extractor.ts` (`computeTextSimHash`, `structuredDataIssues`), `security/safe-fetch.ts` | `audits`, `crawled_pages`, `sites`, `notifications` | `crawler-and-verification.test.ts`, `robots-sitemap-html.test.ts`, `ssrf-and-fetch.test.ts`, `stage15-architecture-and-schema.test.ts`, `phase2-crawler-and-rules.test.ts` |
| **Background Queue & Scheduler** | `SiteDetailClient.tsx` | `/api/sites/[siteId]/audits` (`after()` serverless inline on `VERCEL=1`), `/api/sites/[siteId]/schedule` | `jobs/queue.ts` (`JobQueueService`: `enqueue`, `claimNext`, `claimById`, `reclaimExpiredLeases`), `jobs/scheduler.ts`, `backend/worker/src/index.ts` | `jobs`, `sites` | `job-queue.test.ts`, `backend/worker/src/__tests__/worker.test.ts`, `stage5-workflow.test.ts` |
| **SEO Rules, Diff Engine & Findings Workflow** | `AuditFindingsList.tsx` | `/api/audits/[auditId]/reanalyze`, `/api/findings/[findingId]/status` | `rules/engine.ts` (`RuleEngine`, `BUILTIN_SEO_RULES`, `sortFindingsByPriority`), `rules/audit-diff.ts` (`compareAuditRuleVersions`), `rules/technical-rules.ts`, `rules/indexation-rules.ts`, `rules/content-and-onpage-rules.ts`, `rules/architecture-and-schema-rules.ts`, `crawler/page-classifier.ts` (`classifyPageTypeAndIntent`) | `findings`, `audits` | `rule-engine-and-diff.test.ts`, `stage5-workflow.test.ts`, `stage15-architecture-and-schema.test.ts`, `phase2-crawler-and-rules.test.ts`, `stage18-senior-seo-advisor.test.ts` |
| **SEO Health Score, Traffic Priority & Report Export** | `SiteHealthScorePanel.tsx`, `AuditFindingsList.tsx` | `/api/sites/[siteId]/report` (`markdown`, `csv`, `json`) | `rules/health-and-report.ts` (`computeAuditHealthScore`, `prioritizeFindingsWithTrafficCorrelation`, `estimateFindingEffort`, `computeRuleFalsePositiveFeedbackSummary`, `formatSiteReportMarkdown`, `formatSiteReportCsv`), `tenants/repository.ts` (`getSiteUnifiedReport`) | `audits`, `findings`, `gsc_search_metrics` | `stage11-health-score-and-reports.test.ts`, `stage18-senior-seo-advisor.test.ts` |
| **Notifications & Alerts** | `NotificationCenter.tsx` | `/api/notifications`, `/api/notifications/read-all`, `/api/notifications/[notificationId]/read` | `tenants/repository.ts`, `crawler/crawl-service.ts`, `code-analysis/analyze-zip-service.ts` | `notifications` | `stage5-workflow.test.ts` |
| **ZIP Upload, Next.js & WordPress/WooCommerce AST** | `SiteDetailClient.tsx` (`handleZipUpload`, `preferredFramework: "auto"`) | `/api/sites/[siteId]/code-snapshots` | `code-analysis/analyze-zip-service.ts` (`AnalyzeZipService`), `code-analysis/nextjs-adapter.ts` (`NextJsCodeAnalyzerAdapter`, `resolveNextJsProjectRoot`), `code-analysis/wordpress-adapter.ts` (`WordPressCodeAnalyzerAdapter`, `resolveWordPressProjectRoot`), `code-analysis/registry.ts`, `security/safe-zip.ts` | `code_snapshots`, `code_fix_proposals`, `audits`, `findings` | `stage6-zip-and-ast.test.ts`, `stage7-security-hardening.test.ts`, `stage14-wordpress-woocommerce.test.ts` |
| **Controlled Code Fix Proposals & Draft PRs** | `CodeFixProposalsPanel.tsx` | `/api/sites/[siteId]/code-fixes`, `/api/sites/[siteId]/code-fixes/[fixId]`, `/api/sites/[siteId]/code-fixes/draft-pr` | `code-analysis/fix-generator.ts` (`generateNextJsFixProposals`, `generateWordPressFixProposals`, `verifyCodeFixProposalSafety`, `buildUnifiedDiff`, `isSafeRelativeRepoPath`), `code-analysis/fix-service.ts` (`CodeFixService`), `github/github-service.ts` (`createDraftPullRequestForFixes`) | `code_fix_proposals`, `findings`, `notifications`, `security_audit_logs` | `stage13-code-fixes-and-draft-pr.test.ts`, `stage14-wordpress-woocommerce.test.ts`, `phase3-5-resilience-and-guards.test.ts` |
| **GitHub App Repo Analysis & Draft PRs** | `GitHubConnectionPanel.tsx`, `CodeFixProposalsPanel.tsx`, `SiteDetailClient.tsx` | `/api/sites/[siteId]/github`, `/api/sites/[siteId]/github/analyze`, `/api/sites/[siteId]/code-fixes/draft-pr`, `/api/integrations/github/callback` | `github/github-service.ts` (`GitHubAppService`), `security/oauth-state.ts`, `security/token-crypto.ts`, `code-analysis/analyze-zip-service.ts` | `github_connections`, `code_snapshots`, `code_fix_proposals`, `audits`, `findings`, `security_audit_logs` | `stage10-github-readonly.test.ts`, `stage13-code-fixes-and-draft-pr.test.ts` |
| **Live WordPress REST API & Controlled CMS** | `WordPressCmsPanel.tsx` | `/api/sites/[siteId]/wp-cms`, `/api/sites/[siteId]/wp-cms/sync`, `/api/sites/[siteId]/wp-cms/proposals/[proposalId]` | `cms/wordpress-cms-service.ts` (`WordPressCmsService`), `security/safe-fetch.ts`, `security/token-crypto.ts` | `wp_cms_connections`, `wp_cms_change_proposals`, `notifications`, `security_audit_logs` | `stage16-wordpress-live-cms.test.ts` |
| **Competitor Intelligence & SERP Gap** | `CompetitorBenchmarkPanel.tsx` | `/api/sites/[siteId]/competitors`, `/api/sites/[siteId]/competitors/[benchmarkId]` | `competitors/competitor-service.ts` (`CompetitorBenchmarkService`), `crawler/html-extractor.ts`, `security/safe-fetch.ts` | `competitor_benchmarks`, `crawled_pages`, `security_audit_logs` | `stage17-competitor-benchmark.test.ts` |
| **No-Login Instant Live Analyzer** | `LiveDemoAnalyzer.tsx`, `app/demo/page.tsx`, `LandingHeroAuditBar.tsx` | `/api/demo/analyze` (`GET`, `POST`) | `demo/dataforseo-service.ts` (`DataForSeoDemoService`, `computeNativeEngineIntelligence`, `DemoEngineIntelligence`), `persian/seo-text.ts` (`extractTopKeywords`), `security/safe-fetch.ts`, `security/rate-limit.ts` | `rate_limits` | `stage19-demo-dataforseo.test.ts` |
| **SEO ENGIN Design System & 3D Landing UI** | `app/page.tsx`, `LandingPageView.tsx`, `DashboardMockup3D.tsx`, `SeoCoreOrb3D.tsx`, `AiProcessor3D.tsx`, `Scene3DIcon.tsx`, `ThemeProvider.tsx`, `BrandMark.tsx`, `styles/design-system.css` | — | `docs/ui-architecture-and-design-system.md` | — | `npm run type-check`, `npm run build` |
| **Workspace App Shell & Modular Site Views** | `workspace/AppShell.tsx`, `workspace/DashboardWorkspaceShell.tsx`, `workspace/SiteWorkspaceShell.tsx`, `app/dashboard/page.tsx`, `app/dashboard/sites/[siteId]/page.tsx` | `/api/dashboard`, `/api/sites/[siteId]/overview` | `TenantRepository` | `workspaces`, `sites`, `notifications`, `audits` | `npm run type-check`, `npm run lint`, `npm run build` |
| **Google Search Console OAuth + Invite + Sync** | `GscConnectionPanel.tsx`, `ConnectInviteClient.tsx`, `app/connect/[token]/page.tsx` | `/api/sites/[siteId]/gsc`, `/api/sites/[siteId]/gsc/sync`, `/api/sites/[siteId]/invites`, `/api/integrations/gsc/callback`, `/api/connect/[token]` | `gsc/oauth-service.ts` (`GscOAuthService`), `gsc/onboarding-service.ts` (`SiteOnboardingService`), `gsc/sync-service.ts` (`GscSyncService`), `gsc/queries.ts`, `gsc/provider.ts`, `rules/gsc-rules.ts`, `security/token-crypto.ts`, `security/oauth-state.ts` | `gsc_connections`, `site_onboarding_invites`, `gsc_sync_batches`, `gsc_search_metrics`, `gsc_url_inspections`, `audits`, `findings` | `stage9-gsc-and-strategist.test.ts`, `phase1-reliability.test.ts` |
| **PageSpeed Insights, Core Web Vitals & JS Render** | `PageSpeedPanel.tsx`, `SiteHealthScorePanel.tsx` | `/api/sites/[siteId]/pagespeed` | `pagespeed/pagespeed-service.ts` (`PageSpeedService`, `parsePageSpeedInsightsPayload`), `rules/cwv-rules.ts` (`evaluateCwvDiagnosticRules`) | `page_speed_metrics`, `audits`, `findings`, `notifications`, `security_audit_logs` | `stage12-pagespeed-cwv.test.ts` |
| **7-Layer AI Guard & Gemini 4 Strategist** | `AiInsightsPanel.tsx`, `lib/url-display.tsx` (`UrlBdiChip`, `BidiProse`) | `/api/audits/[auditId]/ai` | `ai/schemas.ts` (`AI_TASK_TYPES`, `ALLOWED_GEMINI_MODELS`, `estimateAiCostUsd`), `ai/types.ts`, `ai/sanitizer.ts` (`buildSanitizedAiInput`, `computeAiInputHash`), `ai/prompt-builder.ts` (`buildGuardedInteractionPrompt`), `ai/fact-checker.ts` (`parseAndFactCheckAiOutput`), `ai/guard.ts` (barrel), `ai/gemini-provider.ts` (`GeminiAIProvider`), `ai/service.ts` (`GuardedAiService`) | `ai_analyses`, `workspaces`, `security_audit_logs` | `stage8-ai-guard.test.ts`, `stage9-gsc-and-strategist.test.ts`, `phase3-5-resilience-and-guards.test.ts` |
| **DB Schema, Connection & Migrations** | — | `/api/health`, `backend/api/src/lib/runtime.ts` | `db/schema.ts` (25 tables), `db/client.ts` (`createDatabaseConnection`, `buildPgPoolConfig`), `db/migrate.ts` (`resolveDefaultMigrationsFolder`, `runMigrations`) | `backend/core/drizzle/0000`..`0012` | All DB-backed tests (`npm test`) |
| **Vercel / Build / Monorepo Config** | — | All heavy routes export `maxDuration = 300` | `frontend/next.config.ts`, `frontend/package.json`, `frontend/vercel.json`, `backend/api/vercel.json`, `backend/api/package.json`, `.vercelignore`, `package.json` | — | `job-queue.test.ts`, `npm run build` |
| **Field Eval CLI & Persian Normalization** | `lib/url-display.tsx` (`UrlBdiChip`, `BidiProse`) | — | `audit-cli/field-eval.ts` (`npm run eval:field`), `persian/normalize.ts` (`normalizePersianText`, `normalizeUrlForComparison`, `formatDisplayUrl`), `persian/seo-text.ts` (`estimateSerpPixelWidth`, `detectJalaliDateInSchema`, `extractTopKeywords`, `PERSIAN_STOPWORDS`) | — | `security-and-persian.test.ts`, `stage18-senior-seo-advisor.test.ts` |

---

## 3. Database Schema Entity Graph (25 PostgreSQL Tables)

Defined in [`backend/core/src/db/schema.ts`](file:///d:/SEO/backend/core/src/db/schema.ts), migrations in [`backend/core/drizzle/`](file:///d:/SEO/backend/core/drizzle) (`0000`–`0012`):

```mermaid
erDiagram
  users ||--o{ workspace_members : belongs_to
  workspaces ||--o{ workspace_members : has_members
  users ||--o{ sessions : owns
  workspaces ||--o{ sessions : active_workspace
  workspaces ||--o{ sites : isolates
  sites ||--o{ audits : audited_by
  sites ||--o{ code_snapshots : analyzed_zip
  sites ||--o{ code_fix_proposals : ast_fixes
  sites ||--o{ gsc_connections : oauth_link
  sites ||--o{ github_connections : repo_integration
  sites ||--o{ wp_cms_connections : live_wp_rest
  wp_cms_connections ||--o{ wp_cms_change_proposals : cms_edits
  sites ||--o{ competitor_benchmarks : rival_benchmarks
  sites ||--o{ site_onboarding_invites : client_invites
  sites ||--o{ gsc_sync_batches : sync_history
  gsc_sync_batches ||--o{ gsc_search_metrics : batches
  gsc_sync_batches ||--o{ gsc_url_inspections : inspections
  sites ||--o{ gsc_search_metrics : search_analytics
  sites ||--o{ gsc_url_inspections : url_inspection
  sites ||--o{ page_speed_metrics : cwv_telemetry
  sites ||--o{ jobs : queued_work
  audits ||--o{ crawled_pages : captures
  audits ||--o{ findings : produces
  audits ||--o{ code_fix_proposals : snapshot_fixes
  audits ||--o{ ai_analyses : guarded_ai
  workspaces ||--o{ notifications : alerts
  workspaces ||--o{ security_audit_logs : redacted_events
  rate_limits["rate_limits (Atomic IP/Account)"]
```

---

## 4. SEO & Code Analysis Rule Catalog (Exact IDs)

### Technical (`backend/core/src/rules/technical-rules.ts`)
- `TECH_5XX_ERRORS` · `TECH_CONNECTION_OR_TLS_ERRORS` · `TECH_BROKEN_INTERNAL_LINKS` · `TECH_REDIRECT_LOOP_OR_LONG_CHAIN` · `TECH_INTERNAL_REDIRECT_LINKS` · `TECH_INVALID_EXTERNAL_LINKS`

### Indexation (`backend/core/src/rules/indexation-rules.ts`)
- `INDEX_SITEMAP_URL_BLOCKED_BY_ROBOTS` · `INDEX_SITEMAP_NON_200_OR_NOINDEX` · `INDEX_MISSING_OR_MALFORMED_SITEMAP_OR_ROBOTS` · `INDEX_NOINDEX_ON_PAGES` · `CANONICAL_CONFLICT_OR_MISSING`

### Content, On-Page & Persian (`backend/core/src/rules/content-and-onpage-rules.ts`)
- `META_MISSING_OR_DUPLICATE_TITLE` · `META_MISSING_OR_DUPLICATE_DESCRIPTION` · `HEADING_MISSING_OR_MULTIPLE_H1` · `CONTENT_DUPLICATE_PERSIAN` · `CONTENT_THIN_HTML` · `MEDIA_IMAGES_MISSING_ALT` · `STRUCTURED_DATA_AND_HREFLANG_ISSUES` · `ORPHAN_SITEMAP_PAGES`

### Architecture, Link Graph & Deep Schema.org (`backend/core/src/rules/architecture-and-schema-rules.ts`)
- `ARCH_DEEP_CLICK_DEPTH` · `ARCH_LOW_INTERNAL_INLINKS_BOTTLENECK` · `ARCH_PARAMETERIZED_CRAWL_BUDGET_WASTE` · `ARCH_NON_CANONICAL_INTERNAL_LINKS` · `ARCH_PAGINATION_ISSUES` · `SCHEMA_INCOMPLETE_RICH_RESULT_PROPERTIES` · `SCHEMA_MISSING_HOMEPAGE_ENTITY` · `SCHEMA_TRUST_ECOMMERCE_SIGNALS`

### Google Search Console Correlation (`backend/core/src/rules/gsc-rules.ts`)
- `GSC_HIGH_IMPRESSION_LOW_CTR` · `GSC_STRIKING_DISTANCE_OPPORTUNITY` · `GSC_INDEXABILITY_MISMATCH` · `GSC_CANONICAL_DIVERGENCE` · `GSC_KEYWORD_CANNIBALIZATION` · `GSC_INTERNAL_LINK_ANCHOR_OPPORTUNITY` · `GSC_SEARCH_INTENT_MISMATCH` · `GSC_CONTENT_DECAY`

### Core Web Vitals & JS Render (`backend/core/src/rules/cwv-rules.ts`)
- `CWV_POOR_LCP` · `CWV_HIGH_CLS` · `CWV_SLOW_INP_OR_TBT` · `CWV_SLOW_TTFB` · `CWV_RENDERED_SEO_DIVERGENCE`

### Next.js Static AST Rules (`backend/core/src/code-analysis/nextjs-adapter.ts`)
- `NEXTJS_USE_CLIENT_PAGE_NO_METADATA` · `NEXTJS_DYNAMIC_ROUTE_STATIC_METADATA` · `NEXTJS_PAGE_MISSING_METADATA` · `NEXTJS_PAGE_NOINDEX_IN_CODE` · `NEXTJS_LAYOUT_SHARED_NOINDEX` · `NEXTJS_LAYOUT_HARDCODED_CANONICAL` · `NEXTJS_ROOT_LAYOUT_MISSING_HTML_LANG` · `NEXTJS_DOCUMENT_MISSING_HTML_LANG` · `NEXTJS_PAGES_HEAD_NOINDEX` · `NEXTJS_CODE_ROBOTS_DISALLOW_ALL` · `NEXTJS_CODE_MISSING_ROBOTS` · `NEXTJS_CODE_MISSING_SITEMAP` · `NEXTJS_CONFIG_X_ROBOTS_NOINDEX` · `NEXTJS_CONFIG_TEMPORARY_REDIRECT` · `NEXTJS_MISSING_CUSTOM_NOT_FOUND`

### WordPress & WooCommerce Static Rules (`backend/core/src/code-analysis/wordpress-adapter.ts`)
- `WP_HEADER_HARDCODED_NOINDEX` · `WP_ROBOTS_DISALLOW_ALL` · `WP_HARDCODED_CANONICAL_IN_TEMPLATE` · `WP_MISSING_WP_HEAD_OR_FOOTER` · `WP_THEME_MISSING_TITLE_TAG_SUPPORT` · `WP_THEME_MISSING_HTML_LANG` · `WP_HEADER_LOGO_USES_H1` · `WP_HTACCESS_TEMPORARY_REDIRECT` · `WP_CONFIG_LOCALHOST_URL` · `WOO_LOOP_MULTIPLE_H1` · `WOO_UNCAPPED_ADD_TO_CART_OR_FILTER_LINKS` · `WOO_REMOVED_STRUCTURED_DATA_HOOK`

---

## 5. Security & Runtime Invariants (Do Not Break)

1. **Tenant Isolation:** Every read/write in [`TenantRepository`](file:///d:/SEO/backend/core/src/tenants/repository.ts) and services takes `TenantScope` (`workspaceId`, `userId`, `role`) and filters queries by `workspaceId`. Role `viewer` cannot mutate, start crawls, upload ZIPs, or trigger AI/GSC writes.
2. **Production DB Guard & Tracing:** [`db/client.ts`](file:///d:/SEO/backend/core/src/db/client.ts) strictly rejects missing DB URL in `NODE_ENV=production` and lazily imports `@electric-sql/pglite` only for non-prod dev/test. [`backend/api/package.json`](file:///d:/SEO/backend/api/package.json) copies `backend/core/drizzle` into `backend/api/drizzle` on build and [`backend/api/vercel.json`](file:///d:/SEO/backend/api/vercel.json) includes `drizzle/**` (excluding `@electric-sql/pglite`) so serverless cold starts never fail on [`runMigrations`](file:///d:/SEO/backend/core/src/db/migrate.ts).
3. **SSRF & Secret Hygiene:** All outbound fetches go through [`safeFetch`](file:///d:/SEO/backend/core/src/security/safe-fetch.ts) (`assertPublicHttpUrl` + DNS resolution check on every redirect). Logs/AI prompts run [`redactSensitiveData`](file:///d:/SEO/backend/core/src/security/redaction.ts). OAuth refresh/access tokens use `AES-256-GCM` ([`token-crypto.ts`](file:///d:/SEO/backend/core/src/security/token-crypto.ts)).
4. **7-Layer AI Guard (`ai/schemas.ts`, `ai/sanitizer.ts`, `ai/prompt-builder.ts`, `ai/fact-checker.ts`, `ai/service.ts`):** Only allowlisted `AI_TASK_TYPES` (`interpret_audit`, `suggest_meta`, `triage_review`, `seo_strategist`) and `ALLOWED_GEMINI_MODELS` (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-argon`, `gemini-3.5-flash-lite`) are permitted; site text is wrapped in `<untrusted_site_data>` and outputs are Zod-checked & cross-verified against actual audit URLs/ruleIds/filePaths before persistence.
5. **Dual Worker + Vercel Execution:**
   - Local / dedicated worker: [`backend/worker/src/index.ts`](file:///d:/SEO/backend/worker/src/index.ts) polls PostgreSQL (`claimNext`).
   - Vercel Serverless: [`POST /api/sites/[siteId]/audits`](file:///d:/SEO/backend/api/src/routes/sites/%5BsiteId%5D/audits/route.ts) schedules Next.js `after()` when `VERCEL === "1"` (or `SERVERLESS_INLINE_CRAWL === "true"`), uses atomic `claimById()`, and caps duration (`maxDurationMs: 220_000`) inside Vercel's `300s` Fluid Compute limit.
6. **Vercel Request Body Limit:** Vercel Functions cap request payloads at `4.5 MB`; ZIP uploads via [`/api/sites/[siteId]/code-snapshots`](file:///d:/SEO/backend/api/src/routes/sites/%5BsiteId%5D/code-snapshots/route.ts) should omit `node_modules/` and `.next/` (`SiteDetailClient.tsx` explicitly catches HTTP `413`).
7. **Core Package Rebuilds:** `@seo-engine/frontend` and `@seo-engine/api` import compiled `@seo-engine/core` (`dist/`). Always run `npm run build:core` after editing `backend/core/src/*` (`frontend/package.json` `"build"` runs this automatically).
8. **Controlled Code Fixes & Draft PR Guard:** AST fixes in [`fix-generator.ts`](file:///d:/SEO/backend/core/src/code-analysis/fix-generator.ts) are syntax-verified (`typescript` AST parser), skip `"use client"` pages for metadata, validate relative paths (`isSafeRelativeRepoPath`), and default to `pending_review`. [`createDraftPullRequestForFixes`](file:///d:/SEO/backend/core/src/github/github-service.ts) requires explicit human approval (`status === "approved"`), verifies baseline file SHA (`409 GITHUB_FIX_CONFLICT`), only opens `draft: true` PRs on `seo-engine/seo-fixes-*` feature branches, and gracefully surfaces `403 GITHUB_PR_PERMISSION_DENIED` with diff/code copy fallback when a GitHub App installation is read-only.

---

## 6. Deployment & Environment Topology

| Environment | URL / Target | Database | Auth / Protection | Required Env Keys |
|---|---|---|---|---|
| **Local Dev** | `http://localhost:3000` | `PGLITE_DATA_DIR=.pglite-data` or local `DATABASE_URL` | Local cookie (`Secure=false`) | `.env` (`SESSION_SECRET`, optional `GEMINI_API_KEY`, `GOOGLE_CLIENT_*`, `GITHUB_*`) |
| **Vercel Production (Web)** | `https://seo-engine-gamma.vercel.app` (`prj_PpfyG79wK4F5jIPCJ4yxszJatqWW`, scope `matio92s-projects`) | Proxies `/api/*` via `API_BASE_URL` | `ssoProtection: preview` (Production public; Previews protected) | `API_BASE_URL`, `APP_URL`, `GOOGLE_GSC_REDIRECT_URI` |
| **Vercel Production (API)** | `https://seo-engine-api.vercel.app` (`prj_diuOeGSxuUvwknRCYkeFOjqWv2Us`, scope `matio92s-projects`) | Supabase Free Postgres `seo-engine-db` (`store_GVFvEigfwFpYGETW`, `POSTGRES_URL` + SSL pooler config in `db/client.ts`) | `ssoProtection: preview` (Production public; Previews protected) | `SESSION_SECRET`, `GSC_TOKEN_ENCRYPTION_KEY`, `POSTGRES_URL`, `DATABASE_URL`, `FRONTEND_ORIGIN`, `APP_URL`, `CORS_ALLOWED_ORIGINS`, `GOOGLE_GSC_REDIRECT_URI`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_CLIENT_ID`, `GITHUB_REDIRECT_URI`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `AI_GUARD_ENABLED`, optional `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` |

---

## 7. Quick Commands & Related Docs

- **Build & Verify:** `npm run build:core` · `npm test` (22 files, 61 tests) · `npm run type-check` · `npm run lint` · `npm run build`
- **DB:** `npm run db:generate` · `npm run db:migrate`
- **Deploy:** Git push to `origin/main` triggers both Vercel projects (`seo-engine` with Root Directory `frontend`; `seo-engine-api` with Root Directory `backend/api`)
- **Logs / Health:** `vercel logs --deployment https://seo-engine-gamma.vercel.app --since 30m` · `GET /api/health`
- **Detailed Companion Docs:** [`docs/CODEBASE_MAP.md`](file:///d:/SEO/docs/CODEBASE_MAP.md) · [`docs/architecture.md`](file:///d:/SEO/docs/architecture.md) · [`docs/security.md`](file:///d:/SEO/docs/security.md)
