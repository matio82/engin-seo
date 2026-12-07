import { NextResponse, type NextRequest } from "../../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  verifySameOrigin,
} from "../../../../../lib/http.js";
import { getServices } from "../../../../../lib/runtime.js";

const UuidSchema = z.string().uuid();

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(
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
    const session = await getServerSession(request);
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

    const { ipAddress } = extractRequestMeta(request);
    const { githubAppService } = await getServices();
    const result = await githubAppService.analyzeConnectedRepo(
      session.scope,
      siteId,
      { ipAddress },
    );
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
