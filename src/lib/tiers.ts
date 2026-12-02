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
    line: "Interested. Worth a message this week.",
  },
  later: {
    title: "When you have time",
    line: "Some interest, or past clients to keep warm.",
  },
};

/** The AI's priority for this person, or null when it found they are not a lead. */
export function tierOf(r: ScanResult): Tier | null {
  return r.priority === "none" ? null : r.priority;
}
