import { NextResponse } from "../../lib/next-compat.js";
import { MVP_CAPABILITY_FLAGS } from "@seo-engine/core";
import { getDbConnection } from "../../lib/runtime.js";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const conn = await getDbConnection();
    await conn.executeRawSql("SELECT 1 AS ok");
    return NextResponse.json({
      status: "ok",
      database: "connected",
      dialect: conn.dialect,
      capabilities: MVP_CAPABILITY_FLAGS,
    });
  } catch (err) {
    console.error("Healthcheck failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { status: "error", database: "unreachable" },
      { status: 503 },
    );
  }
}
