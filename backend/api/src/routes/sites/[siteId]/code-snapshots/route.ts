import { NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  verifySameOrigin,
} from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

const UuidSchema = z.string().uuid();

export const dynamic = "force-dynamic";
export const maxDuration = 300;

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

    const { tenantRepo } = await getServices();
    const snapshots = await tenantRepo.listCodeSnapshotsForSite(
      session.scope,
      siteId,
    );
    return NextResponse.json({ snapshots });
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

    const formData = await request.formData();
    const fileEntry = formData.get("file");
    const preferredFrameworkEntry = formData.get("framework");

    if (!(fileEntry instanceof File)) {
      return NextResponse.json(
        { error: "لطفاً یک فایل ZIP معتبر بارگذاری کنید.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    if (!fileEntry.name.toLowerCase().endsWith(".zip")) {
      return NextResponse.json(
        { error: "فقط فایل با پسوند .zip مجاز است.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const maxBytes = session.workspace.maxZipSizeMb * 1024 * 1024;
    if (fileEntry.size > maxBytes) {
      return NextResponse.json(
        {
          error: `حجم فایل از سقف مجاز فضای کاری (${session.workspace.maxZipSizeMb}MB) بیشتر است.`,
          code: "ARCHIVE_TOO_LARGE",
        },
        { status: 413 },
      );
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const zipBuffer = Buffer.from(arrayBuffer);

    const { analyzeZipService } = await getServices();
    const meta = extractRequestMeta(request);
    const analyzeOpts: { preferredFramework?: string; ipAddress?: string | null } =
      { ipAddress: meta.ipAddress };
    if (
      typeof preferredFrameworkEntry === "string" &&
      preferredFrameworkEntry.trim() &&
      preferredFrameworkEntry !== "auto"
    ) {
      analyzeOpts.preferredFramework = preferredFrameworkEntry.trim();
    }

    const result = await analyzeZipService.analyzeArchiveBuffer(
      session.scope,
      siteId,
      zipBuffer,
      analyzeOpts,
    );

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
