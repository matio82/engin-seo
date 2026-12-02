import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(CURRENT_DIR, "../..");

const nextConfig: NextConfig = {
  outputFileTracingRoot: MONOREPO_ROOT,
  outputFileTracingIncludes: {
    "/**": [
      "../../packages/core/drizzle/**/*",
      "packages/core/drizzle/**/*",
    ],
  },
  ...(process.env.VERCEL === "1"
    ? {
        outputFileTracingExcludes: {
          "/**": ["**/node_modules/@electric-sql/pglite/**"],
        },
      }
    : {}),
  serverExternalPackages: [
    "@electric-sql/pglite",
    "@google/genai",
    "pg",
    "typescript",
    "yauzl",
  ],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
