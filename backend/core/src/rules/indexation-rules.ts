import type { FindingDraft } from "../domain/types.js";
import {
  PAGE_TYPE_LABELS_FA,
  classifyPageTypeAndIntent,
  type SeoPageType,
} from "../crawler/page-classifier.js";
import {
  buildFindingFingerprint,
  deriveImpactScope,
  formatTechStackContextNote,
  getOrBuildSiteSnapshot,
  isRootPageUrl,
  type CrawledPageRecord,
  type RuleEvaluationContext,
  type SeoRule,
} from "./types.js";

export const indexSitemapBlockedByRobotsRule: SeoRule = {
  id: "INDEX_SITEMAP_URL_BLOCKED_BY_ROBOTS",
  version: "1.1.0",
  category: "indexation",
  description: "شناسایی آدرس‌های موجود در sitemap.xml که هم‌زمان توسط robots.txt مسدود شده‌اند.",
  preconditions: ["وجود فایل sitemap.xml و robots.txt خزش‌شده"],
  detectionLogic: "تقاطع صفحات دارای inSitemap=true و blockedByRobots=true",
  falsePositiveConditions: ["عمدی بودن مسدودسازی برای ربات عمومی در حالی که URL در سایت‌مپ قدیمی باقی مانده است"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const blockedInSitemap = ctx.pages.filter(
      (p) => p.inSitemap && p.blockedByRobots,
    );
    if (blockedInSitemap.length === 0) return [];

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "sitemap-vs-robots"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "تضاد میان sitemap.xml و robots.txt (آدرس سایت‌مپ مسدود شده است)",
        description: `تعداد ${blockedInSitemap.length} آدرس در sitemap.xml قرار دارند اما هم‌زمان توسط قوانین robots.txt مسدود شده‌اند.`,
        diagnosticLogic:
          "تقاطع آدرس‌های موجود در sitemap (inSitemap=true) با وضعیت مسدودشده در robots.txt (blockedByRobots=true).",
        impactScope: deriveImpactScope(blockedInSitemap.length),
        affectedUrls: blockedInSitemap.map((p) => p.url),
        affectedFiles: [],
        evidence: blockedInSitemap.slice(0, 12).map((p) => ({
          kind: "robots",
          location: p.url,
          summary: `قانون مسدودکننده: ${p.robotsMatchedRule ?? "Disallow"}`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "critical",
        seoImpact:
          "این تضاد سیگنال متناقض به موتورهای جستجو می‌فرستد: صفحه برای ایندکس معرفی شده اما اجازه خزش ندارد.",
        remediation:
          "اگر صفحه باید ایندکس شود، قانون Disallow متناظر را در robots.txt اصلاح کنید؛ وگرنه آدرس را از sitemap.xml حذف کنید." +
          formatTechStackContextNote(
            ctx.detectedTechHints,
            "فایل‌های app/robots.ts یا app/sitemap.ts را بررسی کنید.",
          ),
        limitations: null,
      },
    ];
  },
};

export const indexSitemapNon200OrNoindexRule: SeoRule = {
  id: "INDEX_SITEMAP_NON_200_OR_NOINDEX",
  version: "1.0.0",
  category: "indexation",
  description: "شناسایی URLهای موجود در sitemap.xml که وضعیت سالم 200 قابل ایندکس ندارند.",
  preconditions: ["inSitemap=true", "در robots.txt مسدود نباشد"],
  detectionLogic: "بررسی وضعیت کد >= 300، ریدایرکت، noindex یا canonical غیرخودارجاع برای URLهای سایت‌مپ.",
  falsePositiveConditions: ["سایت‌مپ کش‌شده قدیمی پیش از بازسازی خودکار CMS"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const invalidInSitemap = ctx.pages.filter(
      (p) =>
        p.inSitemap &&
        !p.blockedByRobots &&
        ((p.statusCode !== null && p.statusCode >= 300) ||
          p.redirectChain.length > 0 ||
          p.indexability === "noindex" ||
          p.indexability === "canonicalized"),
    );
    if (invalidInSitemap.length === 0) return [];

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "sitemap-unhealthy-urls"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "وجود آدرس‌های غیرقابل ایندکس، ریدایرکتی یا خطادار در sitemap.xml",
        description: `تعداد ${invalidInSitemap.length} آدرس داخل sitemap.xml وضعیت سالم 200 و قابل ایندکس ندارند (کد 3xx/4xx/5xx، noindex یا canonical به صفحه دیگر).`,
        diagnosticLogic:
          "بررسی صفحات دارای inSitemap=true که دارای کد غیر ۲۰۰، ریدایرکت، noindex یا canonical غیرخودارجاع هستند.",
        impactScope: deriveImpactScope(invalidInSitemap.length),
        affectedUrls: invalidInSitemap.map((p) => p.url),
        affectedFiles: [],
        evidence: invalidInSitemap.slice(0, 12).map((p) => ({
          kind: "sitemap",
          location: p.requestedUrl,
          summary: `کد: ${p.statusCode ?? "خطا"} | ریدایرکت: ${p.redirectChain.length} | وضعیت: ${p.indexability}`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "high",
        seoImpact:
          "sitemap.xml باید فقط شامل آدرس‌های canonical و قابل ایندکس (200) باشد؛ وجود آدرس‌های ناسالم بودجه خزش و اعتبار sitemap را کاهش می‌دهد.",
        remediation:
          "آدرس‌های ریدایرکتی، خطادار یا دارای noindex را از تولیدکننده sitemap حذف کرده و فقط URL نهایی canonical را قرار دهید.",
        limitations: null,
      },
    ];
  },
};

export const indexMissingOrMalformedSitemapRobotsRule: SeoRule = {
  id: "INDEX_MISSING_OR_MALFORMED_SITEMAP_OR_ROBOTS",
  version: "1.0.0",
  category: "indexation",
  description: "شناسایی نبود robots.txt، نبود sitemap.xml یا خطاهای ساختاری XML در نقشه سایت.",
  preconditions: ["تلاش برای واکشی /robots.txt و فایل‌های sitemap معرفی‌شده"],
  detectionLogic: "بررسی robotsFound و sitemapErrors و sitemapUrlsFound === 0 در crawlMetadata.",
  falsePositiveConditions: ["مسیر غیراستاندارد sitemap که در robots.txt ثبت نشده باشد"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const findings: FindingDraft[] = [];

    if (!ctx.crawlMetadata.robotsFound) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "missing-robots"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "عدم وجود فایل robots.txt معتبر",
        description:
          "در مسیر /robots.txt فایل معتبری با وضعیت 2xx یافت نشد.",
        diagnosticLogic:
          "درخواست GET به /robots.txt وضعیت موفق 2xx برنگرداند.",
        impactScope: "multi_page",
        affectedUrls: [`${ctx.siteBaseUrl}/robots.txt`],
        affectedFiles: [],
        evidence: [
          {
            kind: "robots",
            location: `${ctx.siteBaseUrl}/robots.txt`,
            summary:
              ctx.crawlMetadata.robotsFetchError ??
              "فایل robots.txt در دسترس نیست یا کد 200 برنگردانده است.",
          },
        ],
        findingType: "probable",
        confidence: "high",
        severity: "low",
        seoImpact:
          "بدون robots.txt امکان هدایت دقیق خزنده‌ها، مسدودسازی مسیرهای غیرضروری و اعلام مسیر sitemap وجود ندارد.",
        remediation:
          "یک فایل استاندارد robots.txt در ریشه سایت قرار دهید و مسیر sitemap.xml را در آن معرفی کنید." +
          formatTechStackContextNote(
            ctx.detectedTechHints,
            "می‌توانید از app/robots.ts استفاده کنید.",
          ),
        limitations: null,
      });
    }

    if (ctx.crawlMetadata.sitemapErrors.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "malformed-sitemap"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "خطای ساختار یا آدرس نامعتبر در sitemap.xml",
        description: `هنگام تجزیه sitemap.xml تعداد ${ctx.crawlMetadata.sitemapErrors.length} خطای ساختاری یا دامنه نامعتبر مشاهده شد.`,
        diagnosticLogic:
          "خطای تجزیه XML یا وجود آدرس خارج از مبدأ سایت در فایل sitemap.",
        impactScope: "multi_page",
        affectedUrls: [`${ctx.siteBaseUrl}/sitemap.xml`],
        affectedFiles: [],
        evidence: ctx.crawlMetadata.sitemapErrors.slice(0, 10).map((err) => ({
          kind: "sitemap",
          location: `${ctx.siteBaseUrl}/sitemap.xml`,
          summary: err,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "high",
        seoImpact:
          "خطای ساختاری در sitemap ممکن است باعث نادیده‌گرفتن بخشی یا کل نقشه سایت توسط موتور جستجو شود.",
        remediation:
          "ساختار XML سایت‌مپ را مطابق استاندارد sitemaps.org اصلاح کنید و مطمئن شوید همه تگ‌های <loc> متعلق به همین دامنه و معتبر هستند.",
        limitations: null,
      });
    } else if (ctx.crawlMetadata.sitemapUrlsFound === 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "missing-sitemap"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "عدم کشف URL معتبر در sitemap.xml",
        description:
          "هیچ نقشه سایت معتبری با آدرس‌های فعال در مسیر robots.txt یا /sitemap.xml یافت نشد.",
        diagnosticLogic:
          "تعداد URLهای استخراج‌شده از sitemap برابر صفر بوده است.",
        impactScope: "multi_page",
        affectedUrls: [`${ctx.siteBaseUrl}/sitemap.xml`],
        affectedFiles: [],
        evidence: [
          {
            kind: "sitemap",
            location: `${ctx.siteBaseUrl}/sitemap.xml`,
            summary: "sitemapUrlsFound = 0",
          },
        ],
        findingType: "probable",
        confidence: "high",
        severity: "medium",
        seoImpact:
          "نبود نقشه سایت، کشف صفحات جدید یا کم‌لینک را برای موتورهای جستجو کندتر می‌کند.",
        remediation:
          "یک sitemap.xml معتبر شامل صفحات اصلی و قابل ایندکس ایجاد کرده و آن را در robots.txt معرفی کنید.",
        limitations: null,
      });
    }

    return findings;
  },
};

