import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as forgetRoute } from "../src/app/api/scan/forget/route";
import { POST as resultsRoute } from "../src/app/api/scan/results/route";
import { POST as startRoute } from "../src/app/api/scan/start/route";
import { POST as statusRoute } from "../src/app/api/scan/status/route";
import { POST as readRoute } from "../src/app/api/scan/read/route";
import { sanitiseScan, scanItemFor, type ScanResult } from "../src/lib/ai/scan";
import { Importer } from "../src/lib/import";
import { createSession, userForGoogle } from "../src/lib/server/auth";
import { setTestEnv, type ServerEnv } from "../src/lib/server/env";
import { testDb } from "./db";
import { NOW } from "./helpers";

async function leadsFrom(files: Record<string, string>) {
  const imp = new Importer();
  for (const [name, text] of Object.entries(files)) await imp.addFile(name, new TextEncoder().encode(text));
  return imp.finish().leads;
}

const answer: ScanResult = {
  isLead: true,
  indirect: false,
  category: "prospect",
  priority: "today",
  priorityReason: "Asked to view a villa and never got a reply.",
  interest: 80,
  likelihood: 75,
  who: "buyer",
  wanted: { area: "Arabian Ranches", propertyType: "villa", budget: "AED 4M", timeline: null },
  stage: "asked for a viewing",
  whyCold: "Possibly the reply was missed.",
  summary: "Buyer for a villa in Arabian Ranches.",
  evidence: [{ point: "Asked to view", quote: "Can I view it" }, { point: "Made up", quote: "I will pay cash today" }],
  thinkAbout: ["Is there still a villa near AED 4M?"],
  opener: "Hi Sara, still looking in Arabian Ranches? see www.example.com",
  language: "English",
  doNotContact: false,
  budgetAmount: 4_000_000,
  budgetCurrency: "AED",
};

describe("which conversations the AI reads (facts only, no rules)", () => {
  it("sends every quiet chat where the other person wrote anything, and says why others are not sent", async () => {
    const old = "01/06/2026";
    const leads = await leadsFrom({
      "WhatsApp Chat with Sara.txt": `${old}, 10:00 - Sara: Hi, villa in Arabian Ranches? Can I view it\n${old}, 10:30 - Layla: Hello\n`,
      "WhatsApp Chat with Mo.txt": `${old}, 10:00 - Mo: Price?\n${old}, 10:30 - Layla: Hello Mo\n`,
      "WhatsApp Chat with Friend.txt": `${old}, 10:00 - Friend: how is your mum\n${old}, 10:30 - Layla: fine\n`,
      "WhatsApp Chat with Nour.txt": `${old}, 10:00 - Layla: Hi Nour\n${old}, 10:30 - Nour: Can I see the flat tomorrow?\n`,
      "WhatsApp Chat with Silent.txt": `${old}, 10:00 - Layla: New launch!\n${old}, 10:01 - Layla: Hello?\n`,
    });
    const by = (n: string) => scanItemFor(leads.find((l) => l.name === n)!, NOW, 30);
    // No rule hides "Price?" or a friend: the AI decides.
    expect("request" in by("Sara") && "request" in by("Mo") && "request" in by("Friend")).toBe(true);
    expect(by("Silent")).toEqual({ skip: "nothing_from_them" });
    // Nour wrote last and is waiting for a reply: read even though it was only days ago.
    expect("request" in scanItemFor(leads.find((l) => l.name === "Nour")!, Date.UTC(2026, 5, 3), 30)).toBe(true);
    // Sara got the last reply from the agent days ago: still an active conversation.
    expect(scanItemFor(leads.find((l) => l.name === "Sara")!, Date.UTC(2026, 5, 3), 30)).toEqual({ skip: "still_talking" });
  });

  it("keeps the AI honest: fake quotes and links are removed, a lead is never hidden", () => {
    const req = {
      leadName: "Sara",
      channels: [],
      daysSilent: 60,
      pattern: "lead_waiting" as const,
      lines: [{ from: "lead" as const, date: "2026-06-01", channel: "whatsapp" as const, text: "Hi, villa? Can I view it" }],
    };
    const r = sanitiseScan(answer, req);
    expect(r.evidence.map((e) => e.quote)).toEqual(["Can I view it"]);
    expect(r.opener).not.toContain("www.");
    expect(sanitiseScan({ ...answer, priority: "none" }, req).priority).toBe("later");
    expect(sanitiseScan({ ...answer, doNotContact: true }, req).priority).toBe("none");
    // Emoji-only, friends, people who moved on: never in the client lists, whatever the AI's priority says.
    expect(sanitiseScan({ ...answer, category: "personal", priority: "later" }, req).priority).toBe("none");
    expect(sanitiseScan({ ...answer, category: "opted_out_or_moved_on", priority: "later" }, req).priority).toBe("none");
    expect(sanitiseScan({ ...answer, isLead: false, category: "unclear", priority: "later" }, req).priority).toBe("none");
    // An indirect lead the AI called "personal" (a friendly chat with a sign of a move) stays a lead.
    const ind = sanitiseScan({ ...answer, isLead: false, indirect: true, category: "personal", priority: "week" }, req);
    expect([ind.isLead, ind.indirect, ind.category, ind.priority]).toEqual([true, true, "prospect", "week"]);
    // But someone who said they moved on, or a seller, is never turned into a lead.
    expect(sanitiseScan({ ...answer, indirect: true, category: "opted_out_or_moved_on", priority: "week" }, req).priority).toBe("none");
    // Past clients and real prospects stay.
    expect(sanitiseScan({ ...answer, category: "past_client", priority: "week" }, req).priority).toBe("week");
    expect(sanitiseScan({ ...answer, likelihood: 100 }, req).likelihood).toBe(95);
  });
});

