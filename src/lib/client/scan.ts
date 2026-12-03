"use client";

import { looksLikeScan, sanitiseScan, type ScanItem, type ScanResult } from "../ai/scan";

/**
 * Runs "AI reads every chat" from the browser:
 *  1. sends the quiet conversations to our server in batches of 200 (it passes
 *     them to Claude's Batch API and keeps nothing);
 *  2. checks progress every few seconds;
 *  3. collects each finished batch, checks every answer against the chat it
 *     came from (quotes must be real), saves it in this browser, and has the
 *     batch deleted at Anthropic.
 * If the page is closed, the reading carries on; the next time the same chats
 * are added, finished answers are collected and nothing is sent or paid twice.
 */

const RESULTS_KEY = "lr.scan.v1";
const PENDING_KEY = "lr.scan.pending.v1";
const CHUNK = 200;
const POLL_MS = 15_000;
/** Read-now mode: conversations per request, and requests at once (about 48 conversations in flight). */
const NOW_GROUP = 8;
const NOW_PARALLEL = 6;

export interface ScanProgress {
  total: number;
  read: number;
  waiting: number;
  failed: number;
  /** Leads the AI could not read, even on a second try. Shown to the agent, never hidden. */
  failedLeadIds: string[];
  running: boolean;
  error?: "not_connected" | "rate_limited" | "failed" | "signed_out" | "paused";
}

/* ─── Storage (this browser only; "Delete everything" clears it) ─── */

export function loadScanResults(): Record<string, ScanResult> {
  try {
    return JSON.parse(localStorage.getItem(RESULTS_KEY) ?? "{}") as Record<string, ScanResult>;
  } catch {
    return {};
  }
}

function saveScanResults(add: Record<string, ScanResult>): void {
  try {
    const all = { ...loadScanResults(), ...add };
    localStorage.setItem(RESULTS_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: results still show for this visit.
  }
}

function loadPending(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

function savePending(p: Record<string, string>): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(p));
  } catch {
    // ignore
  }
}

/* ─── Server calls ─── */

