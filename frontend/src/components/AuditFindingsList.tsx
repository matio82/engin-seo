"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type {
  AffectedFileRef,
  ConfidenceLevel,
  DetectedState,
  EvidenceItem,
  FindingImpactScope,
  FindingPriorityMetadata,
  FindingStatus,
  FindingType,
  SeoDiagnosticLayer,
  SeverityLevel,
} from "@seo-engine/core";
import { faDictionary } from "@/i18n/fa";
import { apiFetch } from "@/lib/api-client";
import { BidiProse, UrlBdiChip } from "@/lib/url-display";

export interface FindingViewItem {
  id: string;
  ruleId: string;
  ruleVersion: string;
  title: string;
  description: string;
  diagnosticLogic: string;
  impactScope: FindingImpactScope;
  affectedUrls: string[];
  affectedFiles: AffectedFileRef[];
  evidence: EvidenceItem[];
  findingType: FindingType;
  confidence: ConfidenceLevel;
  severity: SeverityLevel;
  seoImpact: string;
  remediation: string;
  limitations: string | null;
  status: FindingStatus;
  statusReason: string | null;
  detectedState: DetectedState;
  priority?: FindingPriorityMetadata;
}

const LAYER_LABELS_FA: Record<SeoDiagnosticLayer, string> = {
  crawl: "خزش زنده",
  code_ast: "کد منبع AST",
  gsc: "سرچ کنسول",
  cwv: "PageSpeed / CWV",
};

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function severityBadgeStyle(severity: SeverityLevel): React.CSSProperties {
  switch (severity) {
    case "critical":
      return { background: "var(--danger-soft)", color: "var(--danger)" };
    case "high":
    case "medium":
      return { background: "var(--warning-soft)", color: "var(--warning)" };
    case "low":
      return { background: "var(--surface-muted)", color: "var(--text-muted)" };
  }
}

