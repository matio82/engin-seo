"use client";

import Link from "next/link";
import { useState } from "react";
import { BrandMark } from "@/components/ui/BrandMark";
import { ThemeToggle } from "@/components/ui/ThemeProvider";
import { faDictionary } from "@/i18n/fa";

interface AuthFormProps {
  mode: "login" | "register";
}

export function AuthForm({ mode }: AuthFormProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isRegister = mode === "register";

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const endpoint = isRegister ? "/api/auth/register" : "/api/auth/login";
      const payload = isRegister
        ? { email, password, fullName, workspaceName }
        : { email, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "خطا در انجام عملیات.");
        return;
      }

      window.location.assign("/dashboard");
    } catch {
      setError("برقراری ارتباط با سرور ناموفق بود.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main
      className="container"
      style={{ maxWidth: "480px", paddingTop: "36px", paddingBottom: "48px" }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "22px",
        }}
      >
        <BrandMark href="/" size="md" />
        <ThemeToggle compact />
      </div>

      <div className="se-card" style={{ padding: "30px", borderColor: "var(--border-gold)" }}>
        <h1 style={{ fontSize: "1.35rem", margin: "0 0 20px" }}>
          {isRegister
            ? faDictionary.auth.registerTitle
            : faDictionary.auth.loginTitle}
        </h1>

        {error && (
          <div
            role="alert"
            style={{
              background: "var(--danger-soft)",
              color: "var(--danger)",
              padding: "10px 14px",
              borderRadius: "8px",
              marginBottom: "16px",
              fontSize: "0.9rem",
            }}
          >
            {error}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", flexDirection: "column", gap: "14px" }}
        >
          {isRegister && (
            <>
              <label>
                <div style={{ marginBottom: "4px", fontSize: "0.9rem" }}>
                  {faDictionary.auth.fullNameLabel}
                </div>
                <input
                  className="input"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </label>

              <label>
                <div style={{ marginBottom: "4px", fontSize: "0.9rem" }}>
                  {faDictionary.auth.workspaceNameLabel}
                </div>
                <input
                  className="input"
                  type="text"
                  required
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                />
              </label>
            </>
          )}

          <label>
            <div style={{ marginBottom: "4px", fontSize: "0.9rem" }}>
              {faDictionary.auth.emailLabel}
            </div>
            <input
              className="input mono"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>

          <label>
            <div style={{ marginBottom: "4px", fontSize: "0.9rem" }}>
              {faDictionary.auth.passwordLabel}
            </div>
            <input
              className="input mono"
              type="password"
              required
              minLength={8}
              autoComplete={isRegister ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          <button
            type="submit"
            disabled={loading}
            className="btn btn-primary"
            style={{ marginTop: "6px" }}
          >
            {loading
              ? "در حال ارسال..."
              : isRegister
                ? faDictionary.auth.submitRegister
                : faDictionary.auth.submitLogin}
          </button>
        </form>

        <div
          style={{
            marginTop: "18px",
            fontSize: "0.9rem",
            textAlign: "center",
          }}
        >
          {isRegister ? (
            <Link href="/login">{faDictionary.auth.hasAccount}</Link>
          ) : (
            <Link href="/register">{faDictionary.auth.noAccount}</Link>
          )}
        </div>
      </div>
    </main>
  );
}
