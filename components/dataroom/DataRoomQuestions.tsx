"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  CheckCircle2,
  FileText,
  Loader2,
  MessageCircleQuestion,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Users,
} from "lucide-react";
import { authFetch } from "@/lib/rapport";
import { askConfirm, notify } from "@/lib/ui/dialogs";
import { friendlyError } from "@/lib/friendlyError";
import { useAiAllowed } from "@/lib/ui/useAiAllowed";

// Data Room (admins) : les questions posées par les invités, le brouillon de réponse préparé par l'IA à partir des
// documents qu'ils peuvent voir, puis la réponse relue et envoyée par l'équipe.

interface Source {
  n: number;
  fileId: string;
  name: string;
}
interface Question {
  id: string;
  email: string;
  text: string;
  fileName?: string;
  askedAt: string;
  status: "pending" | "answered" | "archived";
  draft?: string;
  draftSources?: Source[];
  draftAt?: string;
  draftError?: string;
  answer?: string;
  answeredAt?: string;
  answeredBy?: string;
  shared?: boolean;
  mailed?: boolean;
}

const dt = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const short = (name: string) => name.split("/").pop() ?? name;

/** « … [1][3] » → « … (source : BP 2026.xlsx — Feuille P&L ; Deck.pdf — Page 4) » : lisible par l'investisseur. */
export function withReadableSources(
  draft: string,
  sources: Source[] = [],
): string {
  const byN = new Map(sources.map((s) => [s.n, short(s.name)]));
  return draft
    .replace(/\s?((?:\[\d{1,2}\])+)/g, (_m, grp: string) => {
      const names = [
        ...new Set(
          [...grp.matchAll(/\d{1,2}/g)]
            .map((x) => byN.get(Number(x[0])))
            .filter((x): x is string => !!x),
        ),
      ];
      return names.length ? ` (source : ${names.join(" ; ")})` : "";
    })
    .trim();
}

