import Anthropic from "@anthropic-ai/sdk";
import {
  BRIEF_SCHEMA,
  SYSTEM_PROMPT,
  sanitiseBrief,
  transcriptForPrompt,
  validateBriefRequest,
  type Brief,
  type BriefRequest,
} from "@/lib/ai/brief";
import { consumeAiQuota } from "@/lib/server/auth";
import { context, forbidden, json, notConfigured, sameOrigin, unauthorised } from "@/lib/server/http";
import { aiProvider, DEFAULT_DEEP_MODEL_OPENAI, openaiJson } from "@/lib/server/openai";

export { sameOrigin };

/**
 * "Get The Full Picture": an in-depth read of one lead (OpenAI GPT-6.2 Astra when an OpenAI key is set, else Claude), for a signed-in agent only. The browser sends
 * only that lead's trimmed transcript; nothing is stored or logged here.
 *
 * Guards: same-origin only, sign-in required (strangers cannot spend AI
 * credit), per-agent quota far above real use (300 an hour, 2,000 a day),
 * body size measured not trusted, input validated before any cost.
 */

const MAX_BODY = 200_000;

export async function POST(request: Request) {
  if (!sameOrigin(request)) return forbidden();
  const ctx = await context(request);
  if (!ctx) return notConfigured();
  if (!ctx.user) return unauthorised();
  const provider = aiProvider(ctx.env);
  if (!provider) return json({ error: "not_connected" }, 503);

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return json({ error: "too_large" }, 413);
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: "too_large" }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const req = validateBriefRequest(body);
  if (typeof req === "string") return json({ error: "bad_request", detail: req }, 400);
  if (!(await consumeAiQuota(ctx.db, ctx.user.id))) return json({ error: "rate_limited" }, 429);

  const raw =
    provider === "openai"
      ? await readWithOpenAI(ctx.env.OPENAI_API_KEY!, ctx.env.OPENAI_MODEL, req)
      : await readWithClaude(ctx.env.ANTHROPIC_API_KEY!, ctx.env.ANTHROPIC_MODEL, req);
  if (!raw) return json({ error: "ai_failed" }, 502);
  return json({ brief: sanitiseBrief(raw, req) });
}

/** Default: Claude Opus 5.5. Set ANTHROPIC_MODEL (e.g. claude-sonnet-5-5) to change it without a code change. */
const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";

async function readWithClaude(apiKey: string, model: string | undefined, req: BriefRequest): Promise<Brief | null> {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 90_000 });
  try {
    const msg = await client.messages.create({
      model: model || DEFAULT_CLAUDE_MODEL,
      max_tokens: 8000,
      system: SYSTEM_PROMPT,
      // A careful read, not deep research: low effort keeps each lead fast and cheap.
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: BRIEF_SCHEMA.schema as unknown as Record<string, unknown> },
      },
      messages: [{ role: "user", content: transcriptForPrompt(req) }],
    });
    if (msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") return null;
    const text = msg.content.find((b) => b.type === "text");
    return text && text.type === "text" ? (JSON.parse(text.text) as Brief) : null;
  } catch (e) {
    // Log only the error class and status: never the conversation.
    console.error("read-lead: Claude call failed", e instanceof Anthropic.APIError ? e.status : (e as Error)?.name);
    return null;
  }
}

async function readWithOpenAI(apiKey: string, model: string | undefined, req: BriefRequest): Promise<Brief | null> {
  const r = await openaiJson<Brief>({
    apiKey,
    model: model || DEFAULT_DEEP_MODEL_OPENAI,
    instructions: SYSTEM_PROMPT,
    input: transcriptForPrompt(req),
    schemaName: "lead_brief",
    schema: BRIEF_SCHEMA.schema as unknown as Record<string, unknown>,
    // The careful read the agent asked for: think it through.
    effort: "high",
    maxOutputTokens: 20_000,
  });
  return r.ok ? r.value : null;
}
