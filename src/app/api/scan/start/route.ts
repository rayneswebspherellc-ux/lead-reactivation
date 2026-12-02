import { submitBatch, takeScanQuota, validateItems } from "@/lib/server/scan";
import { context, forbidden, json, notConfigured, sameOrigin, unauthorised } from "@/lib/server/http";

/** Sends up to 250 of the agent's quiet conversations to Claude to be read. Nothing is stored here. */
const MAX_BODY = 12_000_000;

export async function POST(request: Request) {
  if (!sameOrigin(request)) return forbidden();
  const ctx = await context(request);
  if (!ctx) return notConfigured();
  if (!ctx.user) return unauthorised();
  if (!ctx.env.ANTHROPIC_API_KEY) return json({ error: "not_connected" }, 503);
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: "too_large" }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const items = validateItems(body);
  if (typeof items === "string") return json({ error: "bad_request", detail: items }, 400);
  if (!(await takeScanQuota(ctx.db, ctx.user.id, items.length))) return json({ error: "rate_limited" }, 429);
  try {
    const batchId = await submitBatch(ctx.env, ctx.db, ctx.user.id, items);
    return json({ batchId });
  } catch (e) {
    console.error("scan/start failed", (e as { status?: number })?.status ?? (e as Error)?.name);
    return json({ error: "ai_failed" }, 502);
  }
}
