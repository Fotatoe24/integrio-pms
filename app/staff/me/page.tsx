"use client";
// My schedule (Staffing add-on): the signed-in person's published shifts,
// from last week to six weeks ahead, with Accept when the owner asks for it.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { useToast } from "@/components/feedback";
import { AddonPage, Btn, Card, EmptyState, ErrorBanner, LoadError, Pill, Stat, apiJson } from "@/components/addon-ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { cn } from "@/lib/utils";
import { shortClock } from "@/lib/staffing/parseShift";
import { addDays, weekStart } from "@/lib/staffing/schedule";

interface Shift {
  id: string;
  date: string;
  start: string;
  end: string;
  breakMinutes: number;
  position: string | null;
  propertyId: string | null;
  notes: string | null;
  status: "PUBLISHED" | "CANCELLED";
  acceptedAt: string | null;
}
interface Mine {
  today: string;
  canManage: boolean;
  requireAcceptance: boolean;
  properties: { id: string; name: string }[];
  employee: { id: string; name: string } | null;
  shifts: Shift[];
  weekHours: number;
}

const fmtDay = (date: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", ...opts });

export default function MySchedulePage() {
  const [data, setData] = useState<Mine | null>(null);
  const [error, setError] = useState("");
  const [accepting, setAccepting] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(() => {
    apiJson<Mine>("/api/staff/my-schedule").then(
      (d) => {
        setData(d);
        setError("");
      },
      (e) => setError(e.message)
    );
  }, []);
  useEffect(load, [load]);

  async function accept(s: Shift) {
    setAccepting(s.id);
    try {
      await apiJson("/api/staff/my-schedule", { method: "POST", json: { action: "accept", id: s.id } });
      toast("Shift accepted.");
      load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't accept the shift.", { tone: "error" });
    }
    setAccepting(null);
  }

  const upcoming = data ? data.shifts.filter((s) => s.date >= data.today) : [];
  const past = data ? data.shifts.filter((s) => s.date < data.today) : [];
  const next = upcoming.find((s) => s.status === "PUBLISHED");
  const toAccept = data?.requireAcceptance ? upcoming.filter((s) => s.status === "PUBLISHED" && !s.acceptedAt).length : 0;

  // Upcoming shifts grouped by week (Monday to Sunday).
  const weeks = new Map<string, Shift[]>();
  for (const s of upcoming) {
    const wk = weekStart(s.date);
    weeks.set(wk, [...(weeks.get(wk) ?? []), s]);
  }

  return (
    <AddonPage
      feature="staffing"
      title="My schedule"
      subtitle="Your shifts, Manila time."
      actions={
        <Link href="/staff/schedule" className="text-sm font-semibold text-[var(--brand-accent)] hover:underline">
          {data?.canManage ? "Build the schedule →" : "Team schedule →"}
        </Link>
      }
    >
      <ErrorBanner message={data ? error : ""} onClose={() => setError("")} />
      {!data ? (
        error ? <LoadError what="your schedule" onRetry={load} /> : <SkeletonList rows={4} label="Loading your schedule" />
      ) : !data.employee ? (
        <Card>
          <EmptyState icon={<CalendarDays size={20} />} title="You're not on the staff list">
            <p>Shifts are planned for team members. {data.canManage ? "Use the team schedule to plan theirs." : "Ask the owner to add you."}</p>
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label="This week" value={`${data.weekHours}h`} note="paid hours scheduled" />
            <Stat
              label="Next shift"
              value={next ? fmtDay(next.date, { weekday: "short", month: "short", day: "numeric" }) : "None"}
              note={next ? `${shortClock(next.start)}–${shortClock(next.end)}` : "nothing published yet"}
            />
            {data.requireAcceptance && (
              <Stat label="To accept" value={toAccept} note={toAccept ? "shifts waiting for you" : "all accepted"} tone={toAccept ? "var(--amber)" : "var(--green)"} />
            )}
          </div>

          {upcoming.length === 0 ? (
            <Card>
              <EmptyState icon={<CalendarDays size={20} />} title="No shifts coming up">
                <p>Published shifts show up here.</p>
              </EmptyState>
            </Card>
          ) : (
            [...weeks].map(([wk, list]) => (
              <section key={wk} className="mb-4" aria-label={`Week of ${fmtDay(wk, { month: "long", day: "numeric" })}`}>
                <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                  {wk === weekStart(data.today) ? "This week" : wk === addDays(weekStart(data.today), 7) ? "Next week" : `Week of ${fmtDay(wk, { month: "short", day: "numeric" })}`}
                </h2>
                <Card className="divide-y divide-[var(--brand-border)] p-0">
                  {list.map((s) => (
                    <ShiftRow key={s.id} shift={s} data={data} accepting={accepting === s.id} onAccept={() => accept(s)} />
                  ))}
                </Card>
              </section>
            ))
          )}

          {past.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-sm font-semibold text-[var(--brand-text-muted)]">Last 7 days ({past.length})</summary>
              <Card className="mt-2 divide-y divide-[var(--brand-border)] p-0">
                {past.map((s) => (
                  <ShiftRow key={s.id} shift={s} data={data} />
                ))}
              </Card>
            </details>
          )}
        </>
      )}
    </AddonPage>
  );
}

function ShiftRow({ shift: s, data, accepting, onAccept }: { shift: Shift; data: Mine; accepting?: boolean; onAccept?: () => void }) {
  const unit = data.properties.find((p) => p.id === s.propertyId)?.name;
  const cancelled = s.status === "CANCELLED";
  const isToday = s.date === data.today;
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="w-24 shrink-0">
        <p className={cn("text-sm font-bold", isToday && "text-[var(--brand-accent)]")}>{isToday ? "Today" : fmtDay(s.date, { weekday: "short" })}</p>
        <p className="text-xs text-[var(--brand-text-muted)]">{fmtDay(s.date, { month: "short", day: "numeric" })}</p>
      </div>
      <div className={cn("min-w-0 flex-1", cancelled && "text-[var(--brand-text-muted)] line-through")}>
        <p className="font-bold">
          {shortClock(s.start)}–{shortClock(s.end)}
          {s.breakMinutes > 0 && <span className="font-normal text-[var(--brand-text-muted)]"> · {s.breakMinutes}m break</span>}
        </p>
        {(s.position || unit) && <p className="truncate text-sm text-[var(--brand-text-muted)]">{[s.position, unit].filter(Boolean).join(" · ")}</p>}
        {s.notes && <p className="text-sm text-[var(--brand-text-muted)]">{s.notes}</p>}
      </div>
      {cancelled ? (
        <Pill tone="gray">Cancelled</Pill>
      ) : data.requireAcceptance && onAccept ? (
        s.acceptedAt ? (
          <Pill tone="green">Accepted</Pill>
        ) : (
          <Btn size="sm" variant="accent" disabled={accepting} onClick={onAccept}>
            {accepting ? "Accepting…" : "Accept"}
          </Btn>
        )
      ) : null}
    </div>
  );
}
