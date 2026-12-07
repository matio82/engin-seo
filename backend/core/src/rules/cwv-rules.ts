import type {
  CrawledPageRow,
  PageSpeedMetricRow,
} from "../db/schema.js";
import type { FindingDraft } from "../domain/types.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";
import { buildFindingFingerprint, deriveImpactScope } from "./types.js";

export interface CwvDiagnosticContext {
  siteBaseUrl: string;
  siteDomain: string;
  metrics: ReadonlyArray<PageSpeedMetricRow>;
  crawledPages: ReadonlyArray<CrawledPageRow>;
}

function safeNormalize(raw: string): string {
  try {
    return normalizeUrlForComparison(raw);
  } catch {
    return raw.trim();
  }
}

function uniqueUrls(rows: ReadonlyArray<PageSpeedMetricRow>): string[] {
  return Array.from(new Set(rows.map((r) => r.pageUrl)));
}

/**
 * Evaluates deterministic Google Core Web Vitals & headless JS render parity rules
 * across CrUX field metrics and Lighthouse lab audits.
 */
export function evaluateCwvDiagnosticRules(
  context: CwvDiagnosticContext,
): FindingDraft[] {
  const drafts: FindingDraft[] = [];
  if (context.metrics.length === 0) {
    return drafts;
  }

  const crawledByNormUrl = new Map<string, CrawledPageRow>();
  for (const p of context.crawledPages) {
    crawledByNormUrl.set(p.normalizedUrl, p);
  }

  // 1. LCP > 2500ms (Poor > 4000ms -> critical, Needs Improvement 2500..4000ms -> high)
  const slowLcp = context.metrics
    .filter((m) => m.lcpMs !== null && m.lcpMs > 2500)
    .sort((a, b) => (b.lcpMs ?? 0) - (a.lcpMs ?? 0));

  if (slowLcp.length > 0) {
    const worstMs = slowLcp[0]!.lcpMs ?? 0;
    const isPoor = worstMs > 4000;
    const urls = uniqueUrls(slowLcp);
    const sampleOpps = slowLcp[0]!.opportunities
      .filter((o) => (o.savingsMs ?? 0) > 150)
      .slice(0, 3)
      .map((o) => `${o.title} (~${Math.round(o.savingsMs!)}ms)`)
      .join("، ");

    drafts.push({
      fingerprint: buildFindingFingerprint("CWV_POOR_LCP", context.siteDomain),
      ruleId: "CWV_POOR_LCP",
      ruleVersion: "1.0.0",
      title: isPoor
        ? "کندی شدید بارگذاری محتوای اصلی (LCP بالاتر از ۴ ثانیه)"
        : "نیاز به بهینه‌سازی زمان بارگذاری محتوای اصلی (LCP > 2.5s)",
      description: `در ${urls.length} صفحه، شاخص Largest Contentful Paint از آستانه استاندارد ۲.۵ ثانیه بیشتر است (بدترین مقدار: ${(worstMs / 1000).toFixed(2)} ثانیه روی ${slowLcp[0]!.strategy}).`,
      diagnosticLogic:
        "Google PageSpeed / CrUX LCP > 2500ms (critical > 4000ms, high > 2500ms).",
      impactScope: deriveImpactScope(urls.length),
      affectedUrls: urls,
      affectedFiles: [],
      evidence: slowLcp.slice(0, 5).map((m) => ({
        kind: "http",
        location: m.pageUrl,
        summary: `[${m.strategy}/${m.metricSource === "crux_field" ? "CrUX واقعی" : "Lighthouse"}] LCP=${((m.lcpMs ?? 0) / 1000).toFixed(2)}s${m.lcpElement ? ` | المان: ${m.lcpElement}` : ""}`,
      })),
      findingType: "definite",
      confidence: "high",
      severity: isPoor ? "critical" : "high",
      seoImpact:
        "LCP یکی از سه سیگنال اصلی Page Experience گوگل است و کندی آن نرخ خروج کاربر را افزایش و شانس رقابت در کلمات رقابتی را کاهش می‌دهد.",
      remediation: sampleOpps
        ? `المان اصلی LCP را preload کنید، حجم تصویر Hero را با WebP/AVIF کاهش دهید و موارد پیشنهادی Lighthouse را برطرف کنید: ${sampleOpps}.`
        : "تصویر یا بلوک اصلی LCP را با fetchpriority=\"high\" preload کنید، CSS/JS مسدودکننده رندر را کاهش دهید و از کش سرور/CDN استفاده کنید.",
      limitations: null,
    });
  }

  // 2. CLS > 0.1 (Poor > 0.25 -> high, Needs Improvement 0.1..0.25 -> medium)
  const highCls = context.metrics
    .filter((m) => m.cls !== null && m.cls > 0.1)
    .sort((a, b) => (b.cls ?? 0) - (a.cls ?? 0));

  if (highCls.length > 0) {
    const worstCls = highCls[0]!.cls ?? 0;
    const isPoor = worstCls > 0.25;
    const urls = uniqueUrls(highCls);
    drafts.push({
      fingerprint: buildFindingFingerprint("CWV_HIGH_CLS", context.siteDomain),
      ruleId: "CWV_HIGH_CLS",
      ruleVersion: "1.0.0",
      title: "پرش بصری چیدمان صفحه (CLS بالاتر از ۰.۱)",
      description: `در ${urls.length} صفحه شاخص Cumulative Layout Shift از آستانه ۰.۱ بالاتر است (بدترین مقدار: ${worstCls.toFixed(3)} در ${highCls[0]!.strategy}).`,
      diagnosticLogic: "Google Core Web Vitals CLS > 0.1 (high > 0.25, medium > 0.1).",
      impactScope: deriveImpactScope(urls.length),
      affectedUrls: urls,
      affectedFiles: [],
      evidence: highCls.slice(0, 5).map((m) => ({
        kind: "http",
        location: m.pageUrl,
        summary: `[${m.strategy}] CLS=${(m.cls ?? 0).toFixed(3)}`,
      })),
      findingType: "definite",
      confidence: "high",
      severity: isPoor ? "high" : "medium",
      seoImpact:
        "پرش ناگهانی عناصر هنگام لود صفحه باعث جابه‌جایی لینک/دکمه زیر انگشت کاربر و افت امتیاز Core Web Vitals می‌شود.",
      remediation:
        "برای تمام تصاویر و تبلیغات width/height یا aspect-ratio ثابت تعریف کنید، فونت فارسی را با font-display: swap بارگذاری کنید و جایگاه بنرهای داینامیک را از پیش رزرو کنید.",
      limitations: null,
    });
  }

  // 3. INP > 200ms (field) OR TBT > 200ms (lab proxy)
  const slowResponsiveness = context.metrics
    .filter(
      (m) =>
        (m.inpMs !== null && m.inpMs > 200) ||
        (m.inpMs === null && m.tbtMs !== null && m.tbtMs > 200),
    )
    .sort((a, b) => (b.inpMs ?? b.tbtMs ?? 0) - (a.inpMs ?? a.tbtMs ?? 0));

  if (slowResponsiveness.length > 0) {
    const first = slowResponsiveness[0]!;
    const usingFieldInp = first.inpMs !== null;
    const worstVal = first.inpMs ?? first.tbtMs ?? 0;
    const isSevere = usingFieldInp ? worstVal > 500 : worstVal > 600;
    const urls = uniqueUrls(slowResponsiveness);

    drafts.push({
      fingerprint: buildFindingFingerprint(
        "CWV_SLOW_INP_OR_TBT",
        context.siteDomain,
      ),
      ruleId: "CWV_SLOW_INP_OR_TBT",
      ruleVersion: "1.0.0",
      title: usingFieldInp
        ? "تأخیر در پاسخ‌گویی به تعامل کاربر (INP بالاتر از ۲۰۰ میلی‌ثانیه)"
        : "قفل‌شدن رشته اصلی جاوااسکریپت (TBT بالای ۲۰۰ms؛ شاخص آزمایشگاهی INP)",
      description: `در ${urls.length} صفحه اجرای سنگین جاوااسکریپت باعث تأخیر در پاسخ‌گویی تعامل کاربر شده است (بدترین مقدار: ${Math.round(worstVal)}ms روی ${first.strategy}).`,
      diagnosticLogic: usingFieldInp
        ? "CrUX real-user INP > 200ms (high > 500ms)."
        : "Lighthouse lab TBT > 200ms when CrUX field INP is unavailable.",
      impactScope: deriveImpactScope(urls.length),
      affectedUrls: urls,
      affectedFiles: [],
      evidence: slowResponsiveness.slice(0, 5).map((m) => ({
        kind: "http",
        location: m.pageUrl,
        summary:
          m.inpMs !== null
            ? `[${m.strategy}/CrUX] INP=${Math.round(m.inpMs)}ms`
            : `[${m.strategy}/Lighthouse Lab] TBT=${Math.round(m.tbtMs ?? 0)}ms`,
      })),
      findingType: usingFieldInp ? "definite" : "probable",
      confidence: usingFieldInp ? "high" : "medium",
      severity: isSevere ? "high" : "medium",
      seoImpact:
        "تأخیر در پاسخ به کلیک و تایپ، سیگنال INP گوگل را تضعیف کرده و تجربه کاربری موبایل را به‌شدت کند می‌کند.",
      remediation:
        "باندل‌های جاوااسکریپت غیرضروری را code-split کنید، اسکریپت‌های شخص ثالث (چت/تگ‌منیجر) را به تاخیر بیندازید و کارهای سنگین main thread را بشکنید.",
      limitations: usingFieldInp
        ? null
        : "داده میدانی CrUX INP برای این دامنه کافی نبوده و مقدار TBT آزمایشگاهی به‌عنوان شاخص جایگزین گزارش شده است.",
    });
  }

  // 4. Slow TTFB > 800ms
  const slowTtfb = context.metrics
    .filter((m) => m.ttfbMs !== null && m.ttfbMs > 800)
    .sort((a, b) => (b.ttfbMs ?? 0) - (a.ttfbMs ?? 0));

  if (slowTtfb.length > 0) {
    const worstTtfb = slowTtfb[0]!.ttfbMs ?? 0;
    const urls = uniqueUrls(slowTtfb);
    drafts.push({
      fingerprint: buildFindingFingerprint("CWV_SLOW_TTFB", context.siteDomain),
      ruleId: "CWV_SLOW_TTFB",
      ruleVersion: "1.0.0",
      title: "زمان پاسخ اولیه سرور بالا (TTFB بیش از ۸۰۰ میلی‌ثانیه)",
      description: `زمان دریافت اولین بایت از سرور در ${urls.length} صفحه بالای ۸۰۰ میلی‌ثانیه بوده است (بدترین مقدار: ${Math.round(worstTtfb)}ms).`,
      diagnosticLogic: "TTFB > 800ms (high > 1800ms).",
      impactScope: deriveImpactScope(urls.length),
      affectedUrls: urls,
      affectedFiles: [],
      evidence: slowTtfb.slice(0, 5).map((m) => ({
        kind: "http",
        location: m.pageUrl,
        summary: `[${m.strategy}] TTFB=${Math.round(m.ttfbMs ?? 0)}ms`,
      })),
      findingType: "definite",
      confidence: "high",
      severity: worstTtfb > 1800 ? "high" : "medium",
      seoImpact:
        "TTFB بالا مستقیماً تمام مراحل بعدی لود (FCP و LCP) را به تأخیر می‌اندازد و بودجه خزش ربات گوگل را محدود می‌کند.",
      remediation:
        "کش صفحه یا ISR/Edge Cache را فعال کنید، کوئری‌های کند دیتابیس در SSR را بهینه کنید و فشرده‌سازی Brotli/Gzip را روی سرور تنظیم کنید.",
      limitations: null,
    });
  }

  // 5. Headless JS render SEO divergence vs SSR HTML (is-crawlable or canonical mismatch)
  const renderIssues: Array<{
    metric: PageSpeedMetricRow;
    reason: string;
  }> = [];

  for (const m of context.metrics) {
    if (m.isCrawlable === false) {
      renderIssues.push({
        metric: m,
        reason: "مرورگر رندرکننده Lighthouse اعلام کرد صفحه در حالت رندر JS قابل ایندکس نیست (is-crawlable = false).",
      });
      continue;
    }
    if (m.renderedCanonical) {
      const crawled = crawledByNormUrl.get(m.normalizedUrl);
      if (
        crawled?.canonicalUrl &&
        safeNormalize(crawled.canonicalUrl) !== safeNormalize(m.renderedCanonical)
      ) {
        renderIssues.push({
          metric: m,
          reason: `تغییر Canonical پس از اجرای JS: HTML اولیه=${crawled.canonicalUrl} اما رندر مرورگر=${m.renderedCanonical}`,
        });
      }
    }
  }

  if (renderIssues.length > 0) {
    const urls = Array.from(new Set(renderIssues.map((r) => r.metric.pageUrl)));
    drafts.push({
      fingerprint: buildFindingFingerprint(
        "CWV_RENDERED_SEO_DIVERGENCE",
        context.siteDomain,
      ),
      ruleId: "CWV_RENDERED_SEO_DIVERGENCE",
      ruleVersion: "1.0.0",
      title: "ناهماهنگی سئو در رندر واقعی جاوااسکریپت (Headless vs HTML اولیه)",
      description: `در بررسی رندر مرورگر واقعی Lighthouse، ${urls.length} صفحه مشکل ایندکس‌پذیری یا تغییر تگ Canonical پس از اجرای جاوااسکریپت نشان دادند.`,
      diagnosticLogic:
        "Lighthouse rendered is-crawlable=false OR rendered canonical differs from SSR HTML canonical.",
      impactScope: deriveImpactScope(urls.length),
      affectedUrls: urls,
      affectedFiles: [],
      evidence: renderIssues.slice(0, 5).map((item) => ({
        kind: "http",
        location: item.metric.pageUrl,
        summary: item.reason,
      })),
      findingType: "definite",
      confidence: "high",
      severity: "critical",
      seoImpact:
        "تغییر وضعیت indexability یا canonical با جاوااسکریپت می‌تواند باعث سردرگمی ربات گوگل یا حذف اشتباهی صفحه از ایندکس شود.",
      remediation:
        "متادیتا، robots meta و تگ Canonical را به‌صورت کامل در HTML سمت سرور (SSR) رندر کنید و از بازنویسی آن در کلاینت بپرهیزید.",
      limitations: null,
    });
  }

  return drafts;
}
