import type { FindingDraft } from "../domain/types.js";
import {
  buildFindingFingerprint,
  deriveImpactScope,
  getOrBuildSiteSnapshot,
  type RuleEvaluationContext,
  type SeoRule,
} from "./types.js";

export const tech5xxErrorsRule: SeoRule = {
  id: "TECH_5XX_ERRORS",
  version: "1.1.0",
  category: "technical",
  description: "شناسایی خطاهای سرور (HTTP 5xx) و خطاهای شبکه/TLS پیش از دریافت پاسخ HTTP.",
  preconditions: ["صفحه در robots.txt مسدود نشده باشد", "وضعیت HTTP >= 500 یا fetchError غیرخالی باشد"],
  detectionLogic: "بررسی کد وضعیت HTTP و خطاهای شبکه ثبت‌شده در طول خزش.",
  falsePositiveConditions: ["محدودیت موقت فایروال یا خطای شبکه از IP مبدأ سرور خزنده"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const serverErrors = ctx.pages.filter(
      (p) => !p.blockedByRobots && p.statusCode !== null && p.statusCode >= 500,
    );
    const fetchFailures = ctx.pages.filter(
      (p) => !p.blockedByRobots && p.statusCode === null && p.fetchError !== null,
    );
    const findings: FindingDraft[] = [];

    if (serverErrors.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "site-http-5xx"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "خطاهای سرور (HTTP 5xx) در صفحات خزش‌شده",
        description: `تعداد ${serverErrors.length} آدرس هنگام خزش کد خطای سمت سرور (5xx) برگرداندند.`,
        diagnosticLogic:
          "بررسی وضعیت HTTP >= 500 برای آدرس‌های غیرمسدود در robots.txt.",
        impactScope: deriveImpactScope(serverErrors.length),
        affectedUrls: serverErrors.map((p) => p.url),
        affectedFiles: [],
        evidence: serverErrors.slice(0, 15).map((p) => ({
          kind: "http",
          location: p.url,
          summary: `پاسخ HTTP ${p.statusCode}`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "critical",
        seoImpact:
          "خطاهای سرور خزش را متوقف می‌کنند و در صورت تداوم باعث افت ایندکس صفحات می‌شوند.",
        remediation:
          "لاگ سرور و مسیرهای خراب را بررسی کنید تا تمام صفحات معتبر با وضعیت پایدار 200 پاسخ دهند.",
        limitations: null,
      });
    }

    if (fetchFailures.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(
          "TECH_CONNECTION_OR_TLS_ERRORS",
          "network-tls-failures",
        ),
        ruleId: "TECH_CONNECTION_OR_TLS_ERRORS",
        ruleVersion: "1.0.0",
        title: "خطای اتصال شبکه یا TLS پیش از دریافت پاسخ HTTP",
        description: `در ${fetchFailures.length} آدرس، اتصال شبکه/TLS پیش از دریافت وضعیت HTTP قطع شد یا به timeout رسید.`,
        diagnosticLogic:
          "بررسی صفحاتی که پاسخ HTTP دریافت نکرده‌اند (statusCode = null و fetchError غیرخالی).",
        impactScope: deriveImpactScope(fetchFailures.length),
        affectedUrls: fetchFailures.map((p) => p.url),
        affectedFiles: [],
        evidence: fetchFailures.slice(0, 15).map((p) => ({
          kind: "http",
          location: p.url,
          summary: `خطای اتصال: ${p.fetchError ?? "نامشخص"}`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "critical",
        seoImpact:
          "در صورت قطع اتصال یا محدودیت دسترسی CDN/فایروال برای خزنده‌ها، صفحات سایت قابل خزش نخواهند بود.",
        remediation:
          "پایداری TLS، فایروال/CDN و دسترسی خزنده به دامنه از مبدأ سرور اجرا را بررسی کنید.",
        limitations:
          "قطع اتصال TLS ممکن است ناشی از محدودیت شبکه مبدا اجرا (مثل VPN یا فیلترینگ CDN روی IP خارج/داخل) باشد، نه لزوماً خرابی سایت.",
      });
    }

    return findings;
  },
};

export const techBrokenInternalLinksRule: SeoRule = {
  id: "TECH_BROKEN_INTERNAL_LINKS",
  version: "1.0.0",
  category: "technical",
  description: "شناسایی صفحات داخلی با کد خطای 4xx (مانند 404) همراه با صفحات مبدأ لینک‌دهنده.",
  preconditions: ["صفحه در robots.txt مسدود نباشد", "کد وضعیت بین 400 تا 499 باشد"],
  detectionLogic: "تطبیق صفحات 4xx با گراف لینک ورودی (snapshot.inlinkSources).",
  falsePositiveConditions: ["آدرس‌های محافظت‌شده با احراز هویت (401/403) که نباید عمومی ایندکس شوند"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const snapshot = getOrBuildSiteSnapshot(ctx);
    const inlinkSources = snapshot.inlinkSources;
    const broken = ctx.pages.filter(
      (p) =>
        !p.blockedByRobots &&
        p.statusCode !== null &&
        p.statusCode >= 400 &&
        p.statusCode < 500,
    );
    if (broken.length === 0) return [];

    const affectedUrls = broken.map((p) => p.url);
    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "4xx-internal"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "لینک‌های داخلی شکسته (خطاهای 4xx / 404)",
        description: `تعداد ${broken.length} صفحه با وضعیت 4xx شناسایی شد که از داخل سایت به آن‌ها لینک داده شده یا در نقشه سایت وجود دارند.`,
        diagnosticLogic:
          "شناسایی صفحات خزش‌شده با کد وضعیت HTTP بین 400 تا 499 همراه با استخراج صفحات مبدأ لینک‌دهنده.",
        impactScope: deriveImpactScope(affectedUrls.length),
        affectedUrls,
        affectedFiles: [],
        evidence: broken.slice(0, 15).map((p) => {
          const sources = inlinkSources.get(p.normalizedUrl) ?? [];
          return {
            kind: "http",
            location: p.url,
            summary: `کد وضعیت ${p.statusCode} | تعداد لینک ورودی: ${p.inlinksCount}${
              sources.length > 0 ? ` | نمونه مبدأ: ${sources[0]}` : ""
            }`,
          };
        }),
        findingType: "definite",
        confidence: "high",
        severity: "high",
        seoImpact:
          "لینک‌های شکسته بودجه خزش را هدر می‌دهند، انتقال اعتبار داخلی را قطع می‌کنند و تجربه کاربر را خراب می‌کنند.",
        remediation:
          "لینک‌های داخلی منتهی به این آدرس‌ها را به مقصد صحیح اصلاح کنید یا در صورت حذف دائمی صفحه، ریدایرکت 301 به جایگزین مرتبط تنظیم کنید.",
        limitations: null,
      },
    ];
  },
};

