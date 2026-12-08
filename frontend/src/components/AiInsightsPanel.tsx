"use client";

import type {
  AiTaskType,
  GuardedAiQuotaStatus,
  InterpretAuditOutput,
  SeoStrategistOutput,
  SerializedAiAnalysisRecord,
  SuggestMetaOutput,
  TriageReviewOutput,
} from "@seo-engine/core";
import { useState } from "react";
import { faDictionary } from "@/i18n/fa";
import { apiFetch } from "@/lib/api-client";
import { BidiProse, UrlBdiChip } from "@/lib/url-display";

interface AiInsightsPanelProps {
  auditId: string | null;
  canRunAi: boolean;
  initialAnalyses: SerializedAiAnalysisRecord[];
  initialQuota: GuardedAiQuotaStatus;
}

const TASK_ORDER: readonly AiTaskType[] = [
  "seo_strategist",
  "interpret_audit",
  "suggest_meta",
  "triage_review",
];

const LEVEL_LABELS_FA: Record<"low" | "medium" | "high", string> = {
  low: "کم",
  medium: "متوسط",
  high: "بالا",
};

const CONFIDENCE_LABELS_FA: Record<"low" | "medium" | "high", string> = {
  low: "پایین",
  medium: "متوسط",
  high: "بالا",
};

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in non-secure context; ignore gracefully
    }
  }

  return (
    <button
      type="button"
      className="btn btn-secondary"
      style={{ padding: "2px 8px", fontSize: "0.78rem" }}
      onClick={handleCopy}
    >
      {copied
        ? faDictionary.siteDetail.aiInsights.copiedLabel
        : faDictionary.siteDetail.aiInsights.copyLabel}
    </button>
  );
}

