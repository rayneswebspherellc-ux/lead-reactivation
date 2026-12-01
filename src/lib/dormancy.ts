import type { Channel, Lead, Message } from "./types";

/**
 * Rule-based dead-lead finder. No AI and no cost: it decides who is worth an
 * AI read, and in what order. It only uses what is in the conversations.
 */

export interface DormancyOptions {
  now: number;
  /** Days without any message before a lead counts as dead. Default 30. */
  quietDays?: number;
}

export type Pattern =
  /** The lead wrote last and never got an answer. */
  | "lead_waiting"
  /** The agent wrote last and the lead went quiet. */
  | "went_quiet";

export type ExcludeReason =
  | "needs_self"
  | "group_only"
  | "lead_never_wrote"
  | "opted_out"
  | "moved_on"
  | "industry"
  | "selling_to_you"
  | "spam_folder";

export interface Verdict {
  leadId: string;
  status: "dead" | "active" | "excluded";
  pattern?: Pattern;
  excludeReason?: ExcludeReason;
  daysSilent: number;
  lastTouchAt: number;
  lastLeadAt: number | null;
  /** Platform of the most recent conversation. */
  channel: Channel;
  /** The lead's last real message, as evidence. */
  lastLeadMessage?: string;
  /** 0 to 100. Ordering hint only; the AI read does the real judging. */
  prescore: number;
  signals: string[];
}

const DAY = 86_400_000;

