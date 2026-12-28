"use client";
// The shared kiosk tablet (Staffing add-on): staff tap their name, enter
// their PIN and clock in or out. The owner sets a tablet up once, signed in;
// after that it works signed out, by its kiosk cookie.
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Coffee, Delete, LogIn, LogOut, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { shortClock } from "@/lib/staffing/parseShift";

interface Person {
  id: string;
  name: string;
  color: string | null;
  hasPin: boolean;
  status: "in" | "break" | "out";
}
type Info =
  | { registered: false; canRegister: boolean; ownerName: string | null }
  | { registered: true; device: { name: string }; business: string | null; photo: boolean; people: Person[] };
interface Checked {
  name: string;
  open: { clockIn: string; onBreakSince: string | null; late: boolean } | null;
  shift: { start: string; end: string; date: string } | null;
}
type Punch = "in" | "out" | "break_start" | "break_end";
type Step =
  | { kind: "list" }
  | { kind: "pin"; person: Person }
  | { kind: "actions"; person: Person; pin: string; checked: Checked }
  | { kind: "camera"; person: Person; pin: string; punch: Punch }
  | { kind: "done"; message: string; detail?: string };

const IDLE_MS = 30_000;
const manilaTime = (d: Date | string) => new Date(d).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const r = await fetch("/api/kiosk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Something went wrong. Try again."), { status: r.status, body: j });
  return j as T;
}

export default function KioskPage() {
  const [info, setInfo] = useState<Info | null>(null);
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState<Step>({ kind: "list" });
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(() => {
    fetch("/api/kiosk", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || "The kiosk couldn't load.");
        setInfo(j as Info);
        setLoadError("");
      })
      .catch((e) => setLoadError(e.message));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10_000);
    const r = setInterval(load, 60_000);
    return () => {
      clearInterval(t);
      clearInterval(r);
    };
  }, [load]);

  // Back to the name list after a while with nobody touching it.
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (step.kind === "list") return;
    const reset = () => {
      if (idle.current) clearTimeout(idle.current);
      idle.current = setTimeout(() => setStep({ kind: "list" }), step.kind === "done" ? 4_000 : IDLE_MS);
    };
    reset();
    const events = ["pointerdown", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, reset));
    return () => {
      if (idle.current) clearTimeout(idle.current);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [step]);
  useEffect(() => {
    if (step.kind === "list") load();
  }, [step.kind, load]);

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg)] text-[var(--brand-text)]">
      <header className="flex items-center justify-between gap-4 bg-[var(--brand-primary)] px-6 py-4 text-white">
        <div>
          <p className="text-lg font-bold">{info?.registered ? info.business ?? "Time clock" : "Integrio kiosk"}</p>
          {info?.registered && <p className="text-xs text-white/70">{info.device.name}</p>}
        </div>
        <div className="text-right" aria-live="off">
          <p className="text-2xl font-bold tabular-nums">{manilaTime(now)}</p>
          <p className="text-xs text-white/70">{now.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", weekday: "long", month: "long", day: "numeric" })}</p>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col p-4 sm:p-6">
        {!info ? (
          loadError ? (
            <Panel title="The kiosk couldn't load">
              <p className="mb-4 text-[var(--brand-text-muted)]">{loadError}</p>
              <BigButton onClick={load}>Try again</BigButton>
            </Panel>
          ) : (
            <p className="m-auto text-[var(--brand-text-muted)]" role="status">
              Loading…
            </p>
          )
        ) : !info.registered ? (
          <Setup info={info} onDone={load} />
        ) : step.kind === "list" ? (
          <PeopleList people={info.people} onPick={(person) => setStep({ kind: "pin", person })} />
        ) : step.kind === "pin" ? (
          <PinStep
            person={step.person}
            onCancel={() => setStep({ kind: "list" })}
            onOk={(pin, checked) => setStep({ kind: "actions", person: step.person, pin, checked })}
          />
        ) : step.kind === "actions" ? (
          <Actions
            step={step}
            photo={info.photo}
            onCancel={() => setStep({ kind: "list" })}
            onCamera={(punch) => setStep({ kind: "camera", person: step.person, pin: step.pin, punch })}
            onDone={(message, detail) => setStep({ kind: "done", message, detail })}
          />
        ) : step.kind === "camera" ? (
          <CameraStep step={step} onCancel={() => setStep({ kind: "list" })} onDone={(message, detail) => setStep({ kind: "done", message, detail })} />
        ) : (
          <Panel title={step.message}>
            <CheckCircle2 size={56} className="mx-auto mb-3 text-[var(--green)]" aria-hidden />
            {step.detail && <p className="mb-4 text-center text-[var(--brand-text-muted)]">{step.detail}</p>}
            <BigButton onClick={() => setStep({ kind: "list" })}>Done</BigButton>
          </Panel>
        )}
      </main>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="m-auto w-full max-w-md rounded-3xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-6 shadow-[var(--shadow)]" aria-labelledby="panel-h">
      <h1 id="panel-h" className="mb-4 text-center text-2xl font-bold">
        {title}
      </h1>
      {children}
    </section>
  );
}