export function AiInsightsPanel({
  auditId,
  canRunAi,
  initialAnalyses,
  initialQuota,
}: AiInsightsPanelProps) {
  const copy = faDictionary.siteDetail.aiInsights;
  const [activeTask, setActiveTask] = useState<AiTaskType>("seo_strategist");
  const [analysesByTask, setAnalysesByTask] = useState<
    Partial<Record<AiTaskType, SerializedAiAnalysisRecord>>
  >(() => {
    const map: Partial<Record<AiTaskType, SerializedAiAnalysisRecord>> = {};
    for (const item of initialAnalyses) {
      if (!map[item.taskType]) {
        map[item.taskType] = item;
      }
    }
    return map;
  });
  const [cachedByTask, setCachedByTask] = useState<
    Partial<Record<AiTaskType, boolean>>
  >({});
  const [quota, setQuota] = useState<GuardedAiQuotaStatus>(initialQuota);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeAnalysis = analysesByTask[activeTask] ?? null;
  const isCached = cachedByTask[activeTask] ?? false;

  async function handleRun(forceRefresh: boolean) {
    if (!auditId) return;
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const res = await apiFetch(`/api/audits/${auditId}/ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskType: activeTask, forceRefresh }),
      });

      const data = (await res.json()) as {
        analysis?: SerializedAiAnalysisRecord;
        cached?: boolean;
        quota?: GuardedAiQuotaStatus;
        error?: string;
        guardWarnings?: string[];
      };

      if (data.quota) {
        setQuota(data.quota);
      }

      if (!res.ok || !data.analysis) {
        const extraWarnings = data.guardWarnings?.length
          ? ` (${data.guardWarnings.join(" | ")})`
          : "";
        setError(
          (data.error ?? "اجرای دستیار هوش مصنوعی ناموفق بود.") + extraWarnings,
        );
        return;
      }

      const persisted = data.analysis;
      setAnalysesByTask((prev) => ({
        ...prev,
        [persisted.taskType]: persisted,
      }));
      setCachedByTask((prev) => ({
        ...prev,
        [persisted.taskType]: Boolean(data.cached),
      }));
      setNotice(data.cached ? copy.cachedBadge : copy.liveBadge);
    } catch {
      setError("خطا در برقراری ارتباط با سرویس هوش مصنوعی.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="card"
      style={{ marginBottom: "20px", borderColor: "var(--primary)" }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
          marginBottom: "10px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: "1.08rem" }}>{copy.title}</h2>
          <span className="badge badge-teal mono">{quota.defaultModel}</span>
        </div>

        <div
          style={{
            fontSize: "0.82rem",
            color: "var(--text-muted)",
            display: "flex",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <span>
            سهمیه ماهانه:{" "}
            <span className="mono">
              {quota.callsUsed}/{quota.maxAiCallsPerMonth}
            </span>{" "}
            فراخوانی
          </span>
          <span>
            توکن:{" "}
            <span className="mono">
              {quota.tokensUsed.toLocaleString("en-US")}/
              {quota.aiMonthlyTokenCap.toLocaleString("en-US")}
            </span>
          </span>
        </div>
      </div>

      <div
        style={{
          background: "var(--surface-muted)",
          borderRadius: "8px",
          padding: "10px 12px",
          fontSize: "0.86rem",
          color: "var(--text-muted)",
          marginBottom: "14px",
        }}
      >
        {copy.advisoryBanner}
      </div>

      {(!quota.enabled || !quota.configured) && (
        <div
          style={{
            background: "var(--warning-soft)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "10px 12px",
            fontSize: "0.88rem",
            marginBottom: "14px",
          }}
        >
          {copy.unconfiguredNotice}
        </div>
      )}

      {!auditId ? (
        <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.9rem" }}>
          {copy.noCompletedAudit}
        </p>
      ) : (
        <>
          <div
            style={{
              display: "flex",
              gap: "8px",
              flexWrap: "wrap",
              marginBottom: "12px",
            }}
          >
            {TASK_ORDER.map((taskKey) => {
              const selected = activeTask === taskKey;
              const hasCached = Boolean(analysesByTask[taskKey]);
              return (
                <button
                  key={taskKey}
                  type="button"
                  className={`btn ${selected ? "btn-primary" : "btn-secondary"}`}
                  onClick={() => {
                    setActiveTask(taskKey);
                    setError(null);
                    setNotice(null);
                  }}
                >
                  {copy.tasks[taskKey].label}
                  {hasCached ? " ✓" : ""}
                </button>
              );
            })}
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "10px",
              marginBottom: "14px",
            }}
          >
            <span style={{ fontSize: "0.88rem", color: "var(--text-muted)" }}>
              {copy.tasks[activeTask].description}
            </span>

            {canRunAi && (
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                {!activeAnalysis ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !quota.enabled || !quota.configured}
                    onClick={() => handleRun(false)}
                  >
                    {busy ? copy.runningAction : copy.runAction}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy || !quota.enabled || !quota.configured}
                    onClick={() => handleRun(true)}
                  >
                    {busy ? copy.runningAction : copy.refreshAction}
                  </button>
                )}
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              style={{
                background: "#fef2f2",
                color: "#991b1b",
                border: "1px solid #fecaca",
                borderRadius: "8px",
                padding: "10px 12px",
                fontSize: "0.88rem",
                marginBottom: "12px",
              }}
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              style={{
                background: "#f0fdfa",
                color: "#115e59",
                border: "1px solid #99f6e4",
                borderRadius: "8px",
                padding: "8px 12px",
                fontSize: "0.85rem",
                marginBottom: "12px",
              }}
            >
              {notice}
            </div>
          )}

          {activeAnalysis && activeAnalysis.output && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div
                style={{
                  display: "flex",
                  gap: "8px",
                  flexWrap: "wrap",
                  alignItems: "center",
                  fontSize: "0.8rem",
                  color: "var(--text-muted)",
                }}
              >
                <span className="badge badge-slate mono">
                  {activeAnalysis.modelVersion}
                </span>
                <span className="badge badge-slate mono">
                  {activeAnalysis.promptVersion}
                </span>
                <span className="mono">
                  tokens: {activeAnalysis.inputTokens} in /{" "}
                  {activeAnalysis.outputTokens} out
                </span>
                {isCached && (
                  <span className="badge badge-teal">{copy.cachedBadge}</span>
                )}
              </div>

              {activeAnalysis.guardWarnings.some((w) => w.includes("تناقض")) && (
                <div
                  role="alert"
                  style={{
                    background: "var(--danger-soft)",
                    border: "1px solid #fecaca",
                    color: "#991b1b",
                    borderRadius: "8px",
                    padding: "10px 12px",
                    fontSize: "0.84rem",
                  }}
                >
                  <strong>هشدار تناقض منطقی در پیشنهادهای هوش مصنوعی:</strong>
                  <ul style={{ margin: "6px 0 0", paddingInlineStart: "18px" }}>
                    {activeAnalysis.guardWarnings
                      .filter((w) => w.includes("تناقض"))
                      .map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                  </ul>
                </div>
              )}

              {activeAnalysis.guardWarnings.length > 0 && (
                <div
                  style={{
                    background: "#fffbeb",
                    border: "1px solid #fde68a",
                    borderRadius: "8px",
                    padding: "10px 12px",
                    fontSize: "0.84rem",
                  }}
                >
                  <strong>{copy.guardWarningsTitle}:</strong>
                  <ul style={{ margin: "6px 0 0", paddingInlineStart: "18px" }}>
                    {activeAnalysis.guardWarnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {activeAnalysis.taskType === "interpret_audit" && (
                <InterpretAuditView
                  output={activeAnalysis.output as InterpretAuditOutput}
                />
              )}

              {activeAnalysis.taskType === "suggest_meta" && (
                <SuggestMetaView
                  output={activeAnalysis.output as SuggestMetaOutput}
                />
              )}

              {activeAnalysis.taskType === "triage_review" && (
                <TriageReviewView
                  output={activeAnalysis.output as TriageReviewOutput}
                />
              )}

              {activeAnalysis.taskType === "seo_strategist" && (
                <SeoStrategistView
                  output={activeAnalysis.output as SeoStrategistOutput}
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function InterpretAuditView({ output }: { output: InterpretAuditOutput }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <div
        style={{
          background: "var(--surface-muted)",
          borderRadius: "8px",
          padding: "12px",
          fontSize: "0.93rem",
          lineHeight: 1.75,
        }}
      >
        <BidiProse text={output.executiveSummaryFa} />
      </div>

      {output.riskHighlightsFa.length > 0 && (
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {output.riskHighlightsFa.map((risk, idx) => (
            <span key={idx} className="badge badge-amber">
              <BidiProse text={risk} />
            </span>
          ))}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {output.prioritizedActions.map((item, idx) => (
          <div
            key={`${item.ruleId}-${idx}`}
            style={{
              border: "1px solid var(--border)",
              borderRadius: "8px",
              padding: "12px",
              display: "flex",
              flexDirection: "column",
              gap: "6px",
            }}
          >
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <span className="badge badge-teal">اولویت {item.priorityRank}</span>
              <span className="badge badge-slate mono">{item.ruleId}</span>
              {item.confidence && (
                <span className="badge badge-slate">
                  اطمینان: {CONFIDENCE_LABELS_FA[item.confidence]}
                </span>
              )}
              {item.effortLevel && (
                <span className="badge badge-slate">
                  زحمت: {LEVEL_LABELS_FA[item.effortLevel]}
                </span>
              )}
              {item.riskLevel && (
                <span className="badge badge-amber">
                  ریسک: {LEVEL_LABELS_FA[item.riskLevel]}
                </span>
              )}
              {item.targetPathOrUrl && (
                <UrlBdiChip value={item.targetPathOrUrl} />
              )}
            </div>
            {item.observedFactsFa && (
              <div style={{ fontSize: "0.88rem", background: "var(--surface-muted)", padding: "6px 8px", borderRadius: "6px" }}>
                <span className="badge badge-slate" style={{ marginInlineEnd: "6px" }}>واقعیت (داده)</span>
                <BidiProse text={item.observedFactsFa} />
              </div>
            )}
            {item.aiInferenceFa && (
              <div style={{ fontSize: "0.88rem" }}>
                <span className="badge badge-teal" style={{ marginInlineEnd: "6px" }}>استنباط سئو</span>
                <BidiProse text={item.aiInferenceFa} />
              </div>
            )}
            <div style={{ fontSize: "0.9rem" }}>
              <strong>دلیل:</strong> <BidiProse text={item.rationaleFa} />
            </div>
            <div style={{ fontSize: "0.9rem" }}>
              <strong>اقدام پیشنهادی:</strong> <BidiProse text={item.remediationStepFa} />
            </div>
            {item.successMetricFa && (
              <div style={{ fontSize: "0.84rem", color: "var(--primary)" }}>
                <strong>معیار سنجش موفقیت:</strong> <BidiProse text={item.successMetricFa} />
              </div>
            )}
            {item.readyArtifactFa && (
              <div style={{ background: "#f8fafc", border: "1px solid var(--border)", borderRadius: "6px", padding: "8px", fontSize: "0.83rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                  <strong>خروجی آماده اجرا:</strong>
                  <CopyButton text={item.readyArtifactFa} />
                </div>
                <pre dir="auto" className="mono" style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  {item.readyArtifactFa}
                </pre>
              </div>
            )}
            <div style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
              <strong>محدودیت / احتیاط:</strong> <BidiProse text={item.caveatsFa} />
            </div>
          </div>
        ))}
      </div>

      <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
        <BidiProse text={output.groundingNoticeFa} />
      </div>
    </div>
  );
}

function SuggestMetaView({ output }: { output: SuggestMetaOutput }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <p style={{ margin: 0, fontSize: "0.92rem" }}>{output.summaryFa}</p>

      {output.suggestions.map((s, idx) => (
        <div
          key={`${s.targetUrl}-${idx}`}
          style={{
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "12px",
            display: "flex",
            flexDirection: "column",
            gap: "8px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "6px" }}>
            <UrlBdiChip value={s.targetUrl} />
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {s.relatedRuleIds.map((r) => (
                <span key={r} className="badge badge-slate mono">
                  {r}
                </span>
              ))}
            </div>
          </div>

          {s.currentTitle && (
            <div style={{ fontSize: "0.83rem", color: "var(--text-muted)" }}>
              عنوان فعلی: {s.currentTitle}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" }}>
            <div style={{ fontSize: "0.9rem" }}>
              <strong>Title پیشنهادی:</strong> {s.suggestedTitleFa}{" "}
              <span className="badge badge-slate mono" style={{ fontSize: "0.75rem" }}>
                {s.suggestedTitleFa.length} کاراکتر
                {typeof s.titlePixelWidth === "number" ? ` · ~${s.titlePixelWidth}px` : ""}
              </span>
            </div>
            <CopyButton text={s.suggestedTitleFa} />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" }}>
            <div style={{ fontSize: "0.9rem" }}>
              <strong>Meta Description:</strong> {s.suggestedMetaDescriptionFa}{" "}
              <span className="badge badge-slate mono" style={{ fontSize: "0.75rem" }}>
                {s.suggestedMetaDescriptionFa.length} کاراکتر
                {typeof s.metaPixelWidth === "number" ? ` · ~${s.metaPixelWidth}px` : ""}
              </span>
            </div>
            <CopyButton text={s.suggestedMetaDescriptionFa} />
          </div>

          <div style={{ fontSize: "0.9rem" }}>
            <strong>H1 پیشنهادی:</strong> {s.suggestedH1Fa}
          </div>

          <div style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
            <BidiProse text={s.rationaleFa} />
          </div>
        </div>
      ))}
    </div>
  );
}

function TriageReviewView({ output }: { output: TriageReviewOutput }) {
  const copy = faDictionary.siteDetail.aiInsights;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <p style={{ margin: 0, fontSize: "0.92rem" }}>{output.summaryFa}</p>

      {output.triageDecisions.map((item, idx) => (
        <div
          key={`${item.ruleId}-${idx}`}
          style={{
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "12px",
            display: "flex",
            flexDirection: "column",
            gap: "6px",
          }}
        >
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <span className="badge badge-slate mono">{item.ruleId}</span>
            <span className="badge badge-teal">
              {copy.triageActions[item.recommendedAction]}
            </span>
            <span className="badge badge-amber">
              {copy.triageConfidence[item.confidenceAssessment]}
            </span>
          </div>

          <div style={{ fontSize: "0.9rem" }}>
            <BidiProse text={item.reasoningFa} />
          </div>

          <ul style={{ margin: "4px 0 0", paddingInlineStart: "18px", fontSize: "0.85rem", color: "var(--text-muted)" }}>
            {item.verificationChecklistFa.map((step, stepIdx) => (
              <li key={stepIdx}>
                <BidiProse text={step} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function SeoStrategistView({ output }: { output: SeoStrategistOutput }) {
  const categories = faDictionary.siteDetail.aiInsights.strategistCategories;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <div
        style={{
          background: "var(--surface-muted)",
          borderRadius: "8px",
          padding: "12px",
          fontSize: "0.93rem",
          lineHeight: 1.8,
        }}
      >
        <BidiProse text={output.diagnosisSummaryFa} />
      </div>

      {output.stopDoingOrWatchoutsFa.length > 0 && (
        <div
          style={{
            background: "var(--warning-soft)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "10px 12px",
            fontSize: "0.85rem",
          }}
        >
          <strong>هشدارها و موارد پرخطر (Watchouts):</strong>
          <ul style={{ margin: "6px 0 0", paddingInlineStart: "18px" }}>
            {output.stopDoingOrWatchoutsFa.map((w, idx) => (
              <li key={idx}>
                <BidiProse text={w} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {output.strategicMoves.map((move, idx) => (
          <div
            key={`${move.targetUrlOrFile}-${idx}`}
            style={{
              border: "1px solid var(--border)",
              borderRadius: "8px",
              padding: "12px",
              display: "flex",
              flexDirection: "column",
              gap: "6px",
            }}
          >
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
              <strong style={{ fontSize: "0.95rem" }}>{move.moveTitleFa}</strong>
              <span className="badge badge-teal">
                {categories[move.leverageCategory]}
              </span>
              {move.relatedRuleId && (
                <span className="badge badge-slate mono">{move.relatedRuleId}</span>
              )}
              {move.confidence && (
                <span className="badge badge-slate">
                  اطمینان: {CONFIDENCE_LABELS_FA[move.confidence]}
                </span>
              )}
              {move.effortLevel && (
                <span className="badge badge-slate">
                  زحمت: {LEVEL_LABELS_FA[move.effortLevel]}
                </span>
              )}
              {move.riskLevel && (
                <span className="badge badge-amber">
                  ریسک: {LEVEL_LABELS_FA[move.riskLevel]}
                </span>
              )}
              {move.targetQuery && (
                <span className="badge badge-amber">کوئری: {move.targetQuery}</span>
              )}
            </div>

            <div>
              <UrlBdiChip value={move.targetUrlOrFile} />
            </div>

            {move.observedFactsFa && (
              <div style={{ fontSize: "0.88rem", background: "var(--surface-muted)", padding: "6px 8px", borderRadius: "6px" }}>
                <span className="badge badge-slate" style={{ marginInlineEnd: "6px" }}>واقعیت (داده)</span>
                <BidiProse text={move.observedFactsFa} />
              </div>
            )}
            {move.aiInferenceFa && (
              <div style={{ fontSize: "0.88rem" }}>
                <span className="badge badge-teal" style={{ marginInlineEnd: "6px" }}>استنباط سئو</span>
                <BidiProse text={move.aiInferenceFa} />
              </div>
            )}
            <div style={{ fontSize: "0.9rem" }}>
              <strong>ریشه مشکل:</strong> <BidiProse text={move.rootCauseFa} />
            </div>
            <div style={{ fontSize: "0.9rem" }}>
              <strong>برنامه دقیق اجرا:</strong>{" "}
              <BidiProse text={move.exactExecutionPlanFa} />
            </div>
            <div style={{ fontSize: "0.85rem", color: "var(--primary)" }}>
              <strong>اثر مورد انتظار:</strong>{" "}
              <BidiProse text={move.expectedImpactFa} />
            </div>
            {move.successMetricFa && (
              <div style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
                <strong>معیار سنجش موفقیت:</strong>{" "}
                <BidiProse text={move.successMetricFa} />
              </div>
            )}
            {move.readyArtifactFa && (
              <div style={{ background: "#f8fafc", border: "1px solid var(--border)", borderRadius: "6px", padding: "8px", fontSize: "0.83rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                  <strong>خروجی آماده اجرا:</strong>
                  <CopyButton text={move.readyArtifactFa} />
                </div>
                <pre dir="auto" className="mono" style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  {move.readyArtifactFa}
                </pre>
              </div>
            )}
          </div>
        ))}
      </div>

      <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
        <BidiProse text={output.evidenceBoundaryNoticeFa} />
      </div>
    </div>
  );
}
