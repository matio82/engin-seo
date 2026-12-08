"use client";

import type { SerializedCodeFixProposal } from "@seo-engine/core";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { apiFetch } from "@/lib/api-client";

interface CodeFixProposalsPanelProps {
  siteId: string;
  canManage: boolean;
  githubConnected: boolean;
  initialProposals: SerializedCodeFixProposal[];
}

function statusBadge(proposal: SerializedCodeFixProposal): {
  label: string;
  className: string;
} {
  switch (proposal.status) {
    case "pending_review":
      return { label: "در انتظار بررسی انسان", className: "badge-amber" };
    case "approved":
      return { label: "تأییدشده (آماده PR)", className: "badge-teal" };
    case "rejected":
      return { label: "ردشده", className: "badge-slate" };
    case "pr_created":
      return {
        label: proposal.prNumber ? `Draft PR #${proposal.prNumber}` : "PR ایجاد شد",
        className: "badge-teal",
      };
  }
}

function DiffViewer({ diff }: { diff: string }) {
  const lines = diff.split("\n");
  return (
    <pre
      dir="ltr"
      className="mono"
      style={{
        margin: 0,
        padding: "12px",
        borderRadius: "8px",
        border: "1px solid var(--border)",
        background: "#0f172a",
        color: "#e2e8f0",
        fontSize: "0.79rem",
        lineHeight: 1.55,
        overflowX: "auto",
        maxHeight: "340px",
      }}
    >
      {lines.map((line, idx) => {
        let background = "transparent";
        let color = "#e2e8f0";
        if (line.startsWith("+") && !line.startsWith("+++")) {
          background = "rgba(16, 185, 129, 0.16)";
          color = "#6ee7b7";
        } else if (line.startsWith("-") && !line.startsWith("---")) {
          background = "rgba(239, 68, 68, 0.16)";
          color = "#fca5a5";
        } else if (line.startsWith("@@") || line.startsWith("---") || line.startsWith("+++")) {
          background = "rgba(56, 189, 248, 0.1)";
          color = "#7dd3fc";
        }
        return (
          <div
            key={idx}
            style={{
              background,
              color,
              padding: "0 6px",
              whiteSpace: "pre",
            }}
          >
            {line || " "}
          </div>
        );
      })}
    </pre>
  );
}

