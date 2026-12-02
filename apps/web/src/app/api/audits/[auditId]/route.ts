import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { SEVERITY_DEFINITIONS } from "@seo-engine/core";
import { errorResponse, getServerSession } from "@/lib/http";
import { getServices } from "@/lib/runtime";

const UuidSchema = z.string().uuid();

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ auditId: string }> },
) {
  try {
    const session = await getServerSession();
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { auditId } = await context.params;
    if (!UuidSchema.safeParse(auditId).success) {
      return NextResponse.json(
        { error: "شناسه بررسی معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { tenantRepo } = await getServices();
    const audit = await tenantRepo.getAudit(session.scope, auditId);
    const pages = await tenantRepo.listCrawledPages(session.scope, auditId);
    const findings = await tenantRepo.listFindingsForAudit(
      session.scope,
      auditId,
    );

    return NextResponse.json({
      audit,
      pages,
      findings,
      severityDefinitions: SEVERITY_DEFINITIONS,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
