"use client";
// Time clock (Staffing add-on): clock in and out, take breaks, and see this
// week's punches. Owners and timesheet approvers also see who's on the clock.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Coffee, LogIn, LogOut, MapPin, Tablet, Timer, Wifi } from "lucide-react";
import { useToast } from "@/components/feedback";
import { AddonPage, Btn, Card, EmptyState, ErrorBanner, LoadError, Pill, Stat, apiJson } from "@/components/addon-ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { cn } from "@/lib/utils";
import { shortClock } from "@/lib/staffing/parseShift";

type Punch = "in" | "out" | "break_start" | "break_end";
interface Entry {
  id: string;
  clockIn: string;
  clockOut: string | null;
  date: string;
  in: string;
  out: string | null;
  breakMinutes: number;
  hours: number;
  source: string;
  late: boolean;
  autoClosed: boolean;
  status: string;
}
interface Clock {
  now: string;
  open: (Entry & { onBreakSince: string | null }) | null;
  shift: { id: string; startsAt: string; endsAt: string; start: string; end: string; date: string; position: string | null; propertyId: string | null } | null;
  entries: Entry[];
  weekHours: number;
}
interface Data {
  employee: { id: string; name: string } | null;
  canSeeTeam: boolean;
  needsLocation: boolean;
  networkOnly: boolean;
  properties: { id: string; name: string }[];
  clock: Clock | null;
  team?: { employeeId: string; name: string; color: string | null; since: string; onBreak: boolean; late: boolean; source: string; hours: number }[];
}

