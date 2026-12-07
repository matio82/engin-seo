import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate as migrateNodePg } from "drizzle-orm/node-postgres/migrator";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import { loadWorkspaceEnvOnce } from "../config/env.js";
import {
  createDatabaseConnection,
  type AppSchema,
  type DatabaseConnection,
} from "./client.js";

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));

function hasMigrationsJournal(dir: string): boolean {
  return fs.existsSync(path.join(dir, "meta", "_journal.json"));
}

export function resolveDefaultMigrationsFolder(): string {
  const candidates = [
    path.resolve(CURRENT_DIR, "../../drizzle"),
    path.resolve(CURRENT_DIR, "../drizzle"),
    path.resolve(process.cwd(), "drizzle"),
    path.resolve(process.cwd(), "backend/core/drizzle"),
    path.resolve(process.cwd(), "../../backend/core/drizzle"),
    path.resolve(process.cwd(), "node_modules/@seo-engine/core/drizzle"),
    path.resolve(process.cwd(), ".next/server/drizzle"),
  ];
  for (const candidate of candidates) {
    if (hasMigrationsJournal(candidate)) {
      return candidate;
    }
  }
  return candidates[0]!;
}

export const DEFAULT_MIGRATIONS_FOLDER = resolveDefaultMigrationsFolder();

export async function runMigrations(
  conn: DatabaseConnection,
  migrationsFolder = resolveDefaultMigrationsFolder(),
): Promise<void> {
  if (!hasMigrationsJournal(migrationsFolder)) {
    throw new Error(
      `Drizzle migrations folder not found at "${migrationsFolder}" (missing meta/_journal.json).`,
    );
  }

  if (conn.dialect === "node-postgres") {
    await migrateNodePg(conn.db as NodePgDatabase<AppSchema>, {
      migrationsFolder,
    });
  } else {
    await migratePglite(conn.db as PgliteDatabase<AppSchema>, {
      migrationsFolder,
    });
  }
}

async function main(): Promise<void> {
  loadWorkspaceEnvOnce();
  const conn = await createDatabaseConnection();
  try {
    await runMigrations(conn);
    console.log(`Migrations applied successfully (${conn.dialect}).`);
  } finally {
    await conn.close();
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((err) => {
    console.error("Migration failed:", err);
    process.exitCode = 1;
  });
}
