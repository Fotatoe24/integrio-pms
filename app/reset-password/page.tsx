"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AUTH_CSS } from "@/components/auth-styles";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  // Staff invites reuse this page to choose a first password.
  const invite = searchParams.get("invite") === "1";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [formStatus, setStatus] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [formMessage, setMessage] = useState("");
  // A link without a token can't work: say so until the form says otherwise.
  const noToken = !token && formStatus === "idle";
  const status = noToken ? "error" : formStatus;
  const message = noToken ? "Invalid or missing reset link. Please request a new one." : formMessage;

  useEffect(() => {
    document.title = invite ? "Set up your account — Integrio" : "Reset Password — Integrio";
  }, [invite]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    if (password !== confirm) {
      setStatus("error");
      setMessage("Passwords do not match.");
      return;
    }

    if (password.length < 8 || new TextEncoder().encode(password).length > 72) {
      setStatus("error");
      setMessage(password.length < 8 ? "Password must be at least 8 characters." : "Password must be at most 72 characters.");
      return;
    }

    setStatus("loading");

    const res = await fetch("/api/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password }),
    });

    const json = await res.json().catch(() => ({}));

    if (!res.ok) {
      setStatus("error");
      setMessage(json.error || "Something went wrong.");
      return;
    }

    setStatus("success");
    setMessage(invite ? "You're all set." : "Password updated successfully!");
    setTimeout(() => {
      window.location.href = "/login";
    }, 2000);
  }

  return (
    <>
      {status === "success" ? (
        <div style={{ textAlign: "center", padding: "20px 0" }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>✅</div>
          <h2
            style={{
              fontSize: 22,
              color: "var(--navy)",
              marginBottom: 10,
              fontWeight: 400,
            }}
          >
            {invite ? "You're all set!" : "Password Updated!"}
          </h2>
          <p
            style={{
              fontSize: 14,
              color: "var(--gray)",
            }}
          >
            {invite ? "Taking you to sign in..." : "Redirecting to login..."}
          </p>
        </div>
      ) : !token ? (
        <div style={{ textAlign: "center", padding: "20px 0" }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>❌</div>
          <h2
            style={{
              fontSize: 20,
              color: "var(--navy)",
              marginBottom: 10,
              fontWeight: 400,
            }}
          >
            Invalid reset link
          </h2>
          <p
            style={{
              fontSize: 14,
              color: "var(--gray)",
            }}
          >
            <a href="/forgot-password" style={{ color: "var(--brand-accent)" }}>
              Request a new one →
            </a>
          </p>
        </div>
      ) : (
        <>
          <div className="login-header">
            <h1>{invite ? "Choose your password" : "Reset password"}</h1>
            <p>{invite ? "Set a password to finish setting up your Integrio account" : "Enter your new password below"}</p>
          </div>

          <form onSubmit={handleSubmit} className="login-form">
            <div className="field">
              <label htmlFor="password">New password</label>
              <input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min. 8 characters"
                required
                minLength={8}
              />
            </div>

            <div className="field">
              <label htmlFor="confirm">Confirm password</label>
              <input
                id="confirm"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Repeat your password"
                required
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
                invite ? "Set password" : "Update password"
              )}
            </button>

            <p
              style={{
                textAlign: "center",
                fontSize: 13,
                color: "var(--gray)",
              }}
            >
              <a
                href="/login"
                style={{ color: "var(--brand-accent)", textDecoration: "none" }}
              >
                ← Back to login
              </a>
            </p>
          </form>
        </>
      )}
    </>
  );
}

export default function ResetPasswordPage() {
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

        <Suspense
          fallback={
            <div style={{ textAlign: "center", padding: "20px 0" }}>
              <div style={{ fontSize: 48, marginBottom: 16 }}>🔗</div>
              <h2
                style={{
                  fontSize: 20,
                  color: "var(--navy)",
                  marginBottom: 10,
                  fontWeight: 400,
                }}
              >
                Verifying link...
              </h2>
            </div>
          }
        >
          <ResetPasswordForm />
        </Suspense>
      </div>

      <style>{AUTH_CSS}</style>
    </div>
  );
}
