import { NextResponse, type NextRequest } from "../../../lib/next-compat.js";
import { z } from "zod";
import { GSC_OAUTH_NONCE_COOKIE } from "../../sites/[siteId]/gsc/route.js";
import {
  errorResponse,
  extractRequestMeta,
  readJsonBody,
  shouldUseSecureCookies,
  verifySameOrigin,
} from "../../../lib/http.js";
import { getServices } from "../../../lib/runtime.js";

const ActionSchema = z.object({
  action: z.enum(["start_gsc", "verify_domain"]),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await context.params;
    const { siteOnboardingService } = await getServices();
    const view = await siteOnboardingService.getPublicInviteView(
      decodeURIComponent(token),
    );
    return NextResponse.json({ invite: view });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "درخواست از مبدأ غیرمجاز رد شد.", code: "CSRF_FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const { token } = await context.params;
    const decodedToken = decodeURIComponent(token);
    const parsed = ActionSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "عملیات درخواستی معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { siteOnboardingService } = await getServices();

    if (parsed.data.action === "start_gsc") {
      const { authUrl, nonce } =
        await siteOnboardingService.startInviteGscOAuth(
          decodedToken,
          ipAddress,
        );

      const response = NextResponse.json({ authUrl });
      response.cookies.set(GSC_OAUTH_NONCE_COOKIE, nonce, {
        httpOnly: true,
        sameSite: "lax",
        secure: shouldUseSecureCookies(request),
        path: "/api/integrations/gsc/callback",
        maxAge: 900,
      });
      return response;
    }

    const verification = await siteOnboardingService.verifyDomainViaInvite(
      decodedToken,
      ipAddress,
    );
    return NextResponse.json(verification);
  } catch (err) {
    return errorResponse(err);
  }
}
