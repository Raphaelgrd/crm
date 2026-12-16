import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { aiGuard } from "@/lib/server/permissions";
import { testProviders } from "@/lib/server/llm";

// Paramètres → « Tester les IA » (admins) : quels fournisseurs répondent, avec quel modèle, en combien de temps.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noAi = aiGuard(user);
  if (noAi) return noAi;
  const results = await testProviders();
  return Response.json({ results, claudeKey: !!process.env.ANTHROPIC_API_KEY });
}
