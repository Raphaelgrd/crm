"use client";

import { useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/rapport";
import { cleanAnalysis, type Analysis360 } from "@/lib/analysis360";
import type { Lang } from "@/lib/distributorProposal";

// Assistant Claude au-dessus de l'analyse 360° en mode modification :
// on écrit « modifie ça, ça et ça », Claude renvoie l'analyse modifiée, la page surligne les changements.

export type AssistantTurn = { role: "user" | "assistant"; text: string; error?: boolean };

const EXAMPLES = [
  "Raccourcis la conclusion en deux paragraphes",
  "Ajoute un concurrent : …",
  "Ajoute Milipol Paris aux salons",
  "Rends le ton plus commercial dans la section 2",
];

/** Réponse de l'assistant : son message et le nombre de passages changés (déjà appliqués par la page). */
export type AskResult = { reply: string; changed: number };

/**
 * Panneau « Demander à Claude » réutilisable : la page fournit `ask`, qui envoie la demande à son API
 * et applique les changements ; le panneau gère la conversation et les messages d'erreur.
 */
export function EditAssistant({
  turns,
  setTurns,
  ask,
  examples = EXAMPLES,
  placeholder = "Ex. : modifie le prix de Taser dans les concurrents, ajoute Milipol Paris aux salons, raccourcis la conclusion…",
}: {
  turns: AssistantTurn[];
  setTurns: (f: (t: AssistantTurn[]) => AssistantTurn[]) => void;
  ask: (instruction: string, history: { role: "user" | "assistant"; text: string }[]) => Promise<AskResult>;
  examples?: string[];
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [turns, busy]);

  const send = async () => {
    const instruction = text.trim();
    if (!instruction || busy) return;
    setText("");
    setBusy(true);
    const history = turns.filter((t) => !t.error).map(({ role, text }) => ({ role, text }));
    setTurns((t) => [...t, { role: "user", text: instruction }]);
    try {
      const { reply, changed: n } = await ask(instruction, history);
      setTurns((t) => [
        ...t,
        { role: "assistant", text: `${reply || "C'est fait."}${n ? `\n(${n} passage${n > 1 ? "s" : ""} modifié${n > 1 ? "s" : ""}, surligné${n > 1 ? "s" : ""} en jaune.)` : ""}` },
      ]);
    } catch (e) {
      // La demande qui a échoué n'est pas renvoyée à Claude dans l'historique.
      setTurns((t) => [...t.slice(0, -1), { ...t[t.length - 1], error: true }, { role: "assistant", text: e instanceof Error ? e.message : String(e), error: true }]);
      setText(instruction);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Assistant Claude" style={{ border: "1px solid #D9DEEA", borderRadius: 10, background: "#F7F9FD", padding: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 6 }}>
        <b style={{ fontSize: 14 }}>✦ Demander à Claude</b>
        <span style={{ fontSize: 12, color: "#5B6680" }}>
          Les passages changés apparaissent en jaune ; rien n&apos;est enregistré avant « Enregistrer ».
        </span>
      </div>
      {turns.length > 0 && (
        <div ref={logRef} style={{ maxHeight: 150, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
          {turns.map((t, i) => (
            <div
              key={i}
              style={{
                alignSelf: t.role === "user" ? "flex-end" : "flex-start",
                maxWidth: "85%",
                whiteSpace: "pre-wrap",
                fontSize: 13,
                padding: "6px 10px",
                borderRadius: 8,
                background: t.role === "user" ? "#0B1733" : t.error ? "#FDECEA" : "#fff",
                color: t.role === "user" ? "#fff" : t.error ? "#B42318" : "#16223D",
                border: t.role === "user" ? "none" : "1px solid #D9DEEA",
              }}
            >
              {t.text}
            </div>
          ))}
          {busy && <div style={{ fontSize: 13, color: "#5B6680" }}>Claude modifie l&apos;analyse… (souvent moins d&apos;une minute)</div>}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          rows={2}
          placeholder={placeholder}
          aria-label="Demande à l'assistant"
          style={{ flex: 1, resize: "vertical", font: "inherit", fontSize: 14, padding: "8px 10px", borderRadius: 8, border: "1px solid #D9DEEA" }}
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={busy || !text.trim()}
          style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "#1E7ED9", color: "#fff", fontWeight: 600, fontSize: 14, cursor: "pointer", opacity: busy || !text.trim() ? 0.6 : 1 }}
        >
          {busy ? "…" : "Envoyer"}
        </button>
      </div>
      {turns.length === 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
          {examples.map((x) => (
            <button
              key={x}
              type="button"
              onClick={() => setText(x)}
              style={{ fontSize: 12, padding: "3px 9px", borderRadius: 999, border: "1px solid #D9DEEA", background: "#fff", color: "#16223D", cursor: "pointer" }}
            >
              {x}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}


/** Assistant de l'analyse 360° : Claude renvoie l'analyse modifiée. */
export function Analysis360Assistant({
  lang,
  analysis,
  turns,
  setTurns,
  onResult,
}: {
  lang: Lang;
  analysis: Analysis360;
  turns: AssistantTurn[];
  setTurns: (f: (t: AssistantTurn[]) => AssistantTurn[]) => void;
  onResult: (a: Analysis360, changed: string[], instruction: string) => void;
}) {
  return (
    <EditAssistant
      turns={turns}
      setTurns={setTurns}
      ask={async (instruction, history) => {
        const r = await authFetch("/api/pays/analyse360/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lang, analysis, instruction, history }),
        });
        const j = (await r.json().catch(() => ({}))) as { reply?: string; analysis?: unknown; changed?: string[]; error?: string };
        if (!r.ok || !j.analysis) throw new Error(j.error ?? `Erreur ${r.status}`);
        const changed = Array.isArray(j.changed) ? j.changed : [];
        onResult(cleanAnalysis(j.analysis), changed, instruction);
        return { reply: j.reply ?? "", changed: changed.length };
      }}
    />
  );
}
