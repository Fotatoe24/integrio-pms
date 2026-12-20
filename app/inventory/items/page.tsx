"use client";
// Inventory setup (owners): the items tracked, how many each unit should
// hold (par levels), and the storerooms and laundries.
import { useConfirm } from "@/components/feedback";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Boxes, Copy, MapPin, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AddonPage,
  ApiError,
  Btn,
  Card,
  EmptyState,
  ErrorBanner,
  LoadError,
  Field,
  Modal,
  Pill,
  apiJson,
  formatPeso,
  inputClass,
} from "@/components/addon-ui";
import { KindPill } from "@/components/inventory-ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { ITEM_KINDS, ITEM_KIND_LABEL, UOMS, fmtQty, type ItemKind } from "@/lib/inventory";

interface Item {
  id: string;
  name: string;
  kind: ItemKind;
  category: string;
  uom: string;
  sku: string | null;
  cost_per_unit: number;
  reorder_level: number;
  is_active: boolean;
  notes: string | null;
  storageTotal: number;
}
interface Location {
  id: string;
  kind: "STORAGE" | "LAUNDRY";
  name: string;
  is_active: boolean;
  held: number;
}
interface Setup {
  items: Item[];
  locations: Location[];
  pars: { item_id: string; property_id: string; par_qty: number }[];
  properties: { id: string; name: string }[];
}

type Tab = "items" | "pars" | "locations";

