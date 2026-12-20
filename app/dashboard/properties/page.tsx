"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Home, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { Btn, Card, EmptyState, Field, LoadError, Modal, PageHeader, inputClass } from "@/components/addon-ui";
import { useConfirm, useToast } from "@/components/feedback";
import { dashboardCached, dashboardGet } from "@/lib/account-data";
import { SkeletonCards } from "@/components/ui/Skeleton";
import { useAccountSettings } from "@/lib/features";
import { useCurrentUser } from "@/lib/session";
import { isOwnerRole } from "@/lib/roles";

interface Property {
  id: string;
  name: string;
  address: string;
  description: string | null;
  airbnbIcalUrl: string | null;
  ourIcalToken: string;
  createdAt: string;
}

const EMPTY_FORM = { name: "", address: "", description: "", airbnbIcalUrl: "" };

export default function PropertiesPage() {
  const ask = useConfirm();
  const toast = useToast();
  const { icalEnabled } = useAccountSettings();
  const isOwner = isOwnerRole(useCurrentUser()?.role);
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Units";
    loadProperties();
  }, []);

  async function loadProperties() {
    const cached = dashboardCached("properties");
    if (cached) {
      setProperties(cached.properties);
      setLoading(false);
    }
    const data = await dashboardGet("properties");
    setLoadFailed(!data);
    if (data) setProperties(data.properties);
    setLoading(false);
  }

  function openAdd() {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setError("");
    setShowForm(true);
  }

  function openEdit(p: Property) {
    setForm({
      name: p.name,
      address: p.address,
      description: p.description || "",
      airbnbIcalUrl: p.airbnbIcalUrl || "",
    });
    setEditingId(p.id);
    setError("");
    setShowForm(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/properties", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingId ? { id: editingId, ...form } : form),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error || "Could not save the unit. Please try again.");
        return;
      }
      toast(editingId ? `Saved ${form.name}` : `Added ${form.name}`);
      setShowForm(false);
      loadProperties();
    } catch {
      setError("Couldn't reach the server. Check your connection.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    const unitName = properties.find((p) => p.id === id)?.name ?? "this unit";
    if (
      !(await ask({
        title: `Delete ${unitName}?`,
        body: "This can't be undone. A unit with bookings or bills can't be deleted.",
        confirmLabel: `Delete ${unitName}`,
        danger: true,
      }))
    )
      return;
    setDeleting(id);
    const res = await fetch(`/api/properties?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    setDeleting(null);
    if (!res?.ok) {
      const json = await res?.json().catch(() => ({}));
      toast(json?.error || "Could not delete the unit.", { tone: "error" });
      return;
    }
    toast(`Deleted ${unitName}`);
    loadProperties();
  }

  async function copyIcalLink(token: string, id: string) {
    const url = `${window.location.origin}/api/ical/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      toast("Couldn't copy. Select the link and copy it yourself.", { tone: "error" });
    }
  }

  const set = (k: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div>
      {loadFailed && <LoadError what="units" stale={properties.length > 0} onRetry={loadProperties} />}
      <PageHeader
        title="Units"
        subtitle={`${properties.length} unit${properties.length !== 1 ? "s" : ""} registered`}
        actions={
          isOwner && (
            <Btn variant="primary" onClick={openAdd}>
              <Plus size={16} aria-hidden /> Add unit
            </Btn>
          )
        }
      />

      {loading ? (
        <SkeletonCards count={3} label="Loading units" />
      ) : properties.length === 0 ? (
        <Card>
          <EmptyState icon={<Home size={20} />} title="No units yet">
            {isOwner ? (
              <>
                <p>Add your first unit to start taking bookings.</p>
                <Btn variant="primary" onClick={openAdd} className="mt-4">
                  <Plus size={16} aria-hidden /> Add unit
                </Btn>
              </>
            ) : (
              <p>The owner hasn&apos;t added any units yet.</p>
            )}
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {properties.map((p) => (
            <li key={p.id}>
              <Card className="flex h-full flex-col overflow-hidden">
                <div className="flex items-start justify-between gap-3 bg-[var(--navy)] px-5 py-4 text-white">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-bold">{p.name}</h2>
                    <p className="mt-0.5 flex items-start gap-1 text-sm text-white/70">
                      <MapPin size={14} aria-hidden className="mt-0.5 shrink-0" />
                      <span className="min-w-0 break-words">{p.address}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      aria-label={`Edit ${p.name}`}
                      title="Edit"
                      className="grid size-11 place-items-center rounded-lg bg-white/10 hover:bg-white/20 sm:size-9"
                    >
                      <Pencil size={15} aria-hidden />
                    </button>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => handleDelete(p.id)}
                        aria-label={`Delete ${p.name}`}
                        title="Delete"
                        disabled={deleting === p.id}
                        className="grid size-11 place-items-center rounded-lg bg-white/10 text-[color-mix(in_srgb,var(--danger)_60%,white)] hover:bg-white/20 disabled:opacity-50 sm:size-9"
                      >
                        <Trash2 size={15} aria-hidden />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-1 flex-col gap-4 px-5 py-4">
                  {p.description ? (
                    <p className="text-sm leading-relaxed text-[var(--brand-text-muted)]">{p.description}</p>
                  ) : (
                    !icalEnabled && <p className="text-sm italic text-[var(--brand-text-muted)]">No description</p>
                  )}

                  {icalEnabled && (
                    <>
                      <div>
                        <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                          Airbnb calendar link
                        </p>
                        {p.airbnbIcalUrl ? (
                          <p className="break-all rounded-lg bg-[var(--bg-2)] px-3 py-2 font-mono text-xs">{p.airbnbIcalUrl}</p>
                        ) : (
                          <p className="text-sm italic text-[var(--brand-text-muted)]">Not set</p>
                        )}
                      </div>
                      <div>
                        <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[var(--brand-text-muted)]">
                          Your calendar link (paste into Airbnb)
                        </p>
                        <div className="flex items-center gap-2">
                          <code className="min-w-0 flex-1 truncate rounded-lg bg-[var(--bg-2)] px-3 py-2 text-xs">
                            /api/ical/{p.ourIcalToken}
                          </code>
                          <Btn
                            variant={copiedId === p.id ? "accent" : "ghost"}
                            onClick={() => copyIcalLink(p.ourIcalToken, p.id)}
                            aria-label={`Copy ${p.name}'s calendar link`}
                          >
                            {copiedId === p.id ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                            {copiedId === p.id ? "Copied" : "Copy"}
                          </Btn>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {showForm && (
        <Modal
          title={editingId ? `Edit ${form.name || "unit"}` : "Add unit"}
          onClose={() => setShowForm(false)}
          error={error}
          footer={
            <>
              <Btn onClick={() => setShowForm(false)}>Cancel</Btn>
              <Btn variant="primary" type="submit" form="unit-form" disabled={saving}>
                {saving ? "Saving…" : editingId ? "Save changes" : "Add unit"}
              </Btn>
            </>
          }
        >
          <form id="unit-form" onSubmit={handleSave} className="flex flex-col gap-4">
            <Field label="Unit name">
              <input value={form.name} onChange={set("name")} required placeholder="e.g. Beachfront Villa" className={inputClass} />
            </Field>
            <Field label="Address">
              <input
                value={form.address}
                onChange={set("address")}
                required
                placeholder="e.g. 123 Beach Rd, Batangas"
                autoComplete="street-address"
                className={inputClass}
              />
            </Field>
            <Field label="Description (optional)">
              <textarea value={form.description} onChange={set("description")} rows={2} className={inputClass} />
            </Field>
            {icalEnabled && (
              <Field label="Airbnb calendar link (optional)" hint="In Airbnb: Calendar → Availability → Export calendar.">
                <input
                  type="url"
                  inputMode="url"
                  value={form.airbnbIcalUrl}
                  onChange={set("airbnbIcalUrl")}
                  placeholder="https://www.airbnb.com/calendar/ical/…"
                  className={inputClass}
                />
              </Field>
            )}
          </form>
        </Modal>
      )}
    </div>
  );
}