function classifyNoindexSource(p: CrawledPageRecord): "meta" | "x_robots" | "both" {
  const hasMeta = Boolean(p.metaRobots && /\b(?:noindex|none)\b/i.test(p.metaRobots));
  const hasHeader = Boolean(p.xRobotsTag && /\b(?:noindex|none)\b/i.test(p.xRobotsTag));
  if (hasMeta && hasHeader) return "both";
  if (hasHeader) return "x_robots";
  return "meta";
}

function formatNoindexSourceLabelFa(source: "meta" | "x_robots" | "both"): string {
  switch (source) {
    case "both":
      return "هر دو (meta robots و هدر X-Robots-Tag)";
    case "x_robots":
      return "فقط هدر HTTP (X-Robots-Tag)";
    default:
      return "فقط تگ HTML (meta robots)";
  }
}

export const indexNoindexPagesRule: SeoRule = {
  id: "INDEX_NOINDEX_ON_PAGES",
  version: "1.1.0",
  category: "indexation",
  description:
    "شناسایی دستور noindex در صفحه اصلی (بحرانی) یا صفحات غیرریشه با تفکیک دقیق منبع (meta در مقابل X-Robots-Tag) و گروه‌بندی بر اساس نوع/قالب صفحه.",
  preconditions: ["وجود noindex در meta[name=robots] یا هدر X-Robots-Tag"],
  detectionLogic:
    "تفکیک صفحه اصلی از صفحات داخلی دارای indexability === 'noindex' همراه با مشخص‌کردن منبع (HTML meta یا HTTP X-Robots-Tag) و دسته‌بندی نوع صفحه.",
  falsePositiveConditions: ["noindex عمدی در صفحات فیلترشده، سبد خرید یا صفحات خصوصی کاربران"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const noindexPages = ctx.pages.filter((p) => p.indexability === "noindex");
    if (noindexPages.length === 0) return [];

    const rootNoindex = noindexPages.filter((p) =>
      isRootPageUrl(p.normalizedUrl, ctx.siteBaseUrl),
    );
    const otherNoindex = noindexPages.filter(
      (p) => !isRootPageUrl(p.normalizedUrl, ctx.siteBaseUrl),
    );
    const findings: FindingDraft[] = [];

    if (rootNoindex.length > 0) {
      const rootPage = rootNoindex[0]!;
      const rootSrc = classifyNoindexSource(rootPage);
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "root-noindex"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "مسدودسازی ایندکس صفحه اصلی سایت با دستور noindex",
        description: `صفحه اصلی وب‌سایت از طریق ${formatNoindexSourceLabelFa(rootSrc)} دارای دستور noindex است و از نتایج جستجو حذف می‌شود.`,
        diagnosticLogic:
          "وجود meta robots یا هدر X-Robots-Tag شامل noindex در آدرس ریشه سایت.",
        impactScope: "single_page",
        affectedUrls: [rootPage.url],
        affectedFiles: [],
        evidence: [
          {
            kind: rootSrc === "x_robots" ? "http" : "html",
            location: rootPage.url,
            summary: `منبع: ${formatNoindexSourceLabelFa(rootSrc)} | metaRobots=${rootPage.metaRobots ?? "ندارد"} | X-Robots-Tag=${rootPage.xRobotsTag ?? "ندارد"}`,
          },
        ],
        findingType: "definite",
        confidence: "high",
        severity: "critical",
        seoImpact:
          "ایندکس نشدن صفحه اصلی مستقیماً حضور برند و مهم‌ترین صفحه سایت در گوگل را از بین می‌برد.",
        remediation:
          rootSrc === "x_robots"
            ? "هدر HTTP `X-Robots-Tag: noindex` را در تنظیمات وب‌سرور، CDN یا فایل کانفیگ (مثل next.config) حذف کنید."
            : "تگ meta robots یا هدر X-Robots-Tag مربوط به محیط آزمایشی (staging) را در صفحه اصلی حذف یا به index تغییر دهید.",
        limitations: null,
      });
    }

    if (otherNoindex.length > 0) {
      const snapshot = getOrBuildSiteSnapshot(ctx);
      let metaOnlyCount = 0;
      let xRobotsOnlyCount = 0;
      let bothCount = 0;
      const typeCounts = new Map<SeoPageType, number>();

      for (const p of otherNoindex) {
        const src = classifyNoindexSource(p);
        if (src === "both") bothCount += 1;
        else if (src === "x_robots") xRobotsOnlyCount += 1;
        else metaOnlyCount += 1;

        const pt =
          snapshot.byNormalizedUrl.get(p.normalizedUrl)?.classification.pageType ??
          classifyPageTypeAndIntent({
            url: p.url,
            isRoot: false,
            structuredDataTypes: p.structuredDataTypes,
            title: p.title,
          }).pageType;
        typeCounts.set(pt, (typeCounts.get(pt) ?? 0) + 1);
      }

      const sourceParts: string[] = [];
      if (metaOnlyCount > 0) sourceParts.push(`${metaOnlyCount} مورد از تگ HTML meta robots`);
      if (xRobotsOnlyCount > 0) sourceParts.push(`${xRobotsOnlyCount} مورد از هدر X-Robots-Tag`);
      if (bothCount > 0) sourceParts.push(`${bothCount} مورد در هر دو`);

      const groupParts = Array.from(typeCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([pt, count]) => `${count} صفحه ${PAGE_TYPE_LABELS_FA[pt]}`);

      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "non-root-noindex"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "صفحات غیرریشه دارای دستور noindex (نیازمند بررسی عمدی بودن)",
        description: `تعداد ${otherNoindex.length} صفحه دارای دستور noindex هستند (${sourceParts.join("، ")}). تفکیک قالب/نوع صفحه: ${groupParts.join("، ")}. اگر صفحات عمومی/تجاری هستند مانع ایندکس می‌شوند و اگر صفحات خصوصی/فیلترشده هستند مشکل محسوب نمی‌شوند.`,
        diagnosticLogic:
          "شناسایی دستور noindex در صفحات غیر از صفحه اصلی به همراه تفکیک منبع HTTP/HTML و نوع صفحه؛ قضاوت قطعی نیازمند بررسی هدف تجاری است.",
        impactScope: deriveImpactScope(otherNoindex.length),
        affectedUrls: otherNoindex.map((p) => p.url),
        affectedFiles: [],
        evidence: otherNoindex.slice(0, 12).map((p) => {
          const src = classifyNoindexSource(p);
          const pt =
            snapshot.byNormalizedUrl.get(p.normalizedUrl)?.classification.pageType ??
            classifyPageTypeAndIntent({
              url: p.url,
              isRoot: false,
              structuredDataTypes: p.structuredDataTypes,
              title: p.title,
            }).pageType;
          return {
            kind: src === "x_robots" ? "http" : "html",
            location: p.url,
            summary: `نوع: ${PAGE_TYPE_LABELS_FA[pt]} | منبع: ${formatNoindexSourceLabelFa(src)} | metaRobots=${p.metaRobots ?? "ندارد"} | X-Robots-Tag=${p.xRobotsTag ?? "ندارد"}`,
          };
        }),
        findingType: "needs_human_review",
        confidence: "medium",
        severity: "medium",
        seoImpact:
          "در صورتی که صفحات مهم یا دسته‌بندی‌ها سهواً noindex شده باشند، ترافیک ارگانیک آن‌ها از دست می‌رود.",
        remediation:
          "فهرست را بر اساس نوع صفحه مرور کنید: برای صفحات تجاری/دسته‌بندی هدفمند، منبع مشخص‌شده (`meta robots` یا هدر `X-Robots-Tag`) را به `index, follow` تغییر دهید؛ برای صفحات فیلترشده یا کاربری، `noindex` را حفظ و آن‌ها را از `sitemap.xml` خارج کنید.",
        limitations:
          "تشخیص اینکه noindex روی صفحات غیرریشه عمدی است یا خطای پیکربندی، به بررسی هدف تجاری صفحه نیاز دارد.",
      });
    }

    return findings;
  },
};

