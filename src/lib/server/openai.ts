import type { ServerEnv } from "./env";

/**
 * OpenAI Responses API, raw HTTP (fetch), Structured Outputs in strict mode.
 * Format checked against developers.openai.com (3 Dec 2026):
 *   POST /v1/responses { model, instructions, input, reasoning: { effort },
 *   max_output_tokens, store, text: { format: { type: "json_schema", name, strict, schema } } }
 *   → output[] item type "message" → content[] type "output_text" (.text) or "refusal".
 * store: false, so OpenAI keeps no response state for us.
 */

/** Reads every quiet chat. */
export const DEFAULT_SCAN_MODEL_OPENAI = "gpt-6.2-sol";
/** "Get The Full Picture" on one lead. */
export const DEFAULT_DEEP_MODEL_OPENAI = "gpt-6.2-astra";

export type AiProvider = "openai" | "anthropic";

/** OpenAI when its key is set (or AI_PROVIDER says so); Anthropic otherwise. */
export function aiProvider(env: ServerEnv): AiProvider | null {
  if (env.AI_PROVIDER === "anthropic" && env.ANTHROPIC_API_KEY) return "anthropic";
  if (env.AI_PROVIDER === "openai" && env.OPENAI_API_KEY) return "openai";
  if (env.OPENAI_API_KEY) return "openai";
  if (env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

export type OpenAiError = "rate_limited" | "no_credit" | "refused" | "failed";
export type OpenAiResult<T> =
  | { ok: true; value: T; usage: { input: number; output: number } }
  | { ok: false; error: OpenAiError; status?: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function openaiJson<T>(opts: {
  apiKey: string;
  model: string;
  instructions: string;
  input: string;
  schemaName: string;
  schema: Record<string, unknown>;
  effort: "low" | "medium" | "high";
  maxOutputTokens: number;
  /** Total attempts on temporary errors (429 slow down, 500, 503, network). */
  attempts?: number;
}): Promise<OpenAiResult<T>> {
  const attempts = opts.attempts ?? 4;
  let last: OpenAiResult<T> = { ok: false, error: "failed" };
  for (let i = 0; i < attempts; i++) {
    let res: Response;
    try {
      res = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: opts.model,
          instructions: opts.instructions,
          input: opts.input,
          reasoning: { effort: opts.effort },
          max_output_tokens: opts.maxOutputTokens,
          store: false,
          text: { format: { type: "json_schema", name: opts.schemaName, strict: true, schema: opts.schema } },
        }),
      });
    } catch {
      last = { ok: false, error: "failed" };
      await sleep(backoff(i));
      continue;
    }

    if (res.ok) return parse<T>(await res.json().catch(() => null));

    const body = (await res.json().catch(() => null)) as { error?: { code?: string; type?: string } } | null;
    const code = body?.error?.code ?? body?.error?.type ?? "";
    // Out of credit or over the spend limit: retrying cannot help.
    if (/credit|quota|spend_limit|billing/i.test(code)) return { ok: false, error: "no_credit", status: res.status };
    if (res.status === 429 || res.status >= 500) {
      last = { ok: false, error: res.status === 429 ? "rate_limited" : "failed", status: res.status };
      const after = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 20_000) : backoff(i));
      continue;
    }
    // 400/401/403/404: a mistake in the request or the key. Log the code only, never the chat.
    console.error("openai: request refused", res.status, code);
    return { ok: false, error: "failed", status: res.status };
  }
  return last;
}

function backoff(i: number): number {
  return Math.min(1000 * 2 ** i, 12_000) + Math.floor(Math.random() * 500);
}

interface ResponsesBody {
  status?: string;
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

function parse<T>(data: unknown): OpenAiResult<T> {
  const r = data as ResponsesBody | null;
  if (!r) return { ok: false, error: "failed" };
  const usage = { input: r.usage?.input_tokens ?? 0, output: r.usage?.output_tokens ?? 0 };
  const parts = (r.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
  if (parts.some((p) => p.type === "refusal")) return { ok: false, error: "refused" };
  if (r.status && r.status !== "completed") return { ok: false, error: "failed" };
  const text = parts.find((p) => p.type === "output_text")?.text;
  if (!text) return { ok: false, error: "failed" };
  try {
    return { ok: true, value: JSON.parse(text) as T, usage };
  } catch {
    return { ok: false, error: "failed" };
  }
}
