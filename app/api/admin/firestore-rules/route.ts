import { NextRequest } from "next/server";
import type { App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getSecurityRules } from "firebase-admin/security-rules";
import { crmAdminApp, rapportAdminApp } from "@/lib/server/admin";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { CRM_RULES, RAPPORT_RULES, sameRules } from "@/lib/server/crmRules";
import { MEMBERS_CUTOFF } from "@/lib/owners";

// Publie les règles de sécurité des deux bases, avec les comptes de service du serveur. Réservé aux admins.
// - crm-netforce (CRM) : firebase/crm.firestore.rules
// - netforce-38edf (comptes, rapport d'heures) : firebase/rapport.firestore.rules
// Avant de publier celles des comptes, les membres de l'équipe d'origine (comptes créés avant la date limite) sont
// marqués « member » : les nouvelles règles ne s'ouvrent qu'aux membres validés, personne de l'équipe n'est bloqué.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Result = { ok: boolean; already?: boolean; error?: string; members?: number };

async function publish(app: App, source: string): Promise<Result> {
  const rules = getSecurityRules(app);
  const before = await rules.getFirestoreRuleset().catch(() => null);
  if (before && sameRules(before.source.map((f) => f.content).join("\n"), source)) return { ok: true, already: true };
  await rules.releaseFirestoreRulesetFromSource(source);
  return { ok: true, already: false };
}

/** Marque « member » les comptes de l'équipe d'origine qui ne le sont pas encore (hors comptes désactivés et IA). */
async function markLegacyMembers(app: App): Promise<number> {
  const auth = getAuth(app);
  const db = getFirestore(app);
  let marked = 0;
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const u of page.users) {
      const createdAt = new Date(u.metadata.creationTime).toISOString();
      if (createdAt >= MEMBERS_CUTOFF || u.disabled) continue;
      const ref = db.collection("users").doc(u.uid);
      const d = (await ref.get()).data() ?? {};
      if (d.member === true || d.disabled === true || d.isBot === true) continue;
      await ref.set({ member: true }, { merge: true });
      marked++;
    }
    pageToken = page.pageToken;
  } while (pageToken);
  return marked;
}

const errText = (e: unknown) => `Publication refusée par Google : ${e instanceof Error ? e.message : String(e)}`;

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });

  const crm = crmAdminApp();
  const rapport = rapportAdminApp();
  let crmResult: Result;
  let rapportResult: Result;

  if (!crm) crmResult = { ok: false, error: "FIREBASE_SERVICE_ACCOUNT_CRM absente." };
  else {
    try {
      crmResult = await publish(crm, CRM_RULES);
    } catch (e) {
      console.error("[firestore-rules] crm", e);
      crmResult = { ok: false, error: errText(e) };
    }
  }

  if (!rapport) rapportResult = { ok: false, error: "FIREBASE_SERVICE_ACCOUNT_RAPPORT absente : règles des comptes non publiées." };
  else {
    try {
      // D'abord les membres, ensuite seulement les règles qui exigent ce statut.
      const members = await markLegacyMembers(rapport);
      rapportResult = { ...(await publish(rapport, RAPPORT_RULES)), members };
    } catch (e) {
      console.error("[firestore-rules] rapport", e);
      rapportResult = { ok: false, error: errText(e) };
    }
  }

  const ok = crmResult.ok && rapportResult.ok;
  return Response.json(
    {
      ok,
      already: !!crmResult.already && !!rapportResult.already,
      crm: crmResult,
      rapport: rapportResult,
      error: ok ? undefined : [crmResult.error, rapportResult.error].filter(Boolean).join(" · "),
    },
    { status: ok ? 200 : 502 },
  );
}
