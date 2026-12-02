import Anthropic from "@anthropic-ai/sdk";
import { transcriptForPrompt, validateBriefRequest, type BriefRequest } from "../ai/brief";
import { SCAN_SCHEMA, SCAN_SYSTEM_PROMPT } from "../ai/scan";
import type { ServerEnv } from "./env";
import type { Db } from "./store";

/**
 * Sends conversations to Claude through the Message Batches API (half price,
 * no per-minute limits, usually done within the hour). Chat text passes
 * through this server on its way to Anthropic and is never stored or logged
 * here. Once the agent's browser has the results, the batch is deleted at
 * Anthropic too.
 */

export const DEFAULT_SCAN_MODEL = "claude-haiku-5-5";
export const MAX_ITEMS_PER_BATCH = 250;
/** Far above 5 agents with 10 years of chats; only stops a runaway loop. */
export const MAX_SCAN_ITEMS_PER_DAY = 60_000;
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = 86_400_000;

export function client(env: ServerEnv): Anthropic {
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 120_000 });
}

export function validateItems(body: unknown): { key: string; request: BriefRequest }[] | string {
  const items = (body as { items?: unknown })?.items;
  if (!Array.isArray(items) || items.length === 0) return "No conversations.";
  if (items.length > MAX_ITEMS_PER_BATCH) return "Too many conversations in one go.";
  const out: { key: string; request: BriefRequest }[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const key = (it as { key?: unknown })?.key;
    if (typeof key !== "string" || !KEY_RE.test(key) || seen.has(key)) return "Bad key.";
    seen.add(key);
    const request = validateBriefRequest((it as { request?: unknown }).request);
    if (typeof request === "string") return request;
    out.push({ key, request });
  }
  return out;
}

/** Counts conversations sent today; false when the daily ceiling would be passed. */
export async function takeScanQuota(db: Db, userId: string, n: number, now = Date.now()): Promise<boolean> {
  const row = await db
    .prepare(
      "INSERT INTO ai_usage (owner_id, bucket, count) VALUES (?, ?, ?) ON CONFLICT (owner_id, bucket) DO UPDATE SET count = count + excluded.count WHERE count + excluded.count <= ? RETURNING count",
    )
    .bind(`scan:${userId}`, Math.floor(now / DAY), n, MAX_SCAN_ITEMS_PER_DAY)
    .first<{ count: number }>();
  return row !== null && row.count <= MAX_SCAN_ITEMS_PER_DAY;
}

export async function submitBatch(
  env: ServerEnv,
  db: Db,
  userId: string,
  items: { key: string; request: BriefRequest }[],
): Promise<string> {
  const batch = await client(env).messages.batches.create({
    requests: items.map(({ key, request }) => ({
      custom_id: key,
      params: {
        model: env.SCAN_MODEL || DEFAULT_SCAN_MODEL,
        max_tokens: 6000,
        system: SCAN_SYSTEM_PROMPT,
        output_config: {
          effort: "low",
          format: { type: "json_schema", schema: SCAN_SCHEMA as unknown as Record<string, unknown> },
        },
        messages: [{ role: "user", content: transcriptForPrompt(request) }],
      },
    })),
  });
  await db
    .prepare("INSERT INTO scans (batch_id, user_id, created_at, items, status) VALUES (?, ?, ?, ?, 'in_progress')")
    .bind(batch.id, userId, Date.now(), items.length)
    .run();
  return batch.id;
}

export interface BatchStatus {
  batchId: string;
  items: number;
  done: number;
  ended: boolean;
}

