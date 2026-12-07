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

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UuidSchema = z.string().uuid();

const CreateCompetitorBenchmarkSchema = z.object({
  competitorUrl: z.string().trim().min(4).max(2048),
  ownTargetUrl: z.string().trim().max(2048).optional(),
});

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

    const { competitorService } = await getServices();
    const benchmarks = await competitorService.listBenchmarks(
      session.scope,
      siteId,
    );
    return NextResponse.json({ benchmarks });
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

    const rawBody = await readJsonBody(request);
    const parsed = CreateCompetitorBenchmarkSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "نشانی صفحه رقیب معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { competitorService } = await getServices();
    const benchmark = await competitorService.benchmarkCompetitor(
      session.scope,
      siteId,
      {
        competitorUrl: parsed.data.competitorUrl,
        ownTargetUrl: parsed.data.ownTargetUrl,
        ipAddress,
      },
    );

    return NextResponse.json({ benchmark });
  } catch (err) {
    return errorResponse(err);
  }
}
