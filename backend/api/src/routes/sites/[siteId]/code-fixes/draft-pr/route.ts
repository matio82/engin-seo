import { NextResponse, type NextRequest } from "../../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  readJsonBody,
  verifySameOrigin,
} from "../../../../../lib/http.js";
import { getServices } from "../../../../../lib/runtime.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UuidSchema = z.string().uuid();

const CreateDraftPrSchema = z.object({
  fixIds: z.array(z.string().uuid()).min(1).max(10),
  baseBranch: z.string().trim().min(1).max(120).optional(),
});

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

    const rawBody = await readJsonBody(request);
    const parsed = CreateDraftPrSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "بین ۱ تا ۱۰ شناسه معتبر اصلاح برای ساخت Draft PR ارسال کنید.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { githubAppService } = await getServices();
    const result = await githubAppService.createDraftPullRequestForFixes(
      session.scope,
      siteId,
      {
        fixIds: parsed.data.fixIds,
        baseBranch: parsed.data.baseBranch,
        ipAddress,
      },
    );

    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