/** The agent's batches still to collect, refreshing the ones not finished yet. */
export async function batchStatus(env: ServerEnv, db: Db, userId: string): Promise<BatchStatus[]> {
  const { results } = await db
    .prepare("SELECT batch_id, items, status, done FROM scans WHERE user_id = ? AND forgotten = 0 ORDER BY created_at LIMIT 400")
    .bind(userId)
    .all<{ batch_id: string; items: number; status: string; done: number }>();
  const api = client(env);
  // Refresh a limited number per call to stay well inside Anthropic's request limits.
  const toRefresh = results.filter((r) => r.status !== "ended").slice(0, 6);
  await Promise.all(
    toRefresh.map(async (r) => {
      try {
        const b = await api.messages.batches.retrieve(r.batch_id);
        const c = b.request_counts;
        r.done = c.succeeded + c.errored + c.canceled + c.expired;
        r.status = b.processing_status;
        await db.prepare("UPDATE scans SET status = ?, done = ? WHERE batch_id = ?").bind(r.status, r.done, r.batch_id).run();
      } catch (e) {
        if (e instanceof Anthropic.NotFoundError) {
          await db.prepare("UPDATE scans SET forgotten = 1 WHERE batch_id = ?").bind(r.batch_id).run();
          r.status = "gone";
        }
      }
    }),
  );
  return results
    .filter((r) => r.status !== "gone")
    .map((r) => ({ batchId: r.batch_id, items: r.items, done: r.done, ended: r.status === "ended" }));
}

async function owned(db: Db, userId: string, batchId: string) {
  return db
    .prepare("SELECT status FROM scans WHERE batch_id = ? AND user_id = ? AND forgotten = 0")
    .bind(batchId, userId)
    .first<{ status: string }>();
}

export type BatchAnswer = { key: string; answer: unknown } | { key: string; failed: true };

/** Results of a finished batch that belongs to this agent. null if not theirs or not finished. */
export async function batchResults(env: ServerEnv, db: Db, userId: string, batchId: string): Promise<BatchAnswer[] | null> {
  const row = await owned(db, userId, batchId);
  if (!row || row.status !== "ended") return null;
  const out: BatchAnswer[] = [];
  let input = 0;
  let output = 0;
  for await (const r of await client(env).messages.batches.results(batchId)) {
    if (r.result.type !== "succeeded") {
      out.push({ key: r.custom_id, failed: true });
      continue;
    }
    const m = r.result.message;
    input += m.usage.input_tokens + (m.usage.cache_read_input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0);
    output += m.usage.output_tokens;
    const text = m.stop_reason === "end_turn" ? m.content.find((b) => b.type === "text") : undefined;
    try {
      out.push(text && text.type === "text" ? { key: r.custom_id, answer: JSON.parse(text.text) } : { key: r.custom_id, failed: true });
    } catch {
      out.push({ key: r.custom_id, failed: true });
    }
  }
  await db
    .prepare("UPDATE scans SET input_tokens = ?, output_tokens = ? WHERE batch_id = ?")
    .bind(input, output, batchId)
    .run();
  return out;
}

/** After the browser has the results: delete the batch at Anthropic, so nothing stays there. */
export async function forgetBatch(env: ServerEnv, db: Db, userId: string, batchId: string): Promise<boolean> {
  const row = await owned(db, userId, batchId);
  if (!row) return false;
  try {
    await client(env).messages.batches.delete(batchId);
  } catch (e) {
    if (!(e instanceof Anthropic.NotFoundError)) return false;
  }
  await db.prepare("UPDATE scans SET forgotten = 1 WHERE batch_id = ?").bind(batchId).run();
  return true;
}

/** Delete-account helper: removes every batch this agent still has at Anthropic. */
export async function forgetAll(env: ServerEnv, db: Db, userId: string): Promise<void> {
  const { results } = await db
    .prepare("SELECT batch_id, status FROM scans WHERE user_id = ? AND forgotten = 0")
    .bind(userId)
    .all<{ batch_id: string; status: string }>();
  if (!env.ANTHROPIC_API_KEY) return;
  const api = client(env);
  for (const r of results) {
    try {
      if (r.status !== "ended") await api.messages.batches.cancel(r.batch_id);
      await api.messages.batches.delete(r.batch_id);
    } catch {
      // A batch still cancelling cannot be deleted yet; Anthropic removes results after 29 days.
    }
  }
}
