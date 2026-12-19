import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { transporter } from "@/lib/mailer";
import { escapeHtml } from "@/lib/html";
import { appUrl, newResetToken } from "@/lib/reset-token";
import { clientIp, overLimit, recordAttempt } from "@/lib/rate-limit";

const HOUR = 3_600_000;

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const { email: raw } = await req.json().catch(() => ({}));
    const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!email) return NextResponse.json({ error: "Email required." }, { status: 400 });

    // Limit per address and per IP. Over the limit, answer as usual but send
    // nothing, so the form can't be used to flood an inbox or probe accounts.
    const ipKey = `forgot:ip:${clientIp(req)}`;
    const idKey = `forgot:id:${email}`;
    if (await overLimit([{ key: ipKey, max: 20, windowMs: HOUR }, { key: idKey, max: 5, windowMs: HOUR }])) {
      return NextResponse.json({ ok: true });
    }
    await recordAttempt(ipKey, idKey);

    // Older rows may hold mixed-case emails.
    const pattern = email.replace(/[\\%_]/g, (c: string) => `\\${c}`);
    const { data: user } = await supabaseAdmin
      .from("User")
      .select("id, name, email, status")
      .ilike("email", pattern)
      .limit(1)
      .maybeSingle();

    // Same answer either way, so the form can't be used to find accounts.
    if (!user || user.status === "revoked" || user.status === "suspended") {
      return NextResponse.json({ ok: true });
    }

    const { token, hash } = newResetToken();
    await supabaseAdmin
      .from("User")
      .update({ reset_token: hash, reset_token_expires: new Date(Date.now() + 3_600_000).toISOString() })
      .eq("id", user.id);

    const resetLink = `${appUrl()}/reset-password?token=${token}`;
    // Send to the address on file, not whatever was typed.
    await transporter.sendMail({
      from: `"Integrio PMS" <${process.env.GMAIL_USER}>`,
      to: user.email,
      subject: "Reset your Integrio PMS password",
      text: `Hi ${user.name},\n\nReset your password here (the link expires in 1 hour):\n${resetLink}\n\nIf you didn't ask for this, you can ignore this email.`,
      html: `
        <div style="font-family: -apple-system, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 24px; color: #1a2744;">
          <div style="margin-bottom: 32px;">
            <span style="font-size: 20px; font-weight: 700; color: #1a2744;">Integrio PMS</span>
          </div>
          <h2 style="font-size: 22px; font-weight: 700; margin-bottom: 12px;">Reset your password</h2>
          <p style="color: #5b6b7c; font-size: 15px; line-height: 1.6; margin-bottom: 28px;">
            Hi ${escapeHtml(user.name)}, we received a request to reset your password. Click the button below. This link expires in 1 hour.
          </p>
          <a href="${escapeHtml(resetLink)}" style="display: inline-block; background: linear-gradient(135deg, #1a2744, #2cb5b0); color: white; text-decoration: none; padding: 13px 28px; border-radius: 10px; font-size: 14px; font-weight: 600;">
            Reset password →
          </a>
          <p style="color: #8896a5; font-size: 12px; margin-top: 32px; line-height: 1.6;">
            If you didn't request this, you can safely ignore this email.
          </p>
        </div>
      `,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Forgot password error:", err);
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
  }
}
