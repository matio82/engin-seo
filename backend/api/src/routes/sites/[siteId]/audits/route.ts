import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { after, NextResponse, type NextRequest } from "../../../../lib/next-compat.js";
import { z } from "zod";
import { audits, SeoCrawlerService } from "@seo-engine/core";
import {
  errorResponse,
  getServerSession,
  readJsonBody,
  verifySameOrigin,
} from "../../../../lib/http.js";
import { getServices } from "../../../../lib/runtime.js";

const UuidSchema = z.string().uuid();
const StartAuditBodySchema = z
  .object({
    maxDepth: z.number().int().min(0).max(10).optional(),
  })
  .optional();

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
    const auditList = await tenantRepo.listAuditsForSite(session.scope, siteId);
    return NextResponse.json({ audits: auditList });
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

    let rawBody: unknown = undefined;
    const contentLength = request.headers.get("content-length");
    if (contentLength && Number.parseInt(contentLength, 10) > 0) {
      rawBody = await readJsonBody(request);
    }
    const parsedBody = StartAuditBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: "تنظیمات بررسی معتبر نیست.", code: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }

    const { conn, tenantRepo, jobQueue } = await getServices();
    const createdAudit = await tenantRepo.createQueuedAudit(
      session.scope,
      siteId,
      "manual",
    );

    try {
      const enqueueResult = await jobQueue.enqueue(session.scope, {
        siteId,
        jobType: "crawl_site",
        dedupKey: `crawl:${siteId}`,
        payload: {
          auditId: createdAudit.id,
          siteId,
          userId: session.user.id,
          role: session.scope.role,
          maxDepth: parsedBody.data?.maxDepth ?? 5,
        },
      });

      if (!enqueueResult.enqueued) {
        await conn.db
          .delete(audits)
          .where(
            and(
              eq(audits.id, createdAudit.id),
              eq(audits.status, "queued"),
            ),
          );
        return NextResponse.json(
          {
            error: "یک بررسی فعال برای این سایت در صف یا در حال اجراست.",
            code: "DUPLICATE_ACTIVE_JOB",
            jobId: enqueueResult.job.id,
          },
          { status: 409 },
        );
      }

      const inlineExecutionEnabled =
        process.env.NODE_ENV !== "test" &&
        (process.env.SERVERLESS_INLINE_CRAWL === "true" ||
          (process.env.VERCEL === "1" &&
            process.env.SERVERLESS_INLINE_CRAWL !== "false"));

      if (inlineExecutionEnabled) {
        const scopeCopy = { ...session.scope };
        const auditId = createdAudit.id;
        const jobId = enqueueResult.job.id;
        const maxDepth = parsedBody.data?.maxDepth ?? 5;
        const parsedCap = Number.parseInt(
          process.env.SERVERLESS_CRAWL_MAX_PAGES ?? "80",
          10,
        );
        const maxPagesOverride =
          Number.isFinite(parsedCap) && parsedCap > 0 ? parsedCap : 80;

        after(async () => {
          const workerId = `serverless-after-${crypto.randomUUID().slice(0, 8)}`;
          try {
            const services = await getServices();
            const claimed = await services.jobQueue.claimById(jobId, workerId);
            if (!claimed) {
              return;
            }
            const crawler = new SeoCrawlerService(services.conn.db);
            try {
              await crawler.crawlSite(scopeCopy, siteId, {
                existingAuditId: auditId,
                maxDepth,
                maxPagesOverride,
                maxDurationMs: 220_000,
              });
              await services.jobQueue.complete(jobId, workerId);
            } catch (err) {
              const message =
                err instanceof Error ? err.message : "Serverless crawl failed";
              await services.jobQueue.fail(jobId, workerId, message);
            }
          } catch (outerErr) {
            console.error(
              "Serverless after() crawl execution failed:",
              outerErr instanceof Error ? outerErr.message : outerErr,
            );
          }
        });
      }

      return NextResponse.json(
        {
          audit: createdAudit,
          job: enqueueResult.job,
          executionMode: inlineExecutionEnabled
            ? "serverless_inline"
            : "worker_queue",
        },
        { status: 202 },
      );
    } catch (err) {
      await conn.db
        .delete(audits)
        .where(
          and(
            eq(audits.id, createdAudit.id),
            eq(audits.status, "queued"),
          ),
        );
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}
