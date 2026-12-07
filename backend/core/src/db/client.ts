import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

export type AppSchema = typeof schema;
export type AppDatabase = NodePgDatabase<AppSchema>;

export interface DatabaseConnection {
  db: AppDatabase;
  dialect: "node-postgres" | "pglite";
  executeRawSql<T extends Record<string, unknown> = Record<string, unknown>>(
    sqlText: string,
    params?: unknown[],
  ): Promise<T[]>;
  close(): Promise<void>;
}

export interface CreateDatabaseOptions {
  databaseUrl?: string;
  pgliteDataDir?: string;
  nodeEnv?: string;
}

function buildPgPoolConfig(rawUrl: string) {
  const trimmedUrl = rawUrl.trim();
  try {
    const parsed = new URL(trimmedUrl);
    const isLocalHost =
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1";
    const isSupabase =
      parsed.hostname.endsWith(".supabase.com") ||
      parsed.hostname.endsWith(".supabase.co");
    if (isSupabase && !isLocalHost) {
      // Remove sslmode so pg-connection-string does not override ssl.rejectUnauthorized
      parsed.searchParams.delete("sslmode");
      return {
        connectionString: parsed.toString(),
        max: 10,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 20_000,
        ssl: { rejectUnauthorized: false },
      };
    }
  } catch {
    // Fallback to raw connection string when non-URL format is supplied
  }
  return {
    connectionString: trimmedUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 20_000,
  };
}

/**
 * Creates a PostgreSQL connection.
 * Production strictly requires DATABASE_URL (or managed POSTGRES_URL);
 * PGlite (in-process PostgreSQL WASM) is lazily imported and restricted to
 * explicit development/test usage.
 */
export async function createDatabaseConnection(
  options: CreateDatabaseOptions = {},
): Promise<DatabaseConnection> {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? "development";
  const databaseUrl = [
    options.databaseUrl,
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.POSTGRES_URL_NON_POOLING,
  ].find((candidate) => typeof candidate === "string" && candidate.trim().length > 0);
  const pgliteDataDir = options.pgliteDataDir ?? process.env.PGLITE_DATA_DIR;

  if (databaseUrl) {
    const pool = new Pool(buildPgPoolConfig(databaseUrl));
    const db = drizzlePg(pool, { schema });
    return {
      db,
      dialect: "node-postgres",
      async executeRawSql<T extends Record<string, unknown>>(
        sqlText: string,
        params: unknown[] = [],
      ): Promise<T[]> {
        const result = await pool.query<T>(sqlText, params);
        return result.rows;
      },
      async close(): Promise<void> {
        await pool.end();
      },
    };
  }

  if (nodeEnv === "production") {
    throw new Error(
      "DATABASE_URL is required in production. Refusing to start without external PostgreSQL.",
    );
  }

  if (!pgliteDataDir && nodeEnv !== "test") {
    throw new Error(
      "DATABASE_URL is not set. Set DATABASE_URL (e.g. via docker compose up -d) or set PGLITE_DATA_DIR for local development.",
    );
  }

  const [{ PGlite }, { drizzle: drizzlePglite }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
  ]);

  const client = pgliteDataDir ? new PGlite(pgliteDataDir) : new PGlite();
  await client.waitReady;
  const db = drizzlePglite(client, { schema }) as unknown as AppDatabase;

  return {
    db,
    dialect: "pglite",
    async executeRawSql<T extends Record<string, unknown>>(
      sqlText: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      const result = await client.query<T>(sqlText, params);
      return result.rows;
    },
    async close(): Promise<void> {
      await client.close();
    },
  };
}
