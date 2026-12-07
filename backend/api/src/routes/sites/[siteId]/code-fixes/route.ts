import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { z } from "zod";
import { errorResponse, getServerSession } from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

export const dynamic = "force-dynamic";

const UuidSchema = z.string().uuid();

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

    const limitParam = request.nextUrl.searchParams.get("limit");
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : 30;
    const limit = Number.isFinite(parsedLimit) ? parsedLimit : 30;

    const { codeFixService } = await getServices();
    const proposals = await codeFixService.listFixesForSite(
      session.scope,
      siteId,
      limit,
    );
    return NextResponse.json({ proposals });
  } catch (err) {
    return errorResponse(err);
  }
}