export default function StockItemsPage() {
  const [data, setData] = useState<Setup | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>("items");

  useEffect(() => {
    document.title = "Stock items";
    // Linked from elsewhere: /inventory/items?tab=pars
    const t = new URL(window.location.href).searchParams.get("tab");
    if (t === "pars" || t === "locations") queueMicrotask(() => setTab(t));
  }, []);

  const load = useCallback(() => {
    apiJson<Setup>("/api/inventory/items").then(
      (d) => {
        setData(d);
        setError("");
      },
      (e) => setError(e.message)
    );
  }, []);
  useEffect(load, [load]);

  const say = (m: string) => {
    setNotice(m);
    setError("");
    load();
  };

  return (
    <AddonPage feature="inventory" title="Stock items" subtitle="What you track, how much each unit should hold, and where stock is kept.">
      <ErrorBanner message={data ? error : ""} onClose={() => setError("")} />
      {notice && (
        <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-[var(--green)]/30 bg-[var(--green)]/10 px-4 py-3 text-sm">
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice("")} className="text-xs font-semibold opacity-70 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}
      <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-[var(--bg-2)] p-1" role="tablist">
        {(
          [
            ["items", "Items"],
            ["pars", "Par levels"],
            ["locations", "Locations"],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "h-9 flex-1 whitespace-nowrap rounded-lg px-4 text-sm font-bold",
              tab === id ? "bg-[var(--brand-surface)] text-[var(--brand-text)] shadow-[var(--shadow-s)]" : "text-[var(--brand-text-muted)]"
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {!data ? (
        error ? <LoadError what="stock items" onRetry={load} /> : <SkeletonList rows={5} label="Loading stock items" />
      ) : tab === "items" ? (
        <ItemsTab data={data} onSaved={say} onError={setError} />
      ) : tab === "pars" ? (
        <ParsTab data={data} onSaved={say} onError={setError} />
      ) : (
        <LocationsTab data={data} onSaved={say} onError={setError} />
      )}
    </AddonPage>
  );
}

/* ── Items ─────────────────────────────────────────────────────── */

interface Draft {
  id?: string;
  name: string;
  itemKind: ItemKind;
  category: string;
  uom: string;
  sku: string;
  costPerUnit: string;
  reorderLevel: string;
  notes: string;
}
const blank: Draft = { name: "", itemKind: "CONSUMABLE", category: "", uom: "pcs", sku: "", costPerUnit: "", reorderLevel: "", notes: "" };

function ItemsTab({ data, onSaved, onError }: { data: Setup; onSaved: (m: string) => void; onError: (m: string) => void }) {
  const ask = useConfirm();
  const [kind, setKind] = useState("");
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const categories = useMemo(() => [...new Set(data.items.map((i) => i.category))].sort(), [data.items]);

  const rows = data.items.filter(
    (i) =>
      (!kind || i.kind === kind) &&
      (!category || i.category === category) &&
      `${i.name} ${i.sku ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())
  );

  async function save() {
    if (!draft) return;
    if (!draft.name.trim()) return setFormError("Give the item a name.");
    setSaving(true);
    setFormError("");
    try {
      const { id, ...fields } = draft;
      await apiJson("/api/inventory/items", { method: id ? "PATCH" : "POST", json: { kind: "item", ...(id ? { id } : {}), ...fields } });
      setDraft(null);
      onSaved(`${draft.name.trim()} ${id ? "saved" : "added"}.`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setSaving(false);
  }

  async function setActive(i: Item, isActive: boolean) {
    try {
      await apiJson("/api/inventory/items", { method: "PATCH", json: { kind: "item", id: i.id, isActive } });
      onSaved(`${i.name} ${isActive ? "reactivated" : "deactivated"}.`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Couldn't save.");
    }
  }

  async function remove(i: Item) {
    if (!(await ask({ title: `Delete ${i.name}?`, body: "Its stock history stays in the movement log.", confirmLabel: `Delete ${i.name}`, danger: true }))) return;
    try {
      await apiJson(`/api/inventory/items?kind=item&id=${i.id}`, { method: "DELETE" });
      onSaved(`${i.name} deleted.`);
    } catch (e) {
      onError(e instanceof ApiError && e.status === 409 ? `${i.name}: ${e.message}` : e instanceof Error ? e.message : "Couldn't delete.");
    }
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-48 flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or SKU…"
            aria-label="Search items"
            className={cn(inputClass, "pl-9")}
          />
        </label>
        <select value={kind} onChange={(e) => setKind(e.target.value)} className={cn(inputClass, "w-auto")} aria-label="Kind">
          <option value="">All kinds</option>
          {ITEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {ITEM_KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} className={cn(inputClass, "w-auto")} aria-label="Category">
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <Btn variant="primary" onClick={() => (setFormError(""), setDraft({ ...blank }))}>
          <Plus size={16} /> Add item
        </Btn>
      </div>

      <Card className="overflow-hidden">
        {data.items.length === 0 ? (
          <EmptyState icon={<Boxes size={20} />} title="Add your first item">
            Towels, sheets, toiletries, coffee, TV remotes: anything you want to keep count of.
          </EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-[var(--brand-border)] text-left text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                  <th className="px-4 py-3">Item</th>
                  <th className="px-3 py-3">Kind</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3 text-right">Cost</th>
                  <th className="px-3 py-3 text-right">Reorder at</th>
                  <th className="px-3 py-3 text-right">In storage</th>
                  <th className="px-4 py-3 text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => {
                  const low = i.is_active && i.reorder_level > 0 && i.storageTotal <= i.reorder_level;
                  return (
                    <tr key={i.id} className={cn("border-b border-[var(--brand-border)] last:border-0", !i.is_active && "opacity-60")}>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold">{i.name}</div>
                        <div className="text-xs text-[var(--brand-text-muted)]">
                          per {i.uom}
                          {i.sku ? ` · SKU ${i.sku}` : ""}
                          {!i.is_active && " · inactive"}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <KindPill kind={i.kind} />
                      </td>
                      <td className="px-3 py-2.5">{i.category}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatPeso(i.cost_per_unit)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{i.reorder_level || "—"}</td>
                      <td className={cn("px-3 py-2.5 text-right tabular-nums", low && "font-bold text-[var(--amber)]")}>
                        {fmtQty(i.storageTotal, i.uom)}
                        {low && (
                          <span className="ml-1.5">
                            <Pill tone="amber">Low</Pill>
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <span className="inline-flex gap-1">
                          <Btn
                            size="sm"
                            aria-label={`Edit ${i.name}`}
                            onClick={() => {
                              setFormError("");
                              setDraft({
                                id: i.id,
                                name: i.name,
                                itemKind: i.kind,
                                category: i.category,
                                uom: i.uom,
                                sku: i.sku ?? "",
                                costPerUnit: String(i.cost_per_unit),
                                reorderLevel: String(i.reorder_level),
                                notes: i.notes ?? "",
                              });
                            }}
                          >
                            <Pencil size={14} />
                          </Btn>
                          <Btn size="sm" onClick={() => setActive(i, !i.is_active)}>
                            {i.is_active ? "Deactivate" : "Reactivate"}
                          </Btn>
                          <Btn size="sm" variant="danger" aria-label={`Delete ${i.name}`} onClick={() => remove(i)}>
                            <Trash2 size={14} />
                          </Btn>
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-[var(--brand-text-muted)]">
                      No items match.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {draft && (
        <Modal
          title={draft.id ? "Edit item" : "Add item"}
          error={formError}
          onClose={() => setDraft(null)}
          footer={
            <>
              <Btn variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Btn>
              <Btn variant="primary" disabled={saving} onClick={save}>
                {saving ? "Saving…" : draft.id ? "Save" : "Add item"}
              </Btn>
            </>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" className="sm:col-span-2">
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className={inputClass}
                maxLength={100}
                placeholder="e.g. Bath towel"
                autoFocus
              />
            </Field>
            <Field label="Kind">
              <select value={draft.itemKind} onChange={(e) => setDraft({ ...draft, itemKind: e.target.value as ItemKind })} className={inputClass}>
                {ITEM_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {ITEM_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Category">
              <input
                value={draft.category}
                onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                className={inputClass}
                list="inventory-categories"
                maxLength={60}
                placeholder="e.g. Bedding"
              />
              <datalist id="inventory-categories">
                {[...new Set([...categories, "Toiletries", "Bedding", "Bath", "Kitchen", "Cleaning", "Appliances"])].map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </Field>
            <Field label="Unit of measure">
              <select value={draft.uom} onChange={(e) => setDraft({ ...draft, uom: e.target.value })} className={inputClass}>
                {UOMS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="SKU (optional)">
              <input value={draft.sku} onChange={(e) => setDraft({ ...draft, sku: e.target.value })} className={inputClass} maxLength={60} />
            </Field>
            <Field label="Cost per unit (₱)" hint="Updated by each delivery you receive.">
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={draft.costPerUnit}
                onChange={(e) => setDraft({ ...draft, costPerUnit: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="Reorder level" hint="Low stock when storage has this many or fewer.">
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={draft.reorderLevel}
                onChange={(e) => setDraft({ ...draft, reorderLevel: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="Notes (optional)" className="sm:col-span-2">
              <input value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} className={inputClass} maxLength={500} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

/* ── Par levels ────────────────────────────────────────────────── */

function ParsTab({ data, onSaved, onError }: { data: Setup; onSaved: (m: string) => void; onError: (m: string) => void }) {
  const key = (itemId: string, unitId: string) => `${itemId}|${unitId}`;
  const original = useMemo(() => new Map(data.pars.map((p) => [key(p.item_id, p.property_id), String(p.par_qty)])), [data.pars]);
  const [cells, setCells] = useState<Map<string, string>>(() => new Map(original));
  const [saving, setSaving] = useState(false);
  const [copyFrom, setCopyFrom] = useState("");
  const [copyTo, setCopyTo] = useState<string[]>([]);
  const items = data.items.filter((i) => i.is_active);

  const changed = [...new Set([...cells.keys(), ...original.keys()])].filter(
    (k) => (cells.get(k) ?? "") !== (original.get(k) ?? "")
  );

  function setCell(k: string, v: string) {
    if (v !== "" && !/^\d{0,5}$/.test(v)) return;
    setCells((c) => new Map(c).set(k, v));
  }

  function copy() {
    if (!copyFrom || !copyTo.length) return;
    setCells((c) => {
      const next = new Map(c);
      for (const it of items) for (const to of copyTo) next.set(key(it.id, to), c.get(key(it.id, copyFrom)) ?? "");
      return next;
    });
    setCopyTo([]);
  }

  async function save() {
    setSaving(true);
    try {
      const pars = changed.map((k) => {
        const [itemId, propertyId] = k.split("|");
        const v = cells.get(k) ?? "";
        return { itemId, propertyId, parQty: v === "" ? null : Number(v) };
      });
      await apiJson("/api/inventory/items", { method: "PUT", json: { pars } });
      onSaved(`Par levels saved (${pars.length} ${pars.length === 1 ? "change" : "changes"}).`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setSaving(false);
  }

  if (!items.length || !data.properties.length) {
    return (
      <Card>
        <EmptyState title={!items.length ? "Add items first" : "Add units first"}>
          Par levels say how many of each item a unit should hold, so it can be restocked in one tap.
        </EmptyState>
      </Card>
    );
  }

  return (
    <>
      <Card className="mb-3 p-4">
        <p className="mb-2 flex items-center gap-2 text-sm font-bold">
          <Copy size={15} /> Copy pars from one unit to others
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} className={cn(inputClass, "w-auto")} aria-label="Copy from">
            <option value="">From unit…</option>
            {data.properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span className="text-sm text-[var(--brand-text-muted)]">to</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Copy to">
            {data.properties
              .filter((p) => p.id !== copyFrom)
              .map((p) => {
                const on = copyTo.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setCopyTo((t) => (on ? t.filter((x) => x !== p.id) : [...t, p.id]))}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-semibold",
                      on ? "border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white" : "border-[var(--brand-border)] text-[var(--brand-text-muted)]"
                    )}
                  >
                    {p.name}
                  </button>
                );
              })}
          </div>
          <Btn size="sm" disabled={!copyFrom || !copyTo.length} onClick={copy}>
            Copy
          </Btn>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr className="border-b border-[var(--brand-border)] text-left text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                <th className="sticky left-0 z-10 min-w-48 bg-[var(--brand-surface)] px-4 py-3">Item</th>
                {data.properties.map((p) => (
                  <th key={p.id} className="min-w-24 px-2 py-3 text-center">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id} className="border-b border-[var(--brand-border)] last:border-0">
                  <td className="sticky left-0 z-10 bg-[var(--brand-surface)] px-4 py-2">
                    <span className="font-semibold">{it.name}</span>
                    <span className="ml-1 text-xs text-[var(--brand-text-muted)]">({it.uom})</span>
                  </td>
                  {data.properties.map((p) => {
                    const k = key(it.id, p.id);
                    const v = cells.get(k) ?? "";
                    const dirty = v !== (original.get(k) ?? "");
                    return (
                      <td key={p.id} className="px-2 py-1.5 text-center">
                        <input
                          inputMode="numeric"
                          value={v}
                          onChange={(e) => setCell(k, e.target.value.trim())}
                          aria-label={`Par for ${it.name} in ${p.name}`}
                          placeholder="—"
                          className={cn(
                            "h-10 w-16 rounded-lg border bg-transparent text-center font-semibold tabular-nums outline-none focus:border-[var(--brand-accent)]",
                            dirty ? "border-[var(--brand-accent)] bg-[var(--brand-accent)]/10" : "border-[var(--brand-border)]"
                          )}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="sticky bottom-3 mt-3 flex items-center justify-end gap-2 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-3 shadow-[var(--shadow)]">
        <span className="mr-auto text-sm text-[var(--brand-text-muted)]">
          {changed.length ? `${changed.length} unsaved ${changed.length === 1 ? "change" : "changes"}` : "Blank means no par for that unit."}
        </span>
        <Btn disabled={!changed.length || saving} onClick={() => setCells(new Map(original))}>
          Undo
        </Btn>
        <Btn variant="primary" disabled={!changed.length || saving} onClick={save}>
          {saving ? "Saving…" : "Save par levels"}
        </Btn>
      </div>
    </>
  );
}

/* ── Locations ─────────────────────────────────────────────────── */

function LocationsTab({ data, onSaved, onError }: { data: Setup; onSaved: (m: string) => void; onError: (m: string) => void }) {
  const [draft, setDraft] = useState<{ id?: string; locationKind: "STORAGE" | "LAUNDRY"; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  async function save() {
    if (!draft) return;
    if (!draft.name.trim()) return setFormError("Give it a name.");
    setSaving(true);
    setFormError("");
    try {
      await apiJson("/api/inventory/items", {
        method: draft.id ? "PATCH" : "POST",
        json: draft.id ? { kind: "location", id: draft.id, name: draft.name } : { kind: "location", locationKind: draft.locationKind, name: draft.name },
      });
      setDraft(null);
      onSaved(`${draft.name.trim()} ${draft.id ? "renamed" : "added"}.`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setSaving(false);
  }

  async function setActive(l: Location, isActive: boolean) {
    try {
      await apiJson("/api/inventory/items", { method: "PATCH", json: { kind: "location", id: l.id, isActive } });
      onSaved(`${l.name} ${isActive ? "reactivated" : "deactivated"}.`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Couldn't save.");
    }
  }

  const group = (kind: "STORAGE" | "LAUNDRY") => data.locations.filter((l) => l.kind === kind);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {(["STORAGE", "LAUNDRY"] as const).map((kind) => (
        <Card key={kind} className="p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-bold">{kind === "STORAGE" ? "Storerooms" : "Laundries"}</h2>
            <Btn size="sm" onClick={() => (setFormError(""), setDraft({ locationKind: kind, name: "" }))}>
              <Plus size={14} /> Add
            </Btn>
          </div>
          <ul className="divide-y divide-[var(--brand-border)]">
            {group(kind).map((l) => (
              <li key={l.id} className={cn("flex flex-wrap items-center justify-between gap-2 py-2.5", !l.is_active && "opacity-60")}>
                <span className="flex items-center gap-2">
                  <MapPin size={15} className="text-[var(--brand-text-muted)]" />
                  <span className="font-semibold">{l.name}</span>
                  <span className="text-xs text-[var(--brand-text-muted)]">{l.held} items held</span>
                  {!l.is_active && <Pill>Inactive</Pill>}
                </span>
                <span className="flex gap-1">
                  <Btn size="sm" aria-label={`Rename ${l.name}`} onClick={() => (setFormError(""), setDraft({ id: l.id, locationKind: l.kind, name: l.name }))}>
                    <Pencil size={14} />
                  </Btn>
                  <Btn size="sm" onClick={() => setActive(l, !l.is_active)}>
                    {l.is_active ? "Deactivate" : "Reactivate"}
                  </Btn>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {draft && (
        <Modal
          title={draft.id ? "Rename location" : `Add ${draft.locationKind === "STORAGE" ? "storeroom" : "laundry"}`}
          error={formError}
          onClose={() => setDraft(null)}
          footer={
            <>
              <Btn variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Btn>
              <Btn variant="primary" disabled={saving} onClick={save}>
                {saving ? "Saving…" : "Save"}
              </Btn>
            </>
          }
        >
          <Field label="Name">
            <input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className={inputClass}
              maxLength={80}
              placeholder={draft.locationKind === "STORAGE" ? "e.g. 2nd floor linen room" : "e.g. Suds Laundry Shop"}
              autoFocus
            />
          </Field>
        </Modal>
      )}
    </div>
  );
}
