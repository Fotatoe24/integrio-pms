"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { AUTH_CSS } from "@/components/auth-styles";

export default function SignupPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [status, setStatus] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [message, setMessage] = useState("");

  useEffect(() => {
    document.title = "Sign Up";
  }, []);

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setStatus("loading");

    // Step 1: Sign up with Supabase Auth (sends verification email)
    const { data: authData, error: authError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { name },
        emailRedirectTo: `${window.location.origin}/verify`,
      },
    });

    if (authError) {
      setStatus("error");
      setMessage(authError.message);
      return;
    }

    // Step 2: Insert into our User table
    if (authData.user) {
      const bcrypt = await import("bcryptjs");
      const hashed = await bcrypt.hash(password, 12);

      await supabase.from("User").insert({
        id: authData.user.id,
        email: email.toLowerCase(),
        password: hashed,
        name,
        role: "owner",
      });
    }

    setStatus("success");
    setMessage(`Verification email sent to ${email}. Please check your inbox!`);
  }

  return (
    <div className="signup-root">
      <div className="login-bg">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
        <div className="grid-lines" />
      </div>

      <div className="login-card">
        {status === "success" ? (
          <div className="success-state">
            <div className="success-icon">✉️</div>
            <h2>Check your email</h2>
            <p>{message}</p>
            <a
              href="/login"
              className="login-btn"
              style={{
                textDecoration: "none",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                marginTop: 24,
              }}
            >
              Back to Login
            </a>
          </div>
        ) : (
          <>
            <div className="login-header">
              <h1>Create account</h1>
              <p>Join Integrio to manage your properties</p>
            </div>

            <form onSubmit={handleSignup} className="login-form">
              <div className="field">
                <label htmlFor="name">Full name</label>
                <input
                  id="name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Juan dela Cruz"
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="email">Email address</label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="password">Password</label>
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 6 characters"
                  required
                  minLength={6}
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
                  "Create account"
                )}
              </button>

              <p
                style={{
                  textAlign: "center",
                  fontSize: 13,
                  color: "var(--gray)",
                }}
              >
                Already have an account?{" "}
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
