// Envoi des mails aux contacts. Ils partent de la vraie boîte Outlook de Laurent quand elle est branchée avec
// l'autorisation d'envoi (Paramètres → Boîtes mail) ; sinon, ou si Microsoft refuse, par Resend en son nom.
import { Resend } from "resend";
import { MAIL_FROM, MAIL_REPLY_TO } from "@/lib/mailSender";
import { senderAccount, sendFromMailbox } from "./outlook";

export interface ContactMail {
  to: string;
  subject: string;
  html: string;
  text?: string;
  headers?: Record<string, string>;
  /** Envoi en nombre (grosse campagne) : toujours par Resend, Microsoft limite à environ 30 mails par minute. */
  bulk?: boolean;
}

/** Un moyen d'envoi existe : Resend, ou la boîte Outlook de Laurent avec l'autorisation d'envoi. */
export async function mailConfigured(): Promise<boolean> {
  return !!process.env.RESEND_API_KEY || !!(await senderAccount(MAIL_REPLY_TO).catch(() => null));
}

export async function sendContactMail(m: ContactMail): Promise<{ via: "outlook" | "resend" }> {
  if (!m.bulk) {
    const acc = await senderAccount(MAIL_REPLY_TO).catch(() => null);
    if (acc) {
      try {
        await sendFromMailbox(acc, m);
        return { via: "outlook" };
      } catch (e) {
        if (!process.env.RESEND_API_KEY) throw e;
        console.warn("[mail] Envoi Outlook impossible, envoi par Resend :", e instanceof Error ? e.message : e);
      }
    }
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("Envoi de mails non configuré (RESEND_API_KEY ou boîte d'envoi Outlook).");
  const { error } = await new Resend(key).emails.send({ from: MAIL_FROM, replyTo: MAIL_REPLY_TO, to: m.to, subject: m.subject, html: m.html, text: m.text, headers: m.headers });
  if (error) throw new Error(error.message);
  return { via: "resend" };
}