const manilaTime = (iso: string) => new Date(iso).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });
const manilaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
const fmtDay = (date: string) =>
  new Date(`${date}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric" });
function duration(fromIso: string, to: number) {
  const mins = Math.max(0, Math.floor((to - Date.parse(fromIso)) / 60_000));
  const h = Math.floor(mins / 60);
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
}
const hoursLabel = (h: number) => `${Math.round(h * 100) / 100}h`;

function where(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't share its location, and the owner only allows clock-ins at work."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => reject(new Error("Allow location access to clock in. The owner only allows clock-ins at work.")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  });
}

export default function TimeClockPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [punchError, setPunchError] = useState("");
  const [busy, setBusy] = useState<Punch | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const toast = useToast();

  const load = useCallback(() => {
    apiJson<Data>("/api/staff/clock").then(
      (d) => {
        setData(d);
        setError("");
      },
      (e) => setError(e.message)
    );
  }, []);
  useEffect(load, [load]);
  // The running timer, and the team list, stay fresh.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    const r = setInterval(load, 120_000);
    return () => {
      clearInterval(t);
      clearInterval(r);
    };
  }, [load]);

  async function punch(p: Punch) {
    setBusy(p);
    setPunchError("");
    try {
      const loc = data?.needsLocation && (p === "in" || p === "out") ? await where() : null;
      const r = await apiJson<Clock & { late?: number }>("/api/staff/clock", { method: "POST", json: { punch: p, ...(loc ?? {}) } });
      const at = manilaTime(r.now);
      toast(
        p === "in"
          ? `Clocked in at ${at}.${r.late ? ` ${r.late} minutes late.` : ""}`
          : p === "out"
            ? `Clocked out at ${at}.`
            : p === "break_start"
              ? `Break started at ${at}.`
              : `Back from break at ${at}.`
      );
      setNow(Date.now());
      setData((d) => (d ? { ...d, clock: r } : d));
      if (data?.canSeeTeam) load();
    } catch (e) {
      setPunchError(e instanceof Error ? e.message : "Couldn't record that. Try again.");
    }
    setBusy(null);
  }

  const clock = data?.clock ?? null;
  const open = clock?.open ?? null;
  const shift = clock?.shift ?? null;
  const unit = (id: string | null) => data?.properties.find((p) => p.id === id)?.name;

  return (
    <AddonPage
      feature="staffing"
      title="Time clock"
      subtitle="Clock in when you start, take your breaks, clock out when you leave. Manila time."
      actions={
        data?.canSeeTeam ? (
          <Link href="/kiosk" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand-accent)] hover:underline">
            <Tablet size={16} aria-hidden /> Kiosk
          </Link>
        ) : undefined
      }
    >
      <ErrorBanner message={data ? error : ""} onClose={() => setError("")} />
      {!data ? (
        error ? <LoadError what="the time clock" onRetry={load} /> : <SkeletonList rows={4} label="Loading the time clock" />
      ) : (
        <>
          {data.employee && clock ? (
            <div className="mb-6 grid gap-4 lg:grid-cols-[1.3fr_1fr]">
              <Card className="p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">{data.employee.name}</p>
                <div className="mt-2 flex items-center gap-3">
                  <span
                    aria-hidden
                    className={cn(
                      "grid size-11 shrink-0 place-items-center rounded-full",
                      open ? (open.onBreakSince ? "bg-[var(--amber)]/15 text-[var(--amber)]" : "bg-[var(--green)]/15 text-[var(--green)]") : "bg-[var(--bg-2)] text-[var(--brand-text-muted)]"
                    )}
                  >
                    {open?.onBreakSince ? <Coffee size={20} /> : <Timer size={20} />}
                  </span>
                  <div aria-live="polite">
                    <h2 className="text-xl font-bold">
                      {!open ? "Not clocked in" : open.onBreakSince ? "On a break" : "On the clock"}
                    </h2>
                    <p className="text-sm text-[var(--brand-text-muted)]">
                      {!open
                        ? shift
                          ? `Your shift: ${shift.date === manilaToday() ? "today" : fmtDay(shift.date)}, ${shortClock(shift.start)}–${shortClock(shift.end)}`
                          : "No shift coming up."
                        : open.onBreakSince
                          ? `Since ${manilaTime(open.onBreakSince)} (${duration(open.onBreakSince, now)})`
                          : `Since ${manilaTime(open.clockIn)} · ${duration(open.clockIn, now)}${open.breakMinutes ? `, ${open.breakMinutes}m break` : ""}`}
                    </p>
                  </div>
                </div>
                {open && shift && (
                  <p className="mt-3 text-sm">
                    Shift {shortClock(shift.start)}–{shortClock(shift.end)}
                    {[shift.position, unit(shift.propertyId)].filter(Boolean).length ? ` · ${[shift.position, unit(shift.propertyId)].filter(Boolean).join(" · ")}` : ""}
                    {open.late && (
                      <>
                        {" "}
                        <Pill tone="amber">Late</Pill>
                      </>
                    )}
                  </p>
                )}
                {punchError && (
                  <p className="mt-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-sm text-[var(--danger)]" role="alert">
                    {punchError}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {!open ? (
                    <Btn variant="accent" className="h-12 px-6 text-base" disabled={busy !== null} onClick={() => punch("in")}>
                      <LogIn size={18} aria-hidden /> {busy === "in" ? (data.needsLocation ? "Checking location…" : "Clocking in…") : "Clock in"}
                    </Btn>
                  ) : (
                    <>
                      {open.onBreakSince ? (
                        <Btn variant="accent" className="h-12 px-6 text-base" disabled={busy !== null} onClick={() => punch("break_end")}>
                          <Coffee size={18} aria-hidden /> {busy === "break_end" ? "Ending break…" : "End break"}
                        </Btn>
                      ) : (
                        <Btn className="h-12 px-5 text-base" disabled={busy !== null} onClick={() => punch("break_start")}>
                          <Coffee size={18} aria-hidden /> {busy === "break_start" ? "Starting…" : "Start break"}
                        </Btn>
                      )}
                      <Btn variant="primary" className="h-12 px-6 text-base" disabled={busy !== null} onClick={() => punch("out")}>
                        <LogOut size={18} aria-hidden /> {busy === "out" ? "Clocking out…" : "Clock out"}
                      </Btn>
                    </>
                  )}
                </div>
                {(data.needsLocation || data.networkOnly) && (
                  <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--brand-text-muted)]">
                    {data.needsLocation && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={12} aria-hidden /> Clock-ins check your location.
                      </span>
                    )}
                    {data.networkOnly && (
                      <span className="inline-flex items-center gap-1">
                        <Wifi size={12} aria-hidden /> Only on the workplace network.
                      </span>
                    )}
                  </p>
                )}
              </Card>
              <div className="grid grid-cols-2 content-start gap-3">
                <Stat label="This week" value={hoursLabel(clock.weekHours)} note="worked, breaks left out" />
                <Stat label="Punches" value={clock.entries.length} note={clock.entries.some((e) => e.late) ? `${clock.entries.filter((e) => e.late).length} late` : "this week"} />
              </div>
            </div>
          ) : (
            !data.canSeeTeam && (
              <Card>
                <EmptyState icon={<Timer size={20} />} title="You're not on the staff list">
                  <p>Ask the owner to add you to the team to use the time clock.</p>
                </EmptyState>
              </Card>
            )
          )}

          {data.employee && clock && (
            <section className="mb-6" aria-labelledby="week-h">
              <h2 id="week-h" className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                This week
              </h2>
              {clock.entries.length === 0 ? (
                <Card className="p-4 text-sm text-[var(--brand-text-muted)]">No punches yet this week.</Card>
              ) : (
                <Card className="divide-y divide-[var(--brand-border)] p-0">
                  {clock.entries.map((e) => (
                    <div key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
                      <span className="w-28 font-bold">{fmtDay(e.date)}</span>
                      <span className="min-w-0 flex-1">
                        {shortClock(e.in)} – {e.out ? shortClock(e.out) : "now"}
                        {e.breakMinutes > 0 && <span className="text-[var(--brand-text-muted)]"> · {e.breakMinutes}m break</span>}
                      </span>
                      <span className="flex flex-wrap gap-1">
                        {e.late && <Pill tone="amber">Late</Pill>}
                        {e.autoClosed && <Pill tone="danger">Auto clock-out</Pill>}
                        {e.status === "OPEN" && <Pill tone="green">On the clock</Pill>}
                        {e.source === "KIOSK" && <Pill tone="gray">Kiosk</Pill>}
                      </span>
                      <span className="w-14 text-right font-bold tabular-nums">{hoursLabel(e.status === "OPEN" && open ? open.hours : e.hours)}</span>
                    </div>
                  ))}
                </Card>
              )}
            </section>
          )}

          {data.canSeeTeam && (
            <section aria-labelledby="team-h">
              <h2 id="team-h" className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                On the clock now ({data.team?.length ?? 0})
              </h2>
              {!data.team?.length ? (
                <Card>
                  <EmptyState icon={<Timer size={20} />} title="Nobody is clocked in">
                    <p>
                      People clock in here or on a{" "}
                      <Link href="/kiosk" className="font-semibold text-[var(--brand-accent)] hover:underline">
                        kiosk tablet
                      </Link>
                      .
                    </p>
                  </EmptyState>
                </Card>
              ) : (
                <Card className="divide-y divide-[var(--brand-border)] p-0">
                  {data.team.map((t) => (
                    <div key={t.employeeId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
                      <span className="flex min-w-40 flex-1 items-center gap-2 font-bold">
                        <span aria-hidden className="size-2.5 rounded-full" style={{ background: t.color || "var(--brand-accent)" }} />
                        {t.name}
                      </span>
                      <span className="text-[var(--brand-text-muted)]">Since {manilaTime(t.since)}</span>
                      <span className="flex gap-1">
                        {t.onBreak && <Pill tone="amber">On break</Pill>}
                        {t.late && <Pill tone="amber">Late</Pill>}
                        {t.source === "KIOSK" && <Pill tone="gray">Kiosk</Pill>}
                      </span>
                      <span className="w-14 text-right font-bold tabular-nums">{hoursLabel(t.hours)}</span>
                    </div>
                  ))}
                </Card>
              )}
            </section>
          )}
        </>
      )}
    </AddonPage>
  );
}
