"use client";

import { buildBriefRequest, type Brief } from "../ai/brief";
import type { Verdict } from "../dormancy";
import type { Lead } from "../types";

/**
 * Outcomes (contacted, replied…) are remembered on this device only, keyed by
 * lead id. They hold no chat content. Accounts and syncing come later.
 */
const KEY = "lr.outcomes.v1";

export function loadOutcomes(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveOutcome(leadId: string, outcome: string | null): Record<string, string> {
  const all = loadOutcomes();
  if (outcome) all[leadId] = outcome;
  else delete all[leadId];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // storage full or blocked: the choice still shows for this session
  }
  return all;
}

/**
 * AI reads are kept in this browser too, so a lead read once is not paid for
 * again on the next visit (lead ids are stable across re-imports of the same
 * chats). "Delete everything" removes them.
 */
const BRIEFS_KEY = "lr.briefs.v1";
const MAX_SAVED_BRIEFS = 3000;

export function loadBriefs(): Record<string, BriefState> {
  try {
    const saved = JSON.parse(localStorage.getItem(BRIEFS_KEY) ?? "{}") as Record<string, Brief>;
    return Object.fromEntries(Object.entries(saved).map(([id, brief]) => [id, { status: "done", brief }]));
  } catch {
    return {};
  }
}

export function saveBrief(leadId: string, brief: Brief): void {
  try {
    const all = JSON.parse(localStorage.getItem(BRIEFS_KEY) ?? "{}") as Record<string, Brief>;
    delete all[leadId];
    all[leadId] = brief;
    const ids = Object.keys(all);
    for (const id of ids.slice(0, Math.max(0, ids.length - MAX_SAVED_BRIEFS))) delete all[id];
    localStorage.setItem(BRIEFS_KEY, JSON.stringify(all));
  } catch {
    // storage full or blocked: the read still shows for this visit
  }
}

export type BriefState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; brief: Brief }
  | { status: "error"; reason: "not_connected" | "rate_limited" | "failed" };

/** Ask the server to read one lead. Only that lead's trimmed transcript is sent. */
export async function fetchBrief(lead: Lead, verdict: Verdict): Promise<BriefState> {
  const req = buildBriefRequest(lead, verdict);
  if (!req.lines.length) return { status: "error", reason: "failed" };
  try {
    const res = await fetch("/api/read-lead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });
    if (res.status === 503) return { status: "error", reason: "not_connected" };
    if (res.status === 429) return { status: "error", reason: "rate_limited" };
    if (!res.ok) return { status: "error", reason: "failed" };
    const data = (await res.json()) as { brief: Brief };
    saveBrief(lead.id, data.brief);
    return { status: "done", brief: data.brief };
  } catch {
    return { status: "error", reason: "failed" };
  }
}

/** Run tasks with a small concurrency limit. */
export async function pool<T>(items: T[], size: number, run: (item: T) => Promise<boolean>): Promise<void> {
  let i = 0;
  let stop = false;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (!stop && i < items.length) {
      const item = items[i++]!;
      const ok = await run(item);
      if (!ok) stop = true;
    }
  });
  await Promise.all(workers);
}

/**
 * "Delete everything": removes all this app keeps in this browser (outcomes,
 * settings). The chats themselves were never saved anywhere: they lived only
 * in the open page, which the caller resets. When accounts exist this will
 * also call the server's delete endpoint (LeadStore.deleteEverything).
 */
export function clearAllLocalData(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("lr.")) localStorage.removeItem(k);
  } catch {
    // storage blocked: nothing was saved there
  }
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith("lr.")) sessionStorage.removeItem(k);
  } catch {
    // same
  }
}
