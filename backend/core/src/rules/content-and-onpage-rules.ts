import type { FindingDraft } from "../domain/types.js";
import { normalizePersianText } from "../persian/normalize.js";
import {
  PERSIAN_SERP_DESCRIPTION_MAX_PX,
  PERSIAN_SERP_TITLE_MAX_PX,
  estimateSerpPixelWidth,
} from "../persian/seo-text.js";
import {
  buildFindingFingerprint,
  deriveImpactScope,
  getOrBuildSiteSnapshot,
  isIndexable200HtmlPage,
  isRootPageUrl,
  type CrawledPageRecord,
  type RuleEvaluationContext,
  type SeoRule,
} from "./types.js";

function groupByNormalizedKey(
  pages: ReadonlyArray<CrawledPageRecord>,
  extractKey: (p: CrawledPageRecord) => string | null,
): Array<{ key: string; pages: CrawledPageRecord[] }> {
  const groups = new Map<string, CrawledPageRecord[]>();
  for (const page of pages) {
    const key = extractKey(page);
    if (!key) continue;
    const arr = groups.get(key);
    if (arr) {
      arr.push(page);
    } else {
      groups.set(key, [page]);
    }
  }
  return Array.from(groups.entries())
    .filter(([, list]) => list.length >= 2)
    .map(([key, list]) => ({ key, pages: list }));
}

export const metaTitleRule: SeoRule = {
  id: "META_MISSING_OR_DUPLICATE_TITLE",
  version: "1.1.0",
  category: "metadata",
  description: "شناسایی نبود تگ <title>، تکرار عنوان یکسان پس از نرمال‌سازی فارسی یا طولانی‌بودن عرض پیکسلی عنوان (> 600px).",
  preconditions: ["صفحه HTML با کد 200 و قابل ایندکس باشد"],
  detectionLogic: "بررسی تهی‌بودن title، گروه‌بندی titleNormalized با فراوانی >= 2 و تخمین عرض پیکسلی فارسی در SERP (> 600px).",
  falsePositiveConditions: ["صفحه‌بندی‌های هم‌عنوان در صورتی که شماره صفحه به عنوان اضافه نشده باشد"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const indexable = ctx.pages.filter(isIndexable200HtmlPage);
    if (indexable.length === 0) return [];

    const findings: FindingDraft[] = [];
    const missing = indexable.filter((p) => !p.title || p.title.trim() === "");
    if (missing.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "missing-title"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "نبود تگ Title در صفحات قابل ایندکس",
        description: `تعداد ${missing.length} صفحه قابل ایندکس فاقد تگ <title> غیرخالی هستند.`,
        diagnosticLogic: "title خالی یا ناموجود در صفحات HTML قابل ایندکس.",
        impactScope: deriveImpactScope(missing.length),
        affectedUrls: missing.map((p) => p.url),
        affectedFiles: [],
        evidence: missing.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.url,
          summary: "تگ <title> یافت نشد یا خالی است.",
        })),
        findingType: "definite",
        confidence: "high",
        severity: "high",
        seoImpact:
          "عنوان صفحه یکی از اصلی‌ترین سیگنال‌های رتبه‌بندی و کلیک (CTR) در نتایج جستجو است.",
        remediation:
          "برای هر صفحه یک عنوان یکتا، توصیفی و مرتبط با موضوع صفحه تنظیم کنید.",
        limitations: null,
      });
    }

    const dupClusters = groupByNormalizedKey(
      indexable,
      (p) => p.titleNormalized,
    );
    if (dupClusters.length > 0) {
      const affectedUrls = dupClusters.flatMap((c) =>
        c.pages.map((p) => p.url),
      );
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "duplicate-titles"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "تکرار عنوان صفحه (Duplicate Title) میان چند صفحه",
        description: `تعداد ${dupClusters.length} عنوان یکسان پس از نرمال‌سازی فارسی در ${affectedUrls.length} صفحه تکرار شده است.`,
        diagnosticLogic:
          "مقایسه titleNormalized (پس از یکسان‌سازی ی/ک و ارقام فارسی) میان صفحات قابل ایندکس با تعداد >= 2.",
        impactScope: "multi_page",
        affectedUrls,
        affectedFiles: [],
        evidence: dupClusters.slice(0, 10).map((c) => ({
          kind: "html",
          location: c.pages.map((p) => p.url).slice(0, 3).join(" , "),
          summary: `عنوان تکراری (${c.pages.length} صفحه): «${c.key}»`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "medium",
        seoImpact:
          "عنوان‌های تکراری تفکیک موضوعی صفحات برای موتور جستجو و کاربر را تضعیف می‌کنند.",
        remediation:
          "در قالب داینامیک یا متادیتای صفحات، الگوهایی مثل نام محصول/مقاله + دسته‌بندی استفاده کنید تا هر صفحه عنوان منحصربه‌فرد داشته باشد.",
        limitations: null,
      });
    }

    const tooWideTitles = indexable.filter((p) => {
      if (!p.title || p.title.trim() === "") return false;
      const px =
        p.technicalSignals?.titlePixelWidth ??
        estimateSerpPixelWidth(p.title, 20);
      return px > PERSIAN_SERP_TITLE_MAX_PX;
    });
    if (tooWideTitles.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "title-too-wide-px"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "طولانی‌بودن عرض پیکسلی Title در نتایج جستجوی فارسی (> ۶۰۰px)",
        description: `عنوان ${tooWideTitles.length} صفحه از سقف عرض پیکسلی نمایش در گوگل (~۶۰۰ پیکسل برای خط فارسی/ترکیبی) عبور کرده و احتمالاً در SERP بریده می‌شود.`,
        diagnosticLogic:
          "تخمین عرض رندر حروف فارسی و لاتین در اندازه قلم ۲۰px گوگل (> 600px).",
        impactScope: deriveImpactScope(tooWideTitles.length),
        affectedUrls: tooWideTitles.map((p) => p.url),
        affectedFiles: [],
        evidence: tooWideTitles.slice(0, 10).map((p) => {
          const px =
            p.technicalSignals?.titlePixelWidth ??
            estimateSerpPixelWidth(p.title ?? "", 20);
          return {
            kind: "html",
            location: p.url,
            actualValue: `${px}px (${p.title?.length ?? 0} chars)`,
            expectedValue: `<= ${PERSIAN_SERP_TITLE_MAX_PX}px (~50-60 chars)`,
            summary: `عرض تخمینی ${px}px (${p.title?.length ?? 0} کاراکتر): «${(p.title ?? "").slice(0, 75)}»`,
          };
        }),
        findingType: "probable",
        confidence: "medium",
        severity: "low",
        seoImpact:
          "عنوان‌های بیش‌ازحد عریض در نتایج جستجوی موبایل و دسکتاپ بریده می‌شوند و کلمه کلیدی اصلی یا نام برند دیده نمی‌شود.",
        remediation:
          "عنوان را حدود ۵۰ تا ۶۰ کاراکتر (حداکثر ~۵۸۰ تا ۶۰۰ پیکسل) فشرده کنید و کلمه کلیدی اصلی را در ابتدای عنوان قرار دهید.",
        limitations: null,
      });
    }

    return findings;
  },
};

