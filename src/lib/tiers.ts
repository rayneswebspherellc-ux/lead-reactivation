import type { ScanResult } from "./ai/scan";

/**
 * Plain-language priority for the dashboard. Decided by the AI that read the
 * whole conversation; no rules.
 */

export type Tier = "today" | "week" | "later";

export const TIER_TEXT: Record<Tier, { title: string; line: string }> = {
  today: {
    title: "Contact today",
    line: "Ready to move, or still waiting on your reply.",
  },
  week: {
    title: "This week",
    line: "Interested, or past clients due a check-in.",
  },
  later: {
    title: "When you have time",
    line: "Some interest. A light check-in is enough.",
  },
};

/** The AI's priority for this person, or null when it found they are not a lead. */
export function tierOf(r: ScanResult): Tier | null {
  return r.priority === "none" ? null : r.priority;
}
