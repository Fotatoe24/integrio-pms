"use client";
// Open restaurant tabs charged to a stay (Restaurant POS add-on), shown on
// the booking card. Settling pays them all at once, usually at checkout.
import { useState } from "react";
import { UtensilsCrossed } from "lucide-react";
import { Btn, Field, Modal, PAYMENT_METHODS, apiJson, formatPeso, inputClass } from "@/components/addon-ui";
import { cn } from "@/lib/utils";

export interface RoomChargesData {
  count: number;
  amount: number;
  orders: { id: string; order_no: number; total: number; createdAt: string }[];
}

export function RoomCharges({
  bookingId,
  guestName,
  charges,
  receivers,
  onSettled,
}: {
  bookingId: string;
  guestName: string;
  charges: RoomChargesData | undefined;
  receivers: { id: string; name: string }[];
  onSettled: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState("CASH");
  const [receiverId, setReceiverId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  if (!charges?.count && !done) return null;

  async function settle() {
    setSaving(true);
    setError("");
    try {
      const res = await apiJson<{ count: number; total: number }>("/api/pos", {
        method: "PATCH",
        json: { action: "settle_room", bookingId, method, receiverId: receiverId || undefined },
      });
      setDone(`${res.count} restaurant ${res.count === 1 ? "order" : "orders"} settled · ${formatPeso(res.total)}`);
      setOpen(false);
      onSettled();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not settle the charges.");
    }
    setSaving(false);
  }

  if (!charges?.count) {
    return (
      <p role="status" className="mt-3 rounded-xl bg-[var(--brand-bg)] px-3 py-2 text-xs font-semibold text-[var(--green)]">
        ✓ {done}
      </p>
    );
  }

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--brand-bg)] px-3 py-2">
      <span className="flex items-center gap-2 text-sm">
        <UtensilsCrossed size={15} className="text-[var(--amber)]" aria-hidden />
        <span className="font-semibold text-[var(--brand-text)]">Restaurant charges</span>
        <span className="text-xs text-[var(--brand-text-muted)]">
          {charges.count} open {charges.count === 1 ? "order" : "orders"}
        </span>
        <span className="font-bold tabular-nums text-[var(--amber)]">{formatPeso(charges.amount)}</span>
      </span>
      <Btn size="sm" variant="accent" onClick={() => setOpen(true)}>
        Settle
      </Btn>

      {open && (
        <Modal
          title={`Settle ${guestName}'s restaurant charges`}
          error={error}
          onClose={() => {
            setOpen(false);
            setError("");
          }}
          footer={
            <>
              <Btn variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Btn>
              <Btn variant="accent" disabled={saving} onClick={settle}>
                {saving ? "Saving…" : `Paid ${formatPeso(charges.amount)}`}
              </Btn>
            </>
          }
        >
          <ul className="mb-4 divide-y divide-[var(--line)] rounded-xl border border-[var(--line)]">
            {charges.orders.map((o) => (
              <li key={o.id} className="flex justify-between px-3 py-2 text-sm">
                <span>
                  Order #{o.order_no}{" "}
                  <span className="text-xs text-[var(--brand-text-muted)]">
                    {new Date(o.createdAt).toLocaleDateString("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" })}
                  </span>
                </span>
                <span className="font-semibold tabular-nums">{formatPeso(o.total)}</span>
              </li>
            ))}
          </ul>
          <fieldset className="mb-3">
            <legend className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">Method</legend>
            <div className="flex flex-wrap gap-2" role="radiogroup">
              {PAYMENT_METHODS.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={method === m.value}
                  onClick={() => setMethod(m.value)}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-sm font-semibold",
                    method === m.value
                      ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white"
                      : "border-[var(--line)] text-[var(--brand-text-muted)]"
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </fieldset>
          {receivers.length > 0 && (
            <Field label="Received by">
              <select value={receiverId} onChange={(e) => setReceiverId(e.target.value)} className={inputClass}>
                <option value="">Not recorded</option>
                {receivers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </Modal>
      )}
    </div>
  );
}
