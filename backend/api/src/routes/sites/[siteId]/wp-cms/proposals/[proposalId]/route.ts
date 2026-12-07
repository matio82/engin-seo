import { NextResponse, type NextRequest } from "../../../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  readJsonBody,
  verifySameOrigin,
} from "../../../../../../lib/http.js";
import { getServices } from "../../../../../../lib/runtime.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UuidSchema = z.string().uuid();

const ReviewWpProposalSchema = z.object({
  action: z.enum(["approve", "reject"]),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ siteId: string; proposalId: string }> },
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

    const { siteId, proposalId } = await context.params;
    if (
      !UuidSchema.safeParse(siteId).success ||
      !UuidSchema.safeParse(proposalId).success
    ) {
      return NextResponse.json(
        { error: "شناسه سایت یا پیشنهاد معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const rawBody = await readJsonBody(request);
    const parsed = ReviewWpProposalSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "عملیات بررسی معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { wpCmsService } = await getServices();
    const proposal = await wpCmsService.reviewProposal(
      session.scope,
      siteId,
      proposalId,
      {
        action: parsed.data.action,
        ipAddress,
      },
    );

    return NextResponse.json({ proposal });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ siteId: string; proposalId: string }> },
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

    const { siteId, proposalId } = await context.params;
    if (
      !UuidSchema.safeParse(siteId).success ||
      !UuidSchema.safeParse(proposalId).success
    ) {
      return NextResponse.json(
        { error: "شناسه سایت یا پیشنهاد معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { wpCmsService } = await getServices();
    const proposal = await wpCmsService.applyApprovedProposal(
      session.scope,
      siteId,
      proposalId,
      { ipAddress },
    );

    return NextResponse.json({ proposal });
  } catch (err) {
    return errorResponse(err);
  }
}
