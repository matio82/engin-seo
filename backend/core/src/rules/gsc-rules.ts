import type {
  CrawledPageRow,
  GscSearchMetricRow,
  GscUrlInspectionRow,
} from "../db/schema.js";
import {
  SEARCH_INTENT_LABELS_FA,
  areSearchIntentsCompatible,
  classifyPageTypeAndIntent,
  classifyQueryIntent,
} from "../crawler/page-classifier.js";
import type { FindingDraft } from "../domain/types.js";
import { normalizeUrlForComparison } from "../persian/normalize.js";
import { buildFindingFingerprint, deriveImpactScope } from "./types.js";

export interface GscDiagnosticContext {
  siteBaseUrl: string;
  siteDomain: string;
  pages: ReadonlyArray<CrawledPageRow>;
  metrics: ReadonlyArray<GscSearchMetricRow>;
  previousMetrics?: ReadonlyArray<GscSearchMetricRow>;
  inspections: ReadonlyArray<GscUrlInspectionRow>;
}

/**
 * Evaluates deterministic cross-correlation SEO rules over real Google Search Console
 * performance rows, URL Inspection verdicts, and crawled HTML indexability signals.
 */
export function evaluateGscDiagnosticRules(
  context: GscDiagnosticContext,
): FindingDraft[] {
  const drafts: FindingDraft[] = [];
  const pageByNormUrl = new Map<string, CrawledPageRow>();
  for (const p of context.pages) {
    pageByNormUrl.set(p.normalizedUrl, p);
  }

  const pageLevelRows = context.metrics.filter((m) => !m.query);
  const queryLevelRows = context.metrics.filter((m) => Boolean(m.query));

  // 1. High-impression pages with weak CTR near page 1 (Quick Wins for Title/Meta optimization)
  const lowCtrPages = pageLevelRows
    .filter((m) => m.impressions >= 100 && m.position <= 15 && m.ctr < 0.025)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 10);

  if (lowCtrPages.length > 0) {
    const urls = lowCtrPages.map((m) => m.pageUrl);
    drafts.push({
      fingerprint: buildFindingFingerprint(
        "GSC_HIGH_IMPRESSION_LOW_CTR",
        context.siteDomain,
      ),
      ruleId: "GSC_HIGH_IMPRESSION_LOW_CTR",
      ruleVersion: "1.0.0",
      title: "ایمپرشن بالا با نرخ کلیک (CTR) پایین در صفحات پرترافیک بالقوه",
      description: `${lowCtrPages.length} صفحه در جایگاه میانگین زیر ۱۵ و با بیش از ۱۰۰ نمایش، نرخ کلیک کمتر از ۲.۵٪ دارند.`,
      diagnosticLogic:
        "GSC Search Analytics page rows with impressions >= 100, position <= 15, ctr < 0.025",
      impactScope: deriveImpactScope(urls.length),
      affectedUrls: urls,
      affectedFiles: [],
      evidence: lowCtrPages.slice(0, 5).map((m) => ({
        kind: "http",
        location: m.pageUrl,
        summary: `impressions=${m.impressions}, clicks=${m.clicks}, CTR=${(m.ctr * 100).toFixed(2)}%, pos=${m.position.toFixed(1)}`,
      })),
      findingType: "definite",
      confidence: "high",
      severity: "high",
      seoImpact:
        "بدون نیاز به لینک‌سازی جدید، صرفاً با جذاب‌تر کردن Title و Meta Description می‌توان ترافیک ارگانیک این صفحات را افزایش داد.",
      remediation:
        "Title را با مزیت رقابتی و نیت جستجوی کاربر بازنویسی کنید، عدد یا سال به‌روز بگذارید و Meta Description را با فراخوان اقدام (CTA) دقیق اصلاح کنید.",
      limitations: null,
    });
  }

  // 2. Striking distance queries (positions 8..20 with substantial demand)
  const strikingQueries = queryLevelRows
    .filter((m) => m.impressions >= 50 && m.position >= 8 && m.position <= 20)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 12);

  if (strikingQueries.length > 0) {
    const urls = Array.from(new Set(strikingQueries.map((m) => m.pageUrl)));
    drafts.push({
      fingerprint: buildFindingFingerprint(
        "GSC_STRIKING_DISTANCE_OPPORTUNITY",
        context.siteDomain,
      ),
      ruleId: "GSC_STRIKING_DISTANCE_OPPORTUNITY",
      ruleVersion: "1.0.0",
      title: "فرصت طلایی رشد سریع (جایگاه ۸ تا ۲۰ با تقاضای جستجوی بالا)",
      description: `${strikingQueries.length} عبارت کلیدی با مجموع نمایش بالا در لبه صفحه اول و دوم گوگل قرار دارند.`,
      diagnosticLogic:
        "GSC query×page rows with impressions >= 50 and average position between 8 and 20",
      impactScope: deriveImpactScope(urls.length),
      affectedUrls: urls,
      affectedFiles: [],
      evidence: strikingQueries.slice(0, 5).map((m) => ({
        kind: "html",
        location: m.pageUrl,
        summary: `query="${m.query}", impressions=${m.impressions}, pos=${m.position.toFixed(1)}, clicks=${m.clicks}`,
      })),
      findingType: "probable",
      confidence: "high",
      severity: "medium",
      seoImpact:
        "تقویت هدفمند محتوا و لینک‌سازی داخلی برای این کلمات معمولاً سریع‌ترین بازدهی رتبه به صفحه اول را ایجاد می‌کند.",
      remediation:
        "عبارات کلیدی فوق را در H2/پاراگراف اول صفحه هدف پوشش عمیق‌تر دهید و از صفحات قوی‌تر سایت با انکرتکست مرتبط به این URLها لینک داخلی بدهید.",
      limitations: null,
    });
  }

  // 3. Indexability mismatch between crawl (indexable) and Google URL Inspection (non-PASS)
  const failingInspections = context.inspections.filter(
    (insp) => insp.verdict !== "PASS",
  );
  if (failingInspections.length > 0) {
    const urls = failingInspections.map((i) => i.pageUrl);
    const crawlConflictUrls = failingInspections.filter((insp) => {
      const crawled = pageByNormUrl.get(insp.normalizedUrl);
      return crawled?.indexability === "indexable";
    });
    const isCritical = crawlConflictUrls.length > 0 || failingInspections.some((i) => i.verdict === "FAIL");

    drafts.push({
      fingerprint: buildFindingFingerprint(
        "GSC_INDEXABILITY_MISMATCH",
        context.siteDomain,
      ),
      ruleId: "GSC_INDEXABILITY_MISMATCH",
      ruleVersion: "1.0.0",
      title: "عدم ایندکس یا خطای پوششی در Google Search Console",
      description:
        crawlConflictUrls.length > 0
          ? `${failingInspections.length} URL در بررسی ایندکس گوگل وضعیت PASS ندارند (${crawlConflictUrls.length} مورد در خزش HTML سالم و قابل ایندکس دیده شده‌اند).`
          : `${failingInspections.length} URL در URL Inspection گوگل وضعیت غیر از PASS گزارش کرده‌اند.`,
      diagnosticLogic:
        "GSC URL Inspection verdict != PASS cross-referenced with crawled_pages indexability",
      impactScope: deriveImpactScope(urls.length),
      affectedUrls: urls,
      affectedFiles: [],
      evidence: failingInspections.slice(0, 6).map((insp) => ({
        kind: "http",
        location: insp.pageUrl,
        summary: `verdict=${insp.verdict}, coverageState="${insp.coverageState}", indexingState=${insp.indexingState ?? "unknown"}`,
      })),
      findingType: "definite",
      confidence: "high",
      severity: isCritical ? "critical" : "high",
      seoImpact:
        "صفحات با وجود باز بودن فنی در HTML، در نتایج گوگل نمایش داده نمی‌شوند یا دچار افت پوشش ایندکس شده‌اند.",
      remediation:
        "علت coverageState گوگل را بررسی کنید (مثل Discovered/Crawled - currently not indexed، خطای ریدایرکت یا مسدودسازی ربات)، محتوای منحصربه‌فرد صفحه و لینک‌های ورودی داخلی آن را تقویت کنید.",
      limitations: null,
    });
  }

  // 4. Google Canonical vs User Canonical divergence
  const canonicalDivergences = context.inspections.filter((insp) => {
    if (!insp.googleCanonical) return false;
    const referenceUrl = insp.userCanonical || insp.pageUrl;
    try {
      return (
        normalizeUrlForComparison(insp.googleCanonical) !==
        normalizeUrlForComparison(referenceUrl)
      );
    } catch {
      return insp.googleCanonical !== referenceUrl;
    }
  });

  if (canonicalDivergences.length > 0) {
    const urls = canonicalDivergences.map((i) => i.pageUrl);
    drafts.push({
      fingerprint: buildFindingFingerprint(
        "GSC_CANONICAL_DIVERGENCE",
        context.siteDomain,
      ),
      ruleId: "GSC_CANONICAL_DIVERGENCE",
      ruleVersion: "1.0.0",
      title: "اختلاف Canonical انتخاب‌شده توسط گوگل با Canonical سایت",
      description: `گوگل برای ${canonicalDivergences.length} صفحه آدرسی متفاوت از canonical اعلام‌شده سایت را به‌عنوان نسخه اصلی انتخاب کرده است.`,
      diagnosticLogic:
        "Normalized GSC googleCanonical != userCanonical / pageUrl",
      impactScope: deriveImpactScope(urls.length),
      affectedUrls: urls,
      affectedFiles: [],
      evidence: canonicalDivergences.slice(0, 5).map((insp) => ({
        kind: "html",
        location: insp.pageUrl,
        summary: `user=${insp.userCanonical ?? insp.pageUrl} != google=${insp.googleCanonical}`,
      })),
      findingType: "definite",
      confidence: "high",
      severity: "high",
      seoImpact:
        "سیگنال‌های رتبه و لینک‌سازی ممکن است به جای URL مد نظر شما روی آدرس اشتباه یا تکراری تجمیع شوند.",
      remediation:
        "تگ link[rel=canonical]، لینک‌های داخلی منو/متن، sitemap.xml و ریدایرکت‌های www/trailing-slash را کاملاً با یک URL یکسان هم‌سو کنید.",
      limitations: null,
    });
  }

  // 5. Keyword Cannibalization across multiple URLs for the same query
  const byQuery = new Map<string, GscSearchMetricRow[]>();
  for (const row of queryLevelRows) {
    if (!row.query || row.impressions < 15) continue;
    const key = row.query.trim().toLowerCase();
    const list = byQuery.get(key) ?? [];
    list.push(row);
    byQuery.set(key, list);
  }

  const cannibalizedClusters: Array<{
    query: string;
    totalImpressions: number;
    urls: Array<{ url: string; impressions: number; clicks: number; position: number }>;
  }> = [];

  for (const [, rows] of byQuery.entries()) {
    const byUrl = new Map<
      string,
      { url: string; impressions: number; clicks: number; position: number }
    >();
    for (const r of rows) {
      const existing = byUrl.get(r.normalizedUrl);
      if (!existing || r.impressions > existing.impressions) {
        byUrl.set(r.normalizedUrl, {
          url: r.pageUrl,
          impressions: r.impressions,
          clicks: r.clicks,
          position: r.position,
        });
      }
    }
    if (byUrl.size < 2) continue;

    const totalImpressions = Array.from(byUrl.values()).reduce(
      (sum, item) => sum + item.impressions,
      0,
    );
    const significantUrls = Array.from(byUrl.values())
      .filter((u) => u.impressions >= Math.max(15, totalImpressions * 0.15))
      .sort((a, b) => b.impressions - a.impressions);

    if (significantUrls.length >= 2 && totalImpressions >= 50) {
      cannibalizedClusters.push({
        query: rows[0]!.query!,
        totalImpressions,
        urls: significantUrls,
      });
    }
  }

  cannibalizedClusters.sort((a, b) => b.totalImpressions - a.totalImpressions);
  const topCannibalized = cannibalizedClusters.slice(0, 8);
  if (topCannibalized.length > 0) {
    const allUrls = Array.from(
      new Set(topCannibalized.flatMap((c) => c.urls.map((u) => u.url))),
    );
    drafts.push({
      fingerprint: buildFindingFingerprint(
        "GSC_KEYWORD_CANNIBALIZATION",
        context.siteDomain,
      ),
      ruleId: "GSC_KEYWORD_CANNIBALIZATION",
      ruleVersion: "1.0.0",
      title: "رقابت داخلی کلمات کلیدی (Keyword Cannibalization) بین چند صفحه",
      description: `${topCannibalized.length} عبارت کلیدی هم‌زمان میان چند صفحه مختلف سایت تقسیم شده‌اند که می‌تواند رتبه صفحه اصلی را تضعیف کند.`,
      diagnosticLogic:
        "Distinct normalized URLs sharing >= 15% of query impressions with total >= 50",
      impactScope: "multi_page",
      affectedUrls: allUrls.slice(0, 15),
      affectedFiles: [],
      evidence: topCannibalized.slice(0, 5).map((cluster) => ({
        kind: "html",
        location: cluster.urls[0]!.url,
        summary: `query="${cluster.query}" split across ${cluster.urls.map((u) => `${u.url} (${u.impressions} imp, pos ${u.position.toFixed(1)})`).join(" vs ")}`,
      })),
      findingType: "probable",
      confidence: "high",
      severity: "medium",
      seoImpact:
        "وقتی دو صفحه برای یک نیت جستجو رقابت می‌کنند، سیگنال‌های لینک و اعتبار میان آن‌ها تقسیم شده و هر دو جایگاه پایین‌تری می‌گیرند.",
      remediation:
        "برای هر عبارت یک صفحه مرجع واحد مشخص کنید؛ صفحات موازی را یا ادغام/ریدایرکت 301 کنید یا هدف محتوا، Title و لینک‌سازی داخلی آن‌ها را به کوئری‌های متمایز تفکیک کنید.",
      limitations: null,
    });
  }

  // 6. Actionable Internal Link Anchor Opportunities driven by GSC queries
  const crawled200Indexable = context.pages.filter(
    (p) =>
      p.indexability === "indexable" &&
      p.statusCode !== null &&
      p.statusCode >= 200 &&
      p.statusCode < 300,
  );
  if (crawled200Indexable.length >= 2) {
    const queryByNormUrl = new Map<string, GscSearchMetricRow[]>();
    for (const q of queryLevelRows) {
      if (!q.query || q.impressions < 40 || q.position < 4 || q.position > 25) {
        continue;
      }
      const list = queryByNormUrl.get(q.normalizedUrl) ?? [];
      list.push(q);
      queryByNormUrl.set(q.normalizedUrl, list);
    }

    const anchorOpportunities: Array<{
      targetUrl: string;
      anchorQuery: string;
      impressions: number;
      position: number;
      sourceUrls: string[];
    }> = [];

    for (const targetPage of crawled200Indexable) {
      if (targetPage.inlinksCount > 2) continue;
      if (
        targetPage.normalizedUrl === normalizeUrlForComparison(context.siteBaseUrl)
      ) {
        continue;
      }
      const queries = queryByNormUrl.get(targetPage.normalizedUrl);
      if (!queries || queries.length === 0) continue;
      const topQuery = [...queries].sort(
        (a, b) => b.impressions - a.impressions,
      )[0]!;

      const candidateSources = crawled200Indexable
        .filter(
          (src) =>
            src.normalizedUrl !== targetPage.normalizedUrl &&
            src.depth <= 2 &&
            !src.internalLinksOut.includes(targetPage.normalizedUrl),
        )
        .sort((a, b) => a.depth - b.depth || b.inlinksCount - a.inlinksCount)
        .slice(0, 3)
        .map((s) => s.url);

      if (candidateSources.length > 0) {
        anchorOpportunities.push({
          targetUrl: targetPage.url,
          anchorQuery: topQuery.query!,
          impressions: topQuery.impressions,
          position: topQuery.position,
          sourceUrls: candidateSources,
        });
      }
    }

    if (anchorOpportunities.length > 0) {
      const topOpps = anchorOpportunities
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 8);
      drafts.push({
        fingerprint: buildFindingFingerprint(
          "GSC_INTERNAL_LINK_ANCHOR_OPPORTUNITY",
          context.siteDomain,
        ),
        ruleId: "GSC_INTERNAL_LINK_ANCHOR_OPPORTUNITY",
        ruleVersion: "1.0.0",
        title: "فرصت لینک‌سازی داخلی هدفمند با Anchor Text واقعی سرچ کنسول",
        description: `برای ${topOpps.length} صفحه کم‌لینک (inlinks <= 2) که در گوگل نمایش بالایی دارند، عبارات جستجوی واقعی و صفحات مبدا مناسب برای لینک‌سازی داخلی شناسایی شد.`,
        diagnosticLogic:
          "تطابق صفحات قابل ایندکس با inlinksCount <= 2 و کوئری‌های GSC در رتبه ۴ تا ۲۵ همراه با صفحات مبدا قوی‌تر که هنوز به آن‌ها لینک نداده‌اند.",
        impactScope: deriveImpactScope(topOpps.length),
        affectedUrls: topOpps.map((o) => o.targetUrl),
        affectedFiles: [],
        evidence: topOpps.map((o) => ({
          kind: "html",
          location: o.targetUrl,
          summary: `انکرتکست پیشنهادی: «${o.anchorQuery}» (نمایش=${o.impressions}، رتبه=${o.position.toFixed(1)}) | لینک‌دهی از: ${o.sourceUrls.join(" ، ")}`,
        })),
        findingType: "probable",
        confidence: "high",
        severity: "medium",
        seoImpact:
          "افزودن لینک داخلی متنی از صفحات پرقدرت سایت با انکرتکست مطابق کوئری واقعی سرچ کنسول، ارتباط موضوعی و جایگاه صفحات لبه صفحه اول را به‌سرعت تقویت می‌کند.",
        remediation:
          "از صفحات مبدا پیشنهادی در متن محتوا یا بخش مرتبط، با انکرتکست‌های متنوع حول عبارت سرچ کنسول به صفحه هدف لینک داخلی بدهید.",
        limitations: null,
      });
    }
  }

  // 7. Page Intent vs GSC Query Intent mismatch
  const intentMismatches: Array<{
    pageUrl: string;
    query: string;
    pageIntent: string;
    queryIntent: string;
    impressions: number;
    ctr: number;
  }> = [];
  for (const row of queryLevelRows) {
    if (!row.query || row.impressions < 80 || row.ctr >= 0.025) continue;
    const crawled = pageByNormUrl.get(row.normalizedUrl);
    if (!crawled) continue;
    const cls = classifyPageTypeAndIntent({
      url: crawled.url,
      isRoot: false,
      structuredDataTypes: crawled.structuredDataTypes,
      title: crawled.title,
    });
    const qIntent = classifyQueryIntent(row.query);
    if (
      cls.pageType !== "home" &&
      !areSearchIntentsCompatible(cls.searchIntent, qIntent)
    ) {
      intentMismatches.push({
        pageUrl: row.pageUrl,
        query: row.query,
        pageIntent: SEARCH_INTENT_LABELS_FA[cls.searchIntent],
        queryIntent: SEARCH_INTENT_LABELS_FA[qIntent],
        impressions: row.impressions,
        ctr: row.ctr,
      });
    }
  }

  if (intentMismatches.length > 0) {
    const topMismatch = intentMismatches
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 8);
    drafts.push({
      fingerprint: buildFindingFingerprint(
        "GSC_SEARCH_INTENT_MISMATCH",
        context.siteDomain,
      ),
      ruleId: "GSC_SEARCH_INTENT_MISMATCH",
      ruleVersion: "1.0.0",
      title: "ناهماهنگی نیت جستجوی کاربر (Search Intent) با نوع صفحه فرود",
      description: `در ${topMismatch.length} کوئری با نمایش بالا و CTR پایین (< ۲.۵٪)، نیت جستجوی کاربر با ماهیت صفحه فعلی سایت هم‌خوانی ندارد.`,
      diagnosticLogic:
        "مقایسه نیت جستجوی کوئری GSC (تراکنشی/اطلاعاتی/تجاری) با طبقه‌بندی صفحه فرود خزش‌شده برای کوئری‌های با impressions >= 80 و ctr < 0.025.",
      impactScope: deriveImpactScope(topMismatch.length),
      affectedUrls: Array.from(new Set(topMismatch.map((m) => m.pageUrl))),
      affectedFiles: [],
      evidence: topMismatch.map((m) => ({
        kind: "http",
        location: m.pageUrl,
        summary: `کوئری «${m.query}» (${m.queryIntent}، نمایش=${m.impressions}، CTR=${(m.ctr * 100).toFixed(2)}٪) روی صفحه «${m.pageIntent}»`,
      })),
      findingType: "probable",
      confidence: "medium",
      severity: "medium",
      seoImpact:
        "وقتی کاربر قصد خرید یا مقایسه دارد ولی به مقاله عمومی هدایت می‌شود (یا برعکس)، نرخ کلیک (CTR) و نرخ تبدیل افت می‌کند.",
      remediation:
        "برای کوئری‌های خرید، صفحه دسته‌بندی/محصول اختصاصی بسازید یا از مقاله با لینک برجسته به صفحه خرید هدایت کنید؛ برای کوئری‌های آموزشی، بخش راهنما و پاسخ مستقیم اضافه کنید.",
      limitations: null,
    });
  }

  // 8. Content Decay detection across consecutive complete GSC sync batches
  if (context.previousMetrics && context.previousMetrics.length > 0) {
    const prevByNorm = new Map<string, GscSearchMetricRow>();
    for (const pm of context.previousMetrics) {
      if (pm.query) continue;
      const existing = prevByNorm.get(pm.normalizedUrl);
      if (!existing || pm.impressions > existing.impressions) {
        prevByNorm.set(pm.normalizedUrl, pm);
      }
    }

    const decayedPages: Array<{
      url: string;
      prevClicks: number;
      currClicks: number;
      prevImpressions: number;
      currImpressions: number;
      clickDropPct: number;
    }> = [];

    for (const curr of pageLevelRows) {
      const prev = prevByNorm.get(curr.normalizedUrl);
      if (!prev) continue;
      if (prev.clicks < 20 && prev.impressions < 300) continue;
      const clickDropPct =
        prev.clicks > 0 ? ((prev.clicks - curr.clicks) / prev.clicks) * 100 : 0;
      const impDropPct =
        prev.impressions > 0
          ? ((prev.impressions - curr.impressions) / prev.impressions) * 100
          : 0;
      if (clickDropPct >= 35 || impDropPct >= 35) {
        decayedPages.push({
          url: curr.pageUrl,
          prevClicks: prev.clicks,
          currClicks: curr.clicks,
          prevImpressions: prev.impressions,
          currImpressions: curr.impressions,
          clickDropPct: Math.round(clickDropPct),
        });
      }
    }

    if (decayedPages.length > 0) {
      const topDecay = decayedPages
        .sort((a, b) => b.prevClicks - a.prevClicks)
        .slice(0, 10);
      drafts.push({
        fingerprint: buildFindingFingerprint(
          "GSC_CONTENT_DECAY",
          context.siteDomain,
        ),
        ruleId: "GSC_CONTENT_DECAY",
        ruleVersion: "1.0.0",
        title: "افت محسوس ترافیک صفحات (Content Decay) نسبت به دوره همگام‌سازی قبل",
        description: `تعداد ${topDecay.length} صفحه پرترافیک نسبت به بازه سالم قبلی سرچ کنسول با افت بیش از ۳۵٪ در کلیک یا نمایش مواجه شده‌اند.`,
        diagnosticLogic:
          "مقایسه page-level metrics آخرین batch سالم با batch سالم قبلی برای صفحات دارای سابقه کلیک >= 20 یا نمایش >= 300.",
        impactScope: deriveImpactScope(topDecay.length),
        affectedUrls: topDecay.map((d) => d.url),
        affectedFiles: [],
        evidence: topDecay.map((d) => ({
          kind: "http",
          location: d.url,
          summary: `کلیک: ${d.prevClicks} -> ${d.currClicks} (${d.clickDropPct}% افت) | نمایش: ${d.prevImpressions} -> ${d.currImpressions}`,
        })),
        findingType: "probable",
        confidence: "high",
        severity: "high",
        seoImpact:
          "افت مداوم صفحات مرجع معمولاً ناشی از قدیمی‌شدن محتوا/قیمت، ورود رقیب جدید یا تغییرات الگوریتمی است و با به‌روزرسانی هدفمند قابل بازیابی است.",
        remediation:
          "محتوا، قیمت/موجودی، عنوان (سال/مدل جدید) و لینک‌سازی داخلی این صفحات را بازبینی و تازه‌سازی کنید و وضعیت ایندکس آن‌ها را در GSC چک نمایید.",
        limitations:
          "فصلی‌بودن تقاضای بازار (مثل مناسبت‌های خاص) نیز می‌تواند باعث نوسان ترافیک شود.",
      });
    }
  }

  return drafts;
}
