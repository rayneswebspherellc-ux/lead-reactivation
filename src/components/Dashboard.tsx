"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { scanItemFor, type ScanItem, type ScanResult, type SkipReason } from "@/lib/ai/scan";
import { loadScanResults, pendingKeys, runScan, type ScanProgress } from "@/lib/client/scan";
import { fetchBrief, loadBriefs, loadOutcomes, saveOutcome, type BriefState } from "@/lib/client/store";
import { formatAmount, mergeAmounts } from "@/lib/money";
import { TIER_TEXT, tierOf, type Tier } from "@/lib/tiers";
import type { Channel, Lead } from "@/lib/types";
import type { Outcome } from "@/workers/import.worker";
import { CATEGORY_NAMES, CHANNEL_NAMES, OUTCOMES, SKIP_NAMES, daysLabel } from "./labels";
import LeadSheet from "./LeadSheet";

const PAGE = 12;
const TIERS: Tier[] = ["today", "week", "later"];
const DAY = 86_400_000;

type PanelId = Tier | "not" | "aside";

/** One list as a row: the row opens and closes it; the list shows right under the row. */
function Panel({
  id,
  open,
  onToggle,
  className,
  title,
  line,
  count,
  children,
}: {
  id: PanelId;
  open: boolean;
  onToggle: (id: PanelId) => void;
  className: string;
  title: string;
  line: string;
  count: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Bring the opened list's row to the top of the screen, so the list is right there.
    if (open) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [open]);
  return (
    <div ref={ref} className={`panel rounded-2xl scroll-mt-4 ${open ? "panel--open" : ""}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`panel-${id}`}
        onClick={() => onToggle(id)}
        className={`${className} w-full text-left rounded-2xl px-5 py-5 flex items-center gap-4`}
      >
        <span className="flex-1 min-w-0 flex flex-col gap-2">
          <span className="text-label">{title}</span>
          <span className="text-body text-rws-text-secondary/80">{line}</span>
        </span>
        <span className="text-stat">{count}</span>
        <span className="panel-sign" aria-hidden="true" />
      </button>
      {open && (
        <div id={`panel-${id}`} className="pt-4 pb-2">
          {children}
          <div className="mt-5 flex justify-center">
            <button type="button" className="btn-outline" onClick={() => onToggle(id)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface Skipped {
  leadId: string;
  reason: SkipReason;
  daysSilent: number;
}

export default function Dashboard({ outcome, quietDays }: { outcome: Outcome; quietDays: number }) {
  const [now] = useState(() => Date.now());
  const leadsById = useMemo(() => new Map(outcome.leads.map((l) => [l.id, l])), [outcome.leads]);

  // Which conversations the AI reads. Facts only: quiet, and the other person said something.
  const plan = useMemo(() => {
    const items: ScanItem[] = [];
    const skipped: Skipped[] = [];
    for (const lead of outcome.leads) {
      const it = scanItemFor(lead, now, quietDays);
      if ("skip" in it) {
        const lastAt = Math.max(...lead.conversations.map((c) => c.lastAt));
        skipped.push({ leadId: lead.id, reason: it.skip, daysSilent: Math.floor((now - lastAt) / DAY) });
      } else items.push(it);
    }
    return { items, skipped, byLead: new Map(items.map((i) => [i.leadId, i])) };
  }, [outcome.leads, now, quietDays]);

  const [results, setResults] = useState<Record<string, ScanResult>>(loadScanResults);
  const [deep, setDeep] = useState<Record<string, BriefState>>(loadBriefs);
  const [outcomes, setOutcomes] = useState<Record<string, string>>(loadOutcomes);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [channel, setChannel] = useState<Channel | "all">("all");
  const [shown, setShown] = useState<Record<Tier, number>>({ today: PAGE, week: PAGE, later: PAGE });
  const [openId, setOpenId] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const toggle = (id: PanelId) => setPanel((p) => (p === id ? null : id));
  const abort = useRef<AbortController | null>(null);

  const startScan = (send: boolean) => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    void runScan(plan.items, {
      send,
      signal: ac.signal,
      onResults: (add) => setResults((r) => ({ ...r, ...add })),
      onProgress: setProgress,
    });
  };

  // Coming back: collect answers to conversations sent on an earlier visit (nothing new is sent).
  useEffect(() => {
    const pending = pendingKeys();
    if (plan.items.some((i) => pending.has(i.key))) startScan(false);
    return () => abort.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);

  const inChannel = (id: string) => channel === "all" || leadsById.get(id)!.channels.includes(channel);

  const view = useMemo(() => {
    const groups: Record<Tier, ScanItem[]> = { today: [], week: [], later: [] };
    const notLeads: ScanItem[] = [];
    const unread: ScanItem[] = [];
    for (const it of plan.items) {
      const r = results[it.leadId];
      if (!r) {
        unread.push(it);
        continue;
      }
      if (!inChannel(it.leadId)) continue;
      const t = tierOf(r);
      if (t) groups[t].push(it);
      else notLeads.push(it);
    }
    const score = (it: ScanItem) => results[it.leadId]!.likelihood;
    for (const t of TIERS) groups[t].sort((a, b) => score(b) - score(a) || a.request.daysSilent - b.request.daysSilent);
    return { groups, notLeads, unread };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, results, channel, leadsById]);

  // Money on the table: budgets the leads stated themselves, as the AI read them.
  const money = useMemo(() => {
    const totals = new Map<string, number>();
    let people = 0;
    for (const t of TIERS) {
      for (const it of view.groups[t]) {
        const r = results[it.leadId]!;
        if (r.doNotContact || !r.budgetAmount || !r.budgetCurrency) continue;
        people++;
        const one = new Map<string, number>();
        mergeAmounts(one, [{ currency: r.budgetCurrency, amount: r.budgetAmount }]);
        for (const [c, a] of one) totals.set(c, (totals.get(c) ?? 0) + a);
      }
    }
    return { people, list: [...totals].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => b.amount - a.amount) };
  }, [view, results]);

  const total = plan.items.length;
  const read = total - view.unread.length;
  const leadCount = view.groups.today.length + view.groups.week.length + view.groups.later.length;
  const running = progress?.running ?? false;
  const failedIds = new Set(progress?.failedLeadIds ?? []);
  const notRead = plan.skipped.filter((s) => inChannel(s.leadId));
  const channels = useMemo(() => [...new Set(outcome.leads.flatMap((l) => l.channels))].sort(), [outcome.leads]);
  // What came from each platform: conversations read and clients found.
  const perPlatform = channels.map((c) => ({
    channel: c,
    conversations: plan.items.filter((it) => leadsById.get(it.leadId)!.channels.includes(c)).length,
    clients: TIERS.reduce((n, t) => n + view.groups[t].filter((it) => leadsById.get(it.leadId)!.channels.includes(c)).length, 0),
  }));

  const headline =
    total === 0
      ? "Every conversation is still active. Nice work."
      : read === 0
        ? `${plural(total, "past conversation", "past conversations")}. See who is ready to hear from you.`
        : read < total
          ? `${plural(leadCount, "client", "clients")} worth contacting found so far.`
          : leadCount === 0
            ? "No clients worth contacting in these conversations."
            : `${plural(leadCount, "client", "clients")} worth contacting.${
                view.groups.today.length ? ` Start with ${plural(view.groups.today.length, "person", "people", true)} today.` : " Start with this week's list."
              }`;

  const open = openId ? leadsById.get(openId) : undefined;
  const openItem = openId ? plan.byLead.get(openId) : undefined;
  const openResult = openId ? results[openId] : undefined;
  const openDeep = openId ? deep[openId] : undefined;
  const openSkip = openId ? plan.skipped.find((s) => s.leadId === openId) : undefined;
  const openBrief: BriefState =
    openDeep && openDeep.status !== "idle" && !(openDeep.status === "error" && openResult)
      ? openDeep
      : openResult
        ? { status: "done", brief: openResult }
        : { status: "idle" };
  const warnings = [
    ...outcome.warnings
      .filter((w) => w.code !== "duplicate_file")
      .reduce((m, w) => m.set(w.detail, (m.get(w.detail) ?? 0) + 1), new Map<string, number>()),
  ].map(([detail, n]) => ({ detail: n > 1 ? `${detail} (${n} chats)` : detail }));

  return (
    <div className="flex flex-col gap-10">
      {/* Summary */}
      <section className="border border-rws-box-border rounded-3xl p-4 sm:p-5 lg:p-6">
        <div className="bg-rws-box-fill rounded-2xl px-6 py-5 sm:px-10 lg:px-14">
          <p className="text-label text-rws-gold mb-3">Here is what we found</p>
          <h1 className="heading-section text-rws-text">{headline}</h1>

          {money.people > 0 && (
            <div className="money-line mt-5 pt-5">
              <p className="text-label text-rws-gold mb-2">Money left on the table</p>
              <p className="text-stat text-rws-text">{money.list.slice(0, 3).map(formatAmount).join(" · ")}</p>
              <p className="text-body text-rws-text-secondary/80 mt-2">
                The budgets {plural(money.people, "client", "clients")} gave you, added up.
              </p>
            </div>
          )}

          {total > 0 && ((read < total && !running) || running || progress?.error || (failedIds.size > 0 && !running)) && (
            <div className="money-line mt-5 pt-5 flex flex-col gap-4">
              {read < total && !running && (
                <>
                  <button type="button" className="btn-gold self-start" onClick={() => startScan(true)}>
                    {read === 0 ? "Show Me Who To Contact" : "Show Me The Rest"}
                  </button>
                  <p className="text-body text-rws-text-secondary/80">
                    Who to contact today, what each person wanted, and the message to send them.
                  </p>
                </>
              )}
              {running && (
                <div className="flex flex-col gap-3" role="status" aria-live="polite">
                  <p className="text-body-lg text-rws-text">
                    Finding your clients: {read.toLocaleString()} of {total.toLocaleString()} conversations.
                  </p>
                  <span className="meter" aria-hidden="true">
                    <span style={{ width: `${Math.max(2, Math.round((read / total) * 100))}%` }} />
                  </span>
                </div>
              )}
              {progress?.error && (
                <p className="text-body text-rws-gold" role="status">
                  {progress.error === "not_connected"
                    ? "This is not available yet. Please try again later."
                    : progress.error === "rate_limited"
                      ? "Today's limit is reached. Please try again tomorrow."
                      : progress.error === "paused"
                        ? "This is paused for a moment. Please try again later."
                        : progress.error === "signed_out"
                        ? "Please sign in again to continue."
                        : "Something interrupted the search. Press the button to continue."}
                </p>
              )}
              {failedIds.size > 0 && !running && (
                <p className="text-body text-rws-gold">
                  {plural(failedIds.size, "conversation needs", "conversations need")} your own look. See &ldquo;Set aside&rdquo; below.
                </p>
              )}
            </div>
          )}
        </div>

        <ul className="px-2 sm:px-6 lg:px-10 pt-5 flex flex-wrap gap-x-6 gap-y-1">
          {perPlatform.map((p) => (
            <li key={p.channel} className="text-caption text-rws-text-secondary/70">
              <span className="text-rws-gold">{CHANNEL_NAMES[p.channel]}</span> · {p.conversations.toLocaleString()} conversations
              {read > 0 ? ` · ${plural(p.clients, "client", "clients")}` : ""}
            </li>
          ))}
        </ul>

        {warnings.length > 0 && (
          <ul className="px-2 sm:px-6 lg:px-10 mt-4 flex flex-col gap-2">
            {warnings.slice(0, 6).map((w, i) => (
              <li key={i} className="text-body text-rws-text-secondary/70">
                <span className="text-label text-rws-gold mr-3">Note</span>
                {w.detail}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Your lists: tap a row to open it, tap again to close. One open at a time. */}
      {read > 0 && (
        <section aria-label="Your lists" className="flex flex-col gap-3">
          {channels.length > 1 && (
            <div className="flex items-center gap-3 mb-1">
              <label className="text-label text-rws-text-secondary/70" htmlFor="channel-filter">
                Show
              </label>
              <select
                id="channel-filter"
                value={channel}
                onChange={(e) => setChannel(e.target.value as Channel | "all")}
                className="text-body bg-rws-bg border border-rws-box-border rounded-xl px-4 py-3 text-rws-text"
              >
                <option value="all">All apps</option>
                {channels.map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_NAMES[c]}
                  </option>
                ))}
              </select>
            </div>
          )}

          {TIERS.map((t) => (
            <Panel
              key={t}
              id={t}
              open={panel === t}
              onToggle={toggle}
              className={`tier-tile tier-tile--${t}`}
              title={TIER_TEXT[t].title}
              line={TIER_TEXT[t].line}
              count={view.groups[t].length}
            >
              {view.groups[t].length === 0 ? (
                <p className="text-body text-rws-text-secondary/60">No one here.</p>
              ) : (
                <>
                  <ul className="grid gap-3 lg:grid-cols-2">
                    {view.groups[t].slice(0, shown[t]).map((it, i) => (
                      <LeadCard
                        key={it.leadId}
                        lead={leadsById.get(it.leadId)!}
                        item={it}
                        result={results[it.leadId]!}
                        deepRead={deep[it.leadId]?.status === "done"}
                        tier={t}
                        outcome={outcomes[it.leadId]}
                        filled={i % 2 === 0}
                        onOpen={() => setOpenId(it.leadId)}
                      />
                    ))}
                  </ul>
                  {shown[t] < view.groups[t].length && (
                    <div className="mt-5 flex justify-center">
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => setShown((s) => ({ ...s, [t]: s[t] + PAGE * 2 }))}
                      >
                        Show more ({view.groups[t].length - shown[t]} left)
                      </button>
                    </div>
                  )}
                </>
              )}
            </Panel>
          ))}

          <Panel
            id="not"
            open={panel === "not"}
            onToggle={toggle}
            className="border border-rws-box-border"
            title="Not clients"
            line="Friends, family, sellers, other agents, people who said no."
            count={view.notLeads.length}
          >
            <SmallList
              rows={view.notLeads.map((it) => {
                const r = results[it.leadId]!;
                return { id: it.leadId, note: `${CATEGORY_NAMES[r.category]}${r.priorityReason ? `: ${r.priorityReason}` : ""}` };
              })}
              leads={leadsById}
              onOpen={setOpenId}
            />
          </Panel>

          <Panel
            id="aside"
            open={panel === "aside"}
            onToggle={toggle}
            className="border border-rws-box-border"
            title="Set aside"
            line="Still talking, group chats, or people who never replied."
            count={notRead.length + failedIds.size}
          >
            <SmallList
              rows={[
                ...[...failedIds].map((id) => ({ id, note: "Needs your own look" })),
                ...notRead.map((s) => ({ id: s.leadId, note: SKIP_NAMES[s.reason] })),
              ]}
              leads={leadsById}
              onOpen={setOpenId}
            />
          </Panel>
        </section>
      )}

      {/* How to use */}
      <section aria-label="How to use this list" className="grid gap-4 sm:grid-cols-3">
        {[
          ["1", "Open a person", "See what they wanted and why they matter, in their own words."],
          ["2", "Decide your offer", "The tool does not know your listings. You choose what to bring them."],
          ["3", "Send and mark it", "Copy the starting message, send it, then tap what happened."],
        ].map(([n, t, d]) => (
          <div key={n} className="border border-rws-box-border rounded-2xl px-5 py-5 flex gap-4">
            <span className="step-dot text-label" aria-hidden="true">
              {n}
            </span>
            <span className="flex flex-col gap-1">
              <span className="heading-h4 text-rws-text">{t}</span>
              <span className="text-body text-rws-text-secondary/70">{d}</span>
            </span>
          </div>
        ))}
      </section>

      {open && (
        <LeadSheet
          lead={open}
          facts={{
            daysSilent: openItem?.request.daysSilent ?? openSkip?.daysSilent ?? 0,
            lastFrom: openItem ? (openItem.request.pattern === "lead_waiting" ? "lead" : "agent") : null,
          }}
          brief={openBrief}
          deep={openDeep?.status === "done"}
          note={
            openResult
              ? tierOf(openResult)
                ? openResult.priorityReason
                : `${CATEGORY_NAMES[openResult.category]}. ${openResult.priorityReason}`
              : openSkip
                ? SKIP_NAMES[openSkip.reason] + "."
                : undefined
          }
          canRead={Boolean(openItem)}
          outcome={outcomes[open.id]}
          onOutcome={(id) => setOutcomes(saveOutcome(open.id, id))}
          onRead={async () => {
            if (!openItem) return;
            const id = open.id;
            setDeep((b) => ({ ...b, [id]: { status: "loading" } }));
            const s = await fetchBrief(id, openItem.request);
            setDeep((b) => ({ ...b, [id]: s }));
          }}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

function plural(n: number, one: string, many: string, withThese = false): string {
  if (withThese) return n === 1 ? `this ${one}` : `these ${n}`;
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N}\s]/gu, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "•";
}

function LeadCard({
  lead,
  item,
  result,
  deepRead,
  tier,
  outcome,
  filled,
  onOpen,
}: {
  lead: Lead;
  item: ScanItem;
  result: ScanResult;
  deepRead: boolean;
  tier: Tier;
  outcome?: string;
  filled: boolean;
  onOpen: () => void;
}) {
  const outcomeLabel = OUTCOMES.find((o) => o.id === outcome)?.label;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`lead-card w-full h-full text-left rounded-2xl px-5 py-5 flex gap-4 ${
          filled ? "bg-rws-box-fill" : "border border-rws-box-border"
        }`}
      >
        <span className={`avatar avatar--${tier} text-label`} aria-hidden="true">
          {initials(lead.name)}
        </span>
        <span className="min-w-0 flex-1 flex flex-col gap-2">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="heading-h4 text-rws-text truncate max-w-full">{lead.name}</span>
            {outcomeLabel && <span className="chip chip--gold text-caption">{outcomeLabel}</span>}
            {result.indirect && <span className="chip chip--gold text-caption">Indirect lead</span>}
            {deepRead && <span className="chip text-caption">Full picture</span>}
          </span>
          <span className="text-caption text-rws-text-secondary/60">
            {lead.channels.map((c) => CHANNEL_NAMES[c]).join(" · ")} · quiet for {daysLabel(item.request.daysSilent)}
          </span>
          {result.priorityReason && <span className="text-body text-rws-text">{result.priorityReason}</span>}
          {result.summary && result.summary !== result.priorityReason && (
            <span className="text-body text-rws-text-secondary/80 line-clamp-2">{result.summary}</span>
          )}
          <span className="flex items-center gap-3 pt-1">
            <span className="text-caption text-rws-text-secondary/70">Chance they reply and act</span>
            <span className="meter flex-1 max-w-40" aria-hidden="true">
              <span style={{ width: `${result.likelihood}%` }} />
            </span>
            <span className="text-caption text-rws-text">{result.likelihood}%</span>
          </span>
        </span>
      </button>
    </li>
  );
}

function SmallList({
  rows,
  leads,
  onOpen,
}: {
  rows: { id: string; note: string }[];
  leads: Map<string, Lead>;
  onOpen: (id: string) => void;
}) {
  if (!rows.length) return <p className="text-body text-rws-text-secondary/60 mt-3">No one here.</p>;
  return (
    <ul className="mt-4 flex flex-col divide-y divide-rws-box-border">
      {rows.slice(0, 300).map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onOpen(r.id)} className="w-full text-left py-3 flex flex-col gap-1">
            <span className="text-body text-rws-text">{leads.get(r.id)?.name}</span>
            <span className="text-caption text-rws-text-secondary/60">{r.note}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
