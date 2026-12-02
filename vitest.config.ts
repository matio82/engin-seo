import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@seo-engine/core": path.resolve(
        import.meta.dirname,
        "packages/core/src/index.ts",
      ),
      "@": path.resolve(import.meta.dirname, "apps/web/src"),
    },
  },
  test: {
    environment: "node",
    include: [
      "packages/**/src/__tests__/**/*.test.ts",
      "apps/**/src/__tests__/**/*.test.ts",
    ],
    testTimeout: 30_000,
  },
});