export function DataRoomQuestions({
  folder,
  refreshKey,
}: {
  folder: { id: string; name: string };
  refreshKey: number;
}) {
  const [list, setList] = useState<Question[] | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"todo" | "done">("todo");
  const base = `/api/dataroom/folders/${encodeURIComponent(folder.id)}/questions`;

  const load = useCallback(async () => {
    try {
      const r = await authFetch(base, { cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as {
        questions?: Question[];
        error?: string;
      };
      if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
      setList(j.questions ?? []);
      setError("");
    } catch (e) {
      setError(friendlyError(e, "Questions indisponibles"));
    }
  }, [base]);

  useEffect(() => {
    void load();
    // Le brouillon de l'IA arrive en général moins d'une minute après la question.
    const id = setInterval(
      () => document.visibilityState === "visible" && void load(),
      30_000,
    );
    return () => clearInterval(id);
  }, [load, refreshKey]);

  // Lien « Répondre dans le CRM » (email, cloche) : on descend jusqu'aux questions une fois chargées.
  useEffect(() => {
    if (list && window.location.hash === "#questions-invites")
      document
        .getElementById("questions-invites")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [list]);

  const todo = useMemo(
    () =>
      (list ?? [])
        .filter((q) => q.status === "pending")
        .sort((a, b) => a.askedAt.localeCompare(b.askedAt)),
    [list],
  );
  const done = useMemo(
    () => (list ?? []).filter((q) => q.status !== "pending"),
    [list],
  );

  if (list && !list.length && !error) {
    return (
      <section
        id="questions-invites"
        className="bg-card border-border scroll-mt-4 rounded-2xl border p-5 shadow-sm"
      >
        <h2 className="text-foreground flex items-center gap-2 text-base font-bold">
          <MessageCircleQuestion
            className="text-primary h-5 w-5"
            aria-hidden="true"
          />
          Questions des investisseurs
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Les invités peuvent poser une question depuis leur espace (bouton «
          Poser une question »). L&apos;IA prépare un brouillon à partir des
          documents qu&apos;ils voient ; vous relisez et envoyez. Aucune
          question pour l&apos;instant.
        </p>
      </section>
    );
  }

  return (
    <section
      id="questions-invites"
      className="bg-card border-border scroll-mt-4 overflow-hidden rounded-2xl border shadow-sm"
    >
      <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-foreground flex items-center gap-2 text-base font-bold">
            <MessageCircleQuestion
              className="text-primary h-5 w-5"
              aria-hidden="true"
            />
            Questions des investisseurs
            {todo.length > 0 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                {todo.length} à traiter
              </span>
            )}
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            L&apos;IA prépare la réponse à partir des seuls documents que
            l&apos;invité peut voir. Rien ne part sans votre relecture.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="border-border hover:bg-muted inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border px-3 py-1.5 text-sm"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Actualiser
        </button>
      </div>
      {error && (
        <p className="mx-5 mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {!list && !error && (
        <div className="flex justify-center py-8">
          <Loader2
            className="text-primary h-5 w-5 animate-spin"
            aria-hidden="true"
          />
        </div>
      )}
      {list && (
        <>
          <div
            role="tablist"
            className="border-border flex gap-1 border-t px-5 pt-3"
          >
            {(
              [
                ["todo", `À traiter (${todo.length})`],
                ["done", `Traitées (${done.length})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                type="button"
                onClick={() => setTab(k)}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${tab === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <ul className="space-y-4 p-5">
            {(tab === "todo" ? todo : done).map((q) =>
              q.status === "pending" ? (
                <PendingQuestion key={q.id} q={q} base={base} onChange={load} />
              ) : (
                <DoneQuestion key={q.id} q={q} base={base} onChange={load} />
              ),
            )}
            {(tab === "todo" ? todo : done).length === 0 && (
              <li className="text-muted-foreground py-4 text-center text-sm">
                {tab === "todo"
                  ? "Tout est traité."
                  : "Aucune question traitée pour l'instant."}
              </li>
            )}
          </ul>
        </>
      )}
    </section>
  );
}

function QuestionHead({ q }: { q: Question }) {
  return (
    <>
      <p className="text-muted-foreground text-xs">
        <strong className="text-foreground">{q.email}</strong> · {dt(q.askedAt)}
        {q.fileName ? ` · en consultant « ${q.fileName} »` : ""}
      </p>
      <p className="text-foreground mt-1 text-sm font-medium whitespace-pre-wrap">
        {q.text}
      </p>
    </>
  );
}

function PendingQuestion({
  q,
  base,
  onChange,
}: {
  q: Question;
  base: string;
  onChange: () => Promise<void>;
}) {
  const [answer, setAnswer] = useState(
    q.draft ? withReadableSources(q.draft, q.draftSources) : "",
  );
  const [touched, setTouched] = useState(false);
  const [shared, setShared] = useState(false);
  const [mail, setMail] = useState(true);
  const [busy, setBusy] = useState<"" | "draft" | "send" | "archive">("");
  const ai = useAiAllowed();

  // Brouillon arrivé (ou refait) pendant que la page était ouverte : on le place, sauf si l'admin a déjà écrit.
  useEffect(() => {
    if (q.draft && !touched)
      setAnswer(withReadableSources(q.draft, q.draftSources));
  }, [q.draft, q.draftSources, touched]);

  const waiting =
    ai &&
    !q.draft &&
    !q.draftError &&
    Date.now() - Date.parse(q.askedAt) < 5 * 60_000;

  async function call(
    kind: "draft" | "send" | "archive",
    fn: () => Promise<Response>,
    ok: (j: Record<string, unknown>) => void,
  ) {
    setBusy(kind);
    try {
      const r = await fn();
      const j = (await r.json().catch(() => ({}))) as Record<
        string,
        unknown
      > & { error?: string };
      if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
      ok(j);
      await onChange();
    } catch (e) {
      notify(friendlyError(e), "error");
    } finally {
      setBusy("");
    }
  }

  const redraft = () =>
    call(
      "draft",
      () => authFetch(`${base}/${q.id}/draft`, { method: "POST" }),
      (j) => {
        setTouched(false);
        setAnswer(
          withReadableSources(
            String(j.draft ?? ""),
            (j.sources as Source[]) ?? [],
          ),
        );
      },
    );

  const send = async () => {
    if (/\[À compléter/i.test(answer))
      return notify(
        "La réponse contient encore « [À compléter…] » : complétez-la ou retirez ce passage.",
        "error",
      );
    const ok = await askConfirm(
      `${mail ? `${q.email} recevra cette réponse par email et la verra` : `${q.email} verra cette réponse`} dans son espace de la Data Room.${shared ? " Elle sera aussi visible par tous les invités de cette Data Room (sans son nom)." : ""}`,
      { title: "Envoyer la réponse ?", confirmLabel: "Envoyer" },
    );
    if (!ok) return;
    await call(
      "send",
      () =>
        authFetch(`${base}/${q.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "answer",
            answer,
            shared,
            notify: mail,
          }),
        }),
      (j) =>
        notify(
          j.mailed
            ? "Réponse envoyée par email et publiée dans la Data Room."
            : mail
              ? "Réponse publiée dans la Data Room (l'email n'est pas parti : envoi de mails non configuré)."
              : "Réponse publiée dans la Data Room.",
        ),
    );
  };

  const archive = async () => {
    if (
      !(await askConfirm(
        "Classer cette question sans réponse écrite ? L'invité verra « L'équipe Netforce vous a répondu directement ».",
        { title: "Classer la question ?", confirmLabel: "Classer" },
      ))
    )
      return;
    await call(
      "archive",
      () =>
        authFetch(`${base}/${q.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "archive" }),
        }),
      () => {},
    );
  };

  return (
    <li className="border-border rounded-xl border p-4">
      <QuestionHead q={q} />
      <div className="mt-3">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            {ai && (
              <Sparkles
                className="h-3.5 w-3.5 text-violet-600"
                aria-hidden="true"
              />
            )}
            {q.draft ? "Brouillon de l'IA — à relire" : "Votre réponse"}
          </p>
          {ai && (
          <button
            type="button"
            onClick={() => void redraft()}
            disabled={!!busy}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-violet-700 hover:bg-violet-50 disabled:opacity-50"
          >
            {busy === "draft" ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {busy === "draft"
              ? "L'IA lit les documents…"
              : q.draft
                ? "Refaire le brouillon"
                : "Préparer avec l'IA"}
          </button>
          )}
        </div>
        {waiting && !answer && (
          <p className="text-muted-foreground mb-2 flex items-center gap-2 text-xs">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            L&apos;IA lit les documents et prépare un brouillon (moins
            d&apos;une minute en général)…
          </p>
        )}
        {q.draftError && !q.draft && (
          <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {friendlyError(q.draftError, "Brouillon impossible")}
          </p>
        )}
        <textarea
          value={answer}
          onChange={(e) => {
            setTouched(true);
            setAnswer(e.target.value);
          }}
          rows={Math.min(14, Math.max(5, Math.ceil(answer.length / 90)))}
          placeholder="Écrivez la réponse, ou demandez un brouillon à l'IA."
          aria-label={`Réponse à ${q.email}`}
          className="border-border bg-background focus:ring-primary/30 w-full resize-y rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2"
        />
        {q.draftSources && q.draftSources.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {q.draftSources.map((s) => (
              <span
                key={s.n}
                className="bg-muted text-muted-foreground inline-flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-xs"
                title={s.name}
              >
                <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{short(s.name)}</span>
              </span>
            ))}
          </div>
        )}
        {/\[À compléter/i.test(answer) && (
          <p className="mt-1.5 text-xs font-medium text-amber-700">
            Les documents ne répondent pas à tout : complétez les passages « [À
            compléter…] » avant d&apos;envoyer.
          </p>
        )}
      </div>
      <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-1.5 text-sm sm:flex-row sm:gap-4">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={mail}
              onChange={(e) => setMail(e.target.checked)}
              className="h-4 w-4"
            />
            Prévenir par email
          </label>
          <label
            className="inline-flex items-center gap-2"
            title="Égalité d'information : la réponse apparaît pour tous les invités de cette Data Room, sans le nom de celui qui a demandé."
          >
            <input
              type="checkbox"
              checked={shared}
              onChange={(e) => setShared(e.target.checked)}
              className="h-4 w-4"
            />
            Visible par tous les invités
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void archive()}
            disabled={!!busy}
            className="border-border hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
          >
            <Archive className="h-4 w-4" aria-hidden="true" />
            Répondu autrement
          </button>
          <button
            type="button"
            onClick={() => void send()}
            disabled={!!busy || answer.trim().length < 2}
            className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-50"
          >
            {busy === "send" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            Envoyer la réponse
          </button>
        </div>
      </div>
    </li>
  );
}

function DoneQuestion({
  q,
  base,
  onChange,
}: {
  q: Question;
  base: string;
  onChange: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const patch = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const r = await authFetch(`${base}/${q.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok)
        throw new Error(
          ((await r.json().catch(() => ({}))) as { error?: string }).error ||
            `Erreur ${r.status}`,
        );
      await onChange();
    } catch (e) {
      notify(friendlyError(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="border-border rounded-xl border p-4">
      <QuestionHead q={q} />
      {q.status === "answered" ? (
        <div className="bg-muted/50 mt-3 rounded-lg p-3">
          <p className="text-muted-foreground mb-1 flex flex-wrap items-center gap-1.5 text-xs">
            <CheckCircle2
              className="h-3.5 w-3.5 text-emerald-600"
              aria-hidden="true"
            />
            Répondu{q.answeredAt ? ` le ${dt(q.answeredAt)}` : ""}
            {q.answeredBy ? ` par ${q.answeredBy}` : ""}
            {q.mailed ? " · envoyé par email" : ""}
          </p>
          <p className="text-foreground text-sm whitespace-pre-wrap">
            {q.answer}
          </p>
        </div>
      ) : (
        <p className="text-muted-foreground mt-2 text-xs">
          Classée sans réponse écrite
          {q.answeredBy ? ` par ${q.answeredBy}` : ""}.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {q.status === "answered" && (
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!!q.shared}
              disabled={busy}
              onChange={(e) =>
                void patch({ action: "share", shared: e.target.checked })
              }
              className="h-4 w-4"
            />
            <Users
              className="text-muted-foreground h-4 w-4"
              aria-hidden="true"
            />
            Visible par tous les invités
          </label>
        )}
        <button
          type="button"
          onClick={() => void patch({ action: "reopen" })}
          disabled={busy}
          className="text-muted-foreground hover:text-foreground ml-auto inline-flex items-center gap-1.5 text-xs disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Rouvrir
        </button>
      </div>
    </li>
  );
}
