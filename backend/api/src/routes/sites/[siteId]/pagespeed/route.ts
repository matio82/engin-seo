import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  readJsonBody,
  verifySameOrigin,
} from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const UuidSchema = z.string().uuid();

const RunPageSpeedSchema = z
  .object({
    targetUrl: z.string().trim().max(2048).optional(),
    strategies: z.array(z.enum(["mobile", "desktop"])).min(1).max(2).optional(),
  })
  .optional();

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ siteId: string }> },
) {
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

    const { pageSpeedService } = await getServices();
    const overview = await pageSpeedService.getSiteOverview(
      session.scope,
      siteId,
    );
    return NextResponse.json(overview);
  } catch (err) {
    return errorResponse(err);
  }
}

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

    let rawBody: unknown = undefined;
    const contentLength = request.headers.get("content-length");
    if (contentLength && Number.parseInt(contentLength, 10) > 0) {
      rawBody = await readJsonBody(request);
    }
    const parsed = RunPageSpeedSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "ورودی سنجش PageSpeed معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { pageSpeedService } = await getServices();
    const result = await pageSpeedService.measureSite(session.scope, siteId, {
      targetUrl: parsed.data?.targetUrl,
      strategies: parsed.data?.strategies,
      ipAddress,
    });

    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
