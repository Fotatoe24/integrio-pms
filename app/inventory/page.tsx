"use client";
// Inventory overview: stock everywhere, units against their par levels, the
// movement log and (owners, auditor) what supplies cost.
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRightLeft,
  Boxes,
  ChevronDown,
  ClipboardList,
  Download,
  PackageCheck,
  PackagePlus,
  Search,
  Shirt,
  TriangleAlert,
  WashingMachine,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { isOwnerRole } from "@/lib/roles";
import { useCurrentUser } from "@/lib/session";
import {
  AddonPage,
  Btn,
  Card,
  EmptyState,
  ErrorBanner,
  LoadError,
  Field,
  Pill,
  Stat,
  apiJson,
  formatPeso,
  inputClass,
} from "@/components/addon-ui";
import {
  DamageDialog,
  KindPill,
  MoveDialog,
  MovePill,
  buildLocations,
  locValue,
  type InvItem,
  type MoveMode,
} from "@/components/inventory-ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import {
  ITEM_KINDS,
  ITEM_KIND_LABEL,
  MOVEMENT_LABEL,
  MOVEMENT_TYPES,
  canCount,
  fmtManilaTime,
  fmtQty,
  type ItemKind,
  type LocationKind,
  type MovementType,
} from "@/lib/inventory";

interface Item extends InvItem {
  category: string;
  reorder_level: number;
  is_active: boolean;
}
interface Overview {
  items: Item[];
  locations: { id: string; kind: "STORAGE" | "LAUNDRY"; name: string; is_active: boolean }[];
  properties: { id: string; name: string }[];
  stock: { item_id: string; location_kind: LocationKind; location_id: string; qty: number }[];
  pars: { item_id: string; property_id: string; par_qty: number }[];
  lowStock: { itemId: string; storage: number; reorderLevel: number }[];
  unitShort: Record<string, { itemId: string; inUnit: number; par: number }[]>;
  unitsBelowPar: number;
  laundryTotal: number;
  nextCheckIn: Record<string, string>;
  today: string;
  value?: number;
  can: { seeCosts: boolean; manage: boolean; move: MovementType[] };
}

type Tab = "stock" | "units" | "movements" | "usage";