export const metaDescriptionRule: SeoRule = {
  id: "META_MISSING_OR_DUPLICATE_DESCRIPTION",
  version: "1.1.0",
  category: "metadata",
  description: "شناسایی نبود meta description، تکرار توضیحات یکسان یا عبور از عرض پیکسلی نمایش (> 920px).",
  preconditions: ["صفحه HTML با کد 200 و قابل ایندکس باشد"],
  detectionLogic: "بررسی metaDescription، گروه‌بندی متن نرمال‌شده فارسی و تخمین عرض پیکسلی در قلم ۱۴px SERP (> 920px).",
  falsePositiveConditions: ["صفحات فرود کم‌اولویت که گوگل از متن صفحه اسنیپت می‌سازد"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const indexable = ctx.pages.filter(isIndexable200HtmlPage);
    if (indexable.length === 0) return [];

    const findings: FindingDraft[] = [];
    const missing = indexable.filter((p) => !p.metaDescription);
    if (missing.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "missing-description"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "نبود توضیحات متا (Meta Description)",
        description: `تعداد ${missing.length} صفحه قابل ایندکس فاقد meta description هستند.`,
        diagnosticLogic: "نبود تگ meta[name=description] در صفحات قابل ایندکس.",
        impactScope: deriveImpactScope(missing.length),
        affectedUrls: missing.map((p) => p.url),
        affectedFiles: [],
        evidence: missing.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.url,
          summary: "meta[name=description] یافت نشد.",
        })),
        findingType: "definite",
        confidence: "high",
        severity: "low",
        seoImpact:
          "نبود meta description باعث می‌شود گوگل متن پیش‌نمایش را از بخش‌های تصادفی صفحه انتخاب کند که می‌تواند نرخ کلیک (CTR) را کاهش دهد.",
        remediation:
          "توضیحات متای خلاصه و جذاب (حدود ۱۲۰ تا ۱۵۵ کاراکتر) متناسب با محتوای هر صفحه اضافه کنید.",
        limitations: null,
      });
    }

    const dupClusters = groupByNormalizedKey(indexable, (p) =>
      p.metaDescription ? normalizePersianText(p.metaDescription) : null,
    );
    if (dupClusters.length > 0) {
      const affectedUrls = dupClusters.flatMap((c) =>
        c.pages.map((p) => p.url),
      );
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "duplicate-description"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "تکرار توضیحات متا (Duplicate Meta Description)",
        description: `تعداد ${dupClusters.length} توضیح متای یکسان در ${affectedUrls.length} صفحه تکرار شده است.`,
        diagnosticLogic:
          "مقایسه metaDescription نرمال‌شده فارسی در صفحات قابل ایندکس.",
        impactScope: "multi_page",
        affectedUrls,
        affectedFiles: [],
        evidence: dupClusters.slice(0, 10).map((c) => ({
          kind: "html",
          location: c.pages.map((p) => p.url).slice(0, 3).join(" , "),
          summary: `توضیح تکراری در ${c.pages.length} صفحه: «${c.key.slice(0, 80)}»`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "low",
        seoImpact:
          "توضیحات تکراری پیش‌نمایش نتایج را یکسان می‌کند و تمایز صفحات را کاهش می‌دهد.",
        remediation:
          "برای هر صفحه یک meta description یکتا با طول حدود ۱۲۰ تا ۱۵۵ کاراکتر (حداکثر ~۹۲۰ پیکسل) متناسب با نام دسته‌بندی، محصول یا برند همان صفحه بنویسید.",
        limitations: null,
      });
    }

    const tooWideDesc = indexable.filter((p) => {
      if (!p.metaDescription || p.metaDescription.trim() === "") return false;
      const px =
        p.technicalSignals?.metaDescriptionPixelWidth ??
        estimateSerpPixelWidth(p.metaDescription, 14);
      return px > PERSIAN_SERP_DESCRIPTION_MAX_PX;
    });
    if (tooWideDesc.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "description-too-wide-px"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "طولانی‌بودن عرض پیکسلی Meta Description در نتایج گوگل (> ۹۲۰px)",
        description: `توضیحات متای ${tooWideDesc.length} صفحه از سقف عرض پیکسلی اسنیپت گوگل (~۹۲۰ پیکسل، معادل تقریباً ۱۲۰ تا ۱۵۵ کاراکتر فارسی) بیشتر است و در نتایج بریده می‌شود.`,
        diagnosticLogic:
          "تخمین عرض رندر Meta Description در اندازه قلم ۱۴px SERP برای متن فارسی/لاتین (> 920px).",
        impactScope: deriveImpactScope(tooWideDesc.length),
        affectedUrls: tooWideDesc.map((p) => p.url),
        affectedFiles: [],
        evidence: tooWideDesc.slice(0, 10).map((p) => {
          const px =
            p.technicalSignals?.metaDescriptionPixelWidth ??
            estimateSerpPixelWidth(p.metaDescription ?? "", 14);
          return {
            kind: "html",
            location: p.url,
            actualValue: `${px}px (${p.metaDescription?.length ?? 0} chars)`,
            expectedValue: `<= ${PERSIAN_SERP_DESCRIPTION_MAX_PX}px (~120-155 chars)`,
            summary: `عرض تخمینی ${px}px (${p.metaDescription?.length ?? 0} کاراکتر)`,
          };
        }),
        findingType: "probable",
        confidence: "medium",
        severity: "low",
        seoImpact:
          "بریده‌شدن انتهای توضیحات متا باعث ناقص‌ماندن فراخوان اقدام (CTA) یا اطلاعات قیمت/مزیت در صفحه نتایج می‌شود.",
        remediation:
          "توضیحات متا را بین ۱۲۰ تا ۱۵۵ کاراکتر (در حدود حداکثر ۹۲۰ پیکسل) خلاصه کنید و پیام اصلی را در ۱۱۰ کاراکتر نخست بیاورید.",
        limitations: null,
      });
    }

    return findings;
  },
};

