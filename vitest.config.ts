import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@seo-engine/core": path.resolve(
        import.meta.dirname,
        "backend/core/src/index.ts",
      ),
      "@": path.resolve(import.meta.dirname, "frontend/src"),
    },
  },
  test: {
    environment: "node",
    include: [
      "backend/**/src/__tests__/**/*.test.ts",
      "frontend/**/src/__tests__/**/*.test.ts",
    ],
    testTimeout: 30_000,
  },
});
