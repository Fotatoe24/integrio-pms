"use client";
// Building blocks for the Inventory pages and the housekeeping restock
// panel: steppers, pills, location pickers and the movement dialogs.
import { useEffect, useMemo, useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Btn, Field, Modal, Pill, apiJson, formatPeso, inputClass } from "@/components/addon-ui";
import {
  ITEM_KIND_LABEL,
  ITEM_KIND_TONE,
  MOVEMENT_LABEL,
  MOVEMENT_TONE,
  fmtQty,
  type ItemKind,
  type LocationKind,
  type MovementType,
} from "@/lib/inventory";

export interface InvItem {
  id: string;
  name: string;
  kind: ItemKind;
  uom: string;
  category?: string;
  is_active?: boolean;
  cost_per_unit?: number;
}

export interface LocOpt {
  kind: LocationKind;
  id: string;
  name: string;
}

export const LOCATION_GROUP: Record<LocationKind, string> = { STORAGE: "Storage", LAUNDRY: "Laundry", UNIT: "Units" };

export function KindPill({ kind }: { kind: ItemKind }) {
  return <Pill tone={ITEM_KIND_TONE[kind]}>{ITEM_KIND_LABEL[kind]}</Pill>;
}

export function MovePill({ type }: { type: MovementType }) {
  return <Pill tone={MOVEMENT_TONE[type]}>{MOVEMENT_LABEL[type]}</Pill>;
}

/** Storerooms, laundries and units as one list of pickable locations. */
export function buildLocations(
  locations: { id: string; kind: "STORAGE" | "LAUNDRY"; name: string; is_active?: boolean }[],
  properties: { id: string; name: string }[]
): LocOpt[] {
  return [
    ...locations.filter((l) => l.is_active !== false && l.kind === "STORAGE").map((l) => ({ kind: l.kind, id: l.id, name: l.name })),
    ...locations.filter((l) => l.is_active !== false && l.kind === "LAUNDRY").map((l) => ({ kind: l.kind, id: l.id, name: l.name })),
    ...properties.map((p) => ({ kind: "UNIT" as const, id: p.id, name: p.name })),
  ];
}

export const locValue = (l: { kind: string; id: string } | null | undefined) => (l ? `${l.kind}:${l.id}` : "");