export function AuditFindingsList({
  findings,
  canEdit = false,
}: {
  findings: FindingViewItem[];
  canEdit?: boolean;
}) {
  const router = useRouter();
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [stateFilter, setStateFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [signalFilter, setSignalFilter] = useState<string>("all");
  const [sortMode, setSortMode] = useState<"priority" | "severity">("priority");
  const [ignoringId, setIgnoringId] = useState<string | null>(null);
  const [ignoreReason, setIgnoreReason] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (findings.length === 0) {
    return (
      <p style={{ margin: 0, color: "var(--text-muted)" }}>
        {faDictionary.siteDetail.noFindings}
      </p>
    );
  }

  const filtered = findings
    .filter((f) => {
      if (severityFilter !== "all" && f.severity !== severityFilter) return false;
      if (stateFilter !== "all" && f.detectedState !== stateFilter) return false;
      if (statusFilter !== "all" && f.status !== statusFilter) return false;
      if (
        signalFilter === "correlated" &&
        (!f.priority || f.priority.correlatedLayers.length < 2)
      ) {
        return false;
      }
      if (
        signalFilter === "with_traffic" &&
        (!f.priority ||
          (f.priority.gscClicksAtRisk <= 0 && f.priority.gscImpressionsAtRisk <= 0))
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortMode === "severity") {
        const aRes = a.detectedState === "resolved" ? 1 : 0;
        const bRes = b.detectedState === "resolved" ? 1 : 0;
        if (aRes !== bRes) return aRes - bRes;
        return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
      }
      return (b.priority?.priorityScore ?? 0) - (a.priority?.priorityScore ?? 0);
    });

  async function updateStatus(
    findingId: string,
    status: FindingStatus,
    statusReason?: string,
  ) {
    setError(null);
    setBusyId(findingId);
    try {
      const res = await apiFetch(`/api/findings/${findingId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, statusReason }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "به‌روزرسانی وضعیت ناموفق بود.");
        return;
      }
      setIgnoringId(null);
      setIgnoreReason("");
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div
        className="no-print"
        style={{
          display: "flex",
          gap: "10px",
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <select
          className="select"
          style={{ width: "auto" }}
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
        >
          <option value="all">همه شدت‌ها</option>
          <option value="critical">بحرانی</option>
          <option value="high">بالا</option>
          <option value="medium">متوسط</option>
          <option value="low">پایین</option>
        </select>

        <select
          className="select"
          style={{ width: "auto" }}
          value={stateFilter}
          onChange={(e) => setStateFilter(e.target.value)}
        >
          <option value="all">همه تغییرات</option>
          <option value="new">جدید</option>
          <option value="recurring">تکراری</option>
          <option value="resolved">رفع‌شده</option>
        </select>

        <select
          className="select"
          style={{ width: "auto" }}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">همه وضعیت‌های پیگیری</option>
          <option value="open">باز</option>
          <option value="done">انجام‌شده</option>
          <option value="ignored">نادیده‌گرفته‌شده</option>
        </select>

        <select
          className="select"
          style={{ width: "auto" }}
          value={signalFilter}
          onChange={(e) => setSignalFilter(e.target.value)}
        >
          <option value="all">همه سیگنال‌ها</option>
          <option value="correlated">فقط تطبیق‌یافته چندلایه</option>
          <option value="with_traffic">دارای ترافیک GSC</option>
        </select>

        <select
          className="select"
          style={{ width: "auto" }}
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as "priority" | "severity")}
        >
          <option value="priority">اولویت هوشمند (ترافیک + تطبیق + شدت)</option>
          <option value="severity">شدت کلاسیک</option>
        </select>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            background: "var(--danger-soft)",
            color: "var(--danger)",
            padding: "10px 14px",
            borderRadius: "8px",
          }}
        >
          {error}
        </div>
      )}

      {filtered.length === 0 ? (
        <p style={{ margin: 0, color: "var(--text-muted)" }}>
          موردی با فیلترهای انتخاب‌شده یافت نشد.
        </p>
      ) : (
        filtered.map((f) => {
          const isResolved = f.detectedState === "resolved";
          const isBusy = busyId === f.id;
          return (
            <article
              key={f.id}
              style={{
                border: "1px solid var(--border)",
                borderRadius: "10px",
                padding: "16px",
                background: isResolved ? "var(--surface-muted)" : "var(--surface)",
                opacity: isResolved ? 0.78 : 1,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  flexWrap: "wrap",
                  gap: "8px",
                  marginBottom: "8px",
                }}
              >
                <strong style={{ fontSize: "1rem" }}>{f.title}</strong>
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  <span className="badge" style={severityBadgeStyle(f.severity)}>
                    {faDictionary.siteDetail.severities[f.severity]}
                  </span>
                  <span className="badge badge-teal">
                    {faDictionary.siteDetail.detectedStates[f.detectedState]}
                  </span>
                  <span className="badge badge-slate">
                    وضعیت: {faDictionary.siteDetail.findingStatuses[f.status]}
                  </span>
                  <span className="badge badge-slate">
                    {faDictionary.siteDetail.findingTypes[f.findingType]}
                  </span>
                  <span className="badge badge-slate">
                    {faDictionary.siteDetail.confidenceLabels[f.confidence]}
                  </span>
                  <span className="badge badge-slate">
                    {faDictionary.siteDetail.impactScopes[f.impactScope]}
                  </span>
                  {f.priority && (
                    <span className="badge badge-slate mono">
                      اولویت {f.priority.priorityScore}
                    </span>
                  )}
                  {f.priority && f.priority.correlatedLayers.length > 1 && (
                    <span className="badge badge-teal">
                      تطبیق {f.priority.correlatedLayers.length} لایه:{" "}
                      {f.priority.correlatedLayers
                        .map((l) => LAYER_LABELS_FA[l])
                        .join(" + ")}
                    </span>
                  )}
                  {f.priority &&
                    (f.priority.gscClicksAtRisk > 0 ||
                      f.priority.gscImpressionsAtRisk > 0) && (
                      <span className="badge badge-amber">
                        ترافیک در ریسک:{" "}
                        {f.priority.gscClicksAtRisk.toLocaleString("fa-IR")} کلیک ·{" "}
                        {f.priority.gscImpressionsAtRisk.toLocaleString("fa-IR")}{" "}
                        ایمپرشن
                      </span>
                    )}
                </div>
              </div>

              <p style={{ margin: "0 0 10px", fontSize: "0.92rem" }}>
                <BidiProse text={f.description} />
              </p>

              <div
                style={{
                  display: "grid",
                  gap: "8px",
                  fontSize: "0.88rem",
                  color: "var(--text-muted)",
                }}
              >
                <div>
                  <strong>منطق تشخیص:</strong> <BidiProse text={f.diagnosticLogic} /> (
                  <code className="mono">
                    {f.ruleId} v{f.ruleVersion}
                  </code>
                  )
                </div>
                <div>
                  <strong>تأثیر احتمالی بر سئو:</strong> <BidiProse text={f.seoImpact} />
                </div>
                <div style={{ color: "var(--text)" }}>
                  <strong>پیشنهاد اصلاح:</strong> <BidiProse text={f.remediation} />
                </div>
                {f.statusReason && (
                  <div
                    style={{
                      background: "var(--surface-muted)",
                      padding: "6px 10px",
                      borderRadius: "6px",
                      color: "var(--text)",
                    }}
                  >
                    <strong>دلیل ثبت‌شده وضعیت:</strong> {f.statusReason}
                  </div>
                )}
                {f.limitations && (
                  <div
                    style={{
                      background: "var(--warning-soft)",
                      color: "var(--warning)",
                      padding: "8px 10px",
                      borderRadius: "6px",
                    }}
                  >
                    <strong>محدودیت تحلیل:</strong> {f.limitations}
                  </div>
                )}
              </div>

              {f.evidence.length > 0 && (
                <div style={{ marginTop: "10px", fontSize: "0.84rem" }}>
                  <strong>شواهد ({f.evidence.length}):</strong>
                  <ul style={{ margin: "6px 0 0", paddingRight: "18px", display: "grid", gap: "4px" }}>
                    {f.evidence.slice(0, 5).map((ev, idx) => (
                      <li key={`${f.id}-ev-${idx}`}>
                        <UrlBdiChip value={ev.location} inline /> —{" "}
                        <BidiProse text={ev.summary} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {f.affectedFiles.length > 0 && (
                <div style={{ marginTop: "10px", fontSize: "0.84rem" }}>
                  <strong>فایل یا قالب تحت تأثیر ({f.affectedFiles.length}):</strong>
                  <ul style={{ margin: "6px 0 0", paddingRight: "18px" }}>
                    {f.affectedFiles.map((fileRef, idx) => (
                      <li key={`${f.id}-file-${idx}`}>
                        <UrlBdiChip value={fileRef.filePath} inline />
                        {fileRef.symbolName ? (
                          <bdi dir="ltr" className="mono"> ({fileRef.symbolName})</bdi>
                        ) : null}
                        {fileRef.lineStart ? (
                          <bdi dir="ltr" className="mono">
                            {" "}
                            L{fileRef.lineStart}
                            {fileRef.lineEnd && fileRef.lineEnd !== fileRef.lineStart
                              ? `-${fileRef.lineEnd}`
                              : ""}
                          </bdi>
                        ) : null}{" "}
                        <span
                          className={`badge ${
                            fileRef.isSharedTemplate ? "badge-amber" : "badge-slate"
                          }`}
                        >
                          {fileRef.isSharedTemplate ? "قالب مشترک" : "تک‌صفحه"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {f.affectedUrls.length > 0 && (
                <div
                  style={{
                    marginTop: "8px",
                    fontSize: "0.82rem",
                    color: "var(--text-muted)",
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: "6px",
                  }}
                >
                  <strong>صفحات تحت تأثیر ({f.affectedUrls.length}):</strong>
                  {f.affectedUrls.slice(0, 4).map((url) => (
                    <UrlBdiChip key={url} value={url} />
                  ))}
                  {f.affectedUrls.length > 4 && (
                    <span>(+{f.affectedUrls.length - 4} مورد دیگر)</span>
                  )}
                </div>
              )}

              {canEdit && !isResolved && (
                <div
                  className="no-print"
                  style={{
                    marginTop: "12px",
                    paddingTop: "10px",
                    borderTop: "1px solid var(--border)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                  }}
                >
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    {f.status !== "done" && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: "6px 12px", fontSize: "0.82rem" }}
                        disabled={isBusy}
                        onClick={() => updateStatus(f.id, "done")}
                      >
                        انجام شد
                      </button>
                    )}
                    {f.status !== "ignored" && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "6px 12px", fontSize: "0.82rem" }}
                        disabled={isBusy}
                        onClick={() => {
                          setIgnoringId(ignoringId === f.id ? null : f.id);
                          setIgnoreReason(f.statusReason ?? "");
                        }}
                      >
                        نادیده بگیر
                      </button>
                    )}
                    {f.status !== "open" && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "6px 12px", fontSize: "0.82rem" }}
                        disabled={isBusy}
                        onClick={() => updateStatus(f.id, "open")}
                      >
                        بازگشایی
                      </button>
                    )}
                  </div>

                  {ignoringId === f.id && (
                    <div
                      style={{
                        display: "flex",
                        gap: "8px",
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: "240px" }}
                        type="text"
                        placeholder="دلیل نادیده‌گرفتن (مثلاً صفحه فیلتر عمدی یا در دست تغییر)"
                        value={ignoreReason}
                        onChange={(e) => setIgnoreReason(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={isBusy}
                        onClick={() =>
                          updateStatus(f.id, "ignored", ignoreReason)
                        }
                      >
                        ثبت دلیل
                      </button>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })
      )}
    </div>
  );
}