export const headingH1Rule: SeoRule = {
  id: "HEADING_MISSING_OR_MULTIPLE_H1",
  version: "1.0.0",
  category: "content",
  description: "شناسایی نبود تگ H1 یا تعدد تگ‌های H1 در صفحات HTML قابل ایندکس.",
  preconditions: ["صفحه HTML با کد 200 و قابل ایندکس باشد"],
  detectionLogic: "بررسی headings.h1.length === 0 و headings.h1.length > 1.",
  falsePositiveConditions: ["صفحات SPA که H1 را پس از اجرای جاوااسکریپت رندر می‌کنند"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const indexable = ctx.pages.filter(isIndexable200HtmlPage);
    const missingH1 = indexable.filter((p) => p.headings.h1.length === 0);
    const multiH1 = indexable.filter((p) => p.headings.h1.length > 1);
    const findings: FindingDraft[] = [];

    if (missingH1.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "missing-h1"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "نبود تگ H1 در صفحات قابل ایندکس",
        description: `در ${missingH1.length} صفحه قابل ایندکس هیچ تگ <h1> یافت نشد.`,
        diagnosticLogic: "headings.h1.length === 0 در صفحات HTML قابل ایندکس.",
        impactScope: deriveImpactScope(missingH1.length),
        affectedUrls: missingH1.map((p) => p.url),
        affectedFiles: [],
        evidence: missingH1.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.url,
          summary: "تعداد H1: 0",
        })),
        findingType: "definite",
        confidence: "high",
        severity: "medium",
        seoImpact:
          "نبود H1 ساختار معنایی موضوع اصلی صفحه را برای موتورهای جستجو و دسترسی‌پذیری تضعیف می‌کند.",
        remediation:
          "در هر صفحه یک تگ <h1> اصلی متناظر با موضوع صفحه قرار دهید.",
        limitations:
          "در صفحات کاملاً کلاینت‌ساید (SPA) بدون SSR ممکن است H1 پس از اجرای جاوااسکریپت اضافه شود.",
      });
    }

    if (multiH1.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "multiple-h1"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "وجود بیش از یک تگ H1 در صفحه",
        description: `تعداد ${multiH1.length} صفحه بیش از یک تگ <h1> دارند.`,
        diagnosticLogic: "headings.h1.length > 1 در صفحات HTML قابل ایندکس.",
        impactScope: deriveImpactScope(multiH1.length),
        affectedUrls: multiH1.map((p) => p.url),
        affectedFiles: [],
        evidence: multiH1.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.url,
          summary: `تعداد H1: ${p.headings.h1.length} (${p.headings.h1.slice(0, 2).join(" | ")})`,
        })),
        findingType: "probable",
        confidence: "high",
        severity: "low",
        seoImpact:
          "تعدد H1 می‌تواند سلسله‌مراتب تیترها را مبهم کند (معمولاً به‌خاطر استفاده از H1 در لوگو یا کارت‌های تکرارشونده رخ می‌دهد).",
        remediation:
          "فقط تیتر اصلی صفحه را با <h1> نگه دارید و سایر بخش‌ها را به <h2>/<h3> یا <span> تبدیل کنید.",
        limitations: null,
      });
    }

    return findings;
  },
};

