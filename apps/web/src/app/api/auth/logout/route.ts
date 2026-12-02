import { NextResponse, type NextRequest } from "next/server";
import {
  clearSessionCookie,
  errorResponse,
  extractRequestMeta,
  getRawSessionToken,
  verifySameOrigin,
} from "@/lib/http";
import { getServices } from "@/lib/runtime";

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "درخواست از مبدأ غیرمجاز رد شد.", code: "CSRF_FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const rawToken = await getRawSessionToken();
    const { authService } = await getServices();
    await authService.logout(rawToken, extractRequestMeta(request));
    const response = NextResponse.json({ ok: true });
    clearSessionCookie(response, request);
    return response;
  } catch (err) {
    return errorResponse(err);
  }
}
