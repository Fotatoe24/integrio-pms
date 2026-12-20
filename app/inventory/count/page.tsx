"use client";
// Stock counts. Whoever counts doesn't see what the system expects (a blind
// count); the owner then reviews the differences and applies or discards.
import { useConfirm } from "@/components/feedback";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, ClipboardList, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { isOwnerRole } from "@/lib/roles";
import { useCurrentUser } from "@/lib/session";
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
  inputClass,
  type PillTone,
} from "@/components/addon-ui";
import { KindPill, LocationSelect, Stepper, buildLocations, parseLoc } from "@/components/inventory-ui";
import { SkeletonList } from "@/components/ui/Skeleton";
import { fmtManilaTime, fmtQty, type ItemKind } from "@/lib/inventory";

type Status = "DRAFT" | "SUBMITTED" | "APPLIED" | "DISCARDED";
interface CountRow {
  id: string;
  location_kind: string;
  location_id: string;
  locationName: string;
  status: Status;
  counted_by_name: string | null;
  createdAt: string;
  submitted_at: string | null;
  applied_at: string | null;
  differences: number | null;
}
interface CountList {
  counts: CountRow[];
  locations: { id: string; kind: "STORAGE" | "LAUNDRY"; name: string; is_active: boolean }[];
  properties: { id: string; name: string }[];
}
interface Line {
  itemId: string;
  name: string;
  kind: ItemKind;
  uom: string;
  countedQty: number | null;
  appliedDelta: number | null;
  expectedQty?: number;
  currentQty?: number;
}
interface CountDetail {
  count: CountRow;
  lines: Line[];
  blind: boolean;
  canEdit: boolean;
  canApply: boolean;
  items: { id: string; name: string; uom: string; kind: ItemKind }[];
}

const STATUS_TONE: Record<Status, PillTone> = { DRAFT: "amber", SUBMITTED: "blue", APPLIED: "green", DISCARDED: "gray" };
const STATUS_LABEL: Record<Status, string> = { DRAFT: "Counting", SUBMITTED: "To review", APPLIED: "Applied", DISCARDED: "Discarded" };

function setUrlId(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("id", id);
  else url.searchParams.delete("id");
  window.history.replaceState(null, "", url);
}

export default function StockCountPage() {
  const user = useCurrentUser();
  const owner = isOwnerRole(user?.role);
  const [list, setList] = useState<CountList | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    document.title = "Stock count";
    const id = new URL(window.location.href).searchParams.get("id");
    if (id) queueMicrotask(() => setOpenId(id));
  }, []);

  const loadList = useCallback(() => {
    apiJson<CountList>("/api/inventory/counts").then(
      (d) => {
        setList(d);
        setError("");
      },
      (e) => setError(e.message)
    );
  }, []);
  useEffect(loadList, [loadList]);

  function open(id: string | null) {
    setOpenId(id);
    setUrlId(id);
    if (!id) loadList();
  }

  const active = list?.counts.filter((c) => c.status === "DRAFT" || c.status === "SUBMITTED") ?? [];
  const past = list?.counts.filter((c) => c.status === "APPLIED" || c.status === "DISCARDED") ?? [];

  return (
    <AddonPage
      feature="inventory"
      title="Stock count"
      subtitle={owner ? "Count what's really there, then review and apply the differences." : "Count what's really on the shelf. The owner reviews it after."}
      actions={
        !openId && (
          <Btn variant="primary" onClick={() => setStarting(true)} disabled={!list}>
            <Plus size={16} /> Start a count
          </Btn>
        )
      }
    >
      <ErrorBanner message={list ? error : ""} onClose={() => setError("")} />
      {notice && (
        <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-[var(--green)]/30 bg-[var(--green)]/10 px-4 py-3 text-sm">
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice("")} className="text-xs font-semibold opacity-70 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}

      {openId ? (
        <CountSheet
          key={openId}
          id={openId}
          onBack={() => open(null)}
          onClosed={(m) => {
            setNotice(m);
            open(null);
          }}
        />
      ) : !list ? (
        error ? <LoadError what="counts" onRetry={loadList} /> : <SkeletonList rows={4} label="Loading counts" />
      ) : (
        <>
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">In progress</h2>
          <Card className="mb-6">
            {active.length === 0 ? (
              <EmptyState icon={<ClipboardList size={20} />} title="No count in progress">
                Start one for a storeroom, the laundry or a unit. Counting once a month keeps the numbers honest.
              </EmptyState>
            ) : (
              <CountTable rows={active} onOpen={open} />
            )}
          </Card>
          {past.length > 0 && (
            <>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">Past counts</h2>
              <Card>
                <CountTable rows={past} onOpen={open} />
              </Card>
            </>
          )}
        </>
      )}

      {starting && list && (
        <StartDialog
          list={list}
          onClose={() => setStarting(false)}
          onStarted={(id) => {
            setStarting(false);
            open(id);
          }}
        />
      )}
    </AddonPage>
  );
}

