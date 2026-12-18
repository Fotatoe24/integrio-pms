"use client";

import { useState } from "react";
import { AUTH_CSS } from "@/components/auth-styles";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [message, setMessage] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("loading");

    const res = await fetch("/api/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });

    const json = await res.json();
    if (!res.ok) {
      setStatus("error");
      setMessage(json.error || "Something went wrong.");
      return;
    }

    setStatus("success");
    setMessage(`Password reset link sent to ${email}. Check your inbox!`);
  }

  return (
    <div className="login-root">
      <div className="login-bg">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
        <div className="grid-lines" />
      </div>

      <div className="login-card">
        <div className="login-brand">
          <img
            src="/blacklogo.png"
            alt="Integrio"
            style={{ width: 120, objectFit: "contain" }}
          />
        </div>

        {status === "success" ? (
          <div style={{ textAlign: "center", padding: "20px 0" }}>
            <div style={{ fontSize: 48, marginBottom: 16 }}>✉️</div>
            <h2
              style={{
                fontSize: 22,
                color: "var(--navy)",
                marginBottom: 10,
                fontWeight: 400,
              }}
            >
              Check your email
            </h2>
            <p
              style={{
                fontSize: 14,
                color: "var(--gray)",
                lineHeight: 1.6,
              }}
            >
              {message}
            </p>
            <a
              href="/login"
              style={{
                display: "inline-block",
                marginTop: 24,
                color: "var(--brand-accent)",
                fontSize: 14,
                textDecoration: "none",
              }}
            >
              ← Back to Login
            </a>
          </div>
        ) : (
          <>
            <div className="login-header">
              <h1>Forgot password?</h1>
              <p>Enter your email and we&apos;ll send you a reset link</p>
            </div>

            <form onSubmit={handleSubmit} className="login-form">
              <div className="field">
                <label htmlFor="email">Email address</label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  autoComplete="email"
                />
              </div>

              {status === "error" && (
                <div className="error-msg">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                    <circle
                      cx="8"
                      cy="8"
                      r="7"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M8 5v3M8 11v.5"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                  {message}
                </div>
              )}

              <button
                type="submit"
                className="login-btn"
                disabled={status === "loading"}
              >
                {status === "loading" ? (
                  <span className="spinner" />
                ) : (
                  "Send Reset Link"
                )}
              </button>

              <p
                style={{
                  textAlign: "center",
                  fontSize: 13,
                  color: "var(--gray)",
                }}
              >
                Remember your password?{" "}
                <a
                  href="/login"
                  style={{ color: "var(--brand-accent)", textDecoration: "none" }}
                >
                  Sign in
                </a>
              </p>
            </form>
          </>
        )}
      </div>

      <style>{AUTH_CSS}</style>
    </div>
  );
}
