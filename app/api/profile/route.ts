// The signed-in user's own profile: read it, update name / phone / avatar
// colour / theme, upload or remove a photo. Every write is scoped to the
// session's user id; nothing here can touch another account.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { createToken } from "@/lib/auth";
import { getSession, notSignedIn } from "@/lib/server-session";

const BUCKET = "avatars";
const MAX_AVATAR_BYTES = 1024 * 1024;
const THEMES = ["light", "dark", "system"];
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const MIGRATION_HINT =
  "Profile fields aren't set up in the database yet. Run db/migrations/20261219_user_profile.sql in Supabase.";

type Row = Record<string, unknown>;

function isMissingColumn(err: { code?: string; message?: string } | null) {
  return !!err && (err.code === "42703" || err.code === "PGRST204" || /column/i.test(err.message ?? ""));
}

async function loadProfile(userId: string) {
  const { data: u } = await supabaseAdmin.from("User").select("*").eq("id", userId).single();
  if (!u) return null;
  const row = u as Row;
  let accountName: string | null = null;
  if (row.owner_id && row.owner_id !== row.id) {
    const { data: owner } = await supabaseAdmin.from("User").select("name").eq("id", row.owner_id).single();
    accountName = (owner?.name as string) ?? null;
  }
  return {
    id: row.id as string,
    name: (row.name as string) ?? "",
    email: (row.email as string) ?? "",
    username: (row.username as string) ?? null,
    role: row.role as string,
    phone: (row.phone as string) ?? null,
    avatarColor: (row.avatarColor as string) ?? null,
    avatarUrl: (row.avatar_url as string) ?? null,
    themePreference: (row.theme_preference as string) ?? null,
    createdAt: (row.createdAt as string) ?? null,
    accountName,
  };
}



export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return notSignedIn();
  const profile = await loadProfile(session.id);
  if (!profile) return NextResponse.json({ error: "Account not found." }, { status: 404 });
  return NextResponse.json({ profile });
}

/** Detects the real image type from the file's bytes, not its name. */
function sniffImage(b: Uint8Array): { type: string; ext: string } | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { type: "image/png", ext: "png" };
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { type: "image/webp", ext: "webp" };
  return null;
}

async function removeOldAvatars(userId: string, keep?: string) {
  const { data: files } = await supabaseAdmin.storage.from(BUCKET).list(userId);
  const stale = (files ?? [])
    .filter((f) => f.name.startsWith("avatar"))
    .map((f) => `${userId}/${f.name}`)
    .filter((p) => p !== keep);
  if (stale.length) await supabaseAdmin.storage.from(BUCKET).remove(stale);
}

// POST multipart/form-data { avatar: File } — upload a new profile photo.
export async function POST(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return notSignedIn();

  const form = await req.formData().catch(() => null);
  const file = form?.get("avatar");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No image was provided." }, { status: 400 });
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return NextResponse.json({ error: "Photo is too large — the limit is 1 MB." }, { status: 413 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffImage(bytes);
  if (!kind) {
    return NextResponse.json({ error: "Please upload a JPEG, PNG or WebP image." }, { status: 415 });
  }

  // A new file name per upload, so browsers never show a stale cached photo.
  const path = `${session.id}/avatar-${Date.now()}.${kind.ext}`;
  const { error: upErr } = await supabaseAdmin.storage
    .from(BUCKET)
    .upload(path, bytes, { contentType: kind.type, cacheControl: "31536000", upsert: false });
  if (upErr) {
    console.error("Avatar upload failed:", upErr);
    return NextResponse.json(
      { error: "Could not upload your photo. Make sure the avatars storage bucket exists (see the profile migration)." },
      { status: 500 }
    );
  }

  const publicUrl = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  const { error: dbErr } = await supabaseAdmin.from("User").update({ avatar_url: publicUrl }).eq("id", session.id);
  if (dbErr) {
    await supabaseAdmin.storage.from(BUCKET).remove([path]);
    return NextResponse.json({ error: isMissingColumn(dbErr) ? MIGRATION_HINT : "Could not save your photo." }, { status: 400 });
  }
  await removeOldAvatars(session.id, path).catch(() => {});

  return NextResponse.json({ profile: await loadProfile(session.id) });
}

// PATCH JSON { name?, phone?, avatarColor?, themePreference?, removeAvatar? }
export async function PATCH(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return notSignedIn();

  const body = (await req.json().catch(() => null)) as Row | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const update: Row = {};
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) return NextResponse.json({ error: "Name can't be empty." }, { status: 400 });
    if (name.length > 80) return NextResponse.json({ error: "Name is too long." }, { status: 400 });
    update.name = name;
  }
  if (body.phone !== undefined) {
    const phone = String(body.phone ?? "").trim();
    if (phone && !/^[0-9+()\-\s]{7,20}$/.test(phone)) {
      return NextResponse.json({ error: "Enter a valid phone number." }, { status: 400 });
    }
    update.phone = phone || null;
  }
  if (body.avatarColor !== undefined) {
    if (!COLOR_RE.test(String(body.avatarColor))) {
      return NextResponse.json({ error: "Invalid avatar colour." }, { status: 400 });
    }
    update.avatarColor = body.avatarColor;
  }
  if (body.themePreference !== undefined) {
    if (!THEMES.includes(String(body.themePreference))) {
      return NextResponse.json({ error: "Invalid theme." }, { status: 400 });
    }
    update.theme_preference = body.themePreference;
  }
  if (body.removeAvatar === true) {
    update.avatar_url = null;
  }
  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  const { error } = await supabaseAdmin.from("User").update(update).eq("id", session.id);
  if (error) {
    return NextResponse.json({ error: isMissingColumn(error) ? MIGRATION_HINT : "Couldn't save your changes." }, { status: 400 });
  }
  if (body.removeAvatar === true) await removeOldAvatars(session.id).catch(() => {});

  const profile = await loadProfile(session.id);
  const res = NextResponse.json({ profile });

  // Keep the session token's name in step with the profile.
  if (update.name || update.avatarColor) {
    const fresh = await createToken({
      ...session,
      name: (update.name as string) ?? session.name,
      avatarColor: (update.avatarColor as string) ?? session.avatarColor,
    });
    res.cookies.set("auth-token", fresh, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
  }
  return res;
}