// The lead asked not to be contacted, or said they are done. Never reactivate.
const OPT_OUT_RE =
  /(?<!\b(?:bus|metro|tram|train|one|pit|non|last|next|first)[ -])\bstop\b(?!\s+(?:by|over|at|in|near|on|off)\b)|\b(unsubscribe|not interested|no longer interested|remove me|do not (contact|message|text|call) me|don'?t (contact|message|text|call) me|leave me alone|wrong number)\b|غير مهتم|لا تتصل|لا ترسل|توقف|إلغاء الاشتراك|الغاء الاشتراك|رقم خطأ/i;

/*
 * Real estate intent is judged per message, not per word. Learned from a real
 * Facebook inbox (Oct 2026): single everyday words ("home", "budget", "sell")
 * in long chats with friends, and service sellers' pitches ("buy a house…
 * financial freedom"), were ranked as hot leads. Now a message counts only if
 * it holds a clearly real-estate term, or a property word together with a
 * deal word in the same message.
 */
const STRONG_RE =
  /\b(rent(ing|al)?|for rent|for sale|to let|lease|tenancy|mortgage|pre-?approv\w*|viewings?|off[- ]?plan|payment plan|handover|golden visa|real estate|propert(y|ies)|bedrooms?|\d\s?(bed|br|bhk)s?|villa|apartment|condo|townhouse|penthouse|duplex|bungalow|plot of land|acres?)\b|عقار|شقة|فيلا|إيجار|ايجار|استئجار|معاينة|الإقامة الذهبية/i;
const PROPERTY_RE = /\b(house|home|flat|land|plot|unit|studio|place|building|office|shop)\b|منزل|بيت|أرض|ارض|عمارة|محل/i;
const DEAL_RE =
  /\b(buy|buying|purchase|sell|selling|price|cost|how much|budget|available|availability|inspect\w*|visit|see it|view it|invest\w*|deposit|down ?payment)\b|شراء|اشتري|أشتري|بيع|ابيع|أبيع|للبيع|للإيجار|للايجار|سعر|أسعار|اسعار|بكم|متوفر|متاح|ميزانية|استثمار/i;

/** The lead already bought, rented or chose someone else. */
const MOVED_ON_RE =
  /\b(already (bought|purchased|rented|found|signed|moved|got (one|a place|an? (apartment|flat|house|home|villa|unit|condo)))|(bought|rented|found) (one|a place|something) already|found (a|another) (place|agent|broker|realtor)|(went|going|working|signed|staying) with (another|a different|other) (agent|agency|broker|brokerage|realtor)|no longer (looking|searching)|not looking anymore)\b|اشترينا|اشتريت|استأجرنا|لقينا بيت|وجدنا (شقة|بيت|وكيل)|لم نعد نبحث/i;

/** Closed deals: past clients. Worth a referral check-in, not a "contact today". */
const CLOSED_DEAL_RE =
  /\b((got|received|collected|picked up) (the|our) keys|keys? handover (is )?done|moved in|transfer (is |was )?(done|complete\w*)|title deed (is )?(ready|received|issued)|(we|it) closed|closing (is )?done|thank(s| you)( so much)? for (all your help|everything))\b|استلمنا المفاتيح|تم التحويل/i;

/** Other agents, developers and recruiters writing to the agent: business, not a client. */
const INDUSTRY_RE =
  /\b(dear (partner|broker|agent)s?|register your clients?|for your clients?|my (client|buyer)s?\b|agents?'? commission|commission (split|of)|\d+\s?% commission|co-?brok\w*|split (it )?50\/50|50\/50 split|happy to split|broker (event|portal|registration|open house)|\beoi\b|expression of interest|we are hiring|now hiring|recruit\w*|join our (team|brokerage|agency))\b/i;

/** People selling something to the agent (credit repair, followers, crypto…). */
const SOLICIT_RE =
  /(credit (report|repair|restoration)|repair (and|&) clear|negativ\w* on your|boost your|grow your (page|business|account|brand)|\bfollowers\b|\bsubscribers\b|\bseo\b|web(site)? design|graphic design|logo design|\bforex\b|\bcrypto|bitcoin|binary option|trading (signal|account|platform)|investment (plan|platform|package)|earn (up to )?\$|make money online|work from home|loan (offer|approval)|are you interested (in|to)\b|i (can|will) help you (to )?(get|grow|boost|fix|clear|increase)|(my|our) services\b|promote your|hire me\b|qualified (buyer |seller )?leads|(book|quick|free) (a )?(demo|audit)|virtual assistants?|cold calling|real estate photography|drone (video|shoot)|our portfolio)/i;

/** Closing acknowledgements: the conversation was answered, nobody is waiting. */
const ACK_RE =
  /^[\s\p{P}\p{S}]*((ok(ay)?|okk+|k|noted|sure|alright|great|perfect|cool|thanks?|thank you|thx|tnx|ty|شكرا|تمام|اوكي|طيب)( so much| very much| dear| bro| sis)?[\s\p{P}\p{S},]*)+((will|i'?ll|we'?ll) (check|think|let you know|get back|discuss|revert)[^?]{0,40})?[\s\p{P}\p{S}]*$/iu;

/** Small talk only: greetings and pleasantries. */
const SMALL_TALK_RE =
  /^\W*(hi+|hello|hey|hy|hiya|good (morning|afternoon|evening|night|day)|happy .{0,30}|how are you.{0,30}|how (is|was) .{0,30}|thanks?.{0,30}|thank you.{0,30}|ok(ay)?|alright|amen.{0,20}|god bless.{0,30}|yes|yeah|no|lol|nice|cool|congrat\w*.{0,30}|welcome|dear|bro|sis)\W*$/i;

/** The classic one-line reply to a listing post or ad. Real leads, even with no other words. */
const AD_REPLY_RE =
  /\b(price|prices|cost|how much|available|availability|details|more info|interested|location|rent or (sale|buy)|for (sale|rent))\b|سعر|بكم|متوفر|متاح|التفاصيل/i;
/** Short: a one-liner such as "Price?", "Wats the price", "available?" (not a paragraph that happens to say "cost"). */
const isAdReply = (text: string) => text.length <= 40 && AD_REPLY_RE.test(text);

export function isIntentMessage(text: string): boolean {
  return STRONG_RE.test(text) || (PROPERTY_RE.test(text) && DEAL_RE.test(text)) || isAdReply(text);
}

// Words that show real estate intent (English and Arabic). Each distinct hit adds a little.
const INTENT_TERMS: [string, RegExp][] = [
  ["buy", /\b(buy|buying|purchase|purchasing)\b|شراء|اشتري/i],
  ["sell", /\b(sell|selling|list my|listing)\b|بيع/i],
  ["rent", /\b(rent|renting|lease|tenancy)\b|إيجار|ايجار|استئجار/i],
  ["budget", /\b(budget|price|cost|how much|asking)\b|ميزانية|سعر|أسعار|اسعار|بكم/i],
  ["listing", /\b(available|availability|details|interested|location)\b|متاح|متوفر|التفاصيل/i],
  ["viewing", /\b(viewing|visit|view (it|the)|see (it|the (unit|place|property|apartment|villa|house))|inspect\w*|tour)\b|معاينة|زيارة/i],
  ["bedrooms", /\b(\d\s?(bed|br|bhk|bedroom)s?|studio|bedrooms?)\b|غرف|غرفة/i],
  ["property", /\b(villa|apartment|flat|townhouse|penthouse|condo|duplex|plot|land|house|home)\b|شقة|فيلا|أرض|منزل/i],
  ["offplan", /\b(off[- ]?plan|handover|payment plan|launch)\b/i],
  ["finance", /\b(mortgage|pre-?approv\w*|down ?payment|deposit|cash buyer|financ\w*)\b|تمويل|رهن/i],
  ["invest", /\b(invest\w*|roi|yield|rental income|golden visa)\b|استثمار|الإقامة الذهبية/i],
  ["money", /\b(aed|dhs?|bhd|bd|usd|cad|\d+\s?(k|m|mn|million))\b|\$\s?\d|درهم|دينار|مليون|ألف|الف/i],
  ["timing", /\b(next month|this year|asap|urgent|moving|relocat\w*|when can)\b/i],
];

export function evaluateLead(lead: Lead, opts: DormancyOptions): Verdict {
  const quietDays = opts.quietDays ?? 30;
  const convs = lead.conversations;
  const known = convs.filter((c) => c.selfKnown);
  const latest = [...convs].sort((a, b) => b.lastAt - a.lastAt)[0]!;
  const lastTouchAt = Math.max(...convs.map((c) => c.lastAt));
  const daysSilent = Math.floor((opts.now - lastTouchAt) / DAY);
  const base = {
    leadId: lead.id,
    daysSilent,
    lastTouchAt,
    channel: latest.channel,
    prescore: 0,
    signals: [] as string[],
  };

  if (!known.length) {
    return { ...base, status: "excluded", excludeReason: "needs_self", lastLeadAt: null };
  }
  // A small group (the agent plus a couple, a family) is still a client conversation.
  const oneToOne = known.filter((c) => !c.isGroup || (c.participants.length <= 3 && c.agentTextCount > 0));
  if (!oneToOne.length) {
    return { ...base, status: "excluded", excludeReason: "group_only", lastLeadAt: null };
  }
  const lastLeadAt = maxOrNull(oneToOne.map((c) => c.lastLeadAt));
  const leadTexts = oneToOne.reduce((n, c) => n + c.leadTextCount, 0);
  const excerptAll = oneToOne.flatMap((c) => c.excerpt);
  // Gulf buyers often only send voice notes and photos. They did answer.
  const voiceOnly =
    leadTexts === 0 &&
    excerptAll.some((m) => m.from === "lead" && (m.kind === "media" || m.kind === "call")) &&
    excerptAll.some((m) => m.from === "agent" && m.kind === "text" && isIntentMessage(m.text));
  if (leadTexts === 0 && !voiceOnly) {
    return { ...base, status: "excluded", excludeReason: "lead_never_wrote", lastLeadAt };
  }
  if (oneToOne.every((c) => /spam|filtered/i.test(c.folder ?? ""))) {
    return { ...base, status: "excluded", excludeReason: "spam_folder", lastLeadAt };
  }

  const leadMsgs: Message[] = oneToOne
    .flatMap((c) => c.excerpt)
    .filter((m) => m.from === "lead" && m.kind === "text")
    .sort((a, b) => a.at - b.at);
  const lastLeadMessage = leadMsgs[leadMsgs.length - 1]?.text;
  // "We already bought elsewhere" → agent: "Congrats!" → lead: "Thank you 🙏". Look past the pleasantries.
  const lastSubstantive = [...leadMsgs].reverse().find((m) => !SMALL_TALK_RE.test(m.text.trim()) && !ACK_RE.test(m.text.trim()))?.text;
  const recent = [lastLeadMessage, lastSubstantive].filter((t): t is string => Boolean(t));
  if (recent.some((t) => MOVED_ON_RE.test(t))) {
    return { ...base, status: "excluded", excludeReason: "moved_on", lastLeadAt, lastLeadMessage };
  }
  if (lastLeadMessage && OPT_OUT_RE.test(lastLeadMessage)) {
    return {
      ...base,
      status: "excluded",
      excludeReason: "opted_out",
      lastLeadAt,
      lastLeadMessage,
    };
  }

  const latestKnown = [...oneToOne].sort((a, b) => b.lastAt - a.lastAt)[0]!;
  // A lead whose last word was "Ok thanks 👍" is not waiting for an answer.
  const pattern: Pattern =
    latestKnown.lastTextFrom === "lead" && !(lastLeadMessage && ACK_RE.test(lastLeadMessage.trim()))
      ? "lead_waiting"
      : "went_quiet";

  // Prescore: an ordering hint built only from the conversation.
  let score = 0;
  const signals: string[] = [];
  const intentMsgs = leadMsgs.filter((m) => isIntentMessage(m.text));
  const solicitMsgs = leadMsgs.filter((m) => SOLICIT_RE.test(m.text));
  if (solicitMsgs.length > 0 && solicitMsgs.length >= intentMsgs.length) {
    return { ...base, status: "excluded", excludeReason: "selling_to_you", lastLeadAt, lastLeadMessage };
  }
  if (leadMsgs.some((m) => INDUSTRY_RE.test(m.text))) {
    return { ...base, status: "excluded", excludeReason: "industry", lastLeadAt, lastLeadMessage };
  }
  const smallTalkOnly = leadMsgs.length > 0 && leadMsgs.every((m) => SMALL_TALK_RE.test(m.text.trim()));
  // A long personal chat that mentions rent or a visit home now and then is not a lead.
  // Real leads open with the inquiry (or the agent's reply to it); family and friends do not.
  const opening = oneToOne.flatMap((c) => c.excerpt.filter((m) => m.kind === "text" && m.from !== "system").slice(0, 4));
  const personal = leadTexts >= 30 && !opening.some((m) => isIntentMessage(m.text));
  const pastClient = leadMsgs.slice(-8).some((m) => CLOSED_DEAL_RE.test(m.text));
  // Signals come only from messages that really talk about property (the agent's, for voice-note leads).
  const allLeadText = (voiceOnly
    ? excerptAll.filter((m) => m.from === "agent" && m.kind === "text" && isIntentMessage(m.text))
    : intentMsgs
  ).map((m) => m.text).join("\n");
  let intent = 0;
  const intentSignals: string[] = [];
  for (const [name, re] of INTENT_TERMS) {
    if (re.test(allLeadText)) {
      intent++;
      intentSignals.push(name);
    }
  }
  // An unanswered lead matters most when they showed real estate intent;
  // an unanswered "thanks for connecting" should not outrank a real buyer.
  if (pattern === "lead_waiting") {
    score += intent > 0 ? 25 : 6;
    signals.push("left without a reply");
  }
  if (lastLeadMessage?.trim().endsWith("?") || lastLeadMessage?.trim().endsWith("؟")) {
    score += 10;
    signals.push("last message was a question");
  }
  // A long chat only counts for much when it is about property.
  score += intent > 0 ? Math.min(20, leadTexts * 2) : Math.min(6, leadTexts);
  if (smallTalkOnly) {
    score = Math.min(score, 20);
    signals.push("small talk only");
  }
  if (personal) {
    score = Math.min(score, 20);
    signals.push("personal chat");
  }
  if (pastClient) {
    score = Math.min(score, 30);
    signals.push("past client");
  }
  if (voiceOnly) signals.push("voice notes only");
  signals.push(...intentSignals);
  score += Math.min(28, intent * 4);
  if (daysSilent <= 180) score += 15;
  else if (daysSilent <= 365) score += 10;
  else if (daysSilent <= 730) score += 5;
  if (lead.channels.length > 1) {
    score += 5;
    signals.push("several platforms");
  }

  return {
    ...base,
    status: daysSilent >= quietDays ? "dead" : "active",
    pattern,
    lastLeadAt,
    lastLeadMessage,
    prescore: Math.min(100, score),
    signals,
  };
}

/** Every lead judged; dead leads first, highest prescore first. */
export function findDeadLeads(leads: Lead[], opts: DormancyOptions): Verdict[] {
  const order = { dead: 0, active: 1, excluded: 2 } as const;
  return leads
    .map((l) => evaluateLead(l, opts))
    .sort((a, b) => order[a.status] - order[b.status] || b.prescore - a.prescore);
}

function maxOrNull(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? Math.max(...v) : null;
}
