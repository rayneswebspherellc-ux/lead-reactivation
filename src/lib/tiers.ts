import type { ScanResult } from "./ai/scan";

/**
 * Plain-language priority for the dashboard. Decided by the AI that read the
 * whole conversation; no rules.
 */

export type Tier = "today" | "week" | "later";

export const TIER_TEXT: Record<Tier, { title: string; line: string }> = {
  today: {
    title: "Contact today",
    line: "Real interest, and they were left waiting or were close to acting. Start here.",
  },
  week: {
    title: "This week",
    line: "Real interest, worth a friendly message soon.",
  },
  later: {
    title: "When you have time",
    line: "Some interest, or a past client to keep warm.",
  },
};

/** The AI's priority for this person, or null when it found they are not a lead. */
export function tierOf(r: ScanResult): Tier | null {
  return r.priority === "none" ? null : r.priority;
}
