// Owner sign-up. Creates the Supabase Auth user (which sends the
// verification email) and the matching User row. The role is always set
// here, never taken from the request.
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-server";
import { hashPassword } from "@/lib/auth";
import { passwordProblem } from "@/lib/password";
import { appUrl } from "@/lib/reset-token";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = body.password;
    if (!name) return NextResponse.json({ error: "Enter your name." }, { status: 400 });
    if (!EMAIL_RE.test(email) || email.length > 254) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    }
    const problem = passwordProblem(password);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const pattern = email.replace(/[\\%_]/g, (c: string) => `\\${c}`);
    const { data: existing } = await supabaseAdmin.from("User").select("id").ilike("email", pattern).limit(1).maybeSingle();
    if (existing) return NextResponse.json({ error: "An account with this email already exists. Sign in instead." }, { status: 409 });

    // The anon client only for Supabase Auth's sign-up (verification email).
    const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
    });
    const { data, error } = await auth.auth.signUp({
      email,
      password,
      options: { data: { name }, emailRedirectTo: `${appUrl()}/verify` },
    });
    if (error || !data.user) {
      return NextResponse.json({ error: error?.message || "Could not create the account." }, { status: 400 });
    }

    const { error: insertError } = await supabaseAdmin.from("User").insert({
      id: data.user.id,
      email,
      password: await hashPassword(password),
      name,
      role: "owner",
    });
    if (insertError) {
      const duplicate = insertError.code === "23505";
      return NextResponse.json(
        { error: duplicate ? "An account with this email already exists. Sign in instead." : "Could not create the account." },
        { status: duplicate ? 409 : 500 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Signup error:", err);
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
  }
}
