"use client";

import { useState, useMemo } from "react";
import { Send, Users, ChevronDown, ChevronUp, CheckCircle, XCircle, Loader2, Mail } from "lucide-react";
import { useContacts, DEFAULT_CATEGORIES, type Contact } from "@/lib/contacts";
import type { SendEmailPayload } from "@/app/api/emails/send/route";
import { authFetch, useCrmUser } from "@/lib/rapport";
import { MAIL_FROM_ADDRESS, MAIL_FROM_NAME, MAIL_REPLY_TO } from "@/lib/mailSender";

type Segment = "tous" | "investisseurs" | `cat:${string}` | `tag:${string}`;

function segmentLabel(seg: Segment, contacts: Contact[]): string {
  if (seg === "tous") return "Tous les contacts";
  if (seg === "investisseurs") return "Investisseurs (avec mise)";
  if (seg.startsWith("cat:")) return `Catégorie : ${seg.slice(4)}`;
  if (seg.startsWith("tag:")) return `Tag : ${seg.slice(4)}`;
  return seg;
}

function filterBySegment(contacts: Contact[], seg: Segment): Contact[] {
  if (seg === "tous") return contacts;
  if (seg === "investisseurs")
    return contacts.filter(
      (c) => parseInt((c.extra?.["Investissement"] ?? "").replace(/[\s ]/g, ""), 10) > 0
    );
  if (seg.startsWith("cat:")) return contacts.filter((c) => c.category === seg.slice(4));
  if (seg.startsWith("tag:")) return contacts.filter((c) => (c.tags ?? []).includes(seg.slice(4)));
  return contacts;
}

interface SendResult {
  sent: number;
  failed: number;
  skipped?: number;
  results: { email: string; success: boolean; skipped?: boolean; error?: string }[];
}

/** Contact joignable par email : adresse valide, pas un doublon, pas désabonné. */
const reachable = (c: Contact) => !!c.email && c.email.includes("@") && c.stage !== "Doublon" && !c.unsubscribedAt;