describe("/api/scan routes", () => {
  let cookie = "";
  const signedIn = async (env: Partial<ServerEnv> = {}) => {
    const { db, raw } = testDb();
    const u = await userForGoogle(db, { sub: "s", email: "agent@example.com", email_verified: true });
    cookie = `lr_session=${await createSession(db, u!.id)}`;
    setTestEnv({ DB: db, ANTHROPIC_API_KEY: "test-key", ...env });
    return raw;
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    setTestEnv(null);
  });
  const call = (route: (r: Request) => Promise<Response>, body: unknown, headers: Record<string, string> = {}) =>
    route(
      new Request("http://x/api/scan", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json", origin: "http://x", cookie, ...headers },
      }),
    );
  const item = {
    key: "labc123",
    request: {
      leadName: "Sara",
      channels: ["whatsapp"],
      daysSilent: 60,
      pattern: "lead_waiting",
      lines: [{ from: "lead", date: "2026-06-01", channel: "whatsapp", text: "Hi, villa? Can I view it" }],
    },
  };
  const batch = (status: string) => ({
    id: "msgbatch_1",
    type: "message_batch",
    processing_status: status,
    request_counts: { processing: status === "ended" ? 0 : 1, succeeded: status === "ended" ? 1 : 0, errored: 0, canceled: 0, expired: 0 },
    created_at: "2026-12-02T00:00:00Z",
    expires_at: "2026-12-03T00:00:00Z",
    ended_at: status === "ended" ? "2026-12-02T00:10:00Z" : null,
    archived_at: null,
    cancel_initiated_at: null,
    results_url: status === "ended" ? "https://api.anthropic.com/v1/messages/batches/msgbatch_1/results" : null,
  });

  it("sends a batch to Claude Haiku with the reading instructions, and stores no chat text", async () => {
    const raw = await signedIn();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(batch("in_progress")), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await call(startRoute, { items: [item] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ batchId: "msgbatch_1" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/v1/messages/batches");
    const sent = JSON.parse(init.body as string);
    expect(sent.requests[0].custom_id).toBe("labc123");
    expect(sent.requests[0].params.model).toBe("claude-haiku-5-5");
    expect(sent.requests[0].params.output_config.format.schema.required).toContain("isLead");
    const rows = raw.prepare("SELECT * FROM scans").all();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("villa");
  });

  it("reports progress, returns the answers, then deletes the batch at Anthropic", async () => {
    await signedIn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(batch("in_progress")), { status: 200, headers: { "content-type": "application/json" } })));
    await call(startRoute, { items: [item] });

    const line = JSON.stringify({
      custom_id: "labc123",
      result: {
        type: "succeeded",
        message: {
          id: "m",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [{ type: "text", text: JSON.stringify(answer) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 900, output_tokens: 300 },
        },
      },
    });
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/results")) return new Response(line + "\n", { status: 200, headers: { "content-type": "application/binary" } });
      if (init?.method === "DELETE") return new Response(JSON.stringify({ id: "msgbatch_1", type: "message_batch_deleted" }), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify(batch("ended")), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const status = await (await call(statusRoute, {})).json();
    expect(status.batches).toEqual([{ batchId: "msgbatch_1", items: 1, done: 1, ended: true }]);
    const results = await (await call(resultsRoute, { batchId: "msgbatch_1" })).json();
    expect(results.answers[0].key).toBe("labc123");
    expect(results.answers[0].answer.priority).toBe("today");
    expect((await call(forgetRoute, { batchId: "msgbatch_1" })).status).toBe(200);
    expect(fetchMock.mock.calls.some(([, i]) => (i as RequestInit | undefined)?.method === "DELETE")).toBe(true);
    expect((await (await call(statusRoute, {})).json()).batches).toEqual([]);
  });

  it("another agent cannot read someone else's batch", async () => {
    await signedIn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(batch("in_progress")), { status: 200, headers: { "content-type": "application/json" } })));
    await call(startRoute, { items: [item] });
    cookie = "lr_session=not-a-session";
    expect((await call(resultsRoute, { batchId: "msgbatch_1" })).status).toBe(401);
  });

  it("refuses bad keys and other websites", async () => {
    await signedIn();
    vi.stubGlobal("fetch", vi.fn());
    expect((await call(startRoute, { items: [{ ...item, key: "../x" }] })).status).toBe(400);
    expect((await call(startRoute, { items: [item] }, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("with an OpenAI key, reads straight away with GPT-6.2 Sol, retries a busy moment, and records only token counts", async () => {
    const raw = await signedIn({ OPENAI_API_KEY: "test-key" });
    expect(await (await call(statusRoute, {})).json()).toEqual({ mode: "now", batches: [] });
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) return new Response(JSON.stringify({ error: { code: "rate_limit_exceeded" } }), { status: 429, headers: { "retry-after": "0" } });
      return new Response(
        JSON.stringify({
          status: "completed",
          output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(answer) }] }],
          usage: { input_tokens: 1200, output_tokens: 400 },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await call(readRoute, { items: [item] });
    expect(res.status).toBe(200);
    const { answers } = await res.json();
    expect(answers[0].key).toBe("labc123");
    expect(answers[0].answer.priority).toBe("today");
    const sent = JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
    expect(sent.model).toBe("gpt-6.2-sol");
    expect(sent.reasoning.effort).toBe("low");
    expect(sent.store).toBe(false);
    expect(sent.text.format.schema.required).toContain("isLead");
    const rows = raw.prepare("SELECT items, input_tokens, output_tokens FROM scans").all();
    expect(rows).toEqual([{ items: 1, input_tokens: 1200, output_tokens: 400 }]);
    expect(JSON.stringify(raw.prepare("SELECT * FROM scans").all())).not.toContain("villa");
  });

  it("out of OpenAI credit: says paused, does not retry", async () => {
    await signedIn({ OPENAI_API_KEY: "test-key" });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { code: "credit_balance_exhausted" } }), { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await call(readRoute, { items: [item] })).status).toBe(402);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
