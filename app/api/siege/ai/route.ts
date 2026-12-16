import { NextRequest } from "next/server";
import { sectionGuard, aiGuard } from "@/lib/server/permissions";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { ChatMessage, LlmError, chatCompletion } from "@/lib/server/llm";

// IA des agents du Siège : relaie une conversation (avec outils exécutés dans la page) vers les modèles du CRM.
export const runtime = "nodejs";
// Claude peut réfléchir une minute ou plus sur un livrable : marge large.
export const maxDuration = 300;

const FEATURES = ["discussion", "livrable", "plan", "reunion", "echange"];

const hasKey = () => !!(process.env.ANTHROPIC_API_KEY || process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY || process.env.MISTRAL_API_KEY);

export async function GET(req: NextRequest) {
  const aiUser = await verifyCrmUser(req);
  if (!aiUser) return unauthorized();
  const noAi = aiGuard(aiUser);
  if (noAi) return noAi;
  return Response.json({ ok: hasKey(), claude: !!process.env.ANTHROPIC_API_KEY });
}

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noAi = aiGuard(user);
  if (noAi) return noAi;
  const userDenied = await sectionGuard(user, ["/siege"]);
  if (userDenied) return userDenied;
  const body = (await req.json().catch(() => null)) as {
    messages?: ChatMessage[];
    tools?: unknown[];
    maxTokens?: number;
    /** f : usage (discussion, livrable, plan, reunion, echange) ; a : agent ; name : nom affiché de la personne. */
    meta?: { f?: string; a?: string; name?: string };
    premium?: boolean;
  } | null;
  if (!body?.messages?.length) return Response.json({ code: "bad_request" }, { status: 400 });
  try {
    const f = String(body.meta?.f ?? "");
    const feature = FEATURES.includes(f) ? `siege-${f}` : "siege";
    const agent = /^[a-z0-9_-]{1,40}$/i.test(String(body.meta?.a ?? "")) ? String(body.meta?.a) : undefined;
    const name = String(body.meta?.name ?? "").slice(0, 80) || undefined;
    // Version premium (Opus) : réservée aux admins.
    const premium = !!body.premium && user.isAdmin;
    const r = await chatCompletion({
      messages: body.messages,
      tools: body.tools,
      maxTokens: Math.min(body.maxTokens ?? 4000, 8000),
      temperature: 0.4,
      premium,
      meta: { email: user.email, name, feature, agent },
    });
    // `raw` (Claude) : la page le renvoie avec le message assistant au tour suivant.
    return Response.json({ content: r.content, toolCalls: r.toolCalls ?? [], raw: r.raw ?? null, provider: r.providerName });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const limited = e instanceof LlmError && /429|limite|rate/i.test(msg);
    return Response.json({ code: limited ? "rate_limited" : "upstream_error", message: msg }, { status: limited ? 429 : 502 });
  }
}