export const techRedirectLoopOrChainRule: SeoRule = {
  id: "TECH_REDIRECT_LOOP_OR_LONG_CHAIN",
  version: "1.0.0",
  category: "technical",
  description: "شناسایی حلقه‌های ریدایرکت (310) و زنجیره‌های ریدایرکت طولانی (>= 2 گام).",
  preconditions: ["وجود redirectChain هنگام دنبال‌کردن هدر Location"],
  detectionLogic: "شمارش گام‌های redirectChain و تشخیص تکرار آدرس در چرخه.",
  falsePositiveConditions: ["ریدایرکت‌های وابسته به کوکی یا منطقه جغرافیایی خاص"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const loops = ctx.pages.filter((p) => p.statusCode === 310);
    const chains = ctx.pages.filter(
      (p) => p.statusCode !== 310 && p.redirectChain.length >= 2,
    );
    const findings: FindingDraft[] = [];

    if (loops.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "redirect-loop"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "حلقه ریدایرکت (Redirect Loop)",
        description: `در ${loops.length} آدرس حلقه ریدایرکت شناسایی شد که مانع رسیدن به پاسخ نهایی می‌شود.`,
        diagnosticLogic:
          "تکرار آدرس در زنجیره ریدایرکت حین دنبال کردن هدر Location.",
        impactScope: deriveImpactScope(loops.length),
        affectedUrls: loops.map((p) => p.requestedUrl),
        affectedFiles: [],
        evidence: loops.slice(0, 10).map((p) => ({
          kind: "http",
          location: p.requestedUrl,
          summary: `زنجیره ریدایرکت: ${p.redirectChain
            .map((h) => `${h.statusCode}:${h.url}`)
            .join(" -> ")}`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "critical",
        seoImpact:
          "خزنده‌ها و کاربران هرگز به محتوای صفحه نمی‌رسند و آدرس از ایندکس خارج می‌شود.",
        remediation:
          "قواعد ریدایرکت در تنظیمات سرور یا فریمورک را اصلاح کنید تا چرخه متوقف شده و به مقصد نهایی 200 برسد.",
        limitations: null,
      });
    }

    if (chains.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "redirect-chain"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "زنجیره ریدایرکت طولانی (۲ گام یا بیشتر)",
        description: `تعداد ${chains.length} آدرس پیش از رسیدن به مقصد نهایی، ۲ بار یا بیشتر ریدایرکت می‌شوند.`,
        diagnosticLogic:
          "بررسی تعداد گام‌های redirectChain >= 2 در طول دریافت HTTP.",
        impactScope: deriveImpactScope(chains.length),
        affectedUrls: chains.map((p) => p.requestedUrl),
        affectedFiles: [],
        evidence: chains.slice(0, 10).map((p) => ({
          kind: "http",
          location: p.requestedUrl,
          summary: `${p.redirectChain.length} گام ریدایرکت تا ${p.url}`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "high",
        seoImpact:
          "زنجیره‌های ریدایرکت سرعت بارگذاری را کاهش می‌دهند و بودجه خزش را هدر می‌دهند.",
        remediation:
          "هر ریدایرکت میانی را مستقیماً به آدرس نهایی متصل کنید و لینک‌های داخلی را نیز به‌روزرسانی کنید.",
        limitations: null,
      });
    }

    return findings;
  },
};

export const techInternalRedirectLinksRule: SeoRule = {
  id: "TECH_INTERNAL_REDIRECT_LINKS",
  version: "1.0.0",
  category: "technical",
  description: "شناسایی لینک‌های داخلی یا آدرس‌های sitemap که مستقیماً به یک ریدایرکت تک‌گام اشاره می‌کنند.",
  preconditions: ["دقیقاً ۱ گام در redirectChain بدون حلقه"],
  detectionLogic: "بررسی redirectChain.length === 1 و اتصال به لینک‌دهندگان مبدأ.",
  falsePositiveConditions: ["تغییر مسیرهای موقت کمپین یا انتقال دامنه جدید پیش از به‌روزرسانی قالب"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const snapshot = getOrBuildSiteSnapshot(ctx);
    const inlinkSources = snapshot.inlinkSources;
    const singleHopRedirects = ctx.pages.filter(
      (p) => p.redirectChain.length === 1 && p.statusCode !== 310,
    );
    if (singleHopRedirects.length === 0) return [];

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "single-hop-redirects"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "لینک‌های داخلی یا سایت‌مپ منتهی به ریدایرکت",
        description: `تعداد ${singleHopRedirects.length} آدرس با یک گام ریدایرکت (3xx) به مقصد دیگری هدایت می‌شوند.`,
        diagnosticLogic:
          "وجود دقیقاً ۱ گام ریدایرکت در redirectChain هنگام پیمایش آدرس‌های کشف‌شده.",
        impactScope: deriveImpactScope(singleHopRedirects.length),
        affectedUrls: singleHopRedirects.map((p) => p.requestedUrl),
        affectedFiles: [],
        evidence: singleHopRedirects.slice(0, 12).map((p) => {
          const hop = p.redirectChain[0]!;
          const sources = inlinkSources.get(p.normalizedUrl) ?? [];
          return {
            kind: "http",
            location: p.requestedUrl,
            summary: `${hop.statusCode} -> ${p.url}${
              sources.length > 0 ? ` | مبدأ: ${sources[0]}` : ""
            }`,
          };
        }),
        findingType: "definite",
        confidence: "high",
        severity: "medium",
        seoImpact:
          "لینک‌دهی داخلی به آدرس‌های ریدایرکت‌شونده باعث درخواست‌های اضافه و کاهش کارایی خزش می‌شود.",
        remediation:
          "لینک‌های داخلی و sitemap.xml را طوری اصلاح کنید که مستقیماً به آدرس نهایی (200) اشاره کنند.",
        limitations: null,
      },
    ];
  },
};