export function LocationSelect({
  value,
  onChange,
  options,
  kinds,
  placeholder = "Choose…",
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  options: LocOpt[];
  kinds?: LocationKind[];
  placeholder?: string;
  ariaLabel?: string;
}) {
  const shown = kinds ? options.filter((o) => kinds.includes(o.kind)) : options;
  const groups = (["STORAGE", "LAUNDRY", "UNIT"] as LocationKind[]).filter((k) => shown.some((o) => o.kind === k));
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={inputClass} aria-label={ariaLabel}>
      <option value="">{placeholder}</option>
      {groups.map((g) => (
        <optgroup key={g} label={LOCATION_GROUP[g]}>
          {shown
            .filter((o) => o.kind === g)
            .map((o) => (
              <option key={locValue(o)} value={locValue(o)}>
                {o.name}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

export function parseLoc(v: string): { kind: LocationKind; id: string } | null {
  const i = v.indexOf(":");
  return i > 0 ? { kind: v.slice(0, i) as LocationKind, id: v.slice(i + 1) } : null;
}

/** A big −/number/+ control for phones. */
export function Stepper({
  value,
  onChange,
  min = 0,
  max,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  label: string;
}) {
  const clamp = (n: number) => Math.max(min, max !== undefined ? Math.min(max, n) : n);
  return (
    <div className="inline-flex items-center overflow-hidden rounded-xl border border-[var(--brand-border)] bg-[var(--brand-surface)]">
      <button
        type="button"
        onClick={() => onChange(clamp(value - 1))}
        disabled={value <= min}
        aria-label={`Less ${label}`}
        className="grid size-11 place-items-center text-[var(--brand-text-muted)] hover:bg-[var(--bg-2)] disabled:opacity-40"
      >
        <Minus size={16} />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(clamp(Math.floor(Number(e.target.value) || 0)))}
        aria-label={label}
        className="h-11 w-14 border-x border-[var(--brand-border)] bg-transparent text-center text-base font-bold tabular-nums outline-none"
      />
      <button
        type="button"
        onClick={() => onChange(clamp(value + 1))}
        disabled={max !== undefined && value >= max}
        aria-label={`More ${label}`}
        className="grid size-11 place-items-center text-[var(--brand-text-muted)] hover:bg-[var(--bg-2)] disabled:opacity-40"
      >
        <Plus size={16} />
      </button>
    </div>
  );
}

/* ── Posting movements ─────────────────────────────────────────── */

export interface MoveLine {
  itemId: string;
  qty: number;
  type: MovementType;
  fromKind?: LocationKind;
  fromId?: string;
  toKind?: LocationKind;
  toId?: string;
  unitCost?: number | string;
  supplier?: string;
  bookingId?: string;
  reason?: string;
}

export interface MoveResult {
  results: { index: number; ok: boolean; movementId?: string; error?: string }[];
  warning?: string;
}

/** POSTs lines; resolves with per-line results even when every line failed. */
export async function postMoves(lines: MoveLine[], recordExpense = false): Promise<MoveResult> {
  const res = await fetch("/api/inventory/movements", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lines, recordExpense }),
  });
  const data = await res.json().catch(() => ({}));
  if (Array.isArray(data.results)) return data as MoveResult;
  throw new Error(data.error || `Request failed (${res.status})`);
}

/* ── Receive / transfer / use ──────────────────────────────────── */

interface Row {
  key: number;
  itemId: string;
  qty: number;
  unitCost: string;
  error?: string;
}

let rowKey = 0;
const newRow = (itemId = "", qty = 1, unitCost = ""): Row => ({ key: ++rowKey, itemId, qty, unitCost });

export type MoveMode = "receive" | "transfer" | "use";

const MODE_TITLE: Record<MoveMode, string> = { receive: "Receive stock", transfer: "Transfer stock", use: "Record use" };

/**
 * One dialog for receiving (several lines into one storeroom), transferring
 * (several lines between two places) and recording use. Lines that fail stay
 * in the form with their error so they can be fixed and sent again.
 */
export function MoveDialog({
  mode,
  items,
  locations,
  showCost,
  available,
  title,
  initialFrom = "",
  initialTo = "",
  initialLines,
  itemFilter,
  onClose,
  onDone,
}: {
  mode: MoveMode;
  items: InvItem[];
  locations: LocOpt[];
  showCost?: boolean;
  /** How much of an item is at a location, to show next to each line. */
  available?: (itemId: string, loc: { kind: string; id: string }) => number;
  title?: string;
  initialFrom?: string;
  initialTo?: string;
  initialLines?: { itemId: string; qty: number }[];
  itemFilter?: (i: InvItem) => boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const pickable = items.filter((i) => i.is_active !== false && (!itemFilter || itemFilter(i)));
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(mode === "receive" ? initialTo || locValue(locations.find((l) => l.kind === "STORAGE")) : initialTo);
  const [rows, setRows] = useState<Row[]>(() =>
    initialLines?.length ? initialLines.map((l) => newRow(l.itemId, l.qty)) : [newRow()]
  );
  const [supplier, setSupplier] = useState("");
  const [notes, setNotes] = useState("");
  const [recordExpense, setRecordExpense] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const fromLoc = parseLoc(from);
  const itemOf = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const total = rows.reduce((t, r) => t + r.qty * (Number(r.unitCost) || 0), 0);

  function update(key: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, error: undefined } : r)));
  }

  async function submit() {
    setError("");
    const toLoc = parseLoc(to);
    if (mode !== "use" && !toLoc) return setError(mode === "receive" ? "Choose the storeroom." : "Choose where it goes.");
    if (mode !== "receive" && !fromLoc) return setError("Choose where it comes from.");
    const filled = rows.filter((r) => r.itemId);
    if (!filled.length) return setError("Add at least one item.");
    setSaving(true);
    try {
      const lines: MoveLine[] = filled.map((r) => ({
        itemId: r.itemId,
        qty: r.qty,
        type: mode === "receive" ? "RECEIVE" : mode === "use" ? "USE" : "TRANSFER",
        ...(fromLoc && mode !== "receive" ? { fromKind: fromLoc.kind, fromId: fromLoc.id } : {}),
        ...(toLoc && mode !== "use" ? { toKind: toLoc.kind, toId: toLoc.id } : {}),
        ...(mode === "receive" ? { unitCost: r.unitCost === "" ? undefined : r.unitCost, supplier: supplier || undefined } : {}),
        ...(notes ? { reason: notes } : {}),
      }));
      const res = await postMoves(lines, mode === "receive" && showCost && recordExpense);
      const failed = res.results.filter((x) => !x.ok);
      const okCount = res.results.length - failed.length;
      if (failed.length === 0) {
        onDone(
          `${MODE_TITLE[mode].replace(" stock", "")}: ${okCount} ${okCount === 1 ? "line" : "lines"} saved.` +
            (res.warning ? ` ${res.warning}` : "")
        );
        return;
      }
      // Keep only the lines that failed, each with its reason.
      setRows(failed.map((f) => ({ ...filled[f.index], error: f.error })));
      setError(
        okCount
          ? `${okCount} saved. ${failed.length} couldn't be saved; fix them below and try again.`
          : failed.length === 1
            ? failed[0].error ?? "Couldn't save."
            : "None of the lines could be saved; see each one below."
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setSaving(false);
  }

  return (
    <Modal
      title={title ?? MODE_TITLE[mode]}
      wide
      error={error}
      onClose={onClose}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant="primary" disabled={saving} onClick={submit}>
            {saving ? "Saving…" : mode === "receive" ? "Receive" : mode === "use" ? "Record use" : "Transfer"}
          </Btn>
        </>
      }
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        {mode !== "receive" && (
          <Field label="From">
            <LocationSelect
              value={from}
              onChange={setFrom}
              options={locations}
              kinds={mode === "use" ? ["UNIT", "STORAGE"] : undefined}
              ariaLabel="From"
            />
          </Field>
        )}
        {mode !== "use" && (
          <Field label={mode === "receive" ? "Into" : "To"}>
            <LocationSelect
              value={to}
              onChange={setTo}
              options={locations.filter((l) => locValue(l) !== from)}
              kinds={mode === "receive" ? ["STORAGE"] : undefined}
              ariaLabel={mode === "receive" ? "Into" : "To"}
            />
          </Field>
        )}
        {mode === "receive" && (
          <Field label="Supplier (optional)">
            <input value={supplier} onChange={(e) => setSupplier(e.target.value)} className={inputClass} maxLength={120} />
          </Field>
        )}
      </div>

      <ul className="space-y-2">
        {rows.map((r, i) => {
          const item = itemOf.get(r.itemId);
          const have = fromLoc && r.itemId && available ? available(r.itemId, fromLoc) : undefined;
          return (
            <li
              key={r.key}
              className={cn(
                "rounded-xl border p-3",
                r.error ? "border-[var(--danger)]/50 bg-[var(--danger)]/5" : "border-[var(--brand-border)]"
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={r.itemId}
                  onChange={(e) =>
                    update(r.key, {
                      itemId: e.target.value,
                      unitCost: mode === "receive" ? String(itemOf.get(e.target.value)?.cost_per_unit ?? "") : r.unitCost,
                    })
                  }
                  className={cn(inputClass, "min-w-0 flex-1 basis-48")}
                  aria-label={`Item ${i + 1}`}
                >
                  <option value="">Choose an item…</option>
                  {pickable.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name}
                    </option>
                  ))}
                </select>
                <Stepper value={r.qty} min={1} onChange={(qty) => update(r.key, { qty })} label={`quantity ${i + 1}`} />
                {mode === "receive" && showCost && (
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={r.unitCost}
                    onChange={(e) => update(r.key, { unitCost: e.target.value })}
                    placeholder="Cost each (₱)"
                    aria-label={`Unit cost ${i + 1}`}
                    className={cn(inputClass, "w-32")}
                  />
                )}
                {rows.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                    aria-label={`Remove line ${i + 1}`}
                    className="grid size-9 place-items-center rounded-lg text-[var(--brand-text-muted)] hover:bg-[var(--bg-2)] hover:text-[var(--danger)]"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
              {(have !== undefined || r.error) && (
                <p className={cn("mt-1.5 text-xs", r.error ? "font-semibold text-[var(--danger)]" : "text-[var(--brand-text-muted)]")}>
                  {r.error ?? `${fmtQty(have!, item?.uom ?? "pcs")} available`}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <Btn size="sm" className="mt-2" onClick={() => setRows((rs) => [...rs, newRow()])}>
        <Plus size={14} /> Add a line
      </Btn>

      <Field label="Notes (optional)" className="mt-4">
        <input value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} maxLength={300} />
      </Field>

      {mode === "receive" && showCost && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--brand-bg)] px-4 py-3">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={recordExpense} onChange={(e) => setRecordExpense(e.target.checked)} className="size-4" />
            Also record as expense
          </label>
          <span className="text-sm font-bold tabular-nums">{formatPeso(total)}</span>
        </div>
      )}
    </Modal>
  );
}

/* ── Damaged / missing ─────────────────────────────────────────── */

interface Stay {
  id: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
}

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" });

/**
 * Report items damaged (anywhere) or missing (from a unit), with a reason
 * and, for a unit, an optional link to one of its stays of the last 14 days.
 */
export function DamageDialog({
  items,
  locations,
  fixedLocation,
  defaultBookingId,
  available,
  onClose,
  onDone,
}: {
  items: InvItem[];
  locations: LocOpt[];
  /** Locks the location (the housekeeping panel's unit). */
  fixedLocation?: LocOpt;
  defaultBookingId?: string | null;
  available?: (itemId: string, loc: { kind: string; id: string }) => number;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [type, setType] = useState<"DAMAGED" | "MISSING">("DAMAGED");
  const [loc, setLoc] = useState(fixedLocation ? locValue(fixedLocation) : "");
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState("");
  const [bookingId, setBookingId] = useState(defaultBookingId ?? "");
  const [stays, setStays] = useState<Stay[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const where = parseLoc(loc);

  // A unit's recent stays, to link the damage or loss to.
  const unitId = where?.kind === "UNIT" ? where.id : null;
  useEffect(() => {
    if (!unitId) return;
    let live = true;
    apiJson<{ recentStays: Stay[]; lastStay: Stay | null }>(`/api/inventory/unit?propertyId=${encodeURIComponent(unitId)}`).then(
      (d) => {
        if (!live) return;
        setStays(d.recentStays);
        if (!defaultBookingId && d.lastStay) setBookingId(d.lastStay.id);
      },
      () => live && setStays([])
    );
    return () => {
      live = false;
    };
  }, [unitId, defaultBookingId]);

  const pickable = items.filter((i) => i.is_active !== false);
  const item = pickable.find((i) => i.id === itemId);
  const have = where && itemId && available ? available(itemId, where) : undefined;

  async function submit() {
    setError("");
    if (!where) return setError("Choose where it happened.");
    if (type === "MISSING" && where.kind !== "UNIT") return setError("Missing items are reported from a unit.");
    if (!itemId) return setError("Choose the item.");
    if (!reason.trim()) return setError("Give a reason.");
    setSaving(true);
    try {
      const res = await postMoves([
        {
          itemId,
          qty,
          type,
          fromKind: where.kind,
          fromId: where.id,
          reason: reason.trim(),
          ...(where.kind === "UNIT" && bookingId ? { bookingId } : {}),
        },
      ]);
      const r = res.results[0];
      if (r?.ok) {
        onDone(`${type === "DAMAGED" ? "Damaged" : "Missing"}: ${fmtQty(qty, item?.uom ?? "pcs")} ${item?.name ?? ""} recorded.`);
        return;
      }
      setError(r?.error ?? "Couldn't save.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setSaving(false);
  }

  return (
    <Modal
      title="Report damaged or missing"
      error={error}
      onClose={onClose}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant="danger" disabled={saving} onClick={submit}>
            {saving ? "Saving…" : `Report ${type === "DAMAGED" ? "damaged" : "missing"}`}
          </Btn>
        </>
      }
    >
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-[var(--bg-2)] p-1" role="radiogroup" aria-label="What happened">
        {(["DAMAGED", "MISSING"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            onClick={() => setType(t)}
            className={cn(
              "h-10 rounded-lg text-sm font-bold",
              type === t ? "bg-[var(--brand-surface)] text-[var(--brand-text)] shadow-[var(--shadow-s)]" : "text-[var(--brand-text-muted)]"
            )}
          >
            {t === "DAMAGED" ? "Damaged" : "Missing"}
          </button>
        ))}
      </div>
      <div className="grid gap-3">
        {!fixedLocation && (
          <Field label="Where">
            <LocationSelect
              value={loc}
              onChange={(v) => {
                setLoc(v);
                setBookingId("");
                setStays([]);
              }}
              options={locations}
              kinds={type === "MISSING" ? ["UNIT"] : undefined}
              ariaLabel="Where"
            />
          </Field>
        )}
        <Field label="Item" hint={have !== undefined ? `${fmtQty(have, item?.uom ?? "pcs")} there now` : undefined}>
          <select value={itemId} onChange={(e) => setItemId(e.target.value)} className={inputClass} aria-label="Item">
            <option value="">Choose an item…</option>
            {pickable.map((it) => (
              <option key={it.id} value={it.id}>
                {it.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Quantity">
          <Stepper value={qty} min={1} onChange={setQty} label="quantity" />
        </Field>
        <Field label="Reason">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={inputClass}
            maxLength={300}
            placeholder={type === "DAMAGED" ? "e.g. Stained beyond cleaning" : "e.g. Not in the unit after checkout"}
          />
        </Field>
        {where?.kind === "UNIT" && (
          <Field label="Stay (optional)">
            <select value={bookingId} onChange={(e) => setBookingId(e.target.value)} className={inputClass} aria-label="Stay">
              <option value="">Not linked to a stay</option>
              {stays.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.guestName} · {shortDate(s.checkIn)} – {shortDate(s.checkOut)}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
    </Modal>
  );
}
