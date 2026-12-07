import { NextResponse, type NextRequest } from "../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  getRawSessionToken,
  readJsonBody,
  verifySameOrigin,
} from "../../../lib/http.js";
import { getServices } from "../../../lib/runtime.js";

const SwitchSchema = z.object({
  workspaceId: z.string().uuid("شناسه فضای کاری معتبر نیست."),
});

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "درخواست از مبدأ غیرمجاز رد شد.", code: "CSRF_FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const rawToken = await getRawSessionToken(request);
    if (!rawToken) {
      return NextResponse.json(
        { error: "نشست کاربری یافت نشد.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const body = await readJsonBody(request);
    const parsed = SwitchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "شناسه نامعتبر است.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 },
      );
    }

    const { authService } = await getServices();
    const updated = await authService.switchWorkspace(
      rawToken,
      parsed.data.workspaceId,
      extractRequestMeta(request),
    );

    return NextResponse.json({
      workspace: updated.workspace,
      role: updated.scope.role,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
