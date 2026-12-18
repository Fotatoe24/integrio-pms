// Every user across all accounts.
import { NextRequest, NextResponse } from "next/server";
import { randomInt } from "crypto";
import { supabaseAdmin } from "@/lib/supabase-server";
import { hashPassword } from "@/lib/auth";
import { normalizeRole } from "@/lib/roles";
import { logAdminAction, requireApiRole } from "@/lib/server-session";
import { publicUser } from "../shared";

// Roles an admin may assign from the UI, in the form the app writes them.
// SUPER_ADMIN is deliberately not assignable here: grant it in SQL.
const ASSIGNABLE_ROLES = ["owner", "booker", "auditor", "housekeeping"];

function tempPassword(length = 10) {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length }, () => chars[randomInt(chars.length)]).join("");
}

export async function GET(req: NextRequest) {
  const auth = await requireApiRole(req, ["SUPER_ADMIN"]);
  if (auth.error) return auth.error;

  const { data, error } = await supabaseAdmin
    .from("User")
    .select("*")
    .order("createdAt", { ascending: false });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const users = (data ?? []).map(publicUser);
  const names = new Map(users.map((u) => [u.id, u.name]));
  return NextResponse.json({
    users: users.map((u) => ({
      ...u,
      accountName: u.owner_id && u.owner_id !== u.id ? names.get(u.owner_id) ?? null : null,
    })),
    assignableRoles: ASSIGNABLE_ROLES,
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireApiRole(req, ["SUPER_ADMIN"]);
  if (auth.error) return auth.error;

  const { id, action, value } = await req.json();
  const { data: target } = await supabaseAdmin
    .from("User")
    .select("id, name, role")
    .eq("id", id)
    .maybeSingle();
  if (!target) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const isSelf = target.id === auth.session.id;
  const targetIsAdmin = normalizeRole(target.role) === "SUPER_ADMIN";
  if ((isSelf || targetIsAdmin) && action !== "reset_password") {
    return NextResponse.json(
      { error: "Platform admin accounts can only be changed in the database." },
      { status: 400 }
    );
  }

  if (action === "set_status") {
    if (!["active", "revoked"].includes(value)) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }
    const { error } = await supabaseAdmin.from("User").update({ status: value }).eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await logAdminAction(auth.session, value === "active" ? "user_reactivated" : "user_revoked", target);
    return NextResponse.json({ success: true });
  }

  if (action === "set_role") {
    if (!ASSIGNABLE_ROLES.includes(value)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }
    const { error } = await supabaseAdmin.from("User").update({ role: value }).eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await logAdminAction(auth.session, "role_changed", target, { from: target.role, to: value });
    return NextResponse.json({ success: true });
  }

  if (action === "reset_password") {
    const password = tempPassword();
    const { error } = await supabaseAdmin
      .from("User")
      .update({ password: await hashPassword(password), mustChangePassword: true })
      .eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await logAdminAction(auth.session, "password_reset", target);
    // Shown once to the admin so they can pass it on; never stored in plain text.
    return NextResponse.json({ success: true, tempPassword: password });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