export const duplicatePersianContentRule: SeoRule = {
  id: "CONTENT_DUPLICATE_PERSIAN",
  version: "1.2.0",
  category: "content",
  description:
    "تشخیص محتوای تکراری دقیق (SHA-256) و محتوای اصلی بسیار مشابه پس از حذف هدر/منو/فوتر (SimHash Hamming <= 4) میان صفحات قابل ایندکس.",
  preconditions: [
    "صفحه وضعیت 200 HTML و قابل ایندکس دارد",
    "حداقل ۳۰ کلمه برای تطابق دقیق و ۶۰ کلمه محتوای اصلی (پس از حذف قالب مشترک) برای تطابق شبه‌تکراری دارد",
  ],
  detectionLogic:
    "گروه‌بندی بر اساس contentHash یکسان و خوشه‌بندی SimHash 64-bit روی متن اصلی پس از حذف هدر/منو/فوتر با فاصله همینگ <= 4 در SiteTechnicalSnapshot.",
  falsePositiveConditions: [
    "صفحات دارای canonical به صفحه دیگر قبلاً از مجموعه صفحات قابل ایندکس حذف شده‌اند",
    "صفحات با جداول مشخصات یا قالب‌های محصولی بسیار کوتاه که بدون متن یکتا مشابه دیده می‌شوند",
  ],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const snapshot = getOrBuildSiteSnapshot(ctx);
    const findings: FindingDraft[] = [];

    if (snapshot.exactDuplicateClusters.length > 0) {
      const affectedUrls = snapshot.exactDuplicateClusters.flatMap((c) =>
        c.pages.map((p) => p.page.url),
      );
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "exact-normalized-dup"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "محتوای تکراری میان صفحات قابل ایندکس",
        description: `تعداد ${snapshot.exactDuplicateClusters.length} خوشه محتوای یکسان (پس از نرمال‌سازی یونیکد فارسی) در ${affectedUrls.length} صفحه شناسایی شد.`,
        diagnosticLogic:
          "تطابق هش SHA-256 متن قابل مشاهده صفحه پس از نرمال‌سازی ی/ک/ارقام/نیم‌فاصله میان صفحات با >= 30 کلمه.",
        impactScope: "multi_page",
        affectedUrls,
        affectedFiles: [],
        evidence: snapshot.exactDuplicateClusters.slice(0, 10).map((c) => ({
          kind: "html",
          location: c.pages.map((p) => p.page.url).slice(0, 3).join(" , "),
          actualValue: c.hash,
          reason: `تطابق دقیق محتوای ${c.pages.length} صفحه`,
          summary: `${c.pages.length} صفحه با محتوای یکسان (${c.pages[0]?.content.wordCount ?? 0} کلمه)`,
        })),
        findingType: "definite",
        confidence: "high",
        confidenceReason: "تطابق کامل هش SHA-256 متن نرمال‌شده در صفحات مستقل.",
        severity: "medium",
        seoImpact:
          "محتوای تکراری باعث رقابت داخلی صفحات (Cannibalization) و اتلاف بودجه خزش می‌شود.",
        remediation:
          "صفحات تکراری را با canonical یا ریدایرکت 301 به نسخه اصلی هدایت کنید یا محتوای اختصاصی برای هر کدام بنویسید.",
        limitations:
          "بررسی بر اساس متن HTML است؛ در صفحاتی که بدنه اصلی با JS لود می‌شود ممکن است فقط پوسته مشترک یکسان دیده شود.",
      });
    }

    if (snapshot.nearDuplicateClusters.length > 0) {
      const affectedUrls = snapshot.nearDuplicateClusters.flatMap((c) =>
        c.pages.map((p) => p.page.url),
      );
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "simhash-near-dup"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "محتوای بسیار مشابه (Near-Duplicate) میان چند صفحه",
        description: `تعداد ${snapshot.nearDuplicateClusters.length} خوشه محتوای نزدیک به هم (SimHash) در ${affectedUrls.length} صفحه شناسایی شد.`,
        diagnosticLogic:
          "محاسبه فاصله همینگ <= 4 روی SimHash 64 بیتی متن اصلی (پس از حذف هدر، ناوبری و فوتر مشترک) برای صفحات با >= 60 کلمه محتوای اصلی.",
        impactScope: "multi_page",
        affectedUrls,
        affectedFiles: [],
        evidence: snapshot.nearDuplicateClusters.slice(0, 10).map((c) => ({
          kind: "html",
          location: c.pages.map((p) => p.page.url).slice(0, 3).join(" , "),
          actualValue: `hamming<=${c.maxDistance}`,
          reason: `شباهت متنی بالا در بخش اصلی صفحه (فاصله SimHash <= ${c.maxDistance} از ۶۴ بیت)`,
          summary: `${c.pages.length} صفحه با محتوای اصلی بسیار مشابه (فاصله همینگ ${c.maxDistance})`,
        })),
        findingType: "probable",
        confidence: "medium",
        confidenceReason: "تشخیص شباهت ساختاری متن اصلی با SimHash که نیازمند بررسی یکسان‌بودن قصد جستجوی صفحات است.",
        severity: "medium",
        seoImpact:
          "صفحات با هدف جستجوی یکسان و محتوای بسیار مشابه بودجه خزش را هدر می‌دهند و سیگنال رتبه‌بندی را تقسیم می‌کنند؛ اما اگر هدف صفحات متفاوت باشد نشانه‌ی کمبود محتوای یکتا در برابر قالب مشترک است.",
        remediation:
          "ابتدا بررسی کنید صفحات خوشه قصد جستجوی یکسانی دارند یا خیر: صفحات هم‌پوشان با قصد یکسان را ادغام یا canonical کنید؛ برای صفحات با قصد متفاوت (مثل دسته‌های جداگانه)، محتوای یکتای اصلی را غنی‌تر کنید.",
        limitations:
          "در سایت‌هایی که محتوای اصلی صفحات کم است و ساختار کارت/جدول تکراری دارند، لازم است پیش از ادغام یا canonical، تفاوت هدف کاربر بررسی شود.",
      });
    }

    return findings;
  },
};

