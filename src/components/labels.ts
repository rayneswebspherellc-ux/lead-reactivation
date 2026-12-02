import type { Category, SkipReason } from "@/lib/ai/scan";
import type { Channel } from "@/lib/types";

export const CHANNEL_NAMES: Record<Channel, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  whatsapp: "WhatsApp",
  linkedin: "LinkedIn",
  telegram: "Telegram",
  tiktok: "TikTok",
  other: "Other",
};

/** Why a conversation was not sent to the AI. Facts only, never a judgement. */
export const SKIP_NAMES: Record<SkipReason, string> = {
  still_talking: "Still talking: a message in the last few weeks",
  nothing_from_them: "They never sent anything, so there is nothing to read",
  needs_self: "We could not tell which name is yours",
  big_group: "A big group chat, not a client conversation",
};

/** What the AI found when it says someone is not a lead. */
export const CATEGORY_NAMES: Record<Category, string> = {
  prospect: "Possible client",
  past_client: "Past client",
  agent_or_developer: "Another agent, a developer or a recruiter",
  vendor_or_spam: "Selling something to you, or spam",
  personal: "Friends, family or small talk",
  opted_out_or_moved_on: "Asked not to be contacted, or moved on",
  unclear: "Not clear from the chat",
};

export const OUTCOMES = [
  { id: "contacted", label: "Contacted" },
  { id: "replied", label: "Replied" },
  { id: "viewing", label: "Viewing booked" },
  { id: "closed", label: "Closed" },
  { id: "not_interested", label: "Not interested" },
] as const;

export type OutcomeId = (typeof OUTCOMES)[number]["id"];

export function daysLabel(days: number): string {
  if (days < 60) return `${days} days`;
  if (days < 730) return `${Math.round(days / 30)} months`;
  return `${(days / 365).toFixed(1)} years`;
}