function BigButton({ children, onClick, variant = "ghost", disabled, type = "button" }: { children: React.ReactNode; onClick?: () => void; variant?: "accent" | "primary" | "ghost"; disabled?: boolean; type?: "button" | "submit" }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex h-14 w-full items-center justify-center gap-2 rounded-2xl px-5 text-lg font-bold transition-colors disabled:opacity-50",
        variant === "accent" && "bg-[var(--brand-accent)] text-white hover:brightness-95",
        variant === "primary" && "bg-[var(--brand-primary)] text-white hover:brightness-110",
        variant === "ghost" && "border border-[var(--brand-border)] bg-[var(--brand-surface)] hover:border-[var(--brand-accent)]"
      )}
    >
      {children}
    </button>
  );
}

function Setup({ info, onDone }: { info: Extract<Info, { registered: false }>; onDone: () => void }) {
  const [name, setName] = useState("Front desk tablet");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!info.canRegister) {
    return (
      <Panel title="Set up this kiosk">
        <p className="mb-4 text-center text-[var(--brand-text-muted)]">
          This tablet isn&apos;t a kiosk yet. The owner signs in on it once, opens this page again and names it. After that it works without anyone signed in.
        </p>
        <a href="/login" className="flex h-14 w-full items-center justify-center rounded-2xl bg-[var(--brand-accent)] text-lg font-bold text-white">
          Owner sign-in
        </a>
      </Panel>
    );
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await call({ action: "register", name });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't set up the kiosk.");
      setBusy(false);
    }
  }
  return (
    <Panel title="Use this tablet as a kiosk">
      <form onSubmit={submit} className="grid gap-4">
        <p className="text-center text-sm text-[var(--brand-text-muted)]">
          Signed in as {info.ownerName}. Staff will clock in here with their PIN. You can sign out afterwards; the kiosk keeps working until you stop it in Staff setup.
        </p>
        <label className="grid gap-1.5 text-sm font-semibold">
          Name this tablet
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            required
            className="h-12 rounded-xl border border-[var(--brand-border)] bg-[var(--bg)] px-4 text-base font-normal"
          />
        </label>
        {error && (
          <p className="text-sm text-[var(--danger)]" role="alert">
            {error}
          </p>
        )}
        <BigButton type="submit" variant="accent" disabled={busy || !name.trim()}>
          {busy ? "Setting up…" : "Make this a kiosk"}
        </BigButton>
      </form>
    </Panel>
  );
}

function PeopleList({ people, onPick }: { people: Person[]; onPick: (p: Person) => void }) {
  const [q, setQ] = useState("");
  const shown = people.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  if (!people.length) {
    return (
      <Panel title="No one on the team yet">
        <p className="text-center text-[var(--brand-text-muted)]">The owner adds people in Staff setup.</p>
      </Panel>
    );
  }
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Tap your name</h1>
        {people.length > 9 && (
          <label className="relative">
            <span className="sr-only">Find your name</span>
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Find your name"
              className="h-12 w-64 rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)] pl-10 pr-3 text-base"
            />
          </label>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onPick(p)}
              className="flex h-24 w-full flex-col items-start justify-center gap-1 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] px-4 text-left shadow-[var(--shadow-s)] hover:border-[var(--brand-accent)] focus-visible:border-[var(--brand-accent)]"
              aria-label={`${p.name}, ${p.status === "in" ? "clocked in" : p.status === "break" ? "on a break" : "clocked out"}`}
            >
              <span className="flex items-center gap-2 text-lg font-bold">
                <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: p.color || "var(--brand-accent)" }} />
                <span className="line-clamp-1">{p.name}</span>
              </span>
              <span
                className={cn(
                  "text-sm font-semibold",
                  p.status === "in" ? "text-[var(--green)]" : p.status === "break" ? "text-[var(--amber)]" : "text-[var(--brand-text-muted)]"
                )}
              >
                {p.status === "in" ? "Clocked in" : p.status === "break" ? "On a break" : "Clocked out"}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="mt-6 text-center text-[var(--brand-text-muted)]">No one by that name.</p>}
    </>
  );
}

