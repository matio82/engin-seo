import type { FindingDraft } from "../domain/types.js";
import {
  buildFindingFingerprint,
  deriveImpactScope,
  getOrBuildSiteSnapshot,
  isHtml200Page,
  isIndexable200HtmlPage,
  isRootPageUrl,
  type CrawledPageRecord,
  type RuleEvaluationContext,
  type SeoRule,
} from "./types.js";

const DEEP_CLICK_THRESHOLD = 4;

const TRACKING_QUERY_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
  "yclid",
  "_ga",
]);

const FACETED_QUERY_PARAM_EXACT = new Set([
  "sort",
  "order",
  "orderby",
  "min_price",
  "max_price",
  "add-to-cart",
  "replytocom",
]);

const CORE_SITE_ENTITY_TYPES = new Set([
  "Organization",
  "LocalBusiness",
  "WebSite",
  "Store",
  "Corporation",
  "NewsMediaOrganization",
  "OnlineStore",
]);

function classifyDirtyQueryParams(rawUrl: string): {
  tracking: string[];
  faceted: string[];
} {
  try {
    const u = new URL(rawUrl);
    const tracking: string[] = [];
    const faceted: string[] = [];
    for (const key of u.searchParams.keys()) {
      const lower = key.toLowerCase();
      if (TRACKING_QUERY_PARAMS.has(lower)) {
        tracking.push(key);
      } else if (
        FACETED_QUERY_PARAM_EXACT.has(lower) ||
        lower.startsWith("filter_")
      ) {
        faceted.push(key);
      }
    }
    return { tracking, faceted };
  } catch {
    return { tracking: [], faceted: [] };
  }
}

export const deepClickDepthRule: SeoRule = {
  id: "ARCH_DEEP_CLICK_DEPTH",
  version: "1.0.0",
  category: "architecture",
  description: "شناسایی صفحات قابل ایندکس با فاصله ۴ کلیک یا بیشتر از صفحه اصلی.",
  preconditions: ["صفحه قابل ایندکس 200 غیرریشه با کوتاه‌ترین عمق کلیک >= 4"],
  detectionLogic: "محاسبه کوتاه‌ترین فاصله BFS از صفحه اصلی در گراف لینک داخلی.",
  falsePositiveConditions: ["صفحات عمیق کم‌اهمیت یا آرشیوهای تاریخی قدیمی"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const deepPages = ctx.pages.filter(
      (p) =>
        isIndexable200HtmlPage(p) &&
        !isRootPageUrl(p.normalizedUrl, ctx.siteBaseUrl) &&
        p.depth >= DEEP_CLICK_THRESHOLD &&
        (p.discoveredFrom !== "sitemap" || p.inlinksCount > 0),
    );
    if (deepPages.length === 0) return [];

    const hasDeepSitemapPage = deepPages.some((p) => p.inSitemap);

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "depth-gte-4"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "صفحات عمیق با فاصله بیشتر از ۳ کلیک از صفحه اصلی (Click Depth)",
        description: `تعداد ${deepPages.length} صفحه قابل ایندکس برای دسترسی از صفحه اصلی نیازمند ${DEEP_CLICK_THRESHOLD} کلیک یا بیشتر هستند.`,
        diagnosticLogic: `محاسبه کوتاه‌ترین مسیر کلیک (BFS) از صفحه اصلی روی گراف لینک‌های داخلی و شناسایی صفحات با depth >= ${DEEP_CLICK_THRESHOLD}.`,
        impactScope: deriveImpactScope(deepPages.length),
        affectedUrls: deepPages.map((p) => p.url),
        affectedFiles: [],
        evidence: deepPages.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.url,
          summary: `عمق کلیک: ${p.depth} · لینک ورودی داخلی: ${p.inlinksCount}${p.inSitemap ? " · حاضر در sitemap" : ""}`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: hasDeepSitemapPage ? "high" : "medium",
        seoImpact:
          "هرچه فاصله کلیک صفحه از صفحه اصلی بیشتر شود، ربات گوگل دیرتر آن را خزش می‌کند و اعتبار داخلی (Link Equity) کمتری به آن منتقل می‌شود.",
        remediation:
          "لینک صفحات مهم را از منوی دسته‌بندی، صفحات هاب (Pillar Pages) یا بخش «مطالب/محصولات مرتبط» نزدیک به صفحه اصلی بیاورید تا عمق کلیک <= ۳ شود.",
        limitations: null,
      },
    ];
  },
};

