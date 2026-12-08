import { DATAFORSEO_LOCATION_PRESETS } from "@seo-engine/core";
import { NextResponse, type NextRequest } from "../../../lib/next-compat.js";
import { z } from "zod";
import {
  errorResponse,
  extractRequestMeta,
  readJsonBody,
  verifySameOrigin,
} from "../../../lib/http.js";
import { getServices } from "../../../lib/runtime.js";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DemoAnalyzeRequestSchema = z.object({
  url: z.string().trim().min(3).max(2048),
  locationCode: z.number().int().positive().optional(),
});

export async function GET() {
  try {
    const { demoService } = await getServices();
    return NextResponse.json({
      dataForSeoConfigured: demoService.isConfigured,
      locations: DATAFORSEO_LOCATION_PRESETS,
    });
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
    const rawBody = await readJsonBody(request);
    const parsed = DemoAnalyzeRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "نشانی وب‌سایت واردشده معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const { demoService } = await getServices();
    const result = await demoService.analyzeInstantDemo({
      targetUrl: parsed.data.url,
      locationCode: parsed.data.locationCode,
      ipAddress,
    });

    return NextResponse.json({ result });
  } catch (err) {
    return errorResponse(err);
  }
}