export const thinHtmlContentRule: SeoRule = {
  id: "CONTENT_THIN_HTML",
  version: "1.2.0",
  category: "content",
  description: "شناسایی صفحات قابل ایندکس غیرکاربردی با محتوای اصلی کم در HTML اولیه و تفکیک صفحات CSR/SPA.",
  preconditions: ["صفحه 200 HTML قابل ایندکس غیر از صفحه اصلی و صفحات کاربردی/قانونی", "تعداد کلمات محتوای اصلی < 150"],
  detectionLogic:
    "بررسی prof.content.isThin روی متن اصلی (پس از حذف هدر/منو/فوتر) و تفکیک صفحات دارای پوسته JS (hasClientShellOnly).",
  falsePositiveConditions: [
    "صفحات گالری، ابزار یا صفحات CSR که متن اصلی را با جاوااسکریپت لود می‌کنند",
  ],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const snapshot = getOrBuildSiteSnapshot(ctx);
    const thinProfiles = snapshot.profiles.filter((p) => p.content.isThin);
    if (thinProfiles.length === 0) return [];

    const hasSpaShell = thinProfiles.some((p) => p.content.hasClientShellOnly);

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "thin-html-under-150"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "صفحات با محتوای اصلی کم در HTML اولیه (نیازمند بررسی انسانی)",
        description: `تعداد ${thinProfiles.length} صفحه قابل ایندکس در بخش محتوای اصلی HTML اولیه متن محدودی (کمتر از ۱۵۰ کلمه) دارند.`,
        diagnosticLogic:
          "شمارش کلمات متن اصلی HTML پس از حذف قالب مشترک (هدر/منو/فوتر) و نرمال‌سازی فارسی (< 150 کلمه به عنوان شاخص غربالگری).",
        impactScope: deriveImpactScope(thinProfiles.length),
        affectedUrls: thinProfiles.map((p) => p.page.url),
        affectedFiles: [],
        evidence: thinProfiles.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.page.url,
          actualValue: `${p.content.mainContentWordCount} main words`,
          reason: p.content.hasClientShellOnly
            ? "احتمال رندر سمت کلاینت (پوسته SPA با اسکریپت‌های متعدد)"
            : "حجم متن اصلی HTML کمتر از ۱۵۰ کلمه است",
          summary: `تعداد کلمات محتوای اصلی: ${p.content.mainContentWordCount}${p.content.hasClientShellOnly ? " (پوسته CSR/SPA)" : ""}`,
        })),
        findingType: "needs_human_review",
        confidence: "low",
        confidenceReason: hasSpaShell
          ? "نشانه‌های پوسته جاوااسکریپتی (SPA/CSR) مشاهده شده؛ محتوای نهایی ممکن است پس از رندر مرورگر کامل باشد."
          : "کوتاه‌بودن متن ممکن است متناسب با ماهیت صفحه (مثل صفحه برند/گالری) یا ناشی از رندر سمت کلاینت باشد.",
        severity: "low",
        seoImpact:
          "تعداد کلمات به‌تنهایی عامل رتبه‌بندی نیست، اما اگر یک صفحه فرود تجاری یا آموزشی محتوای کافی برای پاسخ به نیاز جستجوگر نداشته باشد، شانس رتبه‌گیری ضعیف می‌شود.",
        remediation:
          "ابتدا هدف صفحه را بررسی کنید: برای صفحات دسته‌بندی یا برند، به‌جای افزودن متن پرکننده، اطلاعات واقعی و کاربردی (راهنمای انتخاب، مشخصات کلیدی، سوالات متداول یا لینک‌های ساختاری مرتبط) ارائه دهید؛ اگر محتوا با JS لود می‌شود SSR/SSG را بررسی کنید.",
        limitations:
          "آستانه ۱۵۰ کلمه صرفاً یک شاخص غربالگری اولیه است و نباید معیار افزودن متن اضافی در نظر گرفته شود؛ همچنین صفحات CSR ممکن است در مرورگر متن بیشتری داشته باشند.",
      },
    ];
  },
};

