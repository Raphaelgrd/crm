"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  CheckCircle2,
  Clock,
  Loader2,
  MessageCircleQuestion,
  Send,
} from "lucide-react";
import { notify } from "@/lib/ui/dialogs";

// Espace invité de la Data Room : poser une question à l'équipe Netforce et retrouver les réponses.
// La réponse est préparée par l'IA à partir des documents, mais toujours relue et envoyée par l'équipe.

interface MyQuestion {
  id: string;
  text: string;
  fileName?: string;
  askedAt: string;
  status: "pending" | "answered" | "archived";
  answer?: string;
  answeredAt?: string;
}
interface FaqItem {
  id: string;
  text: string;
  fileName?: string;
  answer?: string;
  answeredAt?: string;
}
export interface GuestQuestionsHandle {
  /** Ouvre le formulaire, prérempli avec le document indiqué. */
  askAbout: (fileId?: string) => void;
}

const MAX = 2000;
const fmt = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });

export const GuestQuestions = forwardRef<
  GuestQuestionsHandle,
  { token: string; files: { id: string; name: string; path: string }[] }
>(function GuestQuestions({ token, files }, ref) {
  const [mine, setMine] = useState<MyQuestion[] | null>(null);
  const [faq, setFaq] = useState<FaqItem[]>([]);
  const [text, setText] = useState("");
  const [fileId, setFileId] = useState("");
  const [sending, setSending] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const section = useRef<HTMLElement>(null);
  const url = `/api/partage/${encodeURIComponent(token)}/questions`;

  const load = useCallback(async () => {
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) return;
      const j = (await r.json()) as { mine: MyQuestion[]; faq: FaqItem[] };
      setMine(j.mine);
      setFaq(j.faq);
    } catch {
      /* hors ligne : on réessaiera */
    }
  }, [url]);

  useEffect(() => {
    void load();
    const id = setInterval(
      () => document.visibilityState === "visible" && void load(),
      60_000,
    );
    return () => clearInterval(id);
  }, [load]);

  useImperativeHandle(ref, () => ({
    askAbout: (id) => {
      if (id) setFileId(id);
      section.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      setTimeout(() => area.current?.focus(), 350);
    },
  }));

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (text.trim().length < 5)
      return notify("Écrivez votre question (5 caractères au moins).", "error");
    setSending(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, fileId: fileId || undefined }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || "Envoi impossible, réessayez.");
      setText("");
      notify(
        "Question envoyée. L'équipe Netforce vous répondra ici et par email.",
      );
      await load();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Envoi impossible, réessayez.",
        "error",
      );
    } finally {
      setSending(false);
    }
  }

  const pending = (mine ?? []).filter((q) => q.status === "pending").length;

  return (
    <section
      ref={section}
      id="questions"
      aria-labelledby="questions-titre"
      className="mt-10 scroll-mt-6"
    >
      <h2
        id="questions-titre"
        className="text-foreground flex items-center gap-2 text-lg font-bold"
      >
        <MessageCircleQuestion
          className="text-primary h-5 w-5"
          aria-hidden="true"
        />
        Une question ? Posez-la à l&apos;équipe Netforce
      </h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Sur un document ou sur la société. La réponse arrive ici et par email
        {pending
          ? ` · ${pending} question${pending > 1 ? "s" : ""} en attente de réponse`
          : ""}
        .
      </p>

      <form
        onSubmit={send}
        className="bg-card border-border mt-4 space-y-3 rounded-xl border p-4 shadow-sm"
      >
        <label className="block">
          <span className="sr-only">Votre question</span>
          <textarea
            ref={area}
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, MAX))}
            rows={3}
            placeholder="Ex. : Quelle est la marge brute prévue en 2027 ? Quel est le calendrier de certification ?"
            className="border-border bg-background focus:ring-primary/30 w-full resize-y rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2"
          />
        </label>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
            <span className="text-muted-foreground shrink-0">À propos de</span>
            <select
              value={fileId}
              onChange={(e) => setFileId(e.target.value)}
              className="border-border bg-background min-w-0 flex-1 truncate rounded-lg border px-2 py-1.5 text-sm"
            >
              <option value="">La société en général</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path ? `${f.path} / ` : ""}
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <span className="text-muted-foreground text-xs tabular-nums">
              {text.length} / {MAX}
            </span>
            <button
              type="submit"
              disabled={sending || text.trim().length < 5}
              className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-50"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
              Envoyer la question
            </button>
          </div>
        </div>
      </form>

      {mine && mine.length > 0 && (
        <div className="mt-6">
          <h3 className="text-foreground mb-2 text-sm font-semibold">
            Vos questions
          </h3>
          <ul className="space-y-3">
            {mine.map((q) => (
              <li
                key={q.id}
                className="bg-card border-border rounded-xl border p-4 shadow-sm"
              >
                <p className="text-foreground text-sm font-medium whitespace-pre-wrap">
                  {q.text}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {fmt(q.askedAt)}
                  {q.fileName ? ` · à propos de « ${q.fileName} »` : ""}
                </p>
                {q.status === "answered" && q.answer ? (
                  <div className="bg-muted/50 mt-3 rounded-lg p-3">
                    <p className="text-foreground mb-1 flex items-center gap-1.5 text-xs font-semibold">
                      <CheckCircle2
                        className="h-3.5 w-3.5 text-emerald-600"
                        aria-hidden="true"
                      />
                      Réponse de l&apos;équipe Netforce
                      {q.answeredAt ? ` · ${fmt(q.answeredAt)}` : ""}
                    </p>
                    <p className="text-foreground text-sm whitespace-pre-wrap">
                      {q.answer}
                    </p>
                  </div>
                ) : q.status === "archived" ? (
                  <p className="text-muted-foreground mt-2 text-xs">
                    L&apos;équipe Netforce vous a répondu directement.
                  </p>
                ) : (
                  <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    En attente de réponse
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {faq.length > 0 && (
        <div className="mt-6">
          <h3 className="text-foreground mb-2 text-sm font-semibold">
            Questions des autres investisseurs
          </h3>
          <ul className="bg-card border-border divide-border divide-y overflow-hidden rounded-xl border shadow-sm">
            {faq.map((q) => (
              <li key={q.id}>
                <details className="group px-4 py-3">
                  <summary className="text-foreground cursor-pointer text-sm font-medium">
                    {q.text}
                  </summary>
                  <p className="text-foreground mt-2 text-sm whitespace-pre-wrap">
                    {q.answer}
                  </p>
                  {q.fileName && (
                    <p className="text-muted-foreground mt-1 text-xs">
                      À propos de « {q.fileName} »
                    </p>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
});
