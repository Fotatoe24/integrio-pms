"use client";
// Housekeeping's per-unit inventory: what the unit holds against its par,
// one-tap restock, dirty linens to the laundry, consumables used and items
// damaged or missing. Shown only when the Inventory add-on is on.
import { useCallback, useEffect, useState } from "react";
import { PackageCheck, Shirt, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { Btn, Card, ErrorBanner, Pill, apiJson } from "@/components/addon-ui";
import {
  DamageDialog,
  KindPill,
  Stepper,
  postMoves,
  type LocOpt,
  type MoveLine,
} from "@/components/inventory-ui";
import { fmtQty, type ItemKind } from "@/lib/inventory";

interface UnitData {
  unit: { id: string; name: string } | undefined;
  lines: {
    itemId: string;
    name: string;
    kind: ItemKind;
    uom: string;
    inUnit: number;
    par: number | null;
  }[];
  storages: { id: string; name: string }[];
  laundries: { id: string; name: string }[];
  lastStay: { id: string; guestName: string } | null;
}

export default function UnitInventoryPanel({
  propertyId,
}: {
  propertyId: string;
}) {
  const [data, setData] = useState<UnitData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [linens, setLinens] = useState<Record<string, number>>({});
  const [used, setUsed] = useState<Record<string, number>>({});
  const [damage, setDamage] = useState(false);

  const load = useCallback(() => {
    apiJson<UnitData>(
      `/api/inventory/unit?propertyId=${encodeURIComponent(propertyId)}`,
    ).then(
      (d) => {
        setData(d);
        setError("");
        // Default: send every linen in the unit; nothing used yet.
        setLinens(
          Object.fromEntries(
            d.lines
              .filter((l) => l.kind === "LINEN")
              .map((l) => [l.itemId, l.inUnit]),
          ),
        );
        setUsed({});
      },
      (e) => setError(e.message),
    );
  }, [propertyId]);
  useEffect(load, [load]);

  if (!data) {
    return (
      <Card className="p-5">
        <ErrorBanner message={error} />
        {!error && (
          <p className="text-sm text-[var(--brand-text-muted)]">
            Loading inventory…
          </p>
        )}
      </Card>
    );
  }

  const short = data.lines.filter((l) => l.par !== null && l.inUnit < l.par);
  const linenLines = data.lines.filter(
    (l) => l.kind === "LINEN" && l.inUnit > 0,
  );
  const consumables = data.lines.filter(
    (l) => l.kind === "CONSUMABLE" && l.inUnit > 0,
  );
  const unitLoc: LocOpt = {
    kind: "UNIT",
    id: propertyId,
    name: data.unit?.name ?? "This unit",
  };
  const laundry = data.laundries[0];

  function finish(message: string) {
    setNotice(message);
    load();
  }

  async function send(label: string, lines: MoveLine[], ok: string) {
    if (!lines.length) return;
    setBusy(label);
    setError("");
    try {
      const r = await postMoves(lines);
      const failed = r.results.filter((x) => !x.ok);
      if (failed.length) setError(failed.map((f) => f.error).join(" "));
      if (failed.length < lines.length) finish(ok);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
    setBusy(null);
  }

  async function restock() {
    setBusy("restock");
    setError("");
    try {
      const r = await apiJson<{
        moved: { name: string; qty: number }[];
        short: { name: string; need: number; have: number }[];
      }>("/api/inventory/unit", {
        method: "POST",
        json: { propertyId, action: "restock_to_par" },
      });
      const parts = [
        r.moved.length
          ? `Restocked ${r.moved.map((m) => `${m.qty} ${m.name}`).join(", ")}.`
          : "Nothing could be moved.",
        r.short.length
          ? `Storage is short: ${r.short.map((s) => `${s.name} (need ${s.need}, have ${s.have})`).join(", ")}.`
          : "",
      ];
      finish(parts.filter(Boolean).join(" "));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't restock.");
    }
    setBusy(null);
  }

  const linenTotal = Object.values(linens).reduce((t, n) => t + n, 0);
  const usedTotal = Object.values(used).reduce((t, n) => t + n, 0);

  return (
    <section aria-label="Unit inventory">
      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold">Inventory in {unitLoc.name}</h3>
            <p className="text-xs text-[var(--brand-text-muted)]">
              {short.length
                ? `${short.length} ${short.length === 1 ? "item is" : "items are"} below par.`
                : data.lines.length
                  ? "Everything is at par."
                  : "Nothing tracked here yet."}
            </p>
          </div>
          <Btn size="sm" onClick={() => setDamage(true)}>
            <TriangleAlert size={14} /> Damaged / missing
          </Btn>
        </div>

        <ErrorBanner message={error} onClose={() => setError("")} />
        {notice && (
          <div
            role="status"
            className="mb-3 flex items-start gap-3 rounded-xl bg-[var(--green)]/10 px-3 py-2 text-sm"
          >
            <span className="flex-1">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice("")}
              className="text-xs font-semibold opacity-70"
            >
              Dismiss
            </button>
          </div>
        )}

        {data.lines.length > 0 && (
          <ul className="mb-4 divide-y divide-[var(--brand-border)] rounded-xl border border-[var(--brand-border)]">
            {data.lines.map((l) => {
              const below = l.par !== null && l.inUnit < l.par;
              return (
                <li
                  key={l.itemId}
                  className="flex items-center gap-2 px-3 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate font-semibold">
                    {l.name}
                  </span>
                  <span className="hidden sm:inline-flex">
                    <KindPill kind={l.kind} />
                  </span>
                  <span
                    className={cn(
                      "w-20 text-right tabular-nums",
                      below && "font-bold text-[var(--danger)]",
                    )}
                  >
                    {l.inUnit}
                    {l.par !== null ? ` / ${l.par}` : ""}
                  </span>
                  {below && (
                    <Pill tone="danger">−{(l.par ?? 0) - l.inUnit}</Pill>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {short.length > 0 && (
          <Btn
            variant="accent"
            className="mb-4 w-full sm:w-auto"
            disabled={busy !== null || !data.storages.length}
            onClick={restock}
          >
            <PackageCheck size={16} />{" "}
            {busy === "restock" ? "Restocking…" : "Restock to par"}
          </Btn>
        )}

        {linenLines.length > 0 && laundry && (
          <section className="mb-4 rounded-xl bg-[var(--brand-bg)] p-3">
            <h4 className="mb-2 flex items-center gap-1.5 text-sm font-bold">
              <Shirt size={15} /> Linens to laundry ({laundry.name})
            </h4>
            <ul className="space-y-2">
              {linenLines.map((l) => (
                <li
                  key={l.itemId}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="text-sm">
                    {l.name}{" "}
                    <span className="text-xs text-[var(--brand-text-muted)]">
                      of {fmtQty(l.inUnit, l.uom)}
                    </span>
                  </span>
                  <Stepper
                    value={linens[l.itemId] ?? 0}
                    max={l.inUnit}
                    label={`${l.name} to laundry`}
                    onChange={(n) =>
                      setLinens((s) => ({ ...s, [l.itemId]: n }))
                    }
                  />
                </li>
              ))}
            </ul>
            <Btn
              className="mt-3 w-full sm:w-auto"
              disabled={busy !== null || linenTotal === 0}
              onClick={() =>
                send(
                  "linens",
                  linenLines
                    .filter((l) => (linens[l.itemId] ?? 0) > 0)
                    .map((l) => ({
                      itemId: l.itemId,
                      qty: linens[l.itemId],
                      type: "TRANSFER",
                      fromKind: "UNIT",
                      fromId: propertyId,
                      toKind: "LAUNDRY",
                      toId: laundry.id,
                    })),
                  `${linenTotal} linens sent to ${laundry.name}.`,
                )
              }
            >
              {busy === "linens" ? "Sending…" : `Send ${linenTotal} to laundry`}
            </Btn>
          </section>
        )}

        {consumables.length > 0 && (
          <section className="rounded-xl bg-[var(--brand-bg)] p-3">
            <h4 className="mb-2 text-sm font-bold">Used by the last guest</h4>
            <ul className="space-y-2">
              {consumables.map((l) => (
                <li
                  key={l.itemId}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="text-sm">{l.name}</span>
                  <Stepper
                    value={used[l.itemId] ?? 0}
                    max={l.inUnit}
                    label={`${l.name} used`}
                    onChange={(n) => setUsed((s) => ({ ...s, [l.itemId]: n }))}
                  />
                </li>
              ))}
            </ul>
            <Btn
              className="mt-3 w-full sm:w-auto"
              disabled={busy !== null || usedTotal === 0}
              onClick={() =>
                send(
                  "used",
                  consumables
                    .filter((l) => (used[l.itemId] ?? 0) > 0)
                    .map((l) => ({
                      itemId: l.itemId,
                      qty: used[l.itemId],
                      type: "USE",
                      fromKind: "UNIT",
                      fromId: propertyId,
                      ...(data.lastStay ? { bookingId: data.lastStay.id } : {}),
                    })),
                  `Recorded ${usedTotal} used.`,
                )
              }
            >
              {busy === "used" ? "Saving…" : "Record use"}
            </Btn>
          </section>
        )}

        {damage && (
          <DamageDialog
            items={data.lines.map((l) => ({
              id: l.itemId,
              name: l.name,
              kind: l.kind,
              uom: l.uom,
            }))}
            locations={[unitLoc]}
            fixedLocation={unitLoc}
            defaultBookingId={data.lastStay?.id}
            available={(itemId) =>
              data.lines.find((l) => l.itemId === itemId)?.inUnit ?? 0
            }
            onClose={() => setDamage(false)}
            onDone={(m) => {
              setDamage(false);
              finish(m);
            }}
          />
        )}
      </Card>
    </section>
  );
}
