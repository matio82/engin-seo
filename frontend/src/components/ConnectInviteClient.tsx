"use client";

import type { PublicOnboardingInviteView } from "@seo-engine/core";
import { useState } from "react";
import { apiFetch } from "@/lib/api-client";

interface ConnectInviteClientProps {
  token: string;
  initialInvite: PublicOnboardingInviteView;
  justConnectedGsc: boolean;
}

export function ConnectInviteClient({
  token,
  initialInvite,
  justConnectedGsc,
}: ConnectInviteClientProps) {
  const [invite, setInvite] = useState<PublicOnboardingInviteView>(initialInvite);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    justConnectedGsc
      ? "دسترسی خواندن Google Search Console با موفقیت متصل و تأیید شد!"
      : null,
  );

  async function handleStartGscConnect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/connect/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start_gsc" }),
      });
      const data = (await res.json()) as { authUrl?: string; error?: string };
      if (!res.ok || !data.authUrl) {
        setError(data.error ?? "امکان شروع اتصال به گوگل وجود ندارد.");
        return;
      }
      window.location.href = data.authUrl;
    } catch {
      setError("خطا در ارتباط با سرور.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyDomain() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/connect/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify_domain" }),
      });
      const data = (await res.json()) as {
        verified?: boolean;
        messageFa?: string;
        error?: string;
      };
      if (data.verified) {
        setInvite((prev) => ({ ...prev, ownershipStatus: "verified" }));
        setNotice(data.messageFa ?? "مالکیت دامنه با موفقیت تأیید شد.");
      } else {
        setError(data.messageFa ?? data.error ?? "تأیید دامنه انجام نشد.");
      }
    } catch {
      setError("خطا در بررسی تأیید دامنه.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card" style={{ maxWidth: "680px", margin: "24px auto" }}>
      <div style={{ marginBottom: "14px" }}>
        <span className="badge badge-teal">درخواست دسترسی امن فقط‌خواندنی</span>
        <h1 style={{ margin: "10px 0 6px", fontSize: "1.35rem" }}>
          اتصال سایت <span className="mono">{invite.domain}</span> به تحلیل‌گر سئو
        </h1>
        <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.92rem" }}>
          فضای کاری <strong>{invite.workspaceName}</strong>
          {invite.recipientLabel ? ` (برای ${invite.recipientLabel})` : ""} درخواست
          بررسی فنی و دریافت آمار خواندنی Google Search Console را ارسال کرده است.
        </p>
      </div>

      <div
        style={{
          background: "var(--surface-muted)",
          borderRadius: "8px",
          padding: "12px 14px",
          fontSize: "0.88rem",
          marginBottom: "16px",
        }}
      >
        <strong>تضمین امنیت دسترسی:</strong>
        <ul style={{ margin: "6px 0 0", paddingInlineStart: "18px" }}>
          <li>دسترسی گوگل فقط در سطح خواندن آمار و ایندکس (<code className="mono">webmasters.readonly</code>) است.</li>
          <li>موتور ما هیچ تغییری روی تنظیمات سرچ کنسول، هاست یا کد سایت شما اعمال نمی‌کند.</li>
          <li>هر زمان مایل باشید می‌توانید از بخش دسترسی‌های اکانت گوگل خود این اتصال را قطع کنید.</li>
        </ul>
      </div>

      {notice && (
        <div
          style={{
            background: "#f0fdfa",
            color: "#115e59",
            border: "1px solid #99f6e4",
            borderRadius: "8px",
            padding: "10px 12px",
            fontSize: "0.9rem",
            marginBottom: "14px",
          }}
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            background: "#fef2f2",
            color: "#991b1b",
            border: "1px solid #fecaca",
            borderRadius: "8px",
            padding: "10px 12px",
            fontSize: "0.9rem",
            marginBottom: "14px",
          }}
        >
          {error}
        </div>
      )}

      <div
        style={{
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "14px",
          marginBottom: "14px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
          <strong>روش ۱ (پیشنهادی): اتصال با حساب گوگل Search Console</strong>
          <span className={`badge ${invite.gscConnected ? "badge-teal" : "badge-slate"}`}>
            {invite.gscConnected ? "متصل شده ✓" : "در انتظار تایید"}
          </span>
        </div>
        <p style={{ margin: "0 0 10px", fontSize: "0.86rem", color: "var(--text-muted)" }}>
          با زدن دکمه زیر، صفحه رسمی گوگل باز می‌شود و تنها با یک کلیک اجازه خواندن آمار سایت{" "}
          <span className="mono">{invite.domain}</span> صادر می‌شود (همزمان مالکیت دامنه هم تایید می‌گردد).
        </p>

        {!invite.oauthConfigured && (
          <p style={{ margin: "0 0 10px", fontSize: "0.84rem", color: "#b45309" }}>
            تنظیمات OAuth گوگل هنوز روی سرور تکمیل نشده است؛ لطفاً از روش دوم (DNS یا فایل متنی) استفاده کنید یا با مدیر سیستم تماس بگیرید.
          </p>
        )}

        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !invite.oauthConfigured}
          onClick={handleStartGscConnect}
        >
          {busy
            ? "در حال انتقال به گوگل…"
            : invite.gscConnected
              ? "اتصال مجدد حساب گوگل"
              : "اتصال یک‌کلیکی به Google Search Console"}
        </button>
      </div>

      <div
        style={{
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "14px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
          <strong>روش ۲: تأیید دستی مالکیت دامنه بدون ورود به گوگل</strong>
          <span className={`badge ${invite.ownershipStatus === "verified" ? "badge-teal" : "badge-amber"}`}>
            {invite.ownershipStatus === "verified" ? "تایید شده ✓" : "در انتظار تایید"}
          </span>
        </div>

        <div
          className="mono"
          style={{
            background: "var(--surface-muted)",
            borderRadius: "6px",
            padding: "10px",
            fontSize: "0.83rem",
            marginBottom: "10px",
            wordBreak: "break-all",
          }}
        >
          {invite.verificationMethod === "http_file"
            ? `${invite.baseUrl}/.well-known/seo-engine-verify.txt → ${invite.verificationToken}`
            : `_seo-engine-verify.${invite.domain} TXT → ${invite.verificationToken}`}
        </div>

        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={handleVerifyDomain}
        >
          بررسی و تایید رکورد/فایل
        </button>
      </div>
    </div>
  );
}