function PinStep({ person, onCancel, onOk }: { person: Person; onCancel: () => void; onOk: (pin: string, checked: Checked) => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState(person.hasPin ? "" : "You don't have a PIN yet. Ask the owner to set one in Staff setup.");
  const [busy, setBusy] = useState(false);

  const submit = useCallback(
    async (value: string) => {
      if (value.length < 4 || busy) return;
      setBusy(true);
      setError("");
      try {
        const checked = await call<Checked>({ action: "check", employeeId: person.id, pin: value });
        onOk(value, checked);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Wrong PIN.");
        setPin("");
        setBusy(false);
      }
    },
    [busy, onOk, person.id]
  );

  const press = useCallback(
    (k: string) => {
      if (busy) return;
      if (k === "back") setPin((p) => p.slice(0, -1));
      else if (k === "ok") submit(pin);
      else setPin((p) => (p.length < 6 ? p + k : p));
    },
    [busy, pin, submit]
  );

  // A keyboard works too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("back");
      else if (e.key === "Enter") press("ok");
      else if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, onCancel]);

  return (
    <Panel title={`Hi, ${person.name.split(" ")[0]}`}>
      <p className="mb-3 text-center text-[var(--brand-text-muted)]" id="pin-label">
        Enter your PIN
      </p>
      <div className="mb-3 flex justify-center gap-3" role="img" aria-label={`${pin.length} digits entered`}>
        {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
          <span key={i} className={cn("size-4 rounded-full border-2 border-[var(--brand-primary)]", i < pin.length && "bg-[var(--brand-primary)]")} />
        ))}
      </div>
      <p className="mb-3 min-h-5 text-center text-sm font-semibold text-[var(--danger)]" role="alert">
        {error}
      </p>
      <div className="grid grid-cols-3 gap-3" role="group" aria-labelledby="pin-label">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "back", "0", "ok"].map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => press(k)}
            disabled={busy || !person.hasPin || (k === "ok" && pin.length < 4)}
            aria-label={k === "back" ? "Delete a digit" : k === "ok" ? "Enter" : k}
            className={cn(
              "grid h-16 place-items-center rounded-2xl text-2xl font-bold disabled:opacity-40",
              k === "ok" ? "bg-[var(--brand-accent)] text-base text-white" : "border border-[var(--brand-border)] bg-[var(--bg)] hover:border-[var(--brand-accent)]"
            )}
          >
            {k === "back" ? <Delete size={24} aria-hidden /> : k === "ok" ? (busy ? "…" : "Enter") : k}
          </button>
        ))}
      </div>
      <div className="mt-4">
        <BigButton onClick={onCancel}>Not me</BigButton>
      </div>
    </Panel>
  );
}

const PUNCH_DONE: Record<Punch, string> = { in: "Clocked in", out: "Clocked out", break_start: "Enjoy your break", break_end: "Welcome back" };

async function sendPunch(person: Person, pin: string, punch: Punch, photo?: string) {
  const r = await call<{ now: string; late?: number }>({ action: "punch", employeeId: person.id, pin, punch, photo });
  const first = person.name.split(" ")[0];
  const at = manilaTime(r.now);
  return {
    message: `${PUNCH_DONE[punch]}, ${first}`,
    detail: punch === "in" ? `At ${at}.${r.late ? ` ${r.late} minutes late.` : ""}` : punch === "out" ? `At ${at}. See you next time.` : `At ${at}.`,
  };
}