export const techInvalidExternalLinksRule: SeoRule = {
  id: "TECH_INVALID_EXTERNAL_LINKS",
  version: "1.0.0",
  category: "technical",
  description: "شناسایی لینک‌های خروجی خارجی با ساختار URL خراب یا غیرقابل‌تجزیه در صفحات خزش‌شده.",
  preconditions: ["صفحه وضعیت 200 HTML دارد و تگ <a> با نشانی http(s) یا // نامعتبر دارد"],
  detectionLogic: "استخراج hrefهای خارجی که هنگام تجزیه URL استاندارد با خطا مواجه می‌شوند.",
  falsePositiveConditions: ["لینک‌های قالب‌های داینامیک جایگزین‌نشده یا ویژگی‌های متادیتای غیراستاندارد"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const snapshot = getOrBuildSiteSnapshot(ctx);
    const affected = snapshot.profiles.filter(
      (p) => p.isHtml200 && p.links.invalidExternalLinks.length > 0,
    );
    if (affected.length === 0) return [];

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "malformed-external-href"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "لینک‌های خروجی با ساختار نشانی نامعتبر",
        description: `در ${affected.length} صفحه لینک‌های خروجی با ساختار URL نامعتبر شناسایی شد.`,
        diagnosticLogic:
          "بررسی hrefهای دارای پیشوند http/https یا // که ساختار URL معتبر ندارند.",
        impactScope: deriveImpactScope(affected.length),
        affectedUrls: affected.map((p) => p.page.url),
        affectedFiles: [],
        evidence: affected.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.page.url,
          declaredValue: p.links.invalidExternalLinks.join(" | "),
          reason: "نشانی لینک خارجی قابل پارس به URL استاندارد نیست.",
          summary: `لینک نامعتبر: ${p.links.invalidExternalLinks[0]}`,
        })),
        findingType: "definite",
        confidence: "high",
        confidenceReason: "خطای نحوی مستقیم در صفت href صفحه HTML مشاهده شده است.",
        severity: "low",
        seoImpact:
          "لینک‌های خراب تجربه کاربر و کیفیت خروجی صفحه را کاهش می‌دهند.",
        remediation:
          "نشانی‌های خارجی خراب را اصلاح یا حذف کنید تا فقط لینک‌های معتبر HTTP(S) منتشر شوند.",
        limitations: null,
      },
    ];
  },
};

export const TECHNICAL_RULES: SeoRule[] = [
  tech5xxErrorsRule,
  techBrokenInternalLinksRule,
  techRedirectLoopOrChainRule,
  techInternalRedirectLinksRule,
  techInvalidExternalLinksRule,
];
