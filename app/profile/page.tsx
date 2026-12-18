"use client";
// Profile: the signed-in person's photo, name, phone, avatar colour,
// appearance and password. Works the same for every role.
import { useEffect, useRef, useState } from "react";
import { Camera, Check, Eye, EyeOff, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { Avatar, AVATAR_COLORS } from "@/components/Avatar";
import { Skeleton } from "@/components/ui/Skeleton";
import { useTheme } from "@/contexts/ThemeContext";
import { readCache, writeCache } from "@/lib/cache";
import { roleLabel } from "@/lib/roles";
import { getCurrentUser, logout, setCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

interface Profile {
  id: string;
  name: string;
  email: string;
  username: string | null;
  role: string;
  phone: string | null;
  avatarColor: string | null;
  avatarUrl: string | null;
  createdAt: string | null;
  accountName: string | null;
}

type Status = { kind: "ok" | "error"; text: string } | null;

const CACHE_KEY = "profile";
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MIN_PASSWORD = 8;

const card = "rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-5 shadow-[var(--shadow-s)] sm:p-6";
const label = "mb-1.5 block text-xs font-semibold text-[var(--brand-text-muted)]";
const input =
  "w-full rounded-lg border border-[var(--brand-border)] bg-[var(--brand-bg)] px-3.5 py-2.5 text-sm text-[var(--brand-text)] outline-none transition-colors placeholder:text-[var(--brand-text-muted)]/60 focus:border-[var(--brand-accent)] focus:ring-2 focus:ring-[var(--brand-accent)]/20 disabled:opacity-60";
const primaryBtn =
  "inline-flex items-center justify-center rounded-lg bg-[var(--brand-primary)] px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";

/** Square-crops and shrinks a photo to 512 px before upload. */
async function shrinkPhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const size = Math.min(512, side);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close();
  const toBlob = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  // Safari can't encode WebP and quietly returns PNG; JPEG is the fallback.
  const webp = await toBlob("image/webp");
  if (webp && webp.type === "image/webp") return webp;
  const jpeg = await toBlob("image/jpeg");
  if (!jpeg) throw new Error("Could not prepare photo");
  return jpeg;
}

function StatusLine({ status }: { status: Status }) {
  if (!status) return null;
  return (
    <p
      role={status.kind === "error" ? "alert" : "status"}
      className={cn(
        "text-sm font-medium",
        status.kind === "error" ? "text-[var(--danger)]" : "text-[var(--green)]"
      )}
    >
      {status.kind === "ok" && <Check size={14} className="mr-1 inline" />}
      {status.text}
    </p>
  );
}

function PasswordField({
  id,
  label: text,
  value,
  onChange,
  placeholder,
  autoComplete,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoComplete: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className={label}>
        {text}
      </label>
      <div className="relative">
        <input
          id={id}
          type={show ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          className={cn(input, "pr-11")}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-[var(--brand-text-muted)] hover:text-[var(--brand-text)]"
          aria-label={show ? "Hide password" : "Show password"}
        >
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </div>
  );
}

async function api(init: RequestInit & { json?: unknown }) {
  const res = await fetch("/api/profile", {
    method: init.method,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    headers: init.json !== undefined ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data.profile as Profile;
}

export default function ProfilePage() {
  const { theme, setTheme } = useTheme();
  const fileRef = useRef<HTMLInputElement>(null);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [loadError, setLoadError] = useState("");

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [color, setColor] = useState(AVATAR_COLORS[0]);
  const [savingInfo, setSavingInfo] = useState(false);
  const [infoStatus, setInfoStatus] = useState<Status>(null);

  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoStatus, setPhotoStatus] = useState<Status>(null);

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [savingPw, setSavingPw] = useState(false);
  const [pwStatus, setPwStatus] = useState<Status>(null);

  function apply(p: Profile) {
    setProfile(p);
    setName(p.name);
    setPhone(p.phone ?? "");
    setColor(p.avatarColor ?? AVATAR_COLORS[0]);
    writeCache(CACHE_KEY, p);
    // Keep the sidebar's name and photo in step.
    const u = getCurrentUser();
    if (u) setCurrentUser({ ...u, name: p.name, avatarColor: p.avatarColor ?? undefined, avatarUrl: p.avatarUrl });
  }

  useEffect(() => {
    document.title = "Profile — Integrio";
    const cached = readCache<Profile>(CACHE_KEY);
    // sessionStorage only exists in the browser, so the cached copy is
    // applied after mount rather than as initial state (no hydration mismatch).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (cached) apply(cached);
    api({ method: "GET" }).then(apply, (e: Error) => {
      if (!cached) setLoadError(e.message);
    });
  }, []);

  async function onPhoto(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) {
      setPhotoStatus({ kind: "error", text: "Please choose a JPEG, PNG or WebP image." });
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setPhotoStatus({ kind: "error", text: "That photo is too large — choose one under 15 MB." });
      return;
    }
    setPhotoBusy(true);
    setPhotoStatus(null);
    try {
      const blob = await shrinkPhoto(file);
      const form = new FormData();
      form.append("avatar", blob, blob.type === "image/webp" ? "avatar.webp" : "avatar.jpg");
      apply(await api({ method: "POST", body: form }));
      setPhotoStatus({ kind: "ok", text: "Photo updated." });
    } catch (e) {
      setPhotoStatus({ kind: "error", text: e instanceof Error ? e.message : "Could not upload your photo." });
    }
    setPhotoBusy(false);
  }

  async function removePhoto() {
    setPhotoBusy(true);
    setPhotoStatus(null);
    try {
      apply(await api({ method: "PATCH", json: { removeAvatar: true } }));
      setPhotoStatus({ kind: "ok", text: "Photo removed." });
    } catch (e) {
      setPhotoStatus({ kind: "error", text: e instanceof Error ? e.message : "Couldn't remove your photo." });
    }
    setPhotoBusy(false);
  }

  async function saveInfo(e: React.FormEvent) {
    e.preventDefault();
    setSavingInfo(true);
    setInfoStatus(null);
    try {
      apply(await api({ method: "PATCH", json: { name, phone, avatarColor: color } }));
      setInfoStatus({ kind: "ok", text: "Saved." });
    } catch (err) {
      setInfoStatus({ kind: "error", text: err instanceof Error ? err.message : "Couldn't save." });
    }
    setSavingInfo(false);
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwStatus(null);
    if (!current) return setPwStatus({ kind: "error", text: "Enter your current password." });
    if (next.length < MIN_PASSWORD)
      return setPwStatus({ kind: "error", text: `New password must be at least ${MIN_PASSWORD} characters.` });
    if (next !== confirm) return setPwStatus({ kind: "error", text: "New passwords don't match." });
    if (next === current) return setPwStatus({ kind: "error", text: "Choose a password you haven't used here." });
    setSavingPw(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't change your password.");
      setCurrent("");
      setNext("");
      setConfirm("");
      setPwStatus({ kind: "ok", text: "Password changed." });
    } catch (err) {
      setPwStatus({ kind: "error", text: err instanceof Error ? err.message : "Couldn't change your password." });
    }
    setSavingPw(false);
  }

  if (!profile) {
    return (
      <div className="mx-auto max-w-2xl">
        {loadError ? (
          <p role="alert" className="rounded-xl bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] p-4 text-sm text-[var(--danger)]">
            {loadError}
          </p>
        ) : (
          <div role="status" aria-label="Loading profile" className="flex flex-col gap-5">
            <div className={cn(card, "flex items-center gap-5")}>
              <Skeleton className="size-20 rounded-full" />
              <div className="flex-1">
                <Skeleton className="mb-2 h-5 w-40" />
                <Skeleton className="mb-3 h-3 w-56" />
                <Skeleton className="h-5 w-20 rounded-full" />
              </div>
            </div>
            <div className={card}>
              <Skeleton className="mb-5 h-4 w-28" />
              <Skeleton className="mb-4 h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          </div>
        )}
      </div>
    );
  }

  const dirty = name !== profile.name || phone !== (profile.phone ?? "") || color !== (profile.avatarColor ?? AVATAR_COLORS[0]);
  const joined = profile.createdAt
    ? new Date(profile.createdAt).toLocaleDateString("en-PH", { month: "long", year: "numeric" })
    : null;

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-[28px]">Profile</h1>
        <p className="mt-1 text-sm text-[var(--brand-text-muted)]">Your photo, details, appearance and password.</p>
      </div>

      {/* Identity */}
      <section className={cn(card, "flex flex-col items-center gap-5 text-center sm:flex-row sm:text-left")}>
        <div className="relative">
          <Avatar name={name || profile.name} url={profile.avatarUrl} color={color} size={88} className="ring-4 ring-[var(--bg-2)]" />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={photoBusy}
            className="absolute -bottom-1 -right-1 grid size-9 place-items-center rounded-full border-2 border-[var(--brand-surface)] bg-[var(--brand-primary)] text-white shadow-md transition-transform hover:scale-105 disabled:opacity-60"
            aria-label={profile.avatarUrl ? "Change photo" : "Add photo"}
          >
            <Camera size={16} />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={PHOTO_TYPES.join(",")}
            className="hidden"
            onChange={(e) => void onPhoto(e.target.files?.[0])}
          />
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-bold">{profile.name}</p>
          <p className="truncate text-sm text-[var(--brand-text-muted)]">{profile.email}</p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <span className="rounded-full bg-[color-mix(in_srgb,var(--brand-accent)_15%,transparent)] px-2.5 py-0.5 text-xs font-bold text-[var(--brand-accent)]">
              {roleLabel(profile.role)}
            </span>
            {profile.accountName && (
              <span className="text-xs text-[var(--brand-text-muted)]">Team of {profile.accountName}</span>
            )}
            {joined && <span className="text-xs text-[var(--brand-text-muted)]">Joined {joined}</span>}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-4 text-sm font-semibold sm:justify-start">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={photoBusy}
              className="text-[var(--brand-accent)] hover:underline disabled:opacity-50"
            >
              {photoBusy ? "Working…" : profile.avatarUrl ? "Change photo" : "Add photo"}
            </button>
            {profile.avatarUrl && (
              <button
                type="button"
                onClick={() => void removePhoto()}
                disabled={photoBusy}
                className="text-[var(--brand-text-muted)] hover:text-[var(--danger)] disabled:opacity-50"
              >
                Remove photo
              </button>
            )}
          </div>
          <div className="mt-2">
            <StatusLine status={photoStatus} />
          </div>
        </div>
      </section>

      {/* Your info */}
      <form onSubmit={saveInfo} className={cn(card, "flex flex-col gap-4")}>
        <h2 className="text-base font-bold">Your info</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="name" className={label}>Full name</label>
            <input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className={input} required maxLength={80} />
          </div>
          <div>
            <label htmlFor="phone" className={label}>Phone number</label>
            <input
              id="phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="09xx xxx xxxx"
              autoComplete="tel"
              className={input}
            />
          </div>
          <div>
            <label htmlFor="email" className={label}>Email</label>
            <input id="email" value={profile.email} disabled className={input} />
          </div>
          {profile.username && (
            <div>
              <label htmlFor="username" className={label}>Username</label>
              <input id="username" value={profile.username} disabled className={input} />
            </div>
          )}
        </div>

        <div>
          <p className={label}>Avatar colour</p>
          <p className="mb-2 text-xs text-[var(--brand-text-muted)]">
            {profile.avatarUrl ? "Used if you remove your photo." : "Shows behind your initials until you add a photo."}
          </p>
          <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Avatar colour">
            {AVATAR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={`Colour ${c}`}
                onClick={() => setColor(c)}
                className={cn(
                  "grid size-9 place-items-center rounded-full ring-offset-2 ring-offset-[var(--brand-surface)] transition",
                  color === c ? "ring-2 ring-[var(--brand-text)]" : "hover:scale-110"
                )}
                style={{ background: c }}
              >
                {color === c && <Check size={16} className="text-white mix-blend-difference" />}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1">
          <button type="submit" disabled={savingInfo || !dirty || !name.trim()} className={primaryBtn}>
            {savingInfo ? "Saving…" : "Save changes"}
          </button>
          <StatusLine status={infoStatus} />
        </div>
      </form>

      {/* Appearance */}
      <section className={cn(card, "flex flex-col gap-4")}>
        <div>
          <h2 className="text-base font-bold">Appearance</h2>
          <p className="mt-0.5 text-xs text-[var(--brand-text-muted)]">Saved to your account, so it follows you to other devices.</p>
        </div>
        <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Theme">
          {([
            { value: "light", label: "Light", icon: Sun },
            { value: "dark", label: "Dark", icon: Moon },
            { value: "system", label: "System", icon: Monitor },
          ] as const).map((o) => {
            const active = theme === o.value;
            const Icon = o.icon;
            return (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setTheme(o.value)}
                className={cn(
                  "flex flex-col items-center gap-2 rounded-xl border-2 px-3 py-4 text-sm font-semibold transition-colors",
                  active
                    ? "border-[var(--brand-accent)] bg-[color-mix(in_srgb,var(--brand-accent)_10%,transparent)] text-[var(--brand-accent)]"
                    : "border-[var(--brand-border)] text-[var(--brand-text-muted)] hover:border-[var(--brand-accent)]/50 hover:text-[var(--brand-text)]"
                )}
              >
                <Icon size={20} />
                {o.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Password */}
      <form onSubmit={changePassword} className={cn(card, "flex flex-col gap-4")}>
        <h2 className="text-base font-bold">Change password</h2>
        <PasswordField id="current" label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" placeholder="••••••••" />
        <div className="grid gap-4 sm:grid-cols-2">
          <PasswordField id="new" label="New password" value={next} onChange={setNext} autoComplete="new-password" placeholder={`At least ${MIN_PASSWORD} characters`} />
          <PasswordField id="confirm" label="Confirm new password" value={confirm} onChange={setConfirm} autoComplete="new-password" placeholder="Repeat new password" />
        </div>
        <div className="flex flex-wrap items-center gap-4 pt-1">
          <button type="submit" disabled={savingPw || !current || !next || !confirm} className={primaryBtn}>
            {savingPw ? "Saving…" : "Change password"}
          </button>
          <StatusLine status={pwStatus} />
        </div>
      </form>

      <button
        type="button"
        onClick={logout}
        className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] px-4 py-3 text-sm font-semibold text-[var(--brand-text-muted)] transition-colors hover:border-[var(--danger)]/40 hover:text-[var(--danger)]"
      >
        <LogOut size={16} />
        Sign out
      </button>
    </div>
  );
}
