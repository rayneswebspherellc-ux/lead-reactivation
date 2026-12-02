import { forgetBatch } from "@/lib/server/scan";
import { context, forbidden, json, notConfigured, readJson, sameOrigin, unauthorised } from "@/lib/server/http";

/** The browser has saved the results: delete that batch at Anthropic. */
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
  return json({ ok: await forgetBatch(ctx.env, ctx.db, ctx.user.id, batchId) });
}
