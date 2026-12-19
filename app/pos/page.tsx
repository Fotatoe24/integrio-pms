"use client";
// Restaurant POS: the cashier screen (new order) and the day's orders.
// Totals are worked out on the server from menu prices; the cart here only
// shows a preview.
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  CircleCheck,
  Minus,
  Plus,
  ReceiptText,
  Search,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { isOwnerRole } from "@/lib/roles";
import { useCurrentUser } from "@/lib/session";
import { useAccountSettings } from "@/lib/features";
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
  methodLabel,
  Modal,
  PAYMENT_METHODS,
  Pill,
  Stat,
} from "@/components/addon-ui";
import { SkeletonList } from "@/components/ui/Skeleton";

/* ── Types ─────────────────────────────────────────────────────── */

interface MenuItem {
  id: string;
  name: string;
  category: string;
  price: number;
  is_available: boolean;
}
interface OrderItem {
  id: string;
  name: string;
  unit_price: number;
  qty: number;
  line_total: number;
}
interface Order {
  id: string;
  order_no: number;
  order_type: "DINE_IN" | "TAKEOUT" | "ROOM";
  table_label: string | null;
  customer_name: string | null;
  /** A linked stay: an open tab on it is charged to the room. */
  bookingId: string | null;
  status: "OPEN" | "PAID" | "VOID";
  subtotal: number;
  discount: number;
  total: number;
  payment_method: string | null;
  receiver_id: string | null;
  notes: string | null;
  void_reason: string | null;
  created_by_name: string | null;
  createdAt: string;
  paidAt: string | null;
  items: OrderItem[];
}
interface Stay {
  id: string;
  guestName: string;
  unit: string | null;
}
interface PosData {
  date: string;
  today: string;
  menu: MenuItem[];
  orders: Order[];
  receivers: { id: string; name: string }[];
  inHouse: Stay[];
  stats: {
    salesToday: number;
    ordersToday: number;
    openTabs: { count: number; amount: number };
    topSeller: { name: string; qty: number } | null;
  };
}

const ORDER_TYPES = [
  { value: "DINE_IN", label: "Dine-in" },
  { value: "TAKEOUT", label: "Take-out" },
  { value: "ROOM", label: "Room service" },
] as const;
const typeLabel = (t: string) => ORDER_TYPES.find((o) => o.value === t)?.label ?? t;
const STATUS_TONE = { OPEN: "amber", PAID: "green", VOID: "gray" } as const;
const STATUS_LABEL = { OPEN: "Open tab", PAID: "Paid", VOID: "Void" } as const;

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" });

const emptyDetails = { orderType: "DINE_IN", tableLabel: "", customerName: "", bookingId: "", discount: "", notes: "" };

/* ── Page ──────────────────────────────────────────────────────── */