export function CodeFixProposalsPanel({
  siteId,
  canManage,
  githubConnected,
  initialProposals,
}: CodeFixProposalsPanelProps) {
  const router = useRouter();
  const [proposals, setProposals] =
    useState<SerializedCodeFixProposal[]>(initialProposals);
  const [selectedForPr, setSelectedForPr] = useState<string[]>(() =>
    initialProposals
      .filter((p) => p.status === "approved")
      .slice(0, 10)
      .map((p) => p.id),
  );
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    if (initialProposals[0]) {
      init[initialProposals[0].id] = true;
    }
    return init;
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [prBusy, setPrBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    text: string;
    prUrl?: string;
    prNumber?: number;
  } | null>(null);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let prCreated = 0;
    for (const p of proposals) {
      if (p.status === "pending_review") pending += 1;
      else if (p.status === "approved") approved += 1;
      else if (p.status === "pr_created") prCreated += 1;
    }
    return { pending, approved, prCreated };
  }, [proposals]);

  const approvedProposals = useMemo(
    () => proposals.filter((p) => p.status === "approved"),
    [proposals],
  );

  function toggleExpand(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function togglePrSelection(id: string) {
    setSelectedForPr((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 10) {
        return prev;
      }
      return [...prev, id];
    });
  }

  async function handleCopy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      setError("دسترسی به کلیپ‌بورد در مرورگر مسدود است.");
    }
  }

  async function handleReview(fixId: string, action: "approve" | "reject") {
    setBusyId(fixId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/code-fixes/${fixId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as {
        proposal?: SerializedCodeFixProposal;
        error?: string;
      };
      if (!res.ok || !data.proposal) {
        setError(data.error ?? "ثبت وضعیت پیشنهاد اصلاح ناموفق بود.");
        return;
      }

      const updated = data.proposal;
      setProposals((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      if (updated.status === "approved") {
        setSelectedForPr((prev) =>
          prev.includes(updated.id) || prev.length >= 10
            ? prev
            : [...prev, updated.id],
        );
        setNotice({
          text: `اصلاح «${updated.title}» تأیید شد. اکنون می‌توانید آن را در قالب Draft PR ارسال یا کد آن را کپی کنید.`,
        });
      } else {
        setSelectedForPr((prev) => prev.filter((id) => id !== updated.id));
        setNotice({ text: `پیشنهاد «${updated.title}» رد شد.` });
      }
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور هنگام بررسی اصلاح کد.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateDraftPr() {
    const activeIds = selectedForPr.filter((id) =>
      approvedProposals.some((p) => p.id === id),
    );
    if (activeIds.length === 0) {
      setError("حداقل یک اصلاح تأییدشده را برای ایجاد Draft PR انتخاب کنید.");
      return;
    }

    setPrBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/sites/${siteId}/code-fixes/draft-pr`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fixIds: activeIds }),
      });
      const data = (await res.json()) as {
        prNumber?: number;
        prUrl?: string;
        branchName?: string;
        filesCommitted?: string[];
        error?: string;
      };
      if (!res.ok || !data.prUrl || !data.prNumber) {
        setError(data.error ?? "ایجاد Draft Pull Request در GitHub ناموفق بود.");
        return;
      }

      setProposals((prev) =>
        prev.map((p) =>
          activeIds.includes(p.id)
            ? {
                ...p,
                status: "pr_created",
                prNumber: data.prNumber ?? null,
                prUrl: data.prUrl ?? null,
                prBranch: data.branchName ?? null,
              }
            : p,
        ),
      );
      setSelectedForPr([]);
      setNotice({
        text: `Draft PR #${data.prNumber} با موفقیت روی شاخه ${data.branchName} ایجاد شد (${data.filesCommitted?.length ?? activeIds.length} فایل).`,
        prUrl: data.prUrl,
        prNumber: data.prNumber,
      });
      router.refresh();
    } catch {
      setError("خطا در ارتباط با سرور هنگام ایجاد Draft PR.");
    } finally {
      setPrBusy(false);
    }
  }

  return (
    <section className="card" style={{ marginBottom: "20px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "14px",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <h2 style={{ margin: 0, fontSize: "1.08rem" }}>
              پیشنهادهای اصلاح کد و Draft PR
            </h2>
            <span className="badge badge-slate">تعداد کل: {proposals.length}</span>
            {counts.pending > 0 && (
              <span className="badge badge-amber">
                در انتظار بررسی: {counts.pending}
              </span>
            )}
            {counts.approved > 0 && (
              <span className="badge badge-teal">تأییدشده: {counts.approved}</span>
            )}
            {counts.prCreated > 0 && (
              <span className="badge badge-teal">PR ساخته‌شده: {counts.prCreated}</span>
            )}
          </div>
          <p style={{ margin: "6px 0 0", fontSize: "0.86rem", color: "var(--text-muted)" }}>
            اصلاح‌های قطعیتی با اعتبارسنجی ایستا (مسیر، نحو AST و حفظ exportها) برای Next.js و WordPress؛ تأیید ایستا جایگزین <code>type-check</code> و <code>build</code> روی شاخه Draft PR نیست. هیچ تغییری بدون تأیید دستی اعمال یا Push نمی‌شود.
          </p>
        </div>

        {canManage && approvedProposals.length > 0 && githubConnected && (
          <div className="no-print">
            <button
              type="button"
              className="btn btn-primary"
              disabled={prBusy || selectedForPr.length === 0}
              onClick={handleCreateDraftPr}
            >
              {prBusy
                ? "در حال ساخت Draft PR…"
                : `ایجاد Draft PR در GitHub (${selectedForPr.length} فایل)`}
            </button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          style={{
            background: "var(--danger-soft)",
            color: "var(--danger)",
            padding: "10px 14px",
            borderRadius: "8px",
            marginBottom: "12px",
            fontSize: "0.88rem",
          }}
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          style={{
            background: "var(--success-soft)",
            color: "var(--success)",
            border: "1px solid var(--success-border)",
            padding: "10px 14px",
            borderRadius: "8px",
            marginBottom: "12px",
            fontSize: "0.88rem",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "8px",
          }}
        >
          <span>{notice.text}</span>
          {notice.prUrl && (
            <a
              href={notice.prUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary"
              style={{ padding: "5px 10px", fontSize: "0.82rem" }}
            >
              مشاهده PR #{notice.prNumber} در GitHub
            </a>
          )}
        </div>
      )}

      {approvedProposals.length > 0 && !githubConnected && (
        <div
          style={{
            background: "var(--surface-muted)",
            padding: "10px 14px",
            borderRadius: "8px",
            marginBottom: "12px",
            fontSize: "0.85rem",
            color: "var(--text-muted)",
          }}
        >
          {approvedProposals.length} اصلاح تأیید شده است. برای ارسال مستقیم به عنوان Draft PR، مخزن GitHub را در بخش بالا متصل کنید (یا کد اصلاح‌شده هر مورد را با یک کلیک کپی کنید).
        </div>
      )}

      {proposals.length === 0 ? (
        <div
          style={{
            border: "1px dashed var(--border)",
            borderRadius: "10px",
            padding: "18px",
            fontSize: "0.88rem",
            color: "var(--text-muted)",
            background: "var(--bg)",
          }}
        >
          هنوز پیشنهاد اصلاحی ثبت نشده است. با تحلیل بسته ZIP پروژه یا مخزن GitHub، اصلاح‌های آماده (مانند افزودن <code>lang</code> ریشه، متادیتای صفحات، ریدایرکت دائمی <code>permanent: true</code>، <code>robots.ts</code> و <code>sitemap.ts</code>) به‌صورت خودکار اینجا تولید می‌شوند.
        </div>
      ) : (
        <div style={{ display: "grid", gap: "12px" }}>
          {proposals.map((proposal) => {
            const badge = statusBadge(proposal);
            const isExpanded = Boolean(expandedIds[proposal.id]);
            const isApproved = proposal.status === "approved";
            const isChecked = selectedForPr.includes(proposal.id);

            return (
              <div
                key={proposal.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: "10px",
                  padding: "14px",
                  background: "var(--bg)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                    gap: "10px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "flex-start", gap: "10px" }}>
                    {canManage && githubConnected && isApproved && (
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => togglePrSelection(proposal.id)}
                        aria-label={`انتخاب ${proposal.filePath} برای Draft PR`}
                        style={{ marginTop: "4px", width: "16px", height: "16px" }}
                      />
                    )}
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <strong style={{ fontSize: "0.95rem" }}>{proposal.title}</strong>
                        <span className={`badge ${badge.className}`}>{badge.label}</span>
                        <span className="badge badge-slate">
                          {proposal.changeType === "create" ? "فایل جدید" : "ویرایش فایل"}
                        </span>
                      </div>
                      <div
                        className="mono"
                        dir="ltr"
                        style={{
                          marginTop: "4px",
                          fontSize: "0.8rem",
                          color: "var(--text-muted)",
                          display: "inline-block",
                        }}
                      >
                        {proposal.filePath} · {proposal.ruleId}
                      </div>
                    </div>
                  </div>

                  <div className="no-print" style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "5px 10px", fontSize: "0.8rem" }}
                      onClick={() => toggleExpand(proposal.id)}
                    >
                      {isExpanded ? "بستن Diff" : "نمایش Diff"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "5px 10px", fontSize: "0.8rem" }}
                      onClick={() =>
                        handleCopy(proposal.proposedContent, `code-${proposal.id}`)
                      }
                    >
                      {copiedKey === `code-${proposal.id}` ? "کپی شد ✓" : "کپی کد کامل"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "5px 10px", fontSize: "0.8rem" }}
                      onClick={() =>
                        handleCopy(proposal.unifiedDiff, `diff-${proposal.id}`)
                      }
                    >
                      {copiedKey === `diff-${proposal.id}` ? "کپی شد ✓" : "کپی Diff"}
                    </button>
                    {canManage && proposal.status !== "pr_created" && (
                      <>
                        {proposal.status !== "approved" && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: "5px 10px", fontSize: "0.8rem" }}
                            disabled={busyId === proposal.id}
                            onClick={() => handleReview(proposal.id, "approve")}
                          >
                            {busyId === proposal.id ? "در حال ثبت…" : "تأیید اصلاح"}
                          </button>
                        )}
                        {proposal.status !== "rejected" && (
                          <button
                            type="button"
                            className="btn btn-danger"
                            style={{ padding: "5px 10px", fontSize: "0.8rem" }}
                            disabled={busyId === proposal.id}
                            onClick={() => handleReview(proposal.id, "reject")}
                          >
                            رد
                          </button>
                        )}
                      </>
                    )}
                    {proposal.prUrl && (
                      <a
                        href={proposal.prUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-primary"
                        style={{ padding: "5px 10px", fontSize: "0.8rem" }}
                      >
                        مشاهده Draft PR #{proposal.prNumber}
                      </a>
                    )}
                  </div>
                </div>

                <p
                  style={{
                    margin: "8px 0 0",
                    fontSize: "0.85rem",
                    color: "var(--text-muted)",
                  }}
                >
                  {proposal.rationale}
                </p>

                {isExpanded && (
                  <div style={{ marginTop: "10px" }}>
                    <DiffViewer diff={proposal.unifiedDiff} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
