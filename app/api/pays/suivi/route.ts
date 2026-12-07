import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { store } from "@/lib/server/store";
import { isOwnerEmail } from "@/lib/owners";
import { cleanSettings, computeProposal, countryName, settingsReady, type MarketCountry } from "@/lib/distributorProposal";
import { PROPOSAL_STATUSES, type DistributorProposal, type ProposalStatus } from "@/lib/distributorTracking";

// Suivi des dossiers distributeurs envoyés : qui, quel pays, quel montant, où en est la discussion, quand relancer.
// Comme la page Pays & distributeurs : réservé aux propriétaires du CRM (Gérard et Laurent).
export const runtime = "nodejs";

const COL = "distributorProposals";
const hidden = () => Response.json({ error: "Page réservée." }, { status: 403 });
const bad = (error: string) => Response.json({ error }, { status: 400 });
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function owner(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return { res: unauthorized() };
  if (!isOwnerEmail(user.email)) return { res: hidden() };
  return { user };
}

export async function GET(req: NextRequest) {
  const { res } = await owner(req);
  if (res) return res;
  const list = (await (await store()).list(COL)) as unknown as DistributorProposal[];
  list.sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  return Response.json({ proposals: list });
}

/** Note un dossier comme envoyé. Les montants sont recalculés ici, avec les réglages du moment (gardés tels quels ensuite). */
export async function POST(req: NextRequest) {
  const { user, res } = await owner(req);
  if (res) return res;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const countryId = str(b?.countryId, 120);
  const recipient = str(b?.recipient, 120);
  const lang = b?.lang === "fr" ? "fr" : "en";
  if (!countryId) return bad("Pays manquant.");
  if (!recipient) return bad("Indique le distributeur.");
  if (!isDate(b?.followUpAt)) return bad("Date de relance invalide.");
  const s = await store();
  const [country, cfg] = await Promise.all([s.get("marketCountries", countryId), s.get("distributorSettings", "config")]);
  if (!country) return bad("Pays introuvable.");
  const settings = cleanSettings(cfg);
  if (!settingsReady(settings)) return bad("Règle d'abord les prix.");
  const c = country as unknown as MarketCountry;
  const p = computeProposal(c, settings);
  const now = new Date().toISOString();
  const entry: DistributorProposal = {
    id: `dp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    countryId,
    countryName: countryName(c, "fr"),
    continent: c.continent ?? "",
    lang,
    recipient,
    contactId: str(b?.contactId, 80),
    contactName: str(b?.contactName, 120),
    contractPairs: p.contractPairs,
    contractAmount: p.contractAmount,
    firstOrderPairs: p.firstOrderPairs,
    firstOrderAmount: p.firstOrderAmount,
    distributorPrice: settings.distributorPrice,
    // Options cochées : seules celles qui existent dans les réglages sont gardées.
    options: settings.options
      .filter((o) => Array.isArray(b?.options) && (b!.options as unknown[]).includes(o.id))
      .map((o) => ({ id: o.id, name: o.nameFr })),
    status: "envoye",
    sentAt: now,
    followUpAt: b!.followUpAt as string,
    note: str(b?.note, 1000),
    by: user!.email,
    history: [{ at: now, by: user!.email, text: "Dossier envoyé" }],
  };
  await s.set(COL, entry.id, entry as unknown as Record<string, unknown>);
  return Response.json({ proposal: entry });
}

/** Change le statut, la date de relance ou la note. */
export async function PATCH(req: NextRequest) {
  const { user, res } = await owner(req);
  if (res) return res;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const id = str(b?.id, 80);
  const s = await store();
  const cur = id ? ((await s.get(COL, id)) as unknown as DistributorProposal | null) : null;
  if (!cur) return Response.json({ error: "Dossier introuvable." }, { status: 404 });
  const patch: Partial<DistributorProposal> = {};
  const log: string[] = [];
  if (b?.status !== undefined) {
    if (!PROPOSAL_STATUSES.some((x) => x.id === b.status)) return bad("Statut inconnu.");
    const st = b.status as ProposalStatus;
    if (st !== cur.status) {
      patch.status = st;
      log.push(`Statut : ${PROPOSAL_STATUSES.find((x) => x.id === st)!.label}`);
      // Signé ou perdu : plus de relance.
      if (st === "signe" || st === "perdu") patch.followUpAt = "";
    }
  }
  if (b?.followUpAt !== undefined && patch.followUpAt === undefined) {
    if (b.followUpAt !== "" && !isDate(b.followUpAt)) return bad("Date de relance invalide.");
    if (b.followUpAt !== cur.followUpAt) {
      patch.followUpAt = b.followUpAt as string;
      log.push(b.followUpAt ? `Relance prévue le ${(b.followUpAt as string).split("-").reverse().join("/")}` : "Relance retirée");
    }
  }
  if (b?.note !== undefined) patch.note = str(b.note, 1000);
  if (b?.relanced === true) log.push("Relancé");
  const at = new Date().toISOString();
  const history = [...(cur.history ?? []), ...log.map((text) => ({ at, by: user!.email, text }))].slice(-50);
  const next = { ...cur, ...patch, history };
  await s.set(COL, id, next as unknown as Record<string, unknown>);
  return Response.json({ proposal: next });
}

export async function DELETE(req: NextRequest) {
  const { res } = await owner(req);
  if (res) return res;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!id) return bad("Dossier manquant.");
  await (await store()).remove(COL, id);
  return Response.json({ ok: true });
}