export const mediaMissingAltRule: SeoRule = {
  id: "MEDIA_IMAGES_MISSING_ALT",
  version: "1.0.0",
  category: "media",
  description: "شناسایی تصاویر بدون صفت alt یا با alt خالی در صفحات قابل ایندکس.",
  preconditions: ["صفحه HTML با کد 200 و قابل ایندکس دارای تگ <img> باشد"],
  detectionLogic: "شمارش تگ‌های img فاقد صفت alt غیرخالی.",
  falsePositiveConditions: ["تصاویر کاملاً تزئینی یا آیکون‌هایی که عمداً باید alt=\"\" داشته باشند"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const affected = ctx.pages.filter(
      (p) => isIndexable200HtmlPage(p) && p.imagesMissingAlt > 0,
    );
    if (affected.length === 0) return [];

    const totalMissing = affected.reduce((sum, p) => sum + p.imagesMissingAlt, 0);
    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "missing-img-alt"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "تصاویر فاقد متن جایگزین (alt)",
        description: `در ${affected.length} صفحه، مجموعاً ${totalMissing} تصویر بدون ویژگی alt یا با alt خالی یافت شد.`,
        diagnosticLogic: "بررسی img[alt] ناموجود یا خالی در صفحات قابل ایندکس.",
        impactScope: deriveImpactScope(affected.length),
        affectedUrls: affected.map((p) => p.url),
        affectedFiles: [],
        evidence: affected.slice(0, 12).map((p) => ({
          kind: "html",
          location: p.url,
          summary: `${p.imagesMissingAlt} از ${p.imagesTotal} تصویر بدون alt${
            p.imagesSampleMissing[0]
              ? ` (نمونه: ${p.imagesSampleMissing[0]})`
              : ""
          }`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "low",
        seoImpact:
          "نبود alt دسترسی‌پذیری را کاهش می‌دهد و شانس دیده‌شدن تصاویر در جستجوی تصویری گوگل را کم می‌کند.",
        remediation:
          "برای تصاویر محتوایی و محصولی alt توصیفی و کوتاه بنویسید (برای تصاویر صرفاً تزئینی alt=\"\" قابل قبول است).",
        limitations: null,
      },
    ];
  },
};

export const structuredDataAndHreflangRule: SeoRule = {
  id: "STRUCTURED_DATA_AND_HREFLANG_ISSUES",
  version: "1.0.0",
  category: "structured_data",
  description: "شناسایی خطاهای نحوی JSON-LD و خطاهای لینک‌های hreflang/زبان در HTML.",
  preconditions: ["صفحه HTML 200 دارای اسکریپت application/ld+json یا تگ hreflang باشد"],
  detectionLogic: "پارس JSON-LD و بررسی فرمت استاندارد کد زبان و لینک‌های hreflang.",
  falsePositiveConditions: ["اسکریپت‌های JSON-LD پویا که در کلاینت تزریق می‌شوند"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    const jsonLdBroken = ctx.pages.filter(
      (p) => isIndexable200HtmlPage(p) && p.structuredDataErrors > 0,
    );
    const findings: FindingDraft[] = [];

    if (jsonLdBroken.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "invalid-jsonld"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "خطای نحوی JSON-LD در داده‌های ساختاریافته (Structured Data)",
        description: `در ${jsonLdBroken.length} صفحه، اسکریپت application/ld+json معتبر نیست و با خطای JSON.parse مواجه شد.`,
        diagnosticLogic:
          "اجرای JSON.parse روی محتوای script[type='application/ld+json'] در صفحات قابل ایندکس.",
        impactScope: deriveImpactScope(jsonLdBroken.length),
        affectedUrls: jsonLdBroken.map((p) => p.url),
        affectedFiles: [],
        evidence: jsonLdBroken.slice(0, 10).map((p) => ({
          kind: "html",
          location: p.url,
          summary: `${p.structuredDataErrors} بلوک JSON-LD نامعتبر`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "high",
        seoImpact:
          "خطای نحوی JSON-LD باعث نادیده‌گرفتن کامل Schema و از دست رفتن Rich Results می‌شود.",
        remediation:
          "اسکریپت JSON-LD را اصلاح و با Schema Validator بررسی کنید (از کامای اضافی یا کاراکترهای کنترل نشده داخل رشته جلوگیری کنید).",
        limitations: null,
      });
    }

    const dupHreflang = ctx.pages.filter((p) => {
      if (!isIndexable200HtmlPage(p) || p.hreflangLinks.length === 0) return false;
      const seenCodes = new Set<string>();
      for (const item of p.hreflangLinks) {
        const code = item.hreflang.toLowerCase();
        if (seenCodes.has(code)) return true;
        seenCodes.add(code);
      }
      return false;
    });

    if (dupHreflang.length > 0) {
      findings.push({
        fingerprint: buildFindingFingerprint(this.id, "duplicate-hreflang"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "کدهای تکراری hreflang در یک صفحه",
        description: `در ${dupHreflang.length} صفحه بیش از یک تگ alternate با کد زبان/منطقه hreflang یکسان وجود دارد.`,
        diagnosticLogic:
          "بررسی تکراری‌بودن مقدار hreflang در link[rel='alternate'][hreflang].",
        impactScope: deriveImpactScope(dupHreflang.length),
        affectedUrls: dupHreflang.map((p) => p.url),
        affectedFiles: [],
        evidence: dupHreflang.slice(0, 10).map((p) => ({
          kind: "html",
          location: p.url,
          summary: `کدهای hreflang: ${p.hreflangLinks.map((h) => h.hreflang).join(", ")}`,
        })),
        findingType: "definite",
        confidence: "high",
        severity: "medium",
        seoImpact:
          "تگ‌های hreflang متعارض می‌توانند توسط موتورهای جستجو نادیده گرفته شوند.",
        remediation:
          "برای هر زبان/منطقه فقط یک آدرس دقیق در هر صفحه تعریف کنید.",
        limitations: null,
      });
    }

    return findings;
  },
};

export const orphanSitemapPagesRule: SeoRule = {
  id: "ORPHAN_SITEMAP_PAGES",
  version: "1.1.0",
  category: "architecture",
  description: "شناسایی صفحات موجود در sitemap.xml که هیچ لینک داخلی از صفحات خزش‌شده دریافت نکرده‌اند.",
  preconditions: ["خزش به سقف صفحات نرسیده باشد (crawlTruncated !== true)", "inSitemap=true و inlinksCount=0"],
  detectionLogic: "تطبیق URLهای sitemap با گراف لینک‌های داخلی استخراج‌شده.",
  falsePositiveConditions: ["لینک‌هایی که صرفاً با JavaScript یا پس از تعامل کاربر ساخته می‌شوند"],
  evaluate(ctx: RuleEvaluationContext): FindingDraft[] {
    // Avoid false positives when crawl stopped early due to page cap before traversing internal links
    if (ctx.crawlMetadata.crawlTruncated) {
      return [];
    }
    const orphans = ctx.pages.filter(
      (p) =>
        p.inSitemap &&
        !p.blockedByRobots &&
        p.statusCode !== null &&
        p.statusCode >= 200 &&
        p.statusCode < 300 &&
        p.inlinksCount === 0 &&
        !isRootPageUrl(p.normalizedUrl, ctx.siteBaseUrl),
    );
    if (orphans.length === 0) return [];

    return [
      {
        fingerprint: buildFindingFingerprint(this.id, "orphan-in-sitemap"),
        ruleId: this.id,
        ruleVersion: this.version,
        title: "صفحات یتیم (Orphan Pages) در sitemap بدون لینک داخلی",
        description: `تعداد ${orphans.length} صفحه موجود در sitemap.xml از هیچ‌کدام از صفحات خزش‌شده لینک داخلی دریافت نکرده‌اند.`,
        diagnosticLogic:
          "صفحات دارای inSitemap=true و وضعیت 2xx (غیر از صفحه اصلی) که inlinksCount === 0 دارند.",
        impactScope: deriveImpactScope(orphans.length),
        affectedUrls: orphans.map((p) => p.url),
        affectedFiles: [],
        evidence: orphans.slice(0, 12).map((p) => ({
          kind: "sitemap",
          location: p.url,
          summary: "در sitemap.xml هست ولی لینک داخلی ورودی در صفحات خزش‌شده یافت نشد.",
        })),
        findingType: "probable",
        confidence: "medium",
        severity: "medium",
        seoImpact:
          "صفحات بدون لینک داخلی اعتبار داخلی (PageRank) کمی دریافت می‌کنند و کمتر خزش می‌شوند.",
        remediation:
          "از دسته‌بندی‌ها، منوها یا مقالات مرتبط به این صفحات لینک داخلی بدهید.",
        limitations:
          "اگر سایت بسیار بزرگ است و به سقف صفحات خزش رسیده، ممکن است لینک ورودی در صفحاتی باشد که هنوز خزش نشده‌اند یا با JS ساخته می‌شوند.",
      },
    ];
  },
};

export const CONTENT_AND_ONPAGE_RULES: SeoRule[] = [
  metaTitleRule,
  metaDescriptionRule,
  headingH1Rule,
  duplicatePersianContentRule,
  thinHtmlContentRule,
  mediaMissingAltRule,
  structuredDataAndHreflangRule,
  orphanSitemapPagesRule,
];