class ScanError extends Error {
  constructor(readonly reason: NonNullable<ScanProgress["error"]>) {
    super(reason);
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ScanError("failed");
  }
  if (res.status === 401) throw new ScanError("signed_out");
  if (res.status === 503) throw new ScanError("not_connected");
  if (res.status === 429) throw new ScanError("rate_limited");
  if (res.status === 402) throw new ScanError("paused");
  if (!res.ok) throw new ScanError("failed");
  return (await res.json()) as T;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

/* ─── The run ─── */

export async function runScan(
  items: ScanItem[],
  opts: {
    onResults: (add: Record<string, ScanResult>) => void;
    onProgress: (p: ScanProgress) => void;
    signal: AbortSignal;
    /** Send conversations that have no answer yet (false = only collect what was sent before). */
    send: boolean;
  },
): Promise<void> {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const have = loadScanResults();
  const pending = loadPending();
  const failedOnce = new Set<string>();
  const failed = new Set<string>();
  const progress: ScanProgress = { total: items.length, read: 0, waiting: 0, failed: 0, failedLeadIds: [], running: true };
  const update = () => {
    progress.read = items.filter((i) => have[i.leadId]).length;
    progress.waiting = items.filter((i) => !have[i.leadId] && pending[i.key]).length;
    progress.failed = failed.size;
    progress.failedLeadIds = [...failed].map((k) => byKey.get(k)?.leadId).filter((x): x is string => Boolean(x));
    opts.onProgress({ ...progress });
  };

  /**
   * Read straight away (OpenAI): small groups, several at a time, results
   * shown as each group returns. A conversation that fails is tried again
   * once; after that it is listed for the agent, never hidden.
   */
  const readNow = async (todo: ScanItem[]) => {
    const queue: ScanItem[][] = [];
    for (let i = 0; i < todo.length; i += NOW_GROUP) queue.push(todo.slice(i, i + NOW_GROUP));
    let stop: ScanError | null = null;
    const worker = async () => {
      while (queue.length && !stop && !opts.signal.aborted) {
        const group = queue.shift()!;
        let answers: { key: string; answer?: unknown; failed?: true; retry?: boolean }[];
        try {
          ({ answers } = await post<{ answers: typeof answers }>("/api/scan/read", {
            items: group.map((it) => ({ key: it.key, request: it.request })),
          }));
        } catch (e) {
          const err = e instanceof ScanError ? e : new ScanError("failed");
          if (err.reason === "failed" && group.some((g) => !failedOnce.has(g.key))) {
            // The connection dropped: try this group once more, later.
            for (const g of group) failedOnce.add(g.key);
            queue.push(group);
            continue;
          }
          if (err.reason === "failed") {
            for (const g of group) failed.add(g.key);
            update();
            continue;
          }
          stop = err;
          break;
        }
        const add: Record<string, ScanResult> = {};
        const again: ScanItem[] = [];
        for (const a of answers) {
          const item = byKey.get(a.key);
          if (!item) continue;
          if ("answer" in a && looksLikeScan(a.answer)) add[item.leadId] = sanitiseScan(a.answer, item.request);
          else if (!failedOnce.has(a.key)) {
            failedOnce.add(a.key);
            again.push(item);
          } else failed.add(a.key);
        }
        if (again.length) queue.push(again);
        Object.assign(have, add);
        saveScanResults(add);
        opts.onResults(add);
        update();
      }
    };
    await Promise.all(Array.from({ length: NOW_PARALLEL }, worker));
    if (stop) throw stop;
  };

  const submit = async (batch: ScanItem[]) => {
    for (let i = 0; i < batch.length && !opts.signal.aborted; i += CHUNK) {
      const chunk = batch.slice(i, i + CHUNK);
      const { batchId } = await post<{ batchId: string }>("/api/scan/start", {
        items: chunk.map((it) => ({ key: it.key, request: it.request })),
      });
      for (const it of chunk) pending[it.key] = batchId;
      savePending(pending);
      update();
    }
  };

  try {
    update();
    const first = await post<{ mode?: "now" | "batch" }>("/api/scan/status", {});
    if (first.mode === "now") {
      if (opts.send) await readNow(items.filter((i) => !have[i.leadId]));
      progress.running = false;
      update();
      return;
    }
    if (opts.send) {
      await submit(items.filter((i) => !have[i.leadId] && !pending[i.key]));
    }

    while (!opts.signal.aborted) {
      const { batches } = await post<{ batches: { batchId: string; items: number; done: number; ended: boolean }[] }>(
        "/api/scan/status",
        {},
      );
      // Forget pending keys whose batch no longer exists (deleted or expired): they can be sent again.
      const live = new Set(batches.map((b) => b.batchId));
      for (const [k, b] of Object.entries(pending)) if (!live.has(b)) delete pending[k];

      for (const b of batches.filter((x) => x.ended)) {
        if (opts.signal.aborted) break;
        const { answers } = await post<{ answers: ({ key: string; answer: unknown } | { key: string; failed: true })[] }>(
          "/api/scan/results",
          { batchId: b.batchId },
        );
        const add: Record<string, ScanResult> = {};
        const retry: ScanItem[] = [];
        for (const a of answers) {
          const item = byKey.get(a.key);
          delete pending[a.key];
          if (!item) continue; // a chat that is not in this import
          if ("answer" in a && looksLikeScan(a.answer)) {
            add[item.leadId] = sanitiseScan(a.answer, item.request);
          } else if (!failedOnce.has(a.key)) {
            failedOnce.add(a.key);
            retry.push(item);
          } else {
            failed.add(a.key);
          }
        }
        Object.assign(have, add);
        saveScanResults(add);
        savePending(pending);
        opts.onResults(add);
        await post("/api/scan/forget", { batchId: b.batchId }).catch(() => null);
        // An answer that could not be read is tried once more, so no chat is silently skipped.
        if (retry.length && opts.send) await submit(retry);
        else for (const r of retry) failed.add(r.key);
        update();
      }
      savePending(pending);
      update();
      if (!Object.keys(pending).some((k) => byKey.has(k))) break;
      await sleep(POLL_MS, opts.signal);
    }
    progress.running = false;
    update();
  } catch (e) {
    progress.running = false;
    progress.error = e instanceof ScanError ? e.reason : "failed";
    update();
  }
}

export function clearScanStorage(): void {
  try {
    localStorage.removeItem(RESULTS_KEY);
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // ignore
  }
}

/** Conversations sent earlier whose answers have not been collected yet. */
export function pendingKeys(): Set<string> {
  return new Set(Object.keys(loadPending()));
}
