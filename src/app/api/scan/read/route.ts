import { transcriptForPrompt } from "@/lib/ai/brief";
import { SCAN_SCHEMA, SCAN_SYSTEM_PROMPT } from "@/lib/ai/scan";
import { context, forbidden, json, notConfigured, sameOrigin, unauthorised } from "@/lib/server/http";
import { aiProvider, DEFAULT_SCAN_MODEL_OPENAI, openaiJson } from "@/lib/server/openai";
import { takeScanQuota, validateItems } from "@/lib/server/scan";

/**
 * Reads a handful of conversations right now (OpenAI), so the agent sees
 * their clients within minutes. Nothing is stored here except the token
 * count, for the founder's costs.
 */
const MAX_ITEMS_PER_READ = 8;
const MAX_BODY = 600_000;

export async function POST(request: Request) {
  if (!sameOrigin(request)) return forbidden();
  const ctx = await context(request);
  if (!ctx) return notConfigured();
  if (!ctx.user) return unauthorised();
  if (aiProvider(ctx.env) !== "openai") return json({ error: "not_connected" }, 503);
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
  if (items.length > MAX_ITEMS_PER_READ) return json({ error: "bad_request", detail: "Too many." }, 400);
  if (!(await takeScanQuota(ctx.db, ctx.user.id, items.length))) return json({ error: "rate_limited" }, 429);

  const model = ctx.env.OPENAI_SCAN_MODEL || DEFAULT_SCAN_MODEL_OPENAI;
  const results = await Promise.all(
    items.map(async ({ key, request: req }) => ({
      key,
      r: await openaiJson<unknown>({
        apiKey: ctx.env.OPENAI_API_KEY!,
        model,
        instructions: SCAN_SYSTEM_PROMPT,
        input: transcriptForPrompt(req),
        schemaName: "lead_scan",
        schema: SCAN_SCHEMA as unknown as Record<string, unknown>,
        effort: "low",
        maxOutputTokens: 8000,
      }),
    })),
  );

  const input = results.reduce((n, x) => n + (x.r.ok ? x.r.usage.input : 0), 0);
  const output = results.reduce((n, x) => n + (x.r.ok ? x.r.usage.output : 0), 0);
  await ctx.db
    .prepare(
      "INSERT INTO scans (batch_id, user_id, created_at, items, status, done, input_tokens, output_tokens, forgotten) VALUES (?, ?, ?, ?, 'ended', ?, ?, ?, 1)",
    )
    .bind(`rt_${crypto.randomUUID()}`, ctx.user.id, Date.now(), items.length, items.length, input, output)
    .run();

  if (results.every((x) => !x.r.ok && x.r.error === "no_credit")) return json({ error: "paused" }, 402);
  return json({
    answers: results.map(({ key, r }) =>
      r.ok ? { key, answer: r.value } : { key, failed: true, retry: r.error === "rate_limited" || r.error === "failed" },
    ),
  });
}
