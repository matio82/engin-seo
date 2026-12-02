import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  readJsonBody,
  verifySameOrigin,
} from "@/lib/http";
import { getServices } from "@/lib/runtime";

const UuidSchema = z.string().uuid();

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ siteId: string }> },
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "درخواست از مبدأ غیرمجاز رد شد.", code: "CSRF_FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const session = await getServerSession();
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { siteId } = await context.params;
    if (!UuidSchema.safeParse(siteId).success) {
      return NextResponse.json(
        { error: "شناسه سایت معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const { tenantRepo } = await getServices();
    const meta = extractRequestMeta(request);

    const updated = await tenantRepo.updateSiteSchedule(
      session.scope,
      siteId,
      {
        scheduleInterval: String(body?.scheduleInterval ?? "") as
          | "manual"
          | "daily"
          | "weekly",
      },
      meta.ipAddress,
    );

    return NextResponse.json({ site: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
