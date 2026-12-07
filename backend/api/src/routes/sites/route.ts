import { NextResponse, type NextRequest } from "../../lib/next-compat.js";
import {
  errorResponse,
  extractRequestMeta,
  getServerSession,
  readJsonBody,
  verifySameOrigin,
} from "../../lib/http.js";
import { getServices } from "../../lib/runtime.js";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { tenantRepo } = await getServices();
    const siteList = await tenantRepo.listSites(session.scope);
    return NextResponse.json({ sites: siteList });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: NextRequest) {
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

    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const { tenantRepo } = await getServices();
    const meta = extractRequestMeta(request);
    const created = await tenantRepo.createSite(
      session.scope,
      {
        baseUrl: String(body?.baseUrl ?? ""),
        verificationMethod:
          body?.verificationMethod === "http_file" ? "http_file" : "dns_txt",
        siteType:
          typeof body?.siteType === "string" && body.siteType.trim()
            ? body.siteType
            : "general",
      },
      meta.ipAddress,
    );

    return NextResponse.json({ site: created }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
