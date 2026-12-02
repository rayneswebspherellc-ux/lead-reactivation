import { batchResults } from "@/lib/server/scan";
import { context, forbidden, json, notConfigured, readJson, sameOrigin, unauthorised } from "@/lib/server/http";

/** The AI's answers for one finished batch of this agent's conversations. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return forbidden();
  const ctx = await context(request);
  if (!ctx) return notConfigured();
  if (!ctx.user) return unauthorised();
  if (!ctx.env.ANTHROPIC_API_KEY) return json({ error: "not_connected" }, 503);
  let batchId: unknown;
  try {
    batchId = ((await readJson(request, 500)) as { batchId?: unknown })?.batchId;
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  if (typeof batchId !== "string") return json({ error: "bad_request" }, 400);
  try {
    const answers = await batchResults(ctx.env, ctx.db, ctx.user.id, batchId);
    if (!answers) return json({ error: "not_ready" }, 409);
    return json({ answers });
  } catch (e) {
    console.error("scan/results failed", (e as { status?: number })?.status ?? (e as Error)?.name);
    return json({ error: "ai_failed" }, 502);
  }
}
