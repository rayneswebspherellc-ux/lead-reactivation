import { batchStatus } from "@/lib/server/scan";
import { context, forbidden, json, notConfigured, sameOrigin, unauthorised } from "@/lib/server/http";

/** How far the AI has got with this agent's conversations. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return forbidden();
  const ctx = await context(request);
  if (!ctx) return notConfigured();
  if (!ctx.user) return unauthorised();
  if (!ctx.env.ANTHROPIC_API_KEY) return json({ error: "not_connected" }, 503);
  return json({ batches: await batchStatus(ctx.env, ctx.db, ctx.user.id) });
}
