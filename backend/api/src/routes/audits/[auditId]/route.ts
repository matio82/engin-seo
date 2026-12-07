import { NextResponse, type NextRequest } from "../../../lib/next-compat.js";
import { z } from "zod";
import { SEVERITY_DEFINITIONS } from "@seo-engine/core";
import { errorResponse, getServerSession } from "../../../lib/http.js";
import { getServices } from "../../../lib/runtime.js";

const UuidSchema = z.string().uuid();

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ auditId: string }> },
) {
  try {
    const session = await getServerSession(request);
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