export const lowInternalInlinksBottleneckRule: SeoRule = {
  id: "ARCH_LOW_INTERNAL_INLINKS_BOTTLENECK",
  version: "1.0.0",
  category: "architecture",
  description: "شناسایی صفحات حاضر در sitemap که تنها ۱ لینک داخلی ورودی در سایت دارند.",
  preconditions: ["خزش کامل باشد", "حداقل ۶ صفحه قابل ایندکس خزش شده باشد"],
  detectionLogic: "بررسی صفحات sitemap دارای inlinksCount === 1.",
  falsePositiveConditions: ["لینک‌های ورودی موجود در منوها یا کامپوننت‌های جاوااسکریپتی خارج از HTML اولیه"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    if (ctx.crawlMetadata.crawlTruncated) {
      return [];
    }

    const indexableCount = ctx.pages.filter(isIndexable200HtmlPage).length;
    if (indexableCount < 6) {
      return [];
    }

    const bottleneckPages = ctx.pages.filter(
      (p) =>
        p.inSitemap &&
        isIndexable200HtmlPage(p) &&
        !isRootPageUrl(p.normalizedUrl, ctx.siteBaseUrl) &&
        p.inlinksCount === 1,
    );
    if (bottleneckPages.length === 0) return [];

    const snapshot = getOrBuildSiteSnapshot(ctx);
    const inlinkMap = snapshot.inlinkSources;

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "single-inlink-bottleneck"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "گلوگاه لینک‌سازی داخلی: صفحات مهم نقشه سایت با تنها ۱ لینک ورودی",
        description: `تعداد ${bottleneckPages.length} صفحه موجود در sitemap.xml در کل گراف داخلی فقط یک لینک ورودی دارند و لینک‌سازی داخلی ضعیفی دریافت می‌کنند.`,
        diagnosticLogic:
          "شناسایی صفحات 200 قابل ایندکس و حاضر در sitemap.xml که دقیقاً دارای 1 لینک ورودی (inlinksCount === 1) در سایتی با >= 6 صفحه هستند.",
        impactScope: deriveImpactScope(bottleneckPages.length),
        affectedUrls: bottleneckPages.map((p) => p.url),
        affectedFiles: [],
        evidence: bottleneckPages.slice(0, 12).map((p) => {
          const singleSource = inlinkMap.get(p.normalizedUrl)?.[0];
          return {
            kind: "sitemap",
            location: p.url,
            summary: singleSource
              ? `فقط ۱ لینک ورودی از: ${singleSource}`
              : "فقط ۱ لینک ورودی در گراف داخلی یافت شد.",
          };
        }),
        findingType: "probable",
        confidence: "medium",
        severity: "medium",
        seoImpact:
          "اتکا به یک لینک ورودی باعث آسیب‌پذیری صفحه هنگام تغییر لینک مبدا و توزیع نامتوازن اعتبار داخلی می‌شود.",
        remediation:
          "از دسته‌بندی‌های مرتبط، مقالات هم‌موضوع و مسیر راهنما (Breadcrumb) حداقل ۲ تا ۳ لینک داخلی متنی مرتبط به این صفحات اضافه کنید.",
        limitations:
          "محاسبه لینک ورودی بر اساس لینک‌های HTML خزش‌شده است؛ لینک‌های صرفاً جاوااسکریپتی در نظر گرفته نمی‌شوند.",
      },
    ];
  },
};

