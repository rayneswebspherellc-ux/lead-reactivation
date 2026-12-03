import { batchStatus } from "@/lib/server/scan";
import { context, forbidden, json, notConfigured, sameOrigin, unauthorised } from "@/lib/server/http";
import { aiProvider } from "@/lib/server/openai";

/** How far the AI has got with this agent's conversations. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return forbidden();
  const ctx = await context(request);
  if (!ctx) return notConfigured();
  if (!ctx.user) return unauthorised();
  const provider = aiProvider(ctx.env);
  if (!provider) return json({ error: "not_connected" }, 503);
  // OpenAI reads straight away ("now"); Anthropic works through batches.
  if (provider === "openai") return json({ mode: "now", batches: [] });
  return json({ mode: "batch", batches: await batchStatus(ctx.env, ctx.db, ctx.user.id) });
}
