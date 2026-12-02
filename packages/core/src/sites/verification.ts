import dns from "node:dns/promises";
import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { sites } from "../db/schema.js";
import type { TenantScope } from "../domain/types.js";
import { SecurityAuditLogger } from "../security/audit-log.js";
import { safeFetch, type SafeFetchOptions } from "../security/safe-fetch.js";
import { TenantError, TenantRepository } from "../tenants/repository.js";

export type ResolveTxtFn = (hostname: string) => Promise<string[][]>;

export interface VerifyDomainOptions {
  resolveTxt?: ResolveTxtFn;
  fetchOptions?: SafeFetchOptions;
  ipAddress?: string | null;
}

export interface VerifyDomainResult {
  verified: boolean;
  method: "dns_txt" | "http_file";
  checkedLocations: string[];
  messageFa: string;
  site: typeof sites.$inferSelect;
}

export const WELL_KNOWN_VERIFICATION_PATH = "/.well-known/seo-engine-verify.txt";

export class DomainVerificationService {
  private readonly tenantRepo: TenantRepository;
  private readonly auditLogger: SecurityAuditLogger;

  constructor(private readonly db: AppDatabase) {
    this.tenantRepo = new TenantRepository(db);
    this.auditLogger = new SecurityAuditLogger(db);
  }

  async verifySiteOwnership(
    scope: TenantScope,
    siteId: string,
    options: VerifyDomainOptions = {},
  ): Promise<VerifyDomainResult> {
    if (scope.role === "viewer") {
      throw new TenantError(
        "کاربر مشاهده‌گر مجاز به تأیید مالکیت دامنه نیست.",
        "FORBIDDEN",
        403,
      );
    }

    const site = await this.tenantRepo.getSite(scope, siteId);
    const checkedLocations: string[] = [];
    let verified = false;
    let messageFa = "";

    if (site.verificationMethod === "dns_txt") {
      const resolveTxt = options.resolveTxt ?? dns.resolveTxt;
      const hostCandidates = [
        `_seo-engine-verify.${site.domain}`,
        site.domain,
      ];

      for (const host of hostCandidates) {
        checkedLocations.push(`TXT ${host}`);
        try {
          const records = await resolveTxt(host);
          const flattened = records.map((chunks) => chunks.join("").trim());
          if (flattened.includes(site.verificationToken)) {
            verified = true;
            messageFa = `رکورد TXT معتبر روی ${host} یافت شد و مالکیت دامنه تأیید گردید.`;
            break;
          }
        } catch {
          // Continue to fallback TXT host; failure handled below
        }
      }

      if (!verified) {
        messageFa = `توکن تأیید در رکوردهای TXT برای ${hostCandidates.join(" یا ")} یافت نشد.`;
      }
    } else {
      const verifyUrl = new URL(
        WELL_KNOWN_VERIFICATION_PATH,
        site.baseUrl,
      ).toString();
      checkedLocations.push(verifyUrl);

      try {
        const res = await safeFetch(verifyUrl, {
          ...options.fetchOptions,
          maxBytes: 8192,
          timeoutMs: options.fetchOptions?.timeoutMs ?? 8000,
          maxRedirects: 3,
          accept: "text/plain,*/*;q=0.1",
        });

        const bodyText = res.body.toString("utf8").trim();
        if (res.statusCode === 200 && bodyText === site.verificationToken) {
          verified = true;
          messageFa = "فایل تأیید مالکیت با موفقیت خوانده و تطبیق داده شد.";
        } else {
          messageFa = `فایل تأیید در ${verifyUrl} مطابقت نداشت (کد وضعیت: ${res.statusCode}).`;
        }
      } catch (err) {
        messageFa = `خطا در دریافت فایل تأیید از ${verifyUrl}: ${
          err instanceof Error ? err.message : "خطای نامشخص"
        }`;
      }
    }

    const now = new Date();
    const [updatedSite] = await this.db
      .update(sites)
      .set({
        ownershipStatus: verified ? "verified" : "failed",
        verifiedAt: verified ? now : site.verifiedAt,
        updatedAt: now,
      })
      .where(
        and(eq(sites.id, site.id), eq(sites.workspaceId, scope.workspaceId)),
      )
      .returning();

    await this.auditLogger.record({
      workspaceId: scope.workspaceId,
      actorUserId: scope.userId,
      eventType: "site.verification_attempted",
      targetType: "site",
      targetId: site.id,
      metadata: {
        domain: site.domain,
        method: site.verificationMethod,
        verified,
        checkedLocations,
      },
      ipAddress: options.ipAddress ?? null,
    });

    return {
      verified,
      method: site.verificationMethod,
      checkedLocations,
      messageFa,
      site: updatedSite ?? site,
    };
  }
}
