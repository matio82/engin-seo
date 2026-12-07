import { MVP_CAPABILITY_FLAGS } from "@seo-engine/core";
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

const UuidSchema = z.string().uuid();

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PostAiRequestSchema = z.object({
  taskType: z.string().trim().min(1).max(64),
  forceRefresh: z.boolean().optional(),
  modelName: z.string().trim().min(1).max(64).optional(),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ auditId: string }> },
) {
  try {
    const session = await getServerSession(request);
    if (!session) {
      return NextResponse.json(
        { error: "لطفاً وارد شوید.", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    const { auditId } = await context.params;
    if (!UuidSchema.safeParse(auditId).success) {
      return NextResponse.json(
        { error: "شناسه بررسی معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { guardedAiService } = await getServices();
    const data = await guardedAiService.listAnalysesForAudit(
      session.scope,
      auditId,
    );

    return NextResponse.json({
      ...data,
      aiCapabilityEnabled: MVP_CAPABILITY_FLAGS.aiAnalysis,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ auditId: string }> },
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

    const { auditId } = await context.params;
    if (!UuidSchema.safeParse(auditId).success) {
      return NextResponse.json(
        { error: "شناسه بررسی معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const rawBody = await readJsonBody(request);
    const parsedBody = PostAiRequestSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          error: "ساختار درخواست تحلیل هوش مصنوعی معتبر نیست.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 },
      );
    }

    const { ipAddress } = extractRequestMeta(request);
    const runOptions: {
      ipAddress: string | null;
      forceRefresh?: boolean;
      modelName?: string;
    } = {
      ipAddress,
    };
    if (parsedBody.data.forceRefresh !== undefined) {
      runOptions.forceRefresh = parsedBody.data.forceRefresh;
    }
    if (parsedBody.data.modelName !== undefined) {
      runOptions.modelName = parsedBody.data.modelName;
    }

    const { guardedAiService } = await getServices();
    const result = await guardedAiService.runTask(
      session.scope,
      auditId,
      parsedBody.data.taskType,
      runOptions,
    );

    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