export const parameterizedCrawlBudgetWasteRule: SeoRule = {
  id: "ARCH_PARAMETERIZED_CRAWL_BUDGET_WASTE",
  version: "1.0.0",
  category: "architecture",
  description: "شناسایی لینک‌های داخلی با پارامترهای ردیابی (UTM/gclid) یا انبوه پارامترهای فیلتر/مرتب‌سازی.",
  preconditions: ["صفحه HTML 200 دارای لینک‌های داخلی خروجی باشد"],
  detectionLogic: "بررسی پارامترهای Query در internalLinksOut بر اساس لیست ردیابی و فیلترها.",
  falsePositiveConditions: ["لینک‌های فیلتر مجهز به rel=nofollow یا مسدودشده در robots.txt"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const trackingHits: Array<{ sourceUrl: string; targetUrl: string; params: string[] }> = [];
    const facetedHits: Array<{ sourceUrl: string; targetUrl: string; params: string[] }> = [];
    const seenTrackingTargets = new Set<string>();
    const seenFacetedTargets = new Set<string>();

    for (const page of ctx.pages) {
      if (!isHtml200Page(page)) continue;
      for (const outUrl of page.internalLinksOut) {
        const classified = classifyDirtyQueryParams(outUrl);
        if (classified.tracking.length > 0 && !seenTrackingTargets.has(outUrl)) {
          seenTrackingTargets.add(outUrl);
          trackingHits.push({
            sourceUrl: page.url,
            targetUrl: outUrl,
            params: classified.tracking,
          });
        }
        if (classified.faceted.length > 0 && !seenFacetedTargets.has(outUrl)) {
          seenFacetedTargets.add(outUrl);
          facetedHits.push({
            sourceUrl: page.url,
            targetUrl: outUrl,
            params: classified.faceted,
          });
        }
      }
    }

    const combineFaceted = seenFacetedTargets.size >= 3 ? facetedHits : [];
    const allHits = [...trackingHits, ...combineFaceted];
    if (allHits.length === 0) return [];

    const uniqueSources = Array.from(new Set(allHits.map((h) => h.sourceUrl)));
    const isHigh = trackingHits.length > 0 || allHits.length >= 5;

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "dirty-or-faceted-param-links"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "اتلاف بودجه خزش با لینک‌های داخلی پارامتری یا ردیابی (UTM / فیلتر / سبد)",
        description: `در ${uniqueSources.length} صفحه لینک‌های داخلی با پارامترهای ردیابی (${trackingHits.length} مورد) یا فیلتر/مرتب‌سازی چندگانه (${combineFaceted.length} مورد) یافت شد.`,
        diagnosticLogic:
          "بررسی لینک‌های خروجی داخلی برای پارامترهای تبلیغاتی داخلی (utm_*, fbclid, gclid) و انبوه لینک‌های فیلتر/مرتب‌سازی (filter_*, sort, orderby, min_price, add-to-cart).",
        impactScope: deriveImpactScope(uniqueSources.length),
        affectedUrls: uniqueSources,
        affectedFiles: [],
        evidence: allHits.slice(0, 12).map((h) => ({
          kind: "html",
          location: h.sourceUrl,
          summary: `لینک پارامتری (${h.params.join(", ")}) -> ${h.targetUrl}`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: isHigh ? "high" : "medium",
        seoImpact:
          "پارامترهای UTM در لینک داخلی آمار سشن گوگل‌آنالیتیکس را می‌شکنند و URLهای بی‌شمار فیلتر/مرتب‌سازی بودجه خزش گوگل را هدر می‌دهند.",
        remediation:
          "پارامترهای UTM را از لینک‌های داخلی حذف کنید، لینک‌های فیلتر/افزودن به سبد را با `rel=\"nofollow\"` یا کنترل فرم/JS پیاده کنید و از تکرار ایندکس پارامترها در robots.txt/canonical جلوگیری نمایید.",
        limitations: null,
      },
    ];
  },
};

export const nonCanonicalInternalLinksRule: SeoRule = {
  id: "ARCH_NON_CANONICAL_INTERNAL_LINKS",
  version: "1.0.0",
  category: "architecture",
  description: "شناسایی لینک‌های داخلی که مستقیماً به صفحات دارای canonical غیرخودارجاع اشاره می‌کنند.",
  preconditions: ["صفحه مقصد خزش شده و indexability === 'canonicalized' باشد"],
  detectionLogic: "تطبیق internalLinksOut صفحات 200 با صفحات canonicalized.",
  falsePositiveConditions: ["لینک‌های موقت کمپین یا پارامترهای ارجاع هدفمند"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const canonicalizedByNorm = new Map<string, CrawledPageRecord>();
    for (const p of ctx.pages) {
      if (p.indexability === "canonicalized" && p.canonicalNormalized) {
        canonicalizedByNorm.set(p.normalizedUrl, p);
      }
    }
    if (canonicalizedByNorm.size === 0) return [];

    const hits: Array<{
      sourceUrl: string;
      linkedUrl: string;
      canonicalTarget: string;
    }> = [];
    const seenPairs = new Set<string>();

    for (const page of ctx.pages) {
      if (!isHtml200Page(page)) continue;
      for (const outUrl of page.internalLinksOut) {
        const target = canonicalizedByNorm.get(outUrl);
        if (!target) continue;
        const pairKey = `${page.url}::${target.url}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          hits.push({
            sourceUrl: page.url,
            linkedUrl: target.url,
            canonicalTarget: target.canonicalUrl ?? target.canonicalNormalized ?? "",
          });
        }
      }
    }
    if (hits.length === 0) return [];

    const affectedSources = Array.from(new Set(hits.map((h) => h.sourceUrl)));

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "links-to-canonicalized"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "لینک‌های داخلی به نسخه‌های غیرکانونیکال (تقسیم سیگنال سئو)",
        description: `تعداد ${hits.length} لینک داخلی در ${affectedSources.length} صفحه مستقیماً به نشانی‌هایی اشاره می‌کنند که تگ canonical آن‌ها به URL دیگری برمی‌گردد.`,
        diagnosticLogic:
          "تطابق internalLinksOut صفحات 200 HTML با صفحات خزش‌شده دارای indexability === 'canonicalized'.",
        impactScope: deriveImpactScope(affectedSources.length),
        affectedUrls: affectedSources,
        affectedFiles: [],
        evidence: hits.slice(0, 12).map((h) => ({
          kind: "html",
          location: h.sourceUrl,
          summary: `لینک به نسخه غیرکانونیکال ${h.linkedUrl} (کنونیکال اصلی: ${h.canonicalTarget})`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "medium",
        seoImpact:
          "ارجاع داخلی به URL غیرکانونیکال نشانه‌های متناقض برای گوگل ارسال می‌کند و انتقال اعتبار لینک را کند می‌نماید.",
        remediation:
          "آدرس لینک‌های داخلی (مخصوصاً منوها و دسته‌بندی‌ها) را مستقیماً به نشانی اصلی canonical تغییر دهید.",
        limitations: null,
      },
    ];
  },
};

export const incompleteSchemaRichResultRule: SeoRule = {
  id: "SCHEMA_INCOMPLETE_RICH_RESULT_PROPERTIES",
  version: "1.1.0",
  category: "structured_data",
  description:
    "شناسایی موجودیت‌های Schema.org با فیلدهای الزامی/توصیه‌شده ناقص یا ناهماهنگی نوع اسکیما با نوع صفحه (مانند BlogPosting روی صفحه آرشیو).",
  preconditions: ["وجود خطا، کمبود فیلد یا ناهماهنگی نوع اسکیما در structuredDataIssues صفحه"],
  detectionLogic:
    "بررسی فیلدهای الزامی (Product, FAQPage, BreadcrumbList)، فیلدهای توصیه‌شده گوگل (Article/BlogPosting) و تشخیص استفاده از BlogPosting روی صفحات فهرست/آرشیو.",
  falsePositiveConditions: ["انواع Schema اختصاصی که فیلدها را از گراف خارجی می‌خوانند"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const affected = ctx.pages.filter(
      (p) => isIndexable200HtmlPage(p) && p.structuredDataIssues.length > 0,
    );
    if (affected.length === 0) return [];

    const hasHighIssue = affected.some((p) =>
      p.structuredDataIssues.some((issue) => issue.severity === "high"),
    );
    const hasTypeMismatch = affected.some((p) =>
      p.structuredDataIssues.some(
        (issue) => issue.requirementLevel === "type_mismatch",
      ),
    );
    const hasOnlyRecommended = affected.every((p) =>
      p.structuredDataIssues.every(
        (issue) => issue.requirementLevel === "recommended",
      ),
    );

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "missing-schema-fields"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: hasOnlyRecommended
          ? "نقص فیلدهای توصیه‌شده Schema.org (Article / BlogPosting) در JSON-LD"
          : "نقص فیلدهای کلیدی یا نوع نادرست Schema.org در JSON-LD",
        description: `در ${affected.length} صفحه قابل ایندکس، اسکیمای JSON-LD از نظر نحوی سالم است اما ${
          hasTypeMismatch
            ? "نوع اسکیما با ماهیت صفحه فهرست هم‌خوانی ندارد یا "
            : ""
        }${
          hasOnlyRecommended
            ? "فیلدهای توصیه‌شده گوگل برای Article/BlogPosting (مانند author، image یا datePublished) تکمیل نشده‌اند."
            : "فیلدهای الزامی (مانند offers/price/image در Product یا mainEntity در FAQPage) یا توصیه‌شده (author/image در Article/BlogPosting) ناقص است."
        }`,
        diagnosticLogic:
          "تفکیک فیلدهای الزامی (Product، FAQPage، BreadcrumbList)، فیلدهای توصیه‌شده گوگل (Article/BlogPosting) و تشخیص استفاده نادرست از BlogPosting در صفحات فهرست (/blog/).",
        impactScope: deriveImpactScope(affected.length),
        affectedUrls: affected.map((p) => p.url),
        affectedFiles: [],
        evidence: affected.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.url,
          summary: p.structuredDataIssues
            .map((i) => {
              if (i.requirementLevel === "type_mismatch") {
                return `${i.schemaType} روی صفحه فهرست نامناسب است (پیشنهاد: Blog یا CollectionPage)`;
              }
              const levelLabel =
                i.requirementLevel === "recommended" ? "توصیه‌شده" : "الزامی";
              return `${i.schemaType} فاقد فیلدهای ${levelLabel}: ${i.missingFields.join("، ")}`;
            })
            .join(" | "),
        })),
        findingType: hasOnlyRecommended && !hasTypeMismatch ? "probable" : "definite",
        confidence: "high",
        severity: hasHighIssue ? "high" : "medium",
        seoImpact: hasOnlyRecommended
          ? "در مستندات فعلی گوگل، Article/BlogPosting فیلد اجباری برای اعتبار نحوی ندارد، اما تکمیل فیلدهای توصیه‌شده (author، image، datePublished، headline) درک موضوعی و شانس نمایش غنی‌تر را بهبود می‌دهد."
          : "نبود فیلدهای الزامی Product/FAQPage یا استفاده از اسکیمای اشتباه روی صفحه آرشیو، مانع نمایش صحیح Rich Snippet (مثل قیمت/موجودی یا ساختار مقاله) در نتایج گوگل می‌شود.",
        remediation: hasTypeMismatch
          ? "روی صفحات فهرست/آرشیو وبلاگ به‌جای BlogPosting از اسکیمای Blog یا CollectionPage استفاده کنید و در صفحات تک‌مقاله فیلدهای توصیه‌شده (author، image، datePublished، headline) را تکمیل و با Google Rich Results Test بررسی نمایید."
          : "فیلدهای اعلام‌شده را به اسکریپت JSON-LD اضافه کنید (در مقالات، author و image توصیه‌شده و در محصولات، price/offers/image الزامی هستند) و خروجی صفحه را با ابزار Google Rich Results Test تایید نمایید.",
        limitations: null,
      },
    ];
  },
};

export const missingHomepageEntitySchemaRule: SeoRule = {
  id: "SCHEMA_MISSING_HOMEPAGE_ENTITY",
  version: "1.0.0",
  category: "structured_data",
  description: "بررسی نبود اسکیمای هویت سایت/برند (Organization/LocalBusiness/WebSite) در صفحه اصلی.",
  preconditions: ["صفحه اصلی با کد 200 و قابل ایندکس خزش شده باشد"],
  detectionLogic: "جستجوی انواع موجودیت برند در structuredDataTypes صفحه ریشه.",
  falsePositiveConditions: ["سایت‌های تماماً CSR که JSON-LD را فقط در مرورگر تزریق می‌کنند"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const homepage = ctx.pages.find(
      (p) =>
        isRootPageUrl(p.normalizedUrl, ctx.siteBaseUrl) &&
        isIndexable200HtmlPage(p),
    );
    if (!homepage) return [];

    const hasCoreEntity = homepage.structuredDataTypes.some((rawType) => {
      const shortType = rawType.includes("/")
        ? rawType.slice(rawType.lastIndexOf("/") + 1)
        : rawType;
      return CORE_SITE_ENTITY_TYPES.has(shortType);
    });
    if (hasCoreEntity) return [];

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "homepage-no-org-website"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "نبود Schema هویت برند/سایت (Organization یا WebSite) در صفحه اصلی",
        description: `در صفحه اصلی (${homepage.url}) هیچ بلوک JSON-LD از نوع Organization، LocalBusiness یا WebSite یافت نشد.`,
        diagnosticLogic:
          "بررسی structuredDataTypes صفحه اصلی قابل ایندکس برای وجود Organization / LocalBusiness / WebSite.",
        impactScope: "single_page",
        affectedUrls: [homepage.url],
        affectedFiles: [],
        evidence: [
          {
            kind: "html",
            location: homepage.url,
            summary:
              homepage.structuredDataTypes.length > 0
                ? `اسکیماهای فعلی: ${homepage.structuredDataTypes.join(", ")}`
                : "هیچ بلوک JSON-LD در HTML صفحه اصلی یافت نشد.",
          },
        ],
        findingType: "probable",
        confidence: "high",
        severity: "low",
        seoImpact:
          "اسکیمای Organization/WebSite به گوگل کمک می‌کند نام برند، لوگو، شبکه‌های اجتماعی و کادر جستجوی سایت را دقیق‌تر شناسایی کند.",
        remediation:
          "در `<head>` یا انتهای `<body>` صفحه اصلی اسکریپت JSON-LD شامل `@type: \"Organization\"` و `\"WebSite\"` همراه با `name`، `url` و `logo` قرار دهید.",
        limitations:
          "در سایت‌های تماماً کلاینت‌ساید (CSR)، اگر اسکیمای برند فقط بعد از اجرای JS اضافه شود ممکن است در HTML اولیه دیده نشود.",
      },
    ];
  },
};

export const paginationIssuesRule: SeoRule = {
  id: "ARCH_PAGINATION_ISSUES",
  version: "1.0.0",
  category: "architecture",
  description:
    "بررسی صفحه‌بندی (Pagination) و تشخیص خطای رایج تنظیم canonical صفحات صفحه ۲ به بعد به صفحه اول.",
  preconditions: [
    "صفحه وضعیت 200 HTML دارد",
    "صفحه دارای پارامتر/مسیر صفحه‌بندی (?page=, /page/N) یا rel=next/prev است",
  ],
  detectionLogic:
    "تطبیق صفحات صفحه‌بندی‌شده با canonicalNormalized؛ در صورتی که صفحه ?page=2 به صفحه دیگر یا صفحه ۱ canonical شود، ثبت خطا می‌شود.",
  falsePositiveConditions: [
    "استفاده عمدی از صفحه View-All که canonical همه صفحات به نسخه View-All اشاره می‌کند",
  ],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const snapshot = getOrBuildSiteSnapshot(ctx);
    const mismatched = snapshot.profiles.filter(
      (p) => p.isHtml200 && p.pagination.canonicalMismatchOnPaginated,
    );
    if (mismatched.length === 0) return [];

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "paginated-non-self-canonical"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "تنظیم اشتباه Canonical در صفحات صفحه‌بندی (Pagination)",
        description: `در ${mismatched.length} صفحه صفحه‌بندی‌شده، تگ canonical به جای خود صفحه به آدرس دیگری (معمولاً صفحه اول) اشاره دارد.`,
        diagnosticLogic:
          "بررسی صفحات دارای pageParamValue یا rel=next/prev که canonicalNormalized آن‌ها با خود صفحه برابر نیست.",
        impactScope: deriveImpactScope(mismatched.length),
        affectedUrls: mismatched.map((p) => p.page.url),
        affectedFiles: [],
        evidence: mismatched.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.page.url,
          declaredValue: p.canonical.declaredUrl,
          expectedValue: p.canonical.expectedSelfUrl,
          reason: "صفحات صفحه‌بندی‌شده نباید به صفحه ۱ canonical شوند، مگر صفحه مقصد View-All کامل باشد.",
          summary: `صفحه ${p.pagination.pageParamValue ?? "صفحه‌بندی"} دارای canonical=${p.canonical.declaredUrl} (مورد انتظار: ${p.page.url})`,
        })),
        findingType: "probable",
        confidence: "medium",
        confidenceReason:
          "مگر اینکه مقصد یک صفحه View-All واقعی باشد، canonical کردن صفحات صفحه‌بندی به صفحه ۱ مانع ایندکس لینک‌های صفحات بعدی می‌شود.",
        severity: "medium",
        seoImpact:
          "ربات گوگل صفحات ۲ به بعد را از ایندکس خارج می‌کند و محصولات/مقالات موجود در آن صفحات کشف یا رتبه‌بندی نمی‌شوند.",
        remediation:
          "برای هر صفحه از سری صفحه‌بندی، canonical خودارجاع (Self-referencing) تنظیم کنید.",
        limitations:
          "در صورت وجود صفحه View-All واقعی با کل اقلام، ارجاع canonical به آن قابل قبول است.",
      },
    ];
  },
};

