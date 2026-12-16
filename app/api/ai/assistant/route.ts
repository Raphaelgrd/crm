import { NextRequest } from "next/server";
import { sectionGuard, aiGuard } from "@/lib/server/permissions";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { LlmError } from "@/lib/server/llm";
import { runAssistant } from "@/lib/server/assistantCore";
import type { AssistantCtx, Person } from "@/lib/server/assistantTools";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noAi = aiGuard(user);
  if (noAi) return noAi;
  const userDenied = await sectionGuard(user, ["/assistant"]);
  if (userDenied) return userDenied;

  const body = (await req.json()) as {
    messages: { role: "user" | "assistant"; content: string }[];
    me?: Person;
    team?: Person[];
    files?: AssistantCtx["files"];
  };
  const me: Person = { uid: user.uid, name: body.me?.uid === user.uid ? body.me.name : user.email.split("@")[0] };
  try {
    const r = await runAssistant({ user, me, team: body.team ?? [], files: body.files ?? [], messages: body.messages });
    return Response.json({ reply: r.reply, actions: r.actions, ...(r.provider ? { provider: r.provider } : {}) });
  } catch (e) {
    const msg = e instanceof LlmError ? e.message : `Assistant indisponible : ${e instanceof Error ? e.message : String(e)}`;
    return Response.json({ error: msg }, { status: 502 });
  }
}