export default function EmailsPage() {
  const { contacts } = useContacts();
  const { isAdmin } = useCrmUser();

  const [segment, setSegment] = useState<Segment>("tous");
  const fromName = MAIL_FROM_NAME;
  const replyTo = MAIL_REPLY_TO;
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [step, setStep] = useState<"compose" | "preview" | "sending" | "done">("compose");
  const [result, setResult] = useState<SendResult | null>(null);
  const [showFailed, setShowFailed] = useState(false);

  const allTags = useMemo(
    () => Array.from(new Set(contacts.flatMap((c) => c.tags ?? []))).sort(),
    [contacts]
  );

  const recipients = useMemo(() => {
    const base = filterBySegment(contacts, segment);
    return base.filter(reachable);
  }, [contacts, segment]);

  const segments: { value: Segment; label: string; count: number }[] = [
    { value: "tous", label: "Tous les contacts", count: filterBySegment(contacts, "tous").filter(reachable).length },
    { value: "investisseurs", label: "Investisseurs (avec mise)", count: filterBySegment(contacts, "investisseurs").filter(reachable).length },
    ...DEFAULT_CATEGORIES.map((cat) => ({
      value: `cat:${cat}` as Segment,
      label: `Catégorie : ${cat}`,
      count: filterBySegment(contacts, `cat:${cat}` as Segment).filter(reachable).length,
    })),
    ...allTags.map((tag) => ({
      value: `tag:${tag}` as Segment,
      label: `Tag : ${tag}`,
      count: filterBySegment(contacts, `tag:${tag}` as Segment).filter(reachable).length,
    })),
  ];

  const previewHtml = body
    .replace(/\{\{prénom\}\}/g, "Jean")
    .replace(/\{\{nom\}\}/g, "Dupont")
    .replace(/\{\{email\}\}/g, "jean.dupont@exemple.fr")
    .replace(/\n/g, "<br/>");

  const handleSend = async () => {
    setStep("sending");
    const payload: SendEmailPayload = {
      recipients: recipients.map((c) => ({
        id: c.id,
        email: c.email,
        firstName: c.firstName,
        lastName: c.lastName,
      })),
      subject,
      html: body.replace(/\n/g, "<br/>"),
      fromName,
      replyTo: replyTo || undefined,
    };

    try {
      const res = await authFetch("/api/emails/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data: SendResult = await res.json();
      setResult(data);
      setStep("done");
    } catch {
      setResult({ sent: 0, failed: recipients.length, results: [] });
      setStep("done");
    }
  };

  if (step === "done" && result) {
    const failedList = result.results.filter((r) => !r.success && !r.skipped);
    return (
      <div className="max-w-3xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="bg-card border-border rounded-2xl border p-8 text-center shadow-sm">
          {result.sent > 0 ? (
            <CheckCircle className="mx-auto mb-4 h-12 w-12 text-green-500" />
          ) : (
            <XCircle className="mx-auto mb-4 h-12 w-12 text-red-500" />
          )}
          <h1 className="text-foreground mb-2 text-xl font-bold">Campagne envoyée</h1>
          <p className="text-muted-foreground mb-6 text-sm">
            <span className="text-green-600 font-semibold">{result.sent} envoyés</span>
            {result.failed > 0 && (
              <> · <span className="text-red-500 font-semibold">{result.failed} échoués</span></>
            )}
            {!!result.skipped && <> · {result.skipped} désabonné{result.skipped > 1 ? "s" : ""} ignoré{result.skipped > 1 ? "s" : ""}</>}
          </p>

          {failedList.length > 0 && (
            <div className="mb-6 text-left">
              <button
                type="button"
                onClick={() => setShowFailed((v) => !v)}
                className="text-muted-foreground flex items-center gap-1 text-xs font-medium hover:underline"
              >
                {showFailed ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                Voir les {failedList.length} erreurs
              </button>
              {showFailed && (
                <div className="bg-muted mt-2 rounded-lg p-3 text-xs space-y-1">
                  {failedList.map((r) => (
                    <div key={r.email} className="flex gap-2">
                      <span className="text-red-500 shrink-0">✗</span>
                      <span className="text-foreground">{r.email}</span>
                      {r.error && <span className="text-muted-foreground">— {r.error}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => { setStep("compose"); setResult(null); setSubject(""); setBody(""); }}
            className="bg-primary text-primary-foreground rounded-lg px-5 py-2 text-sm font-semibold hover:opacity-90"
          >
            Nouvelle campagne
          </button>
        </div>
      </div>
    );
  }

  if (step === "sending") {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-center">
          <Loader2 className="text-primary mx-auto mb-4 h-10 w-10 animate-spin" />
          <p className="text-foreground font-semibold">Envoi en cours…</p>
          <p className="text-muted-foreground mt-1 text-sm">{recipients.length} destinataires</p>
        </div>
      </div>
    );
  }

  if (step === "preview") {
    return (
      <div className="max-w-3xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-center justify-between">
          <h1 className="text-foreground text-xl font-bold sm:text-2xl">Aperçu avant envoi</h1>
          <button
            type="button"
            onClick={() => setStep("compose")}
            className="text-muted-foreground text-sm hover:underline"
          >
            ← Modifier
          </button>
        </div>

        <div className="bg-card border-border mb-4 rounded-xl border p-5 shadow-sm">
          <div className="mb-3 space-y-1 text-sm">
            <div className="flex gap-2">
              <span className="text-muted-foreground w-20 shrink-0">De :</span>
              <span className="text-foreground">{fromName} &lt;{MAIL_FROM_ADDRESS}&gt;</span>
            </div>
            {replyTo && (
              <div className="flex gap-2">
                <span className="text-muted-foreground w-20 shrink-0">Répondre à :</span>
                <span className="text-foreground">{replyTo}</span>
              </div>
            )}
            <div className="flex gap-2">
              <span className="text-muted-foreground w-20 shrink-0">Objet :</span>
              <span className="text-foreground font-medium">{subject}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-muted-foreground w-20 shrink-0">Destinat. :</span>
              <span className="text-foreground">{recipients.length} contacts ({segmentLabel(segment, contacts)})</span>
            </div>
          </div>
          <div className="border-border border-t pt-4">
            <p className="text-muted-foreground mb-2 text-xs font-medium uppercase tracking-wider">Aperçu (Jean Dupont)</p>
            {/* Aperçu isolé (sandbox sans script) : le HTML tapé dans le message ne peut rien exécuter dans le CRM. */}
            <iframe
              title="Aperçu de l'email"
              sandbox=""
              srcDoc={`<!doctype html><meta charset="utf-8"><style>body{font-family:system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.6;color:#1f2937;margin:0}</style>${previewHtml}`}
              className="h-64 w-full rounded-md border-0 bg-white"
            />
            <div className="mt-4 border-t border-gray-100 pt-3">
              <p className="text-[11px] text-gray-400">
                Vous recevez cet email car vous faites partie du réseau Netforce Défense.{" "}
                <span className="underline">Se désabonner</span>
              </p>
            </div>
          </div>
        </div>

        {isAdmin ? (
          <button
            type="button"
            onClick={handleSend}
            className="bg-primary text-primary-foreground inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold hover:opacity-90"
          >
            <Send className="h-4 w-4" />
            Envoyer à {recipients.length} contacts
          </button>
        ) : (
          <p className="border-border bg-muted/50 text-muted-foreground rounded-xl border px-4 py-3 text-center text-sm">
            L&apos;envoi de mails est réservé aux admins. Prépare ton message et demande à un admin de l&apos;envoyer.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-3xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6 flex items-center gap-3">
        <Mail className="text-primary h-6 w-6" />
        <h1 className="text-foreground text-xl font-bold sm:text-2xl">Nouvelle campagne email</h1>
      </div>

      <div className="space-y-4">
        {/* Segment */}
        <div className="bg-card border-border rounded-xl border p-5 shadow-sm">
          <label className="text-foreground mb-3 block text-sm font-semibold">
            <Users className="mb-0.5 mr-1.5 inline h-4 w-4" />
            Destinataires
          </label>
          <select
            value={segment}
            onChange={(e) => setSegment(e.target.value as Segment)}
            className="bg-background border-border text-foreground w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {segments.filter((s) => s.count > 0).map((s) => (
              <option key={s.value} value={s.value}>
                {s.label} ({s.count})
              </option>
            ))}
          </select>
          <p className="text-muted-foreground mt-2 text-xs">
            {recipients.length} contact{recipients.length > 1 ? "s" : ""} avec une adresse email valide
          </p>
        </div>

        {/* Expéditeur */}
        <div className="bg-card border-border rounded-xl border p-5 shadow-sm">
          <p className="text-foreground mb-3 block text-sm font-semibold">Expéditeur</p>
          <div className="space-y-1 text-sm">
            <p>
              <span className="text-muted-foreground">Envoyé par : </span>
              <span className="text-foreground font-medium">{fromName}</span>
            </p>
            <p>
              <span className="text-muted-foreground">Les réponses arrivent chez : </span>
              <span className="text-foreground">{replyTo}</span>
            </p>
            <p className="text-muted-foreground text-xs">
              Jusqu&apos;à 25 destinataires, les mails partent de la vraie boîte de Laurent si elle est branchée (Paramètres → Boîtes mail) ; au-delà, par le service d&apos;envoi du CRM, toujours à son nom.
            </p>
          </div>
        </div>

        {/* Contenu */}
        <div className="bg-card border-border rounded-xl border p-5 shadow-sm">
          <p className="text-foreground mb-3 block text-sm font-semibold">Contenu</p>
          <div className="space-y-3">
            <div>
              <label className="text-muted-foreground mb-1 block text-xs">Objet</label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Objet de votre email…"
                className="bg-background border-border text-foreground w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="text-muted-foreground mb-1 block text-xs">
                Corps du message{" "}
                <span className="text-blue-500">
                  — utilise {"{{"} prénom {"}}"}, {"{{"} nom {"}}"} pour personnaliser
                </span>
              </label>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={10}
                placeholder={"Bonjour {{prénom}},\n\n…"}
                className="bg-background border-border text-foreground w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={!isAdmin || !subject.trim() || !body.trim() || recipients.length === 0}
          onClick={() => setStep("preview")}
          className="bg-primary text-primary-foreground inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isAdmin ? "Aperçu & Envoi →" : "Envoi réservé aux admins"}
        </button>
      </div>
    </div>
  );
}
