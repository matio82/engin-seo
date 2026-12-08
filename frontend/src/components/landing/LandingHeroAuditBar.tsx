"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function LandingHeroAuditBar({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const [url, setUrl] = useState("");

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = url.trim();
    if (!cleaned) {
      router.push("/demo");
      return;
    }
    router.push(`/demo?url=${encodeURIComponent(cleaned)}`);
  }

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "10px",
        padding: compact ? "6px" : "8px",
        background: "var(--surface)",
        border: "1px solid var(--border-gold)",
        borderRadius: "14px",
        boxShadow: "var(--shadow-md)",
        maxWidth: "560px",
        width: "100%",
      }}
    >
      <input
        type="text"
        dir="ltr"
        className="mono"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://yoursite.com"
        aria-label="آدرس وب‌سایت برای تحلیل فوری با SEO ENGIN"
        style={{
          flex: "1 1 220px",
          border: "none",
          outline: "none",
          background: "transparent",
          color: "var(--text)",
          fontSize: "0.95rem",
          padding: "10px 14px",
          minWidth: "180px",
        }}
      />
      <button type="submit" className="btn btn-gold" style={{ flexShrink: 0 }}>
        <span>تحلیل فوری با موتور ما</span>
        <span aria-hidden="true">←</span>
      </button>
    </form>
  );
}