function Actions({
  step,
  photo,
  onCancel,
  onCamera,
  onDone,
}: {
  step: Extract<Step, { kind: "actions" }>;
  photo: boolean;
  onCancel: () => void;
  onCamera: (p: Punch) => void;
  onDone: (message: string, detail?: string) => void;
}) {
  const { person, pin, checked } = step;
  const [busy, setBusy] = useState<Punch | null>(null);
  const [error, setError] = useState("");
  const open = checked.open;

  async function go(p: Punch) {
    if (photo && (p === "in" || p === "out")) return onCamera(p);
    setBusy(p);
    setError("");
    try {
      const r = await sendPunch(person, pin, p);
      onDone(r.message, r.detail);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't record that.");
      setBusy(null);
    }
  }

  return (
    <Panel title={checked.name}>
      <p className="mb-4 text-center text-[var(--brand-text-muted)]">
        {!open
          ? checked.shift
            ? `Your shift: ${shortClock(checked.shift.start)}–${shortClock(checked.shift.end)}`
            : "You're clocked out."
          : open.onBreakSince
            ? `On a break since ${manilaTime(open.onBreakSince)}`
            : `Clocked in since ${manilaTime(open.clockIn)}`}
      </p>
      {error && (
        <p className="mb-3 text-center text-sm font-semibold text-[var(--danger)]" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-3">
        {!open ? (
          <BigButton variant="accent" onClick={() => go("in")} disabled={busy !== null}>
            <LogIn size={22} aria-hidden /> {busy === "in" ? "Clocking in…" : "Clock in"}
          </BigButton>
        ) : (
          <>
            {open.onBreakSince ? (
              <BigButton variant="accent" onClick={() => go("break_end")} disabled={busy !== null}>
                <Coffee size={22} aria-hidden /> {busy === "break_end" ? "Ending break…" : "End break"}
              </BigButton>
            ) : (
              <BigButton onClick={() => go("break_start")} disabled={busy !== null}>
                <Coffee size={22} aria-hidden /> {busy === "break_start" ? "Starting…" : "Start break"}
              </BigButton>
            )}
            <BigButton variant="primary" onClick={() => go("out")} disabled={busy !== null}>
              <LogOut size={22} aria-hidden /> {busy === "out" ? "Clocking out…" : "Clock out"}
            </BigButton>
          </>
        )}
        <BigButton onClick={onCancel}>Cancel</BigButton>
      </div>
    </Panel>
  );
}

function CameraStep({ step, onCancel, onDone }: { step: Extract<Step, { kind: "camera" }>; onCancel: () => void; onDone: (message: string, detail?: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      // Shown once, not set from inside an effect loop.
      queueMicrotask(() => setError("This tablet has no camera the kiosk can use. Ask the owner to turn off kiosk photos."));
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user", width: { ideal: 640 } }, audio: false })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          video.current.play().catch(() => {});
        }
        setReady(true);
      })
      .catch(() => setError("Allow camera access on this tablet. The kiosk takes a photo at each clock-in and clock-out."));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function snap() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const w = 320;
    const h = Math.round((v.videoHeight / v.videoWidth) * w);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")?.drawImage(v, 0, 0, w, h);
    const photo = canvas.toDataURL("image/jpeg", 0.7);
    setBusy(true);
    setError("");
    try {
      const r = await sendPunch(step.person, step.pin, step.punch, photo);
      onDone(r.message, r.detail);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't record that.");
      setBusy(false);
    }
  }

  return (
    <Panel title="Look at the camera">
      <div className="mb-3 aspect-[4/3] overflow-hidden rounded-2xl bg-[var(--bg-2)]">
        <video ref={video} playsInline muted className="size-full -scale-x-100 object-cover" aria-label="Camera preview" />
      </div>
      {error && (
        <p className="mb-3 text-center text-sm font-semibold text-[var(--danger)]" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-3">
        <BigButton variant="accent" onClick={snap} disabled={!ready || busy}>
          <Camera size={22} aria-hidden /> {busy ? "Saving…" : step.punch === "in" ? "Take photo and clock in" : "Take photo and clock out"}
        </BigButton>
        <BigButton onClick={onCancel}>Cancel</BigButton>
      </div>
    </Panel>
  );
}
