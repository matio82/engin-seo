import { NextResponse, type NextRequest } from "../../../lib/next-compat.js";
import {
  attachSessionCookie,
  errorResponse,
  extractRequestMeta,
  readJsonBody,
  verifySameOrigin,
} from "../../../lib/http.js";
import { getServices } from "../../../lib/runtime.js";

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "درخواست از مبدأ غیرمجاز رد شد.", code: "CSRF_FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const { authService } = await getServices();
    const { token, context } = await authService.register(
      {
        email: String(body?.email ?? ""),
        password: String(body?.password ?? ""),
        fullName: String(body?.fullName ?? ""),
        workspaceName: String(body?.workspaceName ?? ""),
      },
      extractRequestMeta(request),
    );

    const response = NextResponse.json(
      { user: context.user, workspace: context.workspace, role: context.scope.role },
      { status: 201 },
    );
    attachSessionCookie(response, token, request);
    return response;
  } catch (err) {
    return errorResponse(err);
  }
}