function CountTable({ rows, onOpen }: { rows: CountRow[]; onOpen: (id: string) => void }) {
  return (
    <ul className="divide-y divide-[var(--brand-border)]">
      {rows.map((c) => (
        <li key={c.id}>
          <button type="button" onClick={() => onOpen(c.id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-[var(--bg-2)]">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{c.locationName}</span>
              <span className="block text-xs text-[var(--brand-text-muted)]">
                Started {fmtManilaTime(c.createdAt)}
                {c.counted_by_name ? ` by ${c.counted_by_name}` : ""}
              </span>
            </span>
            {c.differences !== null && (
              <span className="text-xs text-[var(--brand-text-muted)]">
                {c.differences === 0 ? "No differences" : `${c.differences} ${c.differences === 1 ? "difference" : "differences"}`}
              </span>
            )}
            <Pill tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Pill>
          </button>
        </li>
      ))}
    </ul>
  );
}

function StartDialog({ list, onClose, onStarted }: { list: CountList; onClose: () => void; onStarted: (id: string) => void }) {
  const locations = useMemo(() => buildLocations(list.locations, list.properties), [list]);
  const [loc, setLoc] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [existing, setExisting] = useState<string | null>(null);

  async function start() {
    const l = parseLoc(loc);
    if (!l) return setError("Pick where you're counting.");
    setBusy(true);
    setError("");
    setExisting(null);
    try {
      const r = await apiJson<{ count: { id: string } }>("/api/inventory/counts", {
        method: "POST",
        json: { locationKind: l.kind, locationId: l.id },
      });
      onStarted(r.count.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't start the count.");
      if (e instanceof ApiError && e.status === 409) {
        const id = (e.data as { countId?: string } | undefined)?.countId;
        if (id) setExisting(id);
      }
    }
    setBusy(false);
  }

  return (
    <Modal
      title="Start a count"
      error={error}
      onClose={onClose}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          {existing ? (
            <Btn variant="primary" onClick={() => onStarted(existing)}>
              Open that count
            </Btn>
          ) : (
            <Btn variant="primary" disabled={busy || !loc} onClick={start}>
              {busy ? "Starting…" : "Start counting"}
            </Btn>
          )}
        </>
      }
    >
      <Field label="Where are you counting?">
        <LocationSelect value={loc} onChange={(v) => (setLoc(v), setExisting(null))} options={locations} placeholder="Pick a location…" ariaLabel="Location to count" />
      </Field>
      <p className="mt-3 text-xs text-[var(--brand-text-muted)]">
        The list starts with every item kept there. Count what you see; you can add items that turn up.
      </p>
    </Modal>
  );
}

function CountSheet({ id, onBack, onClosed }: { id: string; onBack: () => void; onClosed: (m: string) => void }) {
  const ask = useConfirm();
  const [detail, setDetail] = useState<CountDetail | null>(null);
  const [counted, setCounted] = useState<Map<string, number | null>>(new Map());
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [adding, setAdding] = useState("");

  const load = useCallback(() => {
    apiJson<CountDetail>(`/api/inventory/counts?id=${encodeURIComponent(id)}`).then(
      (d) => {
        setDetail(d);
        setCounted(new Map(d.lines.map((l) => [l.itemId, l.countedQty])));
        setDirty(false);
        setError("");
      },
      (e) => setError(e instanceof ApiError && e.status === 404 ? "That count doesn't exist anymore." : e.message)
    );
  }, [id]);
  useEffect(load, [load]);

  // Don't lose a half-done count to a closed tab.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (!detail) {
    return (
      <>
        <BackLink onBack={onBack} />
        <ErrorBanner message={error} />
        {!error && <SkeletonList rows={6} label="Loading count" />}
      </>
    );
  }

  const { count, canEdit, canApply, blind } = detail;
  const lines = detail.lines;
  const set = (itemId: string, v: number | null) => {
    setCounted((m) => new Map(m).set(itemId, v));
    setDirty(true);
  };
  const remaining = lines.filter((l) => counted.get(l.itemId) === null || counted.get(l.itemId) === undefined).length;
  const addable = detail.items.filter((i) => !lines.some((l) => l.itemId === i.id));

  async function save(quiet = false) {
    setBusy("save");
    try {
      await apiJson("/api/inventory/counts", {
        method: "PATCH",
        json: { id, action: "save", lines: lines.map((l) => ({ itemId: l.itemId, countedQty: counted.get(l.itemId) ?? null })) },
      });
      setDirty(false);
      setSavedAt(new Date().toISOString());
      setError("");
      if (!quiet) load();
      setBusy(null);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
      setBusy(null);
      return false;
    }
  }

  async function addItem() {
    if (!adding) return;
    setBusy("add");
    try {
      await apiJson("/api/inventory/counts", {
        method: "PATCH",
        json: {
          id,
          action: "save",
          lines: [...lines.map((l) => ({ itemId: l.itemId, countedQty: counted.get(l.itemId) ?? null })), { itemId: adding, countedQty: null }],
        },
      });
      setAdding("");
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add the item.");
    }
    setBusy(null);
  }

  async function act(action: "submit" | "apply" | "discard") {
    if (action === "discard" && !(await ask({ title: "Discard this count?", body: "Stock stays as it is. The counted numbers are thrown away.", confirmLabel: "Discard count", cancelLabel: "Keep counting", danger: true }))) return;
    if (canEdit && dirty && !(await save(true))) return;
    setBusy(action);
    try {
      const r = await apiJson<{ adjusted?: { name: string; delta: number }[]; failed?: { name: string; error: string }[] }>(
        "/api/inventory/counts",
        { method: "PATCH", json: { id, action } }
      );
      if (action === "submit") onClosed(`Count for ${count.locationName} submitted for review.`);
      else if (action === "discard") onClosed(`Count for ${count.locationName} discarded.`);
      else {
        const adj = r.adjusted ?? [];
        const failed = r.failed ?? [];
        onClosed(
          [
            adj.length
              ? `Applied: ${adj.map((a) => `${a.name} ${a.delta > 0 ? "+" : ""}${a.delta}`).join(", ")}.`
              : "Applied: the count matched the system.",
            failed.length ? `Not adjusted: ${failed.map((f) => `${f.name} (${f.error})`).join(", ")}.` : "",
          ]
            .filter(Boolean)
            .join(" ")
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't do that.");
      setBusy(null);
    }
  }

  const closed = count.status === "APPLIED" || count.status === "DISCARDED";
  const showDiff = !blind;

  return (
    <>
      <BackLink onBack={onBack} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold">{count.locationName}</h2>
        <Pill tone={STATUS_TONE[count.status]}>{STATUS_LABEL[count.status]}</Pill>
        <span className="text-xs text-[var(--brand-text-muted)]">
          Started {fmtManilaTime(count.createdAt)}
          {count.counted_by_name ? ` by ${count.counted_by_name}` : ""}
        </span>
      </div>
      <ErrorBanner message={error} onClose={() => setError("")} />
      {blind && count.status === "SUBMITTED" && (
        <p className="mb-4 rounded-xl bg-[var(--blue)]/10 px-4 py-3 text-sm">Submitted. The owner will review it and update stock.</p>
      )}

      <Card className="overflow-hidden">
        {lines.length === 0 ? (
          <EmptyState title="Nothing is kept here yet">Add the items you find below.</EmptyState>
        ) : (
          <ul className="divide-y divide-[var(--brand-border)]">
            {lines.map((l) => {
              const v = counted.get(l.itemId) ?? null;
              const base = l.appliedDelta !== null ? null : l.currentQty ?? l.expectedQty;
              const diff = showDiff && v !== null && base !== undefined && base !== null ? v - base : l.appliedDelta;
              return (
                <li key={l.itemId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">{l.name}</span>
                      <KindPill kind={l.kind} />
                    </div>
                    {showDiff && (
                      <div className="text-xs text-[var(--brand-text-muted)]">
                        {l.expectedQty !== undefined && `Expected ${fmtQty(l.expectedQty, l.uom)}`}
                        {l.currentQty !== undefined && l.currentQty !== l.expectedQty && ` · now ${l.currentQty}`}
                      </div>
                    )}
                  </div>
                  {showDiff && diff !== null && diff !== undefined && (
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums",
                        diff === 0 ? "bg-[var(--green)]/10 text-[var(--green)]" : diff < 0 ? "bg-[var(--danger)]/10 text-[var(--danger)]" : "bg-[var(--violet)]/10 text-[var(--violet)]"
                      )}
                    >
                      {diff === 0 ? "Matches" : `${diff > 0 ? "+" : ""}${diff}`}
                    </span>
                  )}
                  {canEdit ? (
                    <div className="flex items-center gap-2">
                      {v === null && (
                        <button
                          type="button"
                          onClick={() => set(l.itemId, 0)}
                          className="h-11 rounded-xl border border-dashed border-[var(--brand-border)] px-3 text-xs font-semibold text-[var(--brand-text-muted)]"
                        >
                          None here
                        </button>
                      )}
                      <Stepper value={v ?? 0} onChange={(n) => set(l.itemId, n)} label={`${l.name} counted`} max={100000} />
                    </div>
                  ) : (
                    <span className="min-w-20 text-right font-bold tabular-nums">{v === null ? "—" : fmtQty(v, l.uom)}</span>
                  )}
                  {canEdit && v === null && <span className="w-full text-xs text-[var(--amber)] sm:w-auto">Not counted</span>}
                </li>
              );
            })}
          </ul>
        )}
        {canEdit && addable.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--brand-border)] bg-[var(--brand-bg)] px-4 py-3">
            <select value={adding} onChange={(e) => setAdding(e.target.value)} className={cn(inputClass, "w-auto min-w-48 flex-1")} aria-label="Add an item">
              <option value="">Found something else? Add an item…</option>
              {addable.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
            <Btn size="sm" disabled={!adding || busy !== null} onClick={addItem}>
              <Plus size={14} /> Add
            </Btn>
          </div>
        )}
      </Card>

      {!closed && (canEdit || canApply) && (
        <div className="sticky bottom-3 z-10 mt-3 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-surface)] p-3 shadow-[var(--shadow)]">
          <span className="mr-auto text-sm text-[var(--brand-text-muted)]">
            {canEdit
              ? remaining
                ? `${remaining} of ${lines.length} left to count`
                : dirty
                  ? "Unsaved changes"
                  : savedAt
                    ? "Saved"
                    : "All counted"
              : "Review the differences, then apply."}
          </span>
          {canApply && (
            <Btn variant="danger" disabled={busy !== null} onClick={() => act("discard")}>
              Discard
            </Btn>
          )}
          {canEdit && (
            <Btn disabled={!dirty || busy !== null} onClick={() => save()}>
              {busy === "save" ? "Saving…" : "Save"}
            </Btn>
          )}
          {canEdit && !canApply && (
            <Btn variant="primary" disabled={remaining > 0 || busy !== null} onClick={() => act("submit")}>
              <Check size={16} /> {busy === "submit" ? "Submitting…" : "Submit count"}
            </Btn>
          )}
          {canApply && (
            <Btn variant="primary" disabled={remaining > 0 || busy !== null} onClick={() => act("apply")}>
              <Check size={16} /> {busy === "apply" ? "Applying…" : "Apply to stock"}
            </Btn>
          )}
        </div>
      )}
    </>
  );
}

function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand-text-muted)] hover:text-[var(--brand-text)]">
      <ArrowLeft size={15} /> All counts
    </button>
  );
}
