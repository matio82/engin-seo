# Repository Agent Guidelines (`d:\SEO`)

1. **Consult `KNOWLEDGE_GRAPH.md` First:** Before running broad searches or exploring directories for any non-trivial task, read [`KNOWLEDGE_GRAPH.md`](./KNOWLEDGE_GRAPH.md) (especially the *Fast Task-to-File Jump Table* and *Security & Runtime Invariants*) to jump directly to the exact files, symbols, database tables, API routes, and companion tests.
2. **Targeted File Reads:** Only open the specific files and line ranges mapped in `KNOWLEDGE_GRAPH.md` instead of scanning entire packages.
3. **Keep `@seo-engine/core` Compiled:** Whenever editing files under `packages/core/src/`, run `npm run build:core` before running Next.js type-checks, builds, or tests that consume compiled `dist/`.
4. **Update the Graph When Structure Changes:** If you add or rename API routes, database tables/migrations, SEO rules, AI tasks, or deployment config, update [`KNOWLEDGE_GRAPH.md`](./KNOWLEDGE_GRAPH.md) (and [`docs/CODEBASE_MAP.md`](./docs/CODEBASE_MAP.md) when adding modules) in the same change.
5. **Respect Next.js App Rules:** See [`apps/web/AGENTS.md`](./apps/web/AGENTS.md) when modifying Next.js App Router pages or route handlers.
6. **Sync With GitHub (`origin/main`):** After completing and verifying requested changes in `d:\SEO`, stage clean changes (excluding `.env*`, `.vercel/`, `.pglite-data/`), commit, and push to `origin main` (`https://github.com/matio82/engin-seo.git`).
