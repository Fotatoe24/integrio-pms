// Sets a new password from a one-time link (forgot password or staff invite).
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { hashPassword } from "@/lib/auth";
import { passwordProblem } from "@/lib/password";
import { hashResetToken } from "@/lib/reset-token";
import { clientIp, overLimit, recordAttempt } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const INVALID = "This link is invalid or has already been used. Ask for a new one.";

export async function POST(req: NextRequest) {
  try {
    const ipKey = `reset:ip:${clientIp(req)}`;
    if (await overLimit([{ key: ipKey, max: 20, windowMs: 15 * 60 * 1000 }])) {
      return NextResponse.json({ error: "Too many attempts. Wait 15 minutes and try again." }, { status: 429 });
    }
    const { token, password } = await req.json().catch(() => ({}));
    if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) {
      await recordAttempt(ipKey);
      return NextResponse.json({ error: INVALID }, { status: 400 });
    }
    const problem = passwordProblem(password);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const { data: user } = await supabaseAdmin
      .from("User")
      .select("id, status, reset_token_expires")
      .eq("reset_token", hashResetToken(token))
      .maybeSingle();

    if (!user || user.status === "revoked" || user.status === "suspended") {
      await recordAttempt(ipKey);
      return NextResponse.json({ error: INVALID }, { status: 400 });
    }
    if (!user.reset_token_expires || new Date() > new Date(user.reset_token_expires)) {
      return NextResponse.json({ error: "This link has expired. Ask for a new one." }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("User")
      .update({
        password: await hashPassword(password),
        reset_token: null,
        reset_token_expires: null,
        temp_password: null,
        mustChangePassword: false,
        status: "active",
      })
      .eq("id", user.id);
    if (error) return NextResponse.json({ error: "Something went wrong." }, { status: 500 });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Reset password error:", err);
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
  }
}
