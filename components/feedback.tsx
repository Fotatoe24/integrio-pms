"use client";
// App-wide feedback: toasts (with an optional Undo) and confirm dialogs.
// One <FeedbackProvider> is mounted in AppShell, so every page can call
// useToast() and useConfirm() instead of window.alert / window.confirm.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { Btn, Modal } from "@/components/addon-ui";

type Tone = "ok" | "error";
interface ToastMsg {
  key: number;
  text: string;
  tone: Tone;
  action?: { label: string; run: () => void };
  ms: number;
}

export interface ConfirmOptions {
  title: string;
  body?: React.ReactNode;
  confirmLabel: string;
  /** Red confirm button, for deleting or anything that can't be undone. */
  danger?: boolean;
  cancelLabel?: string;
}

interface FeedbackApi {
  toast: (text: string, opts?: { tone?: Tone; action?: { label: string; run: () => void }; ms?: number }) => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
}

const FeedbackContext = createContext<FeedbackApi | null>(null);

/** In-app replacement for window.confirm. */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel = "Cancel",
  danger,
  busy,
  onConfirm,
  onClose,
}: ConfirmOptions & { busy?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>{cancelLabel}</Btn>
          <Btn variant={danger ? "danger" : "primary"} disabled={busy} onClick={onConfirm} autoFocus>
            {confirmLabel}
          </Btn>
        </>
      }
    >
      {body && <div className="text-sm leading-relaxed text-[var(--brand-text-muted)]">{body}</div>}
    </Modal>
  );
}

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  const [ask, setAsk] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const askRef = useRef(ask);
  useEffect(() => {
    askRef.current = ask;
  }, [ask]);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), msg.ms);
    return () => clearTimeout(t);
  }, [msg]);

  const toast = useCallback<FeedbackApi["toast"]>((text, opts) => {
    setMsg({ key: Date.now(), text, tone: opts?.tone ?? "ok", action: opts?.action, ms: opts?.ms ?? (opts?.action ? 6000 : 3500) });
  }, []);

  const confirm = useCallback<FeedbackApi["confirm"]>((opts) => {
    askRef.current?.resolve(false);
    return new Promise<boolean>((resolve) => setAsk({ ...opts, resolve }));
  }, []);

  const settle = (ok: boolean) => {
    ask?.resolve(ok);
    setAsk(null);
  };

  return (
    <FeedbackContext.Provider value={{ toast, confirm }}>
      {children}
      {ask && <ConfirmDialog {...ask} onConfirm={() => settle(true)} onClose={() => settle(false)} />}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-[110] flex justify-center px-4">
        {msg && (
          <div
            key={msg.key}
            role={msg.tone === "error" ? "alert" : "status"}
            className={cn(
              "pointer-events-auto flex max-w-md items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-[var(--shadow)]",
              msg.tone === "ok" ? "bg-[var(--navy)]" : "bg-[var(--danger)]"
            )}
          >
            {msg.tone === "ok" ? <Check size={16} className="shrink-0" /> : <TriangleAlert size={16} className="shrink-0" />}
            <span className="min-w-0">{msg.text}</span>
            {msg.action && (
              <button
                type="button"
                onClick={() => {
                  msg.action!.run();
                  setMsg(null);
                }}
                className="ml-1 shrink-0 rounded-lg px-2 py-1 text-[var(--teal)] underline-offset-2 hover:underline"
              >
                {msg.action.label}
              </button>
            )}
          </div>
        )}
      </div>
    </FeedbackContext.Provider>
  );
}

function useFeedback(): FeedbackApi {
  const ctx = useContext(FeedbackContext);
  if (ctx) return ctx;
  // Outside AppShell (login, signup): fall back to the browser's own.
  return {
    toast: (text) => console.info(text),
    confirm: async (o) => window.confirm(o.title),
  };
}

/** toast("Saved"), toast("Couldn't save", { tone: "error" }), toast("Deleted", { action: { label: "Undo", run } }). */
export function useToast() {
  return useFeedback().toast;
}

/** `if (!(await confirm({ title, confirmLabel, danger: true }))) return;` */
export function useConfirm() {
  return useFeedback().confirm;
}