export const trustEcommerceSignalsRule: SeoRule = {
  id: "SCHEMA_TRUST_ECOMMERCE_SIGNALS",
  version: "1.0.0",
  category: "structured_data",
  description:
    "بررسی وجود صفحات کلیدی اعتماد و هویت کسب‌وکار (درباره ما، تماس با ما، قوانین/حریم خصوصی) در سایت‌های فروشگاهی و حساس مالی.",
  preconditions: ["خزش کامل باشد", "حداقل ۶ صفحه در سایت خزش شده و نشانه‌های فروشگاهی/تجاری وجود داشته باشد"],
  detectionLogic:
    "جستجوی صفحات 200 HTML برای مسیرهای /about، /contact و /privacy|/terms در سایت‌های دارای صفحات محصول/دسته‌بندی/برند.",
  falsePositiveConditions: ["سایت‌هایی که لینک صفحات اعتماد را در ساب‌دامین جداگانه یا با نام مسیر غیرمعمول قرار داده‌اند"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    if (ctx.crawlMetadata.crawlTruncated || ctx.pages.length < 6) {
      return [];
    }
    const snapshot = getOrBuildSiteSnapshot(ctx);
    const commercialPages = snapshot.profiles.filter(
      (p) =>
        p.isHtml200 &&
        (p.classification.pageType === "product" ||
          p.classification.pageType === "category" ||
          p.classification.pageType === "brand"),
    );
    if (commercialPages.length < 2) {
      return [];
    }

    const html200Urls = snapshot.profiles
      .filter((p) => p.isHtml200)
      .map((p) => p.page.normalizedUrl.toLowerCase());

    const hasAbout = html200Urls.some((u) => /\/(?:about|about-us|درباره)(?:\/|$)/.test(u));
    const hasContact = html200Urls.some((u) => /\/(?:contact|contact-us|تماس)(?:\/|$)/.test(u));
    const hasPolicy = html200Urls.some((u) =>
      /\/(?:privacy|terms|rules|policy|قوانین|حریم)(?:\/|$)/.test(u),
    );

    const missingTrustPages: string[] = [];
    if (!hasAbout) missingTrustPages.push("صفحه درباره ما (/about)");
    if (!hasContact) missingTrustPages.push("صفحه تماس با ما (/contact)");
    if (!hasPolicy) missingTrustPages.push("صفحه قوانین یا حریم خصوصی (/terms یا /privacy)");

    if (missingTrustPages.length < 2) {
      return [];
    }

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "missing-trust-pages"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "نقص سیگنال‌های اعتماد و شفافیت کسب‌وکار (E-E-A-T / YMYL)",
        description: `در این سایت فروشگاهی/تجاری، در صفحات خزش‌شده نشانه‌ای از ${missingTrustPages.join(" و ")} یافت نشد.`,
        diagnosticLogic:
          "بررسی صفحات خزش‌شده 200 HTML در سایت‌های تجاری برای وجود مسیرهای استاندارد معرفی کسب‌وکار، تماس و قوانین.",
        impactScope: "multi_page",
        affectedUrls: [ctx.siteBaseUrl],
        affectedFiles: [],
        evidence: [
          {
            kind: "html",
            location: ctx.siteBaseUrl,
            summary: `موارد یافت‌نشده در خزش: ${missingTrustPages.join("، ")}`,
          },
        ],
        findingType: "needs_human_review",
        confidence: "low",
        severity: "low",
        seoImpact:
          "در حوزه‌های فروش آنلاین، قیمت و خرید (به‌ویژه طلا/مالی/پزشکی که نزدیک به YMYL هستند)، صفحات شفاف هویت، آدرس، تلفن و قوانین فروش اعتماد کاربر و ارزیابی کیفیت گوگل را تقویت می‌کنند.",
        remediation:
          "صفحات «درباره ما»، «تماس با ما» (همراه با آدرس و شماره تماس واقعی) و «قوانین/حریم خصوصی» را از فوتر به صورت لینک مستقیم و قابل خزش در دسترس قرار دهید.",
        limitations:
          "ممکن است صفحات اعتماد با نشانی فارسی/سفارشی خارج از الگوهای متداول یا در فوتر جاوااسکریپتی قرار داشته باشند.",
      },
    ];
  },
};

export const ARCHITECTURE_AND_SCHEMA_RULES: SeoRule[] = [
  deepClickDepthRule,
  lowInternalInlinksBottleneckRule,
  parameterizedCrawlBudgetWasteRule,
  nonCanonicalInternalLinksRule,
  paginationIssuesRule,
  incompleteSchemaRichResultRule,
  missingHomepageEntitySchemaRule,
  trustEcommerceSignalsRule,
];