export default function PosPage() {
  const { posEnabled } = useAccountSettings();
  const user = useCurrentUser();
  const isOwner = isOwnerRole(user?.role);

  const [tab, setTab] = useState<"new" | "orders">("new");
  const [data, setData] = useState<PosData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [date, setDate] = useState(""); // "" = today (Manila)
  const [statusFilter, setStatusFilter] = useState("");

  // Cart
  const [cart, setCart] = useState<Map<string, number>>(new Map());
  const [details, setDetails] = useState(emptyDetails);
  const [addingTo, setAddingTo] = useState<Order | null>(null);
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);

  // Dialogs
  const [payFor, setPayFor] = useState<"cart" | Order | null>(null);
  const [voiding, setVoiding] = useState<Order | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Restaurant POS";
  }, []);

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    if (statusFilter) params.set("status", statusFilter);
    apiJson<PosData>(`/api/pos?${params}`).then(
      (d) => setData(d),
      (e) => setError(e.message)
    );
  }, [date, statusFilter]);

  useEffect(() => {
    if (posEnabled) load();
  }, [posEnabled, load]);

  const menu = useMemo(() => data?.menu ?? [], [data]);
  const menuById = useMemo(() => new Map(menu.map((m) => [m.id, m])), [menu]);
  const categories = useMemo(() => ["All", ...new Set(menu.filter((m) => m.is_available).map((m) => m.category))], [menu]);
  const receiverName = (id: string | null) => data?.receivers.find((r) => r.id === id)?.name ?? null;

  const q = search.trim().toLowerCase();
  const shownMenu = menu.filter(
    (m) => m.is_available && (category === "All" || m.category === category) && (!q || m.name.toLowerCase().includes(q))
  );

  const lines = [...cart.entries()]
    .map(([id, qty]) => ({ item: menuById.get(id), qty }))
    .filter((l): l is { item: MenuItem; qty: number } => !!l.item);
  const subtotal = lines.reduce((t, l) => t + Number(l.item.price) * l.qty, 0);
  const discount = Math.min(Math.max(0, Number(details.discount) || 0), subtotal);
  const total = subtotal - discount;

  function addToCart(id: string, delta = 1) {
    setCart((prev) => {
      const next = new Map(prev);
      const qty = Math.min(999, (next.get(id) ?? 0) + delta);
      if (qty <= 0) next.delete(id);
      else next.set(id, qty);
      return next;
    });
  }

  function resetCart() {
    setCart(new Map());
    setDetails(emptyDetails);
    setAddingTo(null);
  }

  function pickStay(bookingId: string) {
    const stay = data?.inHouse.find((s) => s.id === bookingId);
    setDetails((d) => ({
      ...d,
      bookingId,
      customerName: stay ? stay.guestName : d.customerName,
      tableLabel: stay?.unit ? stay.unit : d.tableLabel,
      orderType: stay && d.orderType === "DINE_IN" ? "ROOM" : d.orderType,
    }));
  }

  const cartItems = () => lines.map((l) => ({ menuItemId: l.item.id, qty: l.qty }));

  async function submitCart(pay?: { method: string; receiverId: string }) {
    if (lines.length === 0) return;
    setSaving(true);
    setError("");
    try {
      if (addingTo) {
        const { order } = await apiJson<{ order: Order }>("/api/pos", {
          method: "PATCH",
          json: { id: addingTo.id, action: "add_items", items: cartItems() },
        });
        setNotice(`Added to order #${order.order_no}. New total ${formatPeso(order.total)}.`);
      } else {
        const { order } = await apiJson<{ order: Order }>("/api/pos", {
          method: "POST",
          json: {
            items: cartItems(),
            orderType: details.orderType,
            tableLabel: details.tableLabel,
            customerName: details.customerName,
            bookingId: details.bookingId || undefined,
            discount: details.discount || 0,
            notes: details.notes,
            pay: pay ? { method: pay.method, receiverId: pay.receiverId || undefined } : undefined,
          },
        });
        const guest = order.customer_name || "the guest";
        setNotice(
          `Order #${order.order_no} ${
            order.status === "PAID"
              ? "paid"
              : order.bookingId
                ? `charged to ${guest}'s room. Settle it from the booking at checkout`
                : "saved as an open tab"
          } · ${formatPeso(order.total)}`
        );
      }
      resetCart();
      setPayFor(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the order.");
    }
    setSaving(false);
  }

  async function payOrder(order: Order, pay: { method: string; receiverId: string }) {
    setSaving(true);
    setError("");
    try {
      await apiJson("/api/pos", {
        method: "PATCH",
        json: { id: order.id, action: "pay", method: pay.method, receiverId: pay.receiverId || undefined },
      });
      setNotice(`Order #${order.order_no} marked paid.`);
      setPayFor(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not mark the order paid.");
    }
    setSaving(false);
  }

  async function voidOrder(order: Order, reason: string) {
    setSaving(true);
    setError("");
    try {
      await apiJson("/api/pos", { method: "PATCH", json: { id: order.id, action: "void", reason } });
      setNotice(`Order #${order.order_no} voided.`);
      setVoiding(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not void the order.");
    }
    setSaving(false);
  }

  const stats = data?.stats;

  return (
    <AddonPage
      feature="pos"
      title="Restaurant POS"
      subtitle="Take orders, keep open tabs for guests, and record payments."
    >
      <ErrorBanner message={error} onClose={() => setError("")} />
      {notice && (
        <div
          role="status"
          className="mb-4 flex items-center gap-2 rounded-xl border border-[var(--green)]/30 bg-[var(--green)]/10 px-4 py-3 text-sm font-semibold text-[var(--green)]"
        >
          <CircleCheck size={16} /> <span className="flex-1">{notice}</span>
          <button type="button" className="text-xs underline" onClick={() => setNotice("")}>
            Dismiss
          </button>
        </div>
      )}

      {/* Stats */}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Sales today" value={stats ? formatPeso(stats.salesToday) : "—"} note="Paid orders" />
        <Stat label="Orders today" value={stats?.ordersToday ?? "—"} note="Not counting voids" tone="var(--brand-text)" />
        <Stat
          label="Open tabs"
          value={stats ? formatPeso(stats.openTabs.amount) : "—"}
          note={stats ? `${stats.openTabs.count} unpaid, all dates` : undefined}
          tone="var(--amber)"
        />
        <Stat
          label="Top seller today"
          value={stats?.topSeller ? stats.topSeller.name : "—"}
          note={stats?.topSeller ? `× ${stats.topSeller.qty}` : "No sales yet"}
          tone="var(--brand-text)"
        />
      </div>

      {/* Tabs */}
      <div role="tablist" className="mb-4 inline-flex rounded-xl border border-[var(--line-2)] bg-[var(--brand-surface)] p-1">
        {(["new", "orders"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "rounded-lg px-4 py-1.5 text-sm font-semibold",
              tab === t ? "bg-[var(--brand-accent)] text-white" : "text-[var(--brand-text-muted)]"
            )}
          >
            {t === "new" ? (addingTo ? `Adding to #${addingTo.order_no}` : "New order") : "Orders"}
          </button>
        ))}
      </div>

      {!data ? (
        <SkeletonList rows={4} label="Loading POS" />
      ) : tab === "new" ? (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px]">
          {/* Menu */}
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap gap-2">
              <label className="relative min-w-[180px] flex-1">
                <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--brand-text-muted)]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search the menu"
                  aria-label="Search the menu"
                  className={cn(inputClass, "pl-10")}
                />
              </label>
            </div>
            <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
              {categories.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategory(c)}
                  aria-pressed={category === c}
                  className={cn(
                    "shrink-0 rounded-full border px-3 py-1 text-xs font-bold",
                    category === c
                      ? "border-[var(--brand-accent)] bg-[var(--brand-accent)] text-white"
                      : "border-[var(--line-2)] text-[var(--brand-text-muted)]"
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
            {menu.length === 0 ? (
              <EmptyState icon={<UtensilsCrossed size={20} />} title="The menu is empty">
                {isOwner ? "Add items under Add-ons → Menu first." : "Ask the owner to add menu items."}
              </EmptyState>
            ) : shownMenu.length === 0 ? (
              <EmptyState title="No available items match" />
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2.5">
                {shownMenu.map((m) => {
                  const inCart = cart.get(m.id) ?? 0;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => addToCart(m.id)}
                      aria-label={`Add ${m.name}, ${formatPeso(m.price)}`}
                      className={cn(
                        "relative flex min-h-[84px] flex-col justify-between rounded-xl border p-3 text-left transition-colors hover:border-[var(--brand-accent)]",
                        inCart ? "border-[var(--brand-accent)] bg-[var(--brand-accent)]/8" : "border-[var(--line-2)]"
                      )}
                    >
                      <span className="line-clamp-2 text-sm font-semibold leading-snug">{m.name}</span>
                      <span className="mt-2 text-sm font-bold text-[var(--brand-accent)]">{formatPeso(m.price)}</span>
                      {inCart > 0 && (
                        <span className="absolute right-2 top-2 grid min-w-6 place-items-center rounded-full bg-[var(--brand-accent)] px-1.5 text-xs font-bold text-white">
                          {inCart}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Cart */}
          <Card className="flex flex-col p-4 md:sticky md:top-4 md:self-start">
            <h2 className="mb-3 flex items-center gap-2 font-bold">
              <ShoppingBag size={18} /> {addingTo ? `Add to order #${addingTo.order_no}` : "Current order"}
            </h2>
            {addingTo && (
              <p className="mb-3 rounded-lg bg-[var(--bg-2)] px-3 py-2 text-xs text-[var(--brand-text-muted)]">
                {addingTo.customer_name || typeLabel(addingTo.order_type)} · now {formatPeso(addingTo.total)}.{" "}
                <button type="button" className="font-semibold underline" onClick={resetCart}>
                  Cancel
                </button>
              </p>
            )}

            {lines.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--brand-text-muted)]">Tap menu items to add them.</p>
            ) : (
              <ul className="mb-3 divide-y divide-[var(--brand-border)]">
                {lines.map(({ item, qty }) => (
                  <li key={item.id} className="flex items-center gap-2 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{item.name}</span>
                      <span className="text-xs text-[var(--brand-text-muted)]">{formatPeso(item.price)} each</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <Btn size="sm" className="w-8 px-0" aria-label={`One less ${item.name}`} onClick={() => addToCart(item.id, -1)}>
                        <Minus size={14} />
                      </Btn>
                      <span className="w-7 text-center text-sm font-bold tabular-nums">{qty}</span>
                      <Btn size="sm" className="w-8 px-0" aria-label={`One more ${item.name}`} onClick={() => addToCart(item.id, 1)}>
                        <Plus size={14} />
                      </Btn>
                    </span>
                    <span className="w-20 text-right text-sm font-semibold tabular-nums">
                      {formatPeso(Number(item.price) * qty)}
                    </span>
                    <button
                      type="button"
                      onClick={() => addToCart(item.id, -qty)}
                      aria-label={`Remove ${item.name}`}
                      className="text-[var(--brand-text-muted)] hover:text-[var(--danger)]"
                    >
                      <Trash2 size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {!addingTo && (
              <div className="mb-3 space-y-3 border-t border-[var(--brand-border)] pt-3">
                <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--line-2)] p-1" role="radiogroup" aria-label="Order type">
                  {ORDER_TYPES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      role="radio"
                      aria-checked={details.orderType === t.value}
                      onClick={() => setDetails({ ...details, orderType: t.value })}
                      className={cn(
                        "rounded-lg py-1.5 text-xs font-bold",
                        details.orderType === t.value ? "bg-[var(--brand-primary)] text-white" : "text-[var(--brand-text-muted)]"
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                {data.inHouse.length > 0 && (
                  <Field
                    label="Link to a stay (optional)"
                    hint={details.bookingId ? "Charge it to the room to add it to the guest's bill, or charge now." : undefined}
                  >
                    <select value={details.bookingId} onChange={(e) => pickStay(e.target.value)} className={inputClass}>
                      <option value="">No linked stay</option>
                      {data.inHouse.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.guestName}
                          {s.unit ? ` · ${s.unit}` : ""}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <Field label={details.orderType === "ROOM" ? "Unit" : "Table"}>
                    <input
                      value={details.tableLabel}
                      maxLength={60}
                      onChange={(e) => setDetails({ ...details, tableLabel: e.target.value })}
                      className={inputClass}
                      placeholder={details.orderType === "ROOM" ? "Unit" : "e.g. 4"}
                    />
                  </Field>
                  <Field label="Customer">
                    <input
                      value={details.customerName}
                      maxLength={100}
                      onChange={(e) => setDetails({ ...details, customerName: e.target.value })}
                      className={inputClass}
                      placeholder="Name"
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Discount (₱)">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.01"
                      value={details.discount}
                      onChange={(e) => setDetails({ ...details, discount: e.target.value })}
                      className={inputClass}
                      placeholder="0"
                    />
                  </Field>
                  <Field label="Notes">
                    <input
                      value={details.notes}
                      maxLength={500}
                      onChange={(e) => setDetails({ ...details, notes: e.target.value })}
                      className={inputClass}
                      placeholder="No onions…"
                    />
                  </Field>
                </div>
              </div>
            )}

            <dl className="mb-4 space-y-1 border-t border-[var(--brand-border)] pt-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-[var(--brand-text-muted)]">Subtotal</dt>
                <dd className="tabular-nums">{formatPeso(subtotal)}</dd>
              </div>
              {!addingTo && discount > 0 && (
                <div className="flex justify-between">
                  <dt className="text-[var(--brand-text-muted)]">Discount</dt>
                  <dd className="tabular-nums">− {formatPeso(discount)}</dd>
                </div>
              )}
              <div className="flex justify-between text-base font-extrabold">
                <dt>{addingTo ? "Adding" : "Total"}</dt>
                <dd className="tabular-nums">{formatPeso(addingTo ? subtotal : total)}</dd>
              </div>
            </dl>

            {addingTo ? (
              <Btn variant="primary" disabled={!lines.length || saving} onClick={() => submitCart()}>
                {saving ? "Saving…" : `Add to order #${addingTo.order_no}`}
              </Btn>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Btn disabled={!lines.length || saving} onClick={() => submitCart()}>
                  {details.bookingId ? "Charge to room" : "Save as open tab"}
                </Btn>
                <Btn variant="accent" disabled={!lines.length || saving} onClick={() => setPayFor("cart")}>
                  Charge {lines.length ? formatPeso(total) : ""}
                </Btn>
              </div>
            )}
          </Card>
        </div>
      ) : (
        /* Orders */
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={date || data.date}
              max={data.today}
              onChange={(e) => setDate(e.target.value || data.today)}
              aria-label="Orders on date"
              className={cn(inputClass, "w-auto")}
            />
            <div className="inline-flex rounded-xl border border-[var(--line-2)] bg-[var(--brand-surface)] p-1">
              {[
                ["", "All"],
                ["OPEN", "Open"],
                ["PAID", "Paid"],
                ["VOID", "Void"],
              ].map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={statusFilter === v}
                  onClick={() => setStatusFilter(v)}
                  className={cn(
                    "rounded-lg px-3 py-1 text-xs font-bold",
                    statusFilter === v ? "bg-[var(--brand-accent)] text-white" : "text-[var(--brand-text-muted)]"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <Card className="overflow-hidden">
            {data.orders.length === 0 ? (
              <EmptyState icon={<ReceiptText size={20} />} title="No orders for this day" />
            ) : (
              <ul className="divide-y divide-[var(--brand-border)]">
                {data.orders.map((o) => {
                  const open = openRow === o.id;
                  const summary = o.items.map((i) => `${i.qty}× ${i.name}`).join(", ");
                  const canVoid = o.status === "OPEN" || (o.status === "PAID" && isOwner);
                  return (
                    <li key={o.id} className={cn(o.status === "VOID" && "opacity-70")}>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
                        <button
                          type="button"
                          onClick={() => setOpenRow(open ? null : o.id)}
                          aria-expanded={open}
                          aria-label={`Order ${o.order_no} details`}
                          className="flex min-w-0 flex-1 items-start gap-2 text-left"
                        >
                          <ChevronDown
                            size={16}
                            className={cn("mt-1 shrink-0 text-[var(--brand-text-muted)] transition-transform", open && "rotate-180")}
                          />
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="font-bold">#{o.order_no}</span>
                              <span className="text-xs text-[var(--brand-text-muted)]">{timeOf(o.createdAt)}</span>
                              <Pill tone={STATUS_TONE[o.status]}>
                                {o.status === "OPEN" && o.bookingId ? "Charged to room" : STATUS_LABEL[o.status]}
                              </Pill>
                            </span>
                            <span className="block truncate text-sm">
                              {typeLabel(o.order_type)}
                              {o.table_label ? ` · ${o.table_label}` : ""}
                              {o.customer_name ? ` · ${o.customer_name}` : ""}
                            </span>
                            <span className="block truncate text-xs text-[var(--brand-text-muted)]">{summary}</span>
                          </span>
                        </button>
                        <span className="text-right">
                          <span className={cn("block font-bold tabular-nums", o.status === "VOID" && "line-through")}>
                            {formatPeso(o.total)}
                          </span>
                          <span className="block text-xs text-[var(--brand-text-muted)]">
                            {o.status === "PAID"
                              ? `${methodLabel(o.payment_method)}${receiverName(o.receiver_id) ? ` · ${receiverName(o.receiver_id)}` : ""}`
                              : o.created_by_name ?? ""}
                          </span>
                        </span>
                        <span className="flex w-full flex-wrap justify-end gap-1.5 sm:w-auto">
                          {o.status === "OPEN" && (
                            <>
                              <Btn
                                size="sm"
                                onClick={() => {
                                  setCart(new Map());
                                  setAddingTo(o);
                                  setTab("new");
                                }}
                              >
                                Add items
                              </Btn>
                              <Btn size="sm" variant="accent" onClick={() => setPayFor(o)}>
                                Mark paid
                              </Btn>
                            </>
                          )}
                          {canVoid && (
                            <Btn size="sm" variant="danger" onClick={() => setVoiding(o)}>
                              Void
                            </Btn>
                          )}
                        </span>
                      </div>
                      {open && (
                        <div className="bg-[var(--bg-2)] px-4 py-3 text-sm sm:px-12">
                          <ul className="space-y-1">
                            {o.items.map((i) => (
                              <li key={i.id} className="flex justify-between gap-3">
                                <span>
                                  {i.qty} × {i.name}{" "}
                                  <span className="text-xs text-[var(--brand-text-muted)]">@ {formatPeso(i.unit_price)}</span>
                                </span>
                                <span className="tabular-nums">{formatPeso(i.line_total)}</span>
                              </li>
                            ))}
                          </ul>
                          <div className="mt-2 space-y-0.5 border-t border-[var(--brand-border)] pt-2 text-xs text-[var(--brand-text-muted)]">
                            {Number(o.discount) > 0 && (
                              <p>
                                Subtotal {formatPeso(o.subtotal)} · discount {formatPeso(o.discount)}
                              </p>
                            )}
                            {o.created_by_name && <p>Taken by {o.created_by_name}</p>}
                            {o.paidAt && <p>Paid at {timeOf(o.paidAt)}</p>}
                            {o.notes && <p>Notes: {o.notes}</p>}
                            {o.void_reason && <p className="text-[var(--danger)]">Voided: {o.void_reason}</p>}
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}

      {payFor && data && (
        <PayDialog
          title={payFor === "cart" ? `Charge ${formatPeso(total)}` : `Mark order #${payFor.order_no} paid`}
          amount={payFor === "cart" ? total : payFor.total}
          receivers={data.receivers}
          saving={saving}
          error={error}
          onClose={() => {
            setPayFor(null);
            setError("");
          }}
          onPay={(pay) => (payFor === "cart" ? submitCart(pay) : payOrder(payFor, pay))}
        />
      )}
      {voiding && (
        <VoidDialog
          order={voiding}
          saving={saving}
          error={error}
          onClose={() => {
            setVoiding(null);
            setError("");
          }}
          onVoid={(r) => voidOrder(voiding, r)}
        />
      )}
    </AddonPage>
  );
}

/* ── Dialogs ───────────────────────────────────────────────────── */

function PayDialog({
  title,
  amount,
  receivers,
  saving,
  error,
  onClose,
  onPay,
}: {
  title: string;
  amount: number;
  receivers: { id: string; name: string }[];
  saving: boolean;
  error: string;
  onClose: () => void;
  onPay: (pay: { method: string; receiverId: string }) => void;
}) {
  const [method, setMethod] = useState("CASH");
  const [receiverId, setReceiverId] = useState("");
  return (
    <Modal
      title={title}
      error={error}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn variant="accent" disabled={saving} onClick={() => onPay({ method, receiverId })}>
            {saving ? "Saving…" : `Paid ${formatPeso(amount)}`}
          </Btn>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Payment method">
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Payment method">
            {PAYMENT_METHODS.map((m) => (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={method === m.value}
                onClick={() => setMethod(m.value)}
                className={cn(
                  "rounded-lg border py-2 text-xs font-bold",
                  method === m.value
                    ? "border-[var(--brand-accent)] bg-[var(--brand-accent)] text-white"
                    : "border-[var(--line-2)] text-[var(--brand-text-muted)]"
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Received by" hint={receivers.length ? undefined : "Owners can add receivers under Setup → Receivers."}>
          <select value={receiverId} onChange={(e) => setReceiverId(e.target.value)} className={inputClass}>
            <option value="">Not recorded</option>
            {receivers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}

function VoidDialog({
  order,
  saving,
  error,
  onClose,
  onVoid,
}: {
  order: Order;
  saving: boolean;
  error: string;
  onClose: () => void;
  onVoid: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Modal
      title={`Void order #${order.order_no}?`}
      error={error}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Keep order</Btn>
          <Btn variant="danger" disabled={saving || !reason.trim()} onClick={() => onVoid(reason.trim())}>
            {saving ? "Voiding…" : "Void order"}
          </Btn>
        </>
      }
    >
      <p className="mb-3 text-sm text-[var(--brand-text-muted)]">
        The order stays in the list, crossed out, and doesn&apos;t count toward sales.
      </p>
      <Field label="Reason">
        <input
          autoFocus
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
          className={inputClass}
          placeholder="e.g. Wrong order, customer left"
        />
      </Field>
    </Modal>
  );
}
