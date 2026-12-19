// An owner invites a staff member to their account, or resends the invite.
//
// The caller and their account come from the auth cookie, never the body.
// The invitee gets a one-time link to choose their own password: no password
// is emailed, returned or stored in plain text.
import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { supabaseAdmin } from "@/lib/supabase-server";
import { hashPassword } from "@/lib/auth";
import { transporter } from "@/lib/mailer";
import { escapeHtml } from "@/lib/html";
import { appUrl, newResetToken } from "@/lib/reset-token";
import { getAccount, notSignedIn } from "@/lib/server-session";
import { isOwnerRole, normalizeRole, roleLabel, type Role } from "@/lib/roles";

export const dynamic = "force-dynamic";

/** Roles an owner may give, and the form User.role is saved in. */
const GRANTABLE: Partial<Record<Role, string>> = {
  BOOKER: "booker",
  HOUSEKEEPING: "housekeeping",
  AUDITOR: "auditor",
  CO_OWNER: "co_owner",
  STAFF: "STAFF",
};

const INVITE_DAYS = 7;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function forbidden() {
  return NextResponse.json({ error: "Only the account owner can invite staff." }, { status: 403 });
}

/** A fresh link (and a fresh random password nobody knows) for an invited user. */
async function issueInvite(userId: string) {
  const { token, hash } = newResetToken();
  const { error } = await supabaseAdmin
    .from("User")
    .update({
      // Replaces any earlier password, including a temp password from an
      // older invite email, so only the newest link works.
      password: await hashPassword(randomBytes(24).toString("base64url")),
      reset_token: hash,
      reset_token_expires: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString(),
      temp_password: null,
      mustChangePassword: false,
      invited_at: new Date().toISOString(),
    })
    .eq("id", userId);
  return { token, error };
}

async function sendInviteEmail(opts: { to: string; name: string; ownerName: string; role: string; token: string }) {
  const link = `${appUrl()}/reset-password?invite=1&token=${encodeURIComponent(opts.token)}`;
  const e = {
    name: escapeHtml(opts.name),
    ownerName: escapeHtml(opts.ownerName),
    role: escapeHtml(roleLabel(opts.role)),
    to: escapeHtml(opts.to),
    link: escapeHtml(link),
  };
  await transporter.sendMail({
    from: `"Integrio PMS" <${process.env.GMAIL_USER}>`,
    to: opts.to,
    subject: `${opts.ownerName.replace(/[\r\n]/g, " ")} invited you to Integrio PMS`,
    text:
      `Hi ${opts.name},\n\n${opts.ownerName} has added you to their Integrio PMS workspace as ${roleLabel(opts.role)}.\n\n` +
      `Choose your password here (the link works once and expires in ${INVITE_DAYS} days):\n${link}\n\n` +
      `Then sign in with ${opts.to}. If you weren't expecting this, you can ignore this email.`,
    html: `
      <div style="font-family: -apple-system, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 24px; color: #1a2744;">
        <div style="margin-bottom: 32px;">
          <span style="font-size: 20px; font-weight: 700; color: #1a2744;">Integrio PMS</span>
        </div>
        <h2 style="font-size: 22px; font-weight: 700; margin-bottom: 12px;">You've been invited</h2>
        <p style="color: #5b6b7c; font-size: 15px; line-height: 1.6; margin-bottom: 24px;">
          Hi ${e.name}, <strong style="color: #1a2744;">${e.ownerName}</strong> has added you to their Integrio PMS
          workspace as <strong style="color: #1a2744;">${e.role}</strong>.
        </p>
        <a href="${e.link}" style="display: inline-block; background: linear-gradient(135deg, #1a2744, #2cb5b0); color: white; text-decoration: none; padding: 13px 28px; border-radius: 10px; font-size: 14px; font-weight: 600;">
          Choose your password →
        </a>
        <p style="color: #5b6b7c; font-size: 14px; margin-top: 24px;">Then sign in with <strong style="color: #1a2744;">${e.to}</strong>.</p>
        <p style="color: #8896a5; font-size: 12px; margin-top: 32px; line-height: 1.6;">
          The link works once and expires in ${INVITE_DAYS} days. Ask ${e.ownerName} to resend it if it runs out.<br/>
          If you weren't expecting this invite, you can ignore this email.
        </p>
      </div>
    `,
  });
}

/** Sends the email; on failure says so plainly (the invite itself is saved). */
async function deliver(user: { id: string; email: string; name: string; role: string }, ownerName: string) {
  const { token, error } = await issueInvite(user.id);
  if (error) return NextResponse.json({ error: "Could not prepare the invite. Try again." }, { status: 500 });
  try {
    await sendInviteEmail({ to: user.email, name: user.name, ownerName, role: user.role, token });
  } catch (err) {
    console.error("Invite email failed:", err);
    return NextResponse.json(
      {
        error: `${user.name} was added, but the invite email didn't send. Use Resend invite to try again.`,
        userId: user.id,
        canResend: true,
      },
      { status: 502 }
    );
  }
  return NextResponse.json({ ok: true, userId: user.id });
}

export async function POST(req: NextRequest) {
  try {
    const account = await getAccount(req);
    if (!account) return notSignedIn();
    if (!isOwnerRole(account.role)) return forbidden();

    const body = await req.json().catch(() => ({}));

    const { data: owner } = await supabaseAdmin
      .from("User")
      .select("id, name")
      .eq("id", account.ownerId)
      .maybeSingle();
    const ownerName = owner?.name || account.name || "Your team";

    // Resend to someone already invited to this account.
    if (body.resendId) {
      const { data: invitee } = await supabaseAdmin
        .from("User")
        .select("id, name, email, role, status, owner_id")
        .eq("id", String(body.resendId))
        .eq("owner_id", account.ownerId)
        .maybeSingle();
      if (!invitee) return NextResponse.json({ error: "Staff member not found." }, { status: 404 });
      if (invitee.status !== "invited") {
        return NextResponse.json({ error: `${invitee.name} has already set up their account.` }, { status: 409 });
      }
      return deliver(invitee, ownerName);
    }

    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const role = normalizeRole(typeof body.role === "string" ? body.role : "");
    const savedRole = role ? GRANTABLE[role] : undefined;

    if (!name || !email) {
      return NextResponse.json({ error: "Name and email are required." }, { status: 400 });
    }
    if (!EMAIL_RE.test(email) || email.length > 254) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    }
    if (!savedRole) {
      return NextResponse.json({ error: "Choose a staff role: booker, housekeeping, auditor, co-owner or staff." }, { status: 400 });
    }

    // Case-insensitive duplicate check (older rows may have mixed-case emails).
    const pattern = email.replace(/[\\%_]/g, (c: string) => `\\${c}`);
    const { data: existing } = await supabaseAdmin
      .from("User")
      .select("id")
      .ilike("email", pattern)
      .limit(1)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });
    }

    const { data: newUser, error: insertError } = await supabaseAdmin
      .from("User")
      .insert({
        name,
        email,
        role: savedRole,
        // Placeholder until the invite link sets the real one.
        password: await hashPassword(randomBytes(24).toString("base64url")),
        owner_id: account.ownerId,
        status: "invited",
        invited_at: new Date().toISOString(),
      })
      .select("id, name, email, role")
      .single();

    if (insertError || !newUser) {
      const duplicate = insertError?.code === "23505";
      return NextResponse.json(
        { error: duplicate ? "An account with this email already exists." : "Could not add this person. Try again." },
        { status: duplicate ? 409 : 500 }
      );
    }

    return deliver(newUser, ownerName);
  } catch (err) {
    console.error("Invite error:", err);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
