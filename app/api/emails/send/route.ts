import { NextRequest, NextResponse } from "next/server";
import { sectionGuard } from "@/lib/server/permissions";
import { mailConfigured, sendContactMail } from "@/lib/server/sendMail";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { escapeHtml } from "@/lib/escapeHtml";
import { unsubscribeUrl, unsubscribedEmails } from "@/lib/server/unsubscribe";

export const runtime = "nodejs";
export const maxDuration = 300;

export interface EmailRecipient {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
}

export interface SendEmailPayload {
  recipients: EmailRecipient[];
  subject: string;
  html: string;
  /** Ignoré : l'expéditeur est toujours « Netforce ». */
  fromName?: string;
  replyTo?: string;
}

/** Version texte d'un email HTML (les messageries notent mieux les emails qui ont les deux). */
function htmlToText(html: string): string {
  return html
    .replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, "$2 ($1)")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const BULK_FROM = 25;

export async function POST(req: NextRequest) {
  const crmUser = await verifyCrmUser(req);
  if (!crmUser) return unauthorized();
  // Les mails du CRM partent de la boîte de Laurent : seuls les admins peuvent en envoyer (pas les membres).
  if (!crmUser.isAdmin) return Response.json({ error: "L'envoi de mails est réservé aux admins." }, { status: 403 });
  const blocked = await sectionGuard(crmUser, ["/emails", "/assistant"]);
  if (blocked) return blocked;
  if (!(await mailConfigured())) {
    return NextResponse.json({ error: "Envoi de mails non configuré (Resend ou boîte d'envoi Outlook)." }, { status: 500 });
  }

  const body: SendEmailPayload = await req.json();
  // Expéditeur imposé : Laurent (les valeurs envoyées par l'écran sont ignorées).
  const { recipients, subject, html } = body;
  // Jusqu'à 25 destinataires : depuis la vraie boîte de Laurent. Au-delà : Resend (Microsoft limite les envois en nombre).
  const bulk = recipients.length > BULK_FROM;

  if (!recipients?.length || !subject || !html) {
    return NextResponse.json({ error: "Paramètres manquants" }, { status: 400 });
  }

  const results: { email: string; success: boolean; skipped?: boolean; error?: string }[] = [];
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  // Les personnes désabonnées ne reçoivent plus rien, quel que soit l'écran d'envoi.
  const optedOut = await unsubscribedEmails();

  for (const recipient of recipients) {
    if (!recipient.email || !recipient.email.includes("@")) {
      results.push({ email: recipient.email, success: false, error: "Email invalide" });
      failed++;
      continue;
    }

    if (optedOut.has(recipient.email.trim().toLowerCase())) {
      results.push({ email: recipient.email, success: false, skipped: true, error: "Désabonné" });
      skipped++;
      continue;
    }

    const unsubLink = unsubscribeUrl(recipient.email);

    const personalizedHtml = html
      .replace(/\{\{prénom\}\}/g, escapeHtml(recipient.firstName || ""))
      .replace(/\{\{nom\}\}/g, escapeHtml(recipient.lastName || ""))
      .replace(/\{\{email\}\}/g, escapeHtml(recipient.email));

    const fullHtml = `${personalizedHtml}
<br/><br/>
<p style="font-size:11px;color:#888;border-top:1px solid #e5e7eb;padding-top:12px;margin-top:24px;">
  Vous recevez cet email car vous faites partie du réseau Netforce Défense.
  <a href="${unsubLink}" style="color:#888;">Se désabonner</a>
</p>`;

    try {
      await sendContactMail({
        to: recipient.email,
        subject,
        html: fullHtml,
        text: htmlToText(fullHtml),
        // Bouton « Se désabonner » natif de Gmail / Outlook (désabonnement en un clic).
        headers: { "List-Unsubscribe": `<${unsubLink}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        bulk,
      });
      results.push({ email: recipient.email, success: true });
      sent++;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erreur inconnue";
      results.push({ email: recipient.email, success: false, error: message });
      failed++;
    }

    // Petite pause entre deux mails (limites d'envoi de Resend et de Microsoft)
    await new Promise((r) => setTimeout(r, 100));
  }

  return NextResponse.json({ sent, failed, skipped, results });
}