export default function InventoryPage() {
  const user = useCurrentUser();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>("stock");
  const [dialog, setDialog] = useState<
    | { mode: MoveMode; title?: string; from?: string; to?: string; lines?: { itemId: string; qty: number }[]; linens?: boolean }
    | { mode: "damage" }
    | null
  >(null);
  const [logKey, setLogKey] = useState(0);

  useEffect(() => {
    document.title = "Inventory";
  }, []);

  const load = useCallback(() => {
    apiJson<Overview>("/api/inventory").then(
      (d) => {
        setData(d);
        setError("");
      },
      (e) => setError(e.message)
    );
  }, []);
  useEffect(load, [load]);

  const locations = useMemo(() => (data ? buildLocations(data.locations, data.properties) : []), [data]);
  const qtyAt = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of data?.stock ?? []) m.set(`${s.item_id}|${s.location_kind}:${s.location_id}`, s.qty);
    return (itemId: string, loc: { kind: string; id: string }) => m.get(`${itemId}|${loc.kind}:${loc.id}`) ?? 0;
  }, [data]);

  function done(message: string) {
    setDialog(null);
    setNotice(message);
    load();
    setLogKey((k) => k + 1);
  }

  const can = data?.can;
  const move = can?.move ?? [];
  const activeItems = data?.items.filter((i) => i.is_active) ?? [];
  const firstStorage = locations.find((l) => l.kind === "STORAGE");
  const firstLaundry = locations.find((l) => l.kind === "LAUNDRY");

  return (
    <AddonPage
      feature="inventory"
      title="Inventory"
      subtitle="Supplies, linens and assets across storage, units and the laundry."
      actions={
        data && (
          <>
            {move.includes("RECEIVE") && (
              <Btn variant="primary" onClick={() => setDialog({ mode: "receive" })}>
                <PackagePlus size={16} /> Receive stock
              </Btn>
            )}
            {move.includes("TRANSFER") && (
              <Btn onClick={() => setDialog({ mode: "transfer" })}>
                <ArrowRightLeft size={16} /> Transfer
              </Btn>
            )}
            {move.includes("USE") && <Btn onClick={() => setDialog({ mode: "use" })}>Record use</Btn>}
            {move.includes("DAMAGED") && (
              <Btn onClick={() => setDialog({ mode: "damage" })}>
                <TriangleAlert size={16} /> Damaged / missing
              </Btn>
            )}
            {canCount(user?.role) && (
              <Link
                href="/inventory/count"
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--brand-border)] px-4 text-sm font-semibold hover:bg-[var(--bg-2)]"
              >
                <ClipboardList size={16} /> Stock count
              </Link>
            )}
          </>
        )
      }
    >
      <ErrorBanner message={data ? error : ""} onClose={() => setError("")} />
      {notice && (
        <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-[var(--green)]/30 bg-[var(--green)]/10 px-4 py-3 text-sm">
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice("")} className="text-xs font-semibold opacity-70 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}

      {!data ? (
        error ? <LoadError what="inventory" onRetry={load} /> : <SkeletonList rows={6} label="Loading inventory" />
      ) : (
        <>
          <div className={cn("mb-6 grid grid-cols-2 gap-3", can?.seeCosts ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
            <Stat label="Items tracked" value={activeItems.length} />
            <Stat
              label="Low stock"
              value={data.lowStock.length}
              tone={data.lowStock.length ? "var(--amber)" : "var(--green)"}
              note={data.lowStock.length ? "at or below reorder level" : "all above reorder level"}
            />
            <Stat
              label="Units below par"
              value={data.unitsBelowPar}
              tone={data.unitsBelowPar ? "var(--amber)" : "var(--green)"}
              note={`of ${data.properties.length} units`}
            />
            <Stat label="Linens at laundry" value={data.laundryTotal.toLocaleString("en-PH")} note="pieces" tone="var(--violet)" />
            {can?.seeCosts && <Stat label="Inventory value" value={formatPeso(data.value ?? 0)} note="at current cost" />}
          </div>

          <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-[var(--bg-2)] p-1" role="tablist">
            {(
              [
                ["stock", "Stock"],
                ["units", "Units"],
                ["movements", "Movements"],
                ...(can?.seeCosts ? [["usage", "Usage"]] : []),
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

          {activeItems.length === 0 ? (
            <Card>
              <EmptyState icon={<Boxes size={20} />} title="No items yet">
                {can?.manage ? (
                  <>
                    Add your first item in{" "}
                    <Link href="/inventory/items" className="font-semibold text-[var(--brand-accent)] underline">
                      Stock items
                    </Link>
                    .
                  </>
                ) : (
                  "The owner adds the items to track."
                )}
              </EmptyState>
            </Card>
          ) : tab === "stock" ? (
            <StockTab data={data} />
          ) : tab === "units" ? (
            <UnitsTab
              data={data}
              canRestock={move.includes("TRANSFER")}
              onDone={done}
              onError={setError}
              onLaundry={(unitId) =>
                setDialog({
                  mode: "transfer",
                  title: "Send dirty linens to laundry",
                  from: `UNIT:${unitId}`,
                  to: locValue(firstLaundry),
                  linens: true,
                  lines: data.items
                    .filter((i) => i.is_active && i.kind === "LINEN" && qtyAt(i.id, { kind: "UNIT", id: unitId }) > 0)
                    .map((i) => ({ itemId: i.id, qty: qtyAt(i.id, { kind: "UNIT", id: unitId }) })),
                })
              }
            />
          ) : tab === "movements" ? (
            <MovementsTab key={logKey} data={data} />
          ) : (
            <UsageTab />
          )}

          {move.includes("TRANSFER") && tab === "stock" && activeItems.some((i) => i.kind === "LINEN") && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Btn
                size="sm"
                onClick={() =>
                  setDialog({ mode: "transfer", title: "Send dirty linens to laundry", to: locValue(firstLaundry), linens: true })
                }
              >
                <Shirt size={14} /> Send dirty linens to laundry
              </Btn>
              <Btn
                size="sm"
                onClick={() =>
                  setDialog({
                    mode: "transfer",
                    title: "Back from laundry",
                    from: locValue(firstLaundry),
                    to: locValue(firstStorage),
                    linens: true,
                    lines: data.items
                      .filter((i) => i.is_active && i.kind === "LINEN" && firstLaundry && qtyAt(i.id, firstLaundry) > 0)
                      .map((i) => ({ itemId: i.id, qty: qtyAt(i.id, firstLaundry!) })),
                  })
                }
              >
                <WashingMachine size={14} /> Back from laundry
              </Btn>
            </div>
          )}
        </>
      )}

      {data && dialog && dialog.mode === "damage" && (
        <DamageDialog items={data.items} locations={locations} available={qtyAt} onClose={() => setDialog(null)} onDone={done} />
      )}
      {data && dialog && dialog.mode !== "damage" && (
        <MoveDialog
          mode={dialog.mode}
          title={dialog.title}
          items={data.items}
          locations={locations}
          showCost={!!can?.seeCosts && isOwnerRole(user?.role)}
          available={qtyAt}
          initialFrom={dialog.from}
          initialTo={dialog.to}
          initialLines={dialog.lines}
          itemFilter={
            dialog.linens ? (i) => i.kind === "LINEN" : dialog.mode === "use" ? (i) => i.kind === "CONSUMABLE" : undefined
          }
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
    </AddonPage>
  );
}

/* ── Stock ─────────────────────────────────────────────────────── */

function Filters({
  kind,
  setKind,
  category,
  setCategory,
  categories,
  query,
  setQuery,
  children,
}: {
  kind: string;
  setKind: (v: string) => void;
  category: string;
  setCategory: (v: string) => void;
  categories: string[];
  query: string;
  setQuery: (v: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <label className="relative min-w-48 flex-1">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search items…"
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
      {children}
    </div>
  );
}

function StockTab({ data }: { data: Overview }) {
  const [kind, setKind] = useState("");
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const storages = data.locations.filter((l) => l.kind === "STORAGE" && l.is_active);
  const low = new Set(data.lowStock.map((l) => l.itemId));
  const categories = [...new Set(data.items.map((i) => i.category))].sort();
  const q = new Map<string, number>();
  for (const s of data.stock) q.set(`${s.item_id}|${s.location_kind}|${s.location_id}`, s.qty);
  const sum = (itemId: string, kindOf: LocationKind) =>
    data.stock.filter((s) => s.item_id === itemId && s.location_kind === kindOf).reduce((t, s) => t + s.qty, 0);
  const parOf = new Map(data.pars.map((p) => [`${p.item_id}|${p.property_id}`, p.par_qty]));

  const rows = data.items.filter(
    (i) =>
      (i.is_active || data.stock.some((s) => s.item_id === i.id && s.qty > 0)) &&
      (!kind || i.kind === kind) &&
      (!category || i.category === category) &&
      (!lowOnly || low.has(i.id)) &&
      i.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <>
      <Filters {...{ kind, setKind, category, setCategory, categories, query, setQuery }}>
        <label className="flex h-10 items-center gap-2 rounded-xl border border-[var(--brand-border)] px-3 text-sm font-semibold">
          <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} className="size-4" />
          Low stock only
        </label>
      </Filters>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-[var(--brand-border)] text-left text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                <th className="sticky left-0 bg-[var(--brand-surface)] px-4 py-3">Item</th>
                {storages.map((s) => (
                  <th key={s.id} className="px-3 py-3 text-right">
                    {s.name}
                  </th>
                ))}
                <th className="px-3 py-3 text-right">Laundry</th>
                <th className="px-3 py-3 text-right">In units</th>
                <th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={storages.length + 4} className="px-4 py-10 text-center text-[var(--brand-text-muted)]">
                    {lowOnly ? "Nothing is low on stock." : "No items match."}
                  </td>
                </tr>
              )}
              {rows.map((i) => {
                const inUnits = sum(i.id, "UNIT");
                const laundry = sum(i.id, "LAUNDRY");
                const total = sum(i.id, "STORAGE") + laundry + inUnits;
                const isOpen = open === i.id;
                return (
                  <Fragment key={i.id}>
                    <tr className="border-b border-[var(--brand-border)] last:border-0">
                      <td className="sticky left-0 bg-[var(--brand-surface)] px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => setOpen(isOpen ? null : i.id)}
                          aria-expanded={isOpen}
                          className="flex items-center gap-2 text-left"
                        >
                          <ChevronDown size={15} className={cn("shrink-0 text-[var(--brand-text-muted)] transition-transform", isOpen && "rotate-180")} />
                          <span>
                            <span className="font-semibold">{i.name}</span>
                            <span className="ml-2 inline-flex gap-1 align-middle">
                              <KindPill kind={i.kind as ItemKind} />
                              {low.has(i.id) && <Pill tone="amber">Low</Pill>}
                              {!i.is_active && <Pill>Inactive</Pill>}
                            </span>
                          </span>
                        </button>
                      </td>
                      {storages.map((s) => {
                        const v = q.get(`${i.id}|STORAGE|${s.id}`) ?? 0;
                        return (
                          <td key={s.id} className={cn("px-3 py-2.5 text-right tabular-nums", low.has(i.id) && "font-bold text-[var(--amber)]")}>
                            {v}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 text-right tabular-nums">{laundry}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inUnits}</td>
                      <td className="px-4 py-2.5 text-right font-bold tabular-nums">{fmtQty(total, i.uom)}</td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b border-[var(--brand-border)] bg-[var(--brand-bg)]">
                        <td colSpan={storages.length + 4} className="px-4 py-3">
                          {data.properties.length === 0 ? (
                            <p className="text-xs text-[var(--brand-text-muted)]">No units yet.</p>
                          ) : (
                            <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                              {data.properties.map((p) => {
                                const have = q.get(`${i.id}|UNIT|${p.id}`) ?? 0;
                                const par = parOf.get(`${i.id}|${p.id}`);
                                const below = par !== undefined && have < par;
                                return (
                                  <li key={p.id} className="flex justify-between gap-2 rounded-lg bg-[var(--brand-surface)] px-3 py-1.5 text-xs">
                                    <span className="truncate font-semibold">{p.name}</span>
                                    <span className={cn("tabular-nums", below && "font-bold text-[var(--danger)]")}>
                                      {have}
                                      {par !== undefined ? ` / ${par}` : ""}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

/* ── Units ─────────────────────────────────────────────────────── */

function UnitsTab({
  data,
  canRestock,
  onDone,
  onError,
  onLaundry,
}: {
  data: Overview;
  canRestock: boolean;
  onDone: (m: string) => void;
  onError: (m: string) => void;
  onLaundry: (unitId: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const itemOf = new Map(data.items.map((i) => [i.id, i]));
  const parred = new Set(data.pars.map((p) => p.property_id));
  const hasLinens = data.items.some((i) => i.kind === "LINEN");

  const units = [...data.properties].sort((a, b) => {
    const x = data.nextCheckIn[a.id];
    const y = data.nextCheckIn[b.id];
    if (x && y) return x.localeCompare(y);
    if (x || y) return x ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  async function restock(unitId: string, name: string) {
    setBusy(unitId);
    try {
      const r = await apiJson<{
        moved: { name: string; qty: number; uom: string }[];
        short: { name: string; need: number; have: number }[];
      }>("/api/inventory/unit", { method: "POST", json: { propertyId: unitId, action: "restock_to_par" } });
      const parts = [
        r.moved.length ? `${name} restocked: ${r.moved.map((m) => `${m.qty} ${m.name}`).join(", ")}.` : `${name}: nothing could be moved.`,
        r.short.length ? `Short in storage: ${r.short.map((s) => `${s.name} (need ${s.need}, have ${s.have})`).join(", ")}.` : "",
      ];
      onDone(parts.filter(Boolean).join(" "));
    } catch (e) {
      onError(e instanceof Error ? e.message : "Couldn't restock.");
    }
    setBusy(null);
  }

  if (!data.pars.length) {
    return (
      <Card>
        <EmptyState icon={<PackageCheck size={20} />} title="No par levels yet">
          Set par levels so units can be restocked in one tap
          {data.can.manage && (
            <>
              {" "}
              in{" "}
              <Link href="/inventory/items?tab=pars" className="font-semibold text-[var(--brand-accent)] underline">
                Stock items
              </Link>
            </>
          )}
          .
        </EmptyState>
      </Card>
    );
  }

  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {units.map((u) => {
        const short = data.unitShort[u.id] ?? [];
        const next = data.nextCheckIn[u.id];
        const nextDay = next ? new Date(next).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }) : null;
        const urgent = nextDay === data.today && short.length > 0;
        return (
          <Card key={u.id} className={cn("flex flex-col p-4", urgent && "border-[var(--amber)]")}>
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate font-bold">{u.name}</h3>
                <p className={cn("text-xs", urgent ? "font-bold text-[var(--amber)]" : "text-[var(--brand-text-muted)]")}>
                  {next
                    ? `Next check-in ${nextDay === data.today ? "today" : new Date(next).toLocaleDateString("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" })}, ${new Date(next).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" })}`
                    : "No upcoming check-in"}
                </p>
              </div>
              {!parred.has(u.id) ? <Pill>No pars</Pill> : short.length ? <Pill tone="amber">{short.length} short</Pill> : <Pill tone="green">At par</Pill>}
            </div>
            {short.length > 0 && (
              <ul className="mb-3 space-y-1 text-sm">
                {short.map((s) => {
                  const it = itemOf.get(s.itemId);
                  return (
                    <li key={s.itemId} className="flex justify-between gap-2">
                      <span className="truncate">{it?.name}</span>
                      <span className="font-semibold tabular-nums text-[var(--danger)]">
                        {s.inUnit} / {s.par}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {canRestock && (
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                {short.length > 0 && (
                  <Btn size="sm" variant="accent" disabled={busy === u.id} onClick={() => restock(u.id, u.name)}>
                    {busy === u.id ? "Restocking…" : "Restock to par"}
                  </Btn>
                )}
                {hasLinens && (
                  <Btn size="sm" onClick={() => onLaundry(u.id)}>
                    <Shirt size={14} /> Linens to laundry
                  </Btn>
                )}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

/* ── Movements ─────────────────────────────────────────────────── */

interface Movement {
  id: string;
  createdAt: string;
  type: MovementType;
  itemName: string;
  uom: string;
  qty: number;
  fromName: string | null;
  toName: string | null;
  bookingId: string | null;
  guestName: string | null;
  reason: string | null;
  supplier: string | null;
  by: string | null;
  cost?: number;
}

function MovementsTab({ data }: { data: Overview }) {
  const [filters, setFilters] = useState({ from: "", to: "", itemId: "", type: "", location: "", userId: "" });
  const [page, setPage] = useState(1);
  const [res, setRes] = useState<{ movements: Movement[]; total: number; pageSize: number; people: { id: string; name: string }[] } | null>(null);
  const [error, setError] = useState("");
  const locations = buildLocations(
    data.locations.map((l) => ({ ...l, is_active: true })),
    data.properties
  );

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (filters.from) p.set("from", filters.from);
    if (filters.to) p.set("to", filters.to);
    if (filters.itemId) p.set("itemId", filters.itemId);
    if (filters.type) p.set("type", filters.type);
    if (filters.userId) p.set("userId", filters.userId);
    if (filters.location) {
      const i = filters.location.indexOf(":");
      p.set("locationKind", filters.location.slice(0, i));
      p.set("locationId", filters.location.slice(i + 1));
    }
    return p;
  }, [filters]);

  useEffect(() => {
    let live = true;
    const p = new URLSearchParams(params);
    p.set("page", String(page));
    apiJson<typeof res & object>(`/api/inventory/movements?${p}`).then(
      (d) => live && (setRes(d), setError("")),
      (e) => live && setError(e.message)
    );
    return () => {
      live = false;
    };
  }, [params, page]);

  const set = (k: keyof typeof filters) => (v: string) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };
  const pages = res ? Math.max(1, Math.ceil(res.total / res.pageSize)) : 1;
  const costs = data.can.seeCosts;

  return (
    <>
      <div className="mb-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Field label="From">
          <input type="date" value={filters.from} onChange={(e) => set("from")(e.target.value)} className={inputClass} />
        </Field>
        <Field label="To">
          <input type="date" value={filters.to} onChange={(e) => set("to")(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Item">
          <select value={filters.itemId} onChange={(e) => set("itemId")(e.target.value)} className={inputClass}>
            <option value="">All items</option>
            {data.items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Type">
          <select value={filters.type} onChange={(e) => set("type")(e.target.value)} className={inputClass}>
            <option value="">All types</option>
            {MOVEMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {MOVEMENT_LABEL[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Location">
          <select value={filters.location} onChange={(e) => set("location")(e.target.value)} className={inputClass}>
            <option value="">Anywhere</option>
            {locations.map((l) => (
              <option key={locValue(l)} value={locValue(l)}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Person">
          <select value={filters.userId} onChange={(e) => set("userId")(e.target.value)} className={inputClass}>
            <option value="">Everyone</option>
            {(res?.people ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm text-[var(--brand-text-muted)]">{res ? `${res.total.toLocaleString("en-PH")} movements` : " "}</p>
        {costs && (
          <a
            href={`/api/inventory/movements?${new URLSearchParams([...params, ["format", "csv"]])}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[var(--brand-border)] px-3 text-xs font-semibold hover:bg-[var(--bg-2)]"
          >
            <Download size={14} /> Export CSV
          </a>
        )}
      </div>
      <ErrorBanner message={error} />
      <Card className="overflow-hidden">
        {!res ? (
          <SkeletonList rows={5} label="Loading movements" />
        ) : res.movements.length === 0 ? (
          <EmptyState title="No movements match" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-[var(--brand-border)] text-left text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                  <th className="px-4 py-3">Time</th>
                  <th className="px-3 py-3">Type</th>
                  <th className="px-3 py-3">Item</th>
                  <th className="px-3 py-3 text-right">Qty</th>
                  <th className="px-3 py-3">From → to</th>
                  <th className="px-3 py-3">Reason / stay</th>
                  <th className="px-3 py-3">By</th>
                  {costs && <th className="px-4 py-3 text-right">Cost</th>}
                </tr>
              </thead>
              <tbody>
                {res.movements.map((m) => (
                  <tr key={m.id} className="border-b border-[var(--brand-border)] align-top last:border-0">
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-[var(--brand-text-muted)]">{fmtManilaTime(m.createdAt)}</td>
                    <td className="px-3 py-2.5">
                      <MovePill type={m.type} />
                    </td>
                    <td className="px-3 py-2.5 font-semibold">{m.itemName}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{fmtQty(m.qty, m.uom)}</td>
                    <td className="px-3 py-2.5">
                      {m.fromName ?? "—"} → {m.toName ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      {m.reason && <div>{m.reason}</div>}
                      {m.supplier && <div className="text-[var(--brand-text-muted)]">Supplier: {m.supplier}</div>}
                      {m.guestName && (
                        <Link href="/dashboard/bookings" className="font-semibold text-[var(--brand-accent)] underline">
                          {m.guestName}&apos;s stay
                        </Link>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs">{m.by ?? "—"}</td>
                    {costs && <td className="px-4 py-2.5 text-right tabular-nums">{formatPeso(m.cost ?? 0)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-center gap-2 text-sm">
          <Btn size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Btn>
          <span className="tabular-nums text-[var(--brand-text-muted)]">
            Page {page} of {pages}
          </span>
          <Btn size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Btn>
        </div>
      )}
    </>
  );
}

/* ── Usage ─────────────────────────────────────────────────────── */

interface Usage {
  month: string;
  lines: { itemId: string; name: string; uom: string; used: number; damaged: number; missing: number; qty: number; cost: number }[];
  total: number;
  lastMonthTotal: number;
  checkouts: number;
  costPerStay: number | null;
}

function UsageTab() {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }).slice(0, 7));
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    let live = true;
    apiJson<{ usage: Usage }>(`/api/inventory?usage=${month}`).then(
      (d) => live && (setUsage(d.usage), setError("")),
      (e) => live && setError(e.message)
    );
    return () => {
      live = false;
    };
  }, [month]);

  const change = usage && usage.lastMonthTotal > 0 ? ((usage.total - usage.lastMonthTotal) / usage.lastMonthTotal) * 100 : null;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Month">
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={cn(inputClass, "w-auto")} />
        </Field>
      </div>
      <ErrorBanner message={error} />
      {!usage ? (
        <SkeletonList rows={4} label="Loading usage" />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat
              label="Supplies cost"
              value={formatPeso(usage.total)}
              note={
                change === null
                  ? `Last month ${formatPeso(usage.lastMonthTotal)}`
                  : `${change >= 0 ? "▲" : "▼"} ${Math.abs(change).toFixed(0)}% vs last month (${formatPeso(usage.lastMonthTotal)})`
              }
            />
            <Stat label="Checkouts" value={usage.checkouts} note="stays that ended this month" />
            <Stat
              label="Cost per stay"
              value={usage.costPerStay === null ? "—" : formatPeso(usage.costPerStay)}
              note="used, damaged and missing ÷ checkouts"
            />
          </div>
          <Card className="overflow-hidden">
            {usage.lines.length === 0 ? (
              <EmptyState title="Nothing used up, damaged or missing this month" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="border-b border-[var(--brand-border)] text-left text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                      <th className="px-4 py-3">Item</th>
                      <th className="px-3 py-3 text-right">Used</th>
                      <th className="px-3 py-3 text-right">Damaged</th>
                      <th className="px-3 py-3 text-right">Missing</th>
                      <th className="px-4 py-3 text-right">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.lines.map((l) => (
                      <tr key={l.itemId} className="border-b border-[var(--brand-border)] last:border-0">
                        <td className="px-4 py-2.5 font-semibold">{l.name}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{l.used ? fmtQty(l.used, l.uom) : "—"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{l.damaged ? fmtQty(l.damaged, l.uom) : "—"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{l.missing ? fmtQty(l.missing, l.uom) : "—"}</td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums">{formatPeso(l.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}
