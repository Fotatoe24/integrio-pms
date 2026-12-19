"use client";
// Restaurant POS menu (owners only): items by category, price and
// availability. Orders keep their own copy of names and prices, so edits
// and deletes here never change past orders.
import { useConfirm } from "@/components/feedback";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpenText, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AddonPage,
  apiJson,
  Btn,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  formatPeso,
  inputClass,
  Modal,
  Pill,
} from "@/components/addon-ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useAccountSettings } from "@/lib/features";

interface MenuItem {
  id: string;
  name: string;
  category: string;
  price: number;
  is_available: boolean;
}

type Draft = { id?: string; name: string; category: string; price: string };

export default function PosMenuPage() {
  const ask = useConfirm();
  const { posEnabled } = useAccountSettings();
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Menu";
  }, []);

  const load = useCallback(() => {
    apiJson<{ items: MenuItem[] }>("/api/pos/menu").then(
      (d) => setItems(d.items),
      (e) => {
        setItems([]);
        setError(e.message);
      }
    );
  }, []);

  useEffect(() => {
    if (posEnabled) load();
  }, [posEnabled, load]);

  const categories = useMemo(
    () => [...new Set((items ?? []).map((i) => i.category))].sort((a, b) => a.localeCompare(b)),
    [items]
  );

  const q = query.trim().toLowerCase();
  const grouped = useMemo(() => {
    const shown = (items ?? []).filter(
      (i) => !q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
    );
    const map = new Map<string, MenuItem[]>();
    for (const i of shown) map.set(i.category, [...(map.get(i.category) ?? []), i]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [items, q]);

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError("");
    try {
      const payload = { name: draft.name, category: draft.category || "Others", price: draft.price };
      if (draft.id) {
        const { item } = await apiJson<{ item: MenuItem }>("/api/pos/menu", {
          method: "PATCH",
          json: { id: draft.id, ...payload },
        });
        setItems((prev) => prev?.map((i) => (i.id === item.id ? item : i)) ?? null);
      } else {
        const { item } = await apiJson<{ item: MenuItem }>("/api/pos/menu", { method: "POST", json: payload });
        setItems((prev) => [...(prev ?? []), item]);
      }
      setDraft(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the item.");
    }
    setSaving(false);
  }

  async function toggle(item: MenuItem) {
    setBusyId(item.id);
    setError("");
    try {
      const { item: next } = await apiJson<{ item: MenuItem }>("/api/pos/menu", {
        method: "PATCH",
        json: { id: item.id, isAvailable: !item.is_available },
      });
      setItems((prev) => prev?.map((i) => (i.id === next.id ? next : i)) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the item.");
    }
    setBusyId(null);
  }

  async function remove(item: MenuItem) {
    if (!(await ask({ title: `Delete ${item.name} from the menu?`, body: "Past orders keep it.", confirmLabel: `Delete ${item.name}`, danger: true }))) return;
    setBusyId(item.id);
    setError("");
    try {
      await apiJson(`/api/pos/menu?id=${encodeURIComponent(item.id)}`, { method: "DELETE" });
      setItems((prev) => prev?.filter((i) => i.id !== item.id) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the item.");
    }
    setBusyId(null);
  }

  const priceOk = draft && draft.price !== "" && Number(draft.price) >= 0;

  return (
    <AddonPage
      feature="pos"
      title="Menu"
      subtitle="What the cashier can sell. Sold-out items stay listed but can't be ordered."
      actions={
        <Btn variant="primary" onClick={() => setDraft({ name: "", category: "", price: "" })}>
          <Plus size={16} /> Add item
        </Btn>
      }
    >
      <ErrorBanner message={error} onClose={() => setError("")} />

      <label className="relative mb-4 block max-w-sm">
        <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search items or categories"
          aria-label="Search menu"
          className={cn(inputClass, "pl-10")}
        />
      </label>

      {!items ? (
        <SkeletonList rows={5} label="Loading menu" />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState icon={<BookOpenText size={20} />} title="No menu items yet">
            Add the food and drinks you sell, then take orders from Restaurant POS.
          </EmptyState>
        </Card>
      ) : grouped.length === 0 ? (
        <Card>
          <EmptyState title={`Nothing matches “${query}”`} />
        </Card>
      ) : (
        <div className="space-y-4">
          {grouped.map(([category, list]) => (
            <Card key={category} className="overflow-hidden">
              <h2 className="border-b border-[var(--brand-border)] px-5 py-3 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                {category} <span className="font-semibold">· {list.length}</span>
              </h2>
              <ul className="divide-y divide-[var(--brand-border)]">
                {list.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                    <span className={cn("min-w-0 flex-1 font-semibold", !item.is_available && "text-[var(--brand-text-muted)]")}>
                      {item.name}
                    </span>
                    <span className="w-24 text-right font-semibold tabular-nums">{formatPeso(item.price)}</span>
                    <button
                      type="button"
                      onClick={() => toggle(item)}
                      disabled={busyId === item.id}
                      aria-label={`${item.name}: ${item.is_available ? "available, mark sold out" : "sold out, mark available"}`}
                      className="disabled:opacity-50"
                    >
                      <Pill tone={item.is_available ? "green" : "gray"}>{item.is_available ? "Available" : "Sold out"}</Pill>
                    </button>
                    <span className="flex gap-1">
                      <Btn
                        size="sm"
                        aria-label={`Edit ${item.name}`}
                        onClick={() =>
                          setDraft({ id: item.id, name: item.name, category: item.category, price: String(item.price) })
                        }
                      >
                        <Pencil size={14} />
                      </Btn>
                      <Btn size="sm" variant="danger" aria-label={`Delete ${item.name}`} disabled={busyId === item.id} onClick={() => remove(item)}>
                        <Trash2 size={14} />
                      </Btn>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}

      {draft && (
        <Modal
          title={draft.id ? "Edit menu item" : "Add menu item"}
          error={error}
          onClose={() => {
            setDraft(null);
            setError("");
          }}
          footer={
            <>
              <Btn onClick={() => setDraft(null)}>Cancel</Btn>
              <Btn variant="primary" disabled={saving || !draft.name.trim() || !priceOk} onClick={save}>
                {saving ? "Saving…" : draft.id ? "Save changes" : "Add item"}
              </Btn>
            </>
          }
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.name.trim() && priceOk) save();
            }}
          >
            <Field label="Name">
              <input
                autoFocus
                maxLength={100}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className={inputClass}
                placeholder="e.g. Chicken adobo"
              />
            </Field>
            <Field label="Category" hint="Pick one or type a new one.">
              <input
                list="menu-categories"
                maxLength={60}
                value={draft.category}
                onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                className={inputClass}
                placeholder="Others"
              />
              <datalist id="menu-categories">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </Field>
            <Field label="Price (₱)">
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={draft.price}
                onChange={(e) => setDraft({ ...draft, price: e.target.value })}
                className={inputClass}
                placeholder="0.00"
              />
            </Field>
            <button type="submit" hidden />
          </form>
        </Modal>
      )}
    </AddonPage>
  );
}
