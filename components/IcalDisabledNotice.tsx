import Link from "next/link";
import { CalendarOff } from "lucide-react";

/** Shown in place of iCal features when the account has iCal switched off. */
export function IcalDisabledNotice({ canEdit }: { canEdit: boolean }) {
  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-8 text-center">
      <span className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-[var(--bg-2)] text-[var(--brand-text-muted)]">
        <CalendarOff size={22} />
      </span>
      <h2 className="mb-1.5 text-lg font-bold">iCal sync is turned off</h2>
      <p className="mb-5 text-sm text-[var(--brand-text-muted)]">
        This account manages bookings directly in Integrio, without syncing
        calendars from Airbnb or other sites.
        {canEdit ? "" : " Ask your account owner if you need it turned on."}
      </p>
      {canEdit && (
        <Link
          href="/settings"
          className="inline-flex items-center rounded-xl bg-[var(--brand-primary)] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[var(--brand-primary-hover)]"
        >
          Turn it on in Settings
        </Link>
      )}
    </div>
  );
}