export const canonicalConflictOrMissingRule: SeoRule = {
  id: "CANONICAL_CONFLICT_OR_MISSING",
  version: "2.0.0",
  category: "canonical",
  description:
    "تشخیص دقیق نبود canonical، چندگانگی/تعارض تگ‌های canonical، زنجیره و حلقه canonical و ارجاع به صفحات خطادار/ریدایرکتی/noindex با ثبت مقدار اعلام‌شده، مورد انتظار و دلیل.",
  preconditions: [
    "صفحه دارای پاسخ HTML با کد وضعیت 2xx باشد",
    "صفحه دارای دستور noindex نباشد",
  ],
  detectionLogic:
    "بررسی پروفایل canonical یکپارچه در SiteTechnicalSnapshot شامل شمارش تگ‌ها، دنبال‌کردن زنجیره تا ۸ گام و تطبیق وضعیت صفحه مقصد.",
  falsePositiveConditions: [
    "در صفحات ارجاع‌شده به نسخه canonical خارجی یا صفحاتی که مقصد canonical در محدوده maxPages خزش نشده، فقط تناقض‌های قابل راستی‌آزمایی با شواهد کامل گزارش می‌شوند.",
  ],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const snapshot = getOrBuildSiteSnapshot(ctx);
    const eligible = snapshot.profiles.filter(
      (prof) => prof.isHtml200 && prof.page.indexability !== "noindex",
    );
    if (eligible.length === 0) return [];

    const multipleTags = eligible.filter(
      (p) => p.canonical.status === "multiple",
    );
    const loops = eligible.filter((p) => p.canonical.status === "loop");
    const chains = eligible.filter((p) => p.canonical.status === "chain");
    const brokenTargets = eligible.filter(
      (p) =>
        p.canonical.status === "points_to_broken" ||
        p.canonical.status === "points_to_redirect" ||
        p.canonical.status === "points_to_noindex",
    );
    const missing = eligible.filter((p) => p.canonical.status === "missing");

    const findings: FindingDraft[] = [];

    if (multipleTags.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "canonical-multiple-tags"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "تعارض چند تگ Canonical در یک صفحه",
        description: `در ${multipleTags.length} صفحه بیش از یک تگ <link rel="canonical"> با مقادیر متفاوت یافت شد.`,
        diagnosticLogic:
          "شمارش تمام تگ‌های link[rel=canonical] صفحه و شناسایی بیش از یک مقدار متمایز.",
        impactScope: deriveImpactScope(multipleTags.length),
        affectedUrls: multipleTags.map((p) => p.page.url),
        affectedFiles: [],
        evidence: multipleTags.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.page.url,
          declaredValue: p.canonical.canonicalDeclarations.join(" | "),
          expectedValue: p.canonical.expectedSelfUrl,
          reason: p.canonical.reason,
          summary: `آدرس اصلی: ${p.page.url} | مقادیر اعلام‌شده: ${p.canonical.canonicalDeclarations.join(" ، ")} | مورد انتظار: ${p.canonical.expectedSelfUrl}`,
        })),
        findingType: "definite",
        confidence: "high",
        confidenceReason: "تعدد و تعارض مستقیم تگ‌ها در HTML یک صفحه مشاهده شده است.",
        severity: "high",
        seoImpact:
          "اعلام هم‌زمان چند canonical متناقض باعث نادیده‌گرفتن هر دو سیگنال توسط موتور جستجو می‌شود.",
        remediation:
          "تگ‌های canonical تکراری را از قالب یا افزونه‌های سئو حذف کرده و فقط یک canonical معتبر نگه دارید.",
        limitations: null,
      });
    }

    if (loops.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "canonical-loop"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "حلقه ارجاع Canonical (Canonical Loop)",
        description: `در ${loops.length} صفحه زنجیره canonical به یک چرخه بسته بازمی‌گردد.`,
        diagnosticLogic:
          "ردیابی گراف canonical میان صفحات خزش‌شده و مشاهده تکرار یک URL در مسیر.",
        impactScope: deriveImpactScope(loops.length),
        affectedUrls: loops.map((p) => p.page.url),
        affectedFiles: [],
        evidence: loops.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.page.url,
          declaredValue: p.canonical.declaredUrl,
          expectedValue: p.canonical.expectedSelfUrl,
          reason: p.canonical.reason,
          summary: `${p.canonical.reason} | مورد انتظار: ${p.canonical.expectedSelfUrl}`,
        })),
        findingType: "definite",
        confidence: "high",
        confidenceReason: "چرخه کامل میان صفحات خزش‌شده با وضعیت 200 تایید شده است.",
        severity: "critical",
        seoImpact:
          "حلقه canonical به موتور جستجو سیگنال متناقض بی‌انتها ارسال می‌کند و ایندکس صفحات را بی‌ثبات می‌سازد.",
        remediation:
          "چرخه را قطع کنید؛ هر صفحه یا به خودش canonical دهد یا مستقیماً به یک مقصد نهایی واحد اشاره کند.",
        limitations: null,
      });
    }

    if (chains.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "canonical-chain"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "زنجیره ارجاع Canonical (بیش از ۱ گام)",
        description: `در ${chains.length} صفحه، canonical به صفحه‌ای اشاره دارد که خود آن صفحه canonical به نشانی دیگری دارد.`,
        diagnosticLogic:
          "ردیابی پیوسته canonical میان صفحات خزش‌شده و یافتن مسیر با طول >= 2 گام.",
        impactScope: deriveImpactScope(chains.length),
        affectedUrls: chains.map((p) => p.page.url),
        affectedFiles: [],
        evidence: chains.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.page.url,
          declaredValue: p.canonical.declaredUrl,
          expectedValue: p.canonical.resolvedTargetUrl ?? p.canonical.expectedSelfUrl,
          reason: p.canonical.reason,
          summary: `${p.canonical.reason} | مقصد نهایی مورد انتظار: ${p.canonical.resolvedTargetUrl ?? p.canonical.expectedSelfUrl}`,
        })),
        findingType: "definite",
        confidence: "high",
        confidenceReason: "هر دو گام زنجیره در صفحات خزش‌شده بررسی شده‌اند.",
        severity: "high",
        seoImpact:
          "زنجیره canonical انتقال سیگنال و اعتبار را تضعیف می‌کند و ممکن است باعث نادیده‌گرفتن مقصد نهایی شود.",
        remediation:
          "تگ canonical صفحه مبدا را مستقیماً به مقصد نهایی زنجیره تغییر دهید.",
        limitations: null,
      });
    }

    if (brokenTargets.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "canonical-unhealthy-target"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "اشاره تگ Canonical به صفحه خطادار، ریدایرکتی یا noindex",
        description: `در ${brokenTargets.length} صفحه، تگ canonical به آدرسی اشاره می‌کند که خود آن صفحه وضعیت سالم 200 و قابل ایندکس ندارد.`,
        diagnosticLogic:
          "تطبیق canonicalNormalized صفحه با وضعیت صفحه مقصد در SiteTechnicalSnapshot.",
        impactScope: deriveImpactScope(brokenTargets.length),
        affectedUrls: brokenTargets.map((p) => p.page.url),
        affectedFiles: [],
        evidence: brokenTargets.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.page.url,
          declaredValue: p.canonical.declaredUrl,
          expectedValue: p.canonical.expectedSelfUrl,
          reason: p.canonical.reason,
          summary: `canonical=${p.canonical.declaredUrl} | مورد انتظار: ${p.canonical.expectedSelfUrl} | علت: ${p.canonical.reason}`,
        })),
        findingType: "definite",
        confidence: "high",
        confidenceReason: "وضعیت واقعی صفحه مقصد در همان خزش بررسی شده است.",
        severity: "high",
        seoImpact:
          "سیگنال متناقض canonical می‌تواند باعث سردرگمی موتور جستجو یا از دست رفتن ایندکس صفحه اصلی شود.",
        remediation:
          "آدرس canonical را به آدرس نهایی، سالم (200) و قابل ایندکس تغییر دهید.",
        limitations: null,
      });
    }

    if (missing.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "canonical-missing"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "نبود تگ Canonical در صفحات HTML قابل ایندکس",
        description: `تعداد ${missing.length} صفحه HTML سالم فاقد تگ <link rel="canonical"> هستند.`,
        diagnosticLogic:
          "بررسی نبود canonicalUrl در صفحات HTML با وضعیت 2xx و بدون noindex.",
        impactScope: deriveImpactScope(missing.length),
        affectedUrls: missing.map((p) => p.page.url),
        affectedFiles: [],
        evidence: missing.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.page.url,
          declaredValue: null,
          expectedValue: p.canonical.expectedSelfUrl,
          reason: p.canonical.reason,
          summary: `تگ canonical اعلام نشده | مقدار مورد انتظار: ${p.canonical.expectedSelfUrl}`,
        })),
        findingType: "probable",
        confidence: "high",
        confidenceReason: "نبود کامل تگ link[rel=canonical] در DOM صفحه قابل ایندکس مشاهده شد.",
        severity: "medium",
        seoImpact:
          "در نبود canonical صریح، پارامترهای URL یا نسخه‌های تکراری صفحه می‌توانند باعث تکه‌تکه‌شدن سیگنال سئو شوند.",
        remediation:
          "در قالب مشترک یا متادیتای صفحات، canonical خودارجاع (Self-referencing) با آدرس استاندارد صفحه اضافه کنید.",
        limitations: null,
      });
    }

    return findings;
  },
};

export const INDEXATION_RULES: SeoRule[] = [
  indexSitemapBlockedByRobotsRule,
  indexSitemapNon200OrNoindexRule,
  indexMissingOrMalformedSitemapRobotsRule,
  indexNoindexPagesRule,
  canonicalConflictOrMissingRule,
];
