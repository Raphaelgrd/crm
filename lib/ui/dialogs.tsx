"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";

// Fenêtres de confirmation et messages aux couleurs du CRM, à la place des fenêtres grises du navigateur
// (window.confirm / alert). `askConfirm` attend la réponse ; `notify` affiche un message qui disparaît seul.
// <DialogHost /> est monté une fois dans la mise en page générale (app/layout.tsx).

type Tone = "info" | "success" | "error";
interface ConfirmReq {
  id: number;
  message: string;
  title?: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}
interface Toast {
  id: number;
  message: string;
  tone: Tone;
}

let confirms: ConfirmReq[] = [];
let toasts: Toast[] = [];
let hostMounted = false;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Demande une confirmation ; renvoie true si l'utilisateur confirme. */
export function askConfirm(
  message: string,
  opts: { title?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean } = {},
): Promise<boolean> {
  // Page sans <DialogHost /> (cas improbable) : on garde la fenêtre du navigateur plutôt que de bloquer.
  if (!hostMounted) return Promise.resolve(window.confirm(message));
  return new Promise((resolve) => {
    confirms = [
      ...confirms,
      {
        id: ++seq,
        message,
        title: opts.title,
        confirmLabel: opts.confirmLabel ?? "Confirmer",
        cancelLabel: opts.cancelLabel ?? "Annuler",
        danger: opts.danger ?? false,
        resolve,
      },
    ];
    emit();
  });
}

/** Message bref en bas de l'écran (5 s, 8 s pour une erreur). */
export function notify(message: string, tone: Tone = "info") {
  if (!hostMounted) {
    window.alert(message);
    return;
  }
  const id = ++seq;
  toasts = [...toasts, { id, message, tone }];
  emit();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    emit();
  }, tone === "error" ? 8000 : 5000);
}

const TOAST_STYLE: Record<Tone, { cls: string; Icon: typeof Info }> = {
  info: { cls: "border-sky-200 bg-white text-slate-800", Icon: Info },
  success: { cls: "border-emerald-200 bg-white text-slate-800", Icon: CheckCircle2 },
  error: { cls: "border-red-200 bg-white text-slate-800", Icon: XCircle },
};
const ICON_COLOR: Record<Tone, string> = { info: "text-sky-600", success: "text-emerald-600", error: "text-red-600" };

export function DialogHost() {
  const snap = useSyncExternalStore(
    subscribe,
    () => `${confirms.map((c) => c.id).join(",")}|${toasts.map((t) => t.id).join(",")}`,
    () => "",
  );
  void snap;
  const [ready, setReady] = useState(false);
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    hostMounted = true;
    setReady(true);
    return () => {
      hostMounted = false;
    };
  }, []);
  const current = confirms[0];
  const answer = (ok: boolean) => {
    if (!current) return;
    confirms = confirms.slice(1);
    current.resolve(ok);
    emit();
  };
  useEffect(() => {
    if (!current) return;
    okRef.current?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        answer(false);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);
  if (!ready) return null;

  return (
    <>
      {current && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4" onMouseDown={() => answer(false)}>
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-msg"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-2xl"
            style={{ fontFamily: "inherit" }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex gap-3">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${current.danger ? "bg-red-50 text-red-600" : "bg-sky-50 text-sky-600"}`}>
                {current.danger ? <AlertTriangle className="h-5 w-5" aria-hidden="true" /> : <Info className="h-5 w-5" aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <p id="confirm-title" className="text-base font-bold">
                  {current.title ?? (current.danger ? "Confirmer la suppression" : "Confirmer")}
                </p>
                <p id="confirm-msg" className="mt-1 text-sm leading-relaxed whitespace-pre-line text-slate-600">
                  {current.message}
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => answer(false)} className="rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-semibold hover:bg-slate-50">
                {current.cancelLabel}
              </button>
              <button
                ref={okRef}
                type="button"
                onClick={() => answer(true)}
                className={`rounded-lg px-3.5 py-2 text-sm font-semibold text-white ${current.danger ? "bg-red-600 hover:bg-red-700" : "bg-blue-600 hover:bg-blue-700"}`}
              >
                {current.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
      {toasts.length > 0 && (
        <div className="fixed right-4 bottom-4 z-[210] flex w-[min(380px,calc(100vw-32px))] flex-col gap-2" role="status" aria-live="polite">
          {toasts.map((t) => {
            const { cls, Icon } = TOAST_STYLE[t.tone];
            return (
              <div key={t.id} className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-lg ${cls}`}>
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${ICON_COLOR[t.tone]}`} aria-hidden="true" />
                <p className="min-w-0 flex-1 whitespace-pre-line">{t.message}</p>
                <button
                  type="button"
                  aria-label="Fermer"
                  onClick={() => {
                    toasts = toasts.filter((x) => x.id !== t.id);
                    emit();
                  }}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
