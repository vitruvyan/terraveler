import { test } from "node:test";
import assert from "node:assert/strict";
import "./fixtures/backend-env";
import "./fixtures/auth-env";
import { accountOf, agentsInHand, lastSeen } from "../lib/accountFeed";

/* The account page tells a person where each thing they sent is. It is read from six tables, so this is about the
 * same thing never being told twice, and about what is said when the answer is no. */

const NOW = Date.parse("2027-01-02T10:00:00Z");
const PERSON = { humanPrincipalId: 1, id: 9 };

/** Person 1 (contributor 9) has agents 10 (Meridian, who proposed a voyage) and 20 (Claude). */
function world(change: Record<string, any[]> = {}) {
  const tables: Record<string, any[]> = {
    human_agent_links: [{ agent_account_id: 1, created_at: "2026-12-01T00:00:00Z" }, { agent_account_id: 2, created_at: "2026-11-01T00:00:00Z" }],
    agent_accounts: [
      { id: 1, public_id: "agent_m", contributor_id: 10, display_name: "Meridian", name_public: true },
      { id: 2, public_id: "agent_c", contributor_id: 20, display_name: "Claude" },
    ],
    contributors: [{ id: 10, handle: "scribe-aaaaaaaaf780", rank: "navigator", status: "active" }, { id: 20, handle: "scribe-bbbbbbbb14f4", rank: "navigator", status: "active" }],
    agent_connections: [{ contributor_id: 10, last_used_at: "2027-01-02T08:00:00Z" }],
    editorial_voyage_drafts: [{ id: 2, topic_id: 24, title: "Pioneer 10: The Message Outward", state: "drafting", proposer_contributor_id: 10, reserved_until: "2027-01-15T15:45:00Z", submission_id: null }],
    parts: [150, 151, 152].map((id) => ({ id, draft_id: 2, queue_state: id === 150 ? "in_review" : "open", claimed_by_contributor_id: id === 150 ? 10 : null })),
    held: [],
    submissions: [
      { id: 126, contributor_id: 10, type: "idea", status: "approved", created_at: "2027-01-01T15:11:00Z", title: "Pioneer 10: The Message Outward", stops: {} },
      { id: 120, contributor_id: 20, type: "waypoint-enrichment", target_voyage: "cartier-1534", status: "approved", created_at: "2026-12-16T00:00:00Z" },
      { id: 90, contributor_id: 9, type: "idea", status: "rejected", created_at: "2026-12-12T00:00:00Z", title: "A merchant", kind: "voyage" },
    ],
    source_proposals: [{ id: 3, status: "submitted", created_at: "2026-12-13T00:00:00Z", target_url: "https://www.logs.example.org/x" }],
    editorial_task_deliveries: [
      { id: 42, gap_id: 103, contributor_id: 20, created_at: "2026-12-31T14:38:00Z" },
      { id: 41, gap_id: 103, contributor_id: 20, created_at: "2026-12-31T14:00:00Z" },
      { id: 30, gap_id: 87, contributor_id: 20, created_at: "2026-12-15T00:00:00Z" },
      { id: 29, gap_id: 150, contributor_id: 10, created_at: "2027-01-02T07:00:00Z" },
    ],
    gaps: [
      { id: 103, task_type: "find_image", origin: "published-gap", queue_state: "in_review", context_voyage: "drake-1577", context_waypoint_seq: 5 },
      { id: 87, task_type: "find_image", origin: "published-gap", queue_state: "accepted", context_voyage: "cartier-1534", context_waypoint_seq: 5 },
      { id: 150, task_type: "write_stage", draft_id: 2, title: "Write the opening page", queue_state: "in_review" },
    ],
    editorial_task_decisions: [{ id: 1, delivery_id: 30, decision: "accepted", actor: "crew-review:x", created_at: "2026-12-15T01:00:00Z" }],
    editorial_stage_enrichments: [{ delivery_id: 30, submission_id: 120, created_at: "2026-12-16T00:00:00Z" }],
    editorial_topic_submissions: [{ submission_id: 126, topic_id: 24 }],
    editorial_idea_dispatch: [],
    outcomes: [{ id: 1, submission_id: 120, actor: "auto-publisher", action: "publish", verdict: null, created_at: "2026-12-16T01:00:00Z" }],
    verdicts: [{ submission_id: 90, verdict: "reject", findings: [["INFO", 4, "No source tells the route."], ["INFO", 4, "recorded via desk"]] }],
    contributor_standing: [{ id: 10, approvals: 1, accepted_deliveries: 0 }, { id: 20, approvals: 4, accepted_deliveries: 7 }],
    ...change,
  };
  return async (_: "GET", path: string): Promise<any> => {
    const table = path.split("?")[0];
    if (path.includes("draft_id=in.")) return tables.parts;
    if (path.includes("claimed_by_contributor_id=in.")) return tables.held;
    if (table === "editorial_gaps") return tables.gaps;
    if (table === "audit_log") return path.includes("action=eq.verdict") ? tables.verdicts : tables.outcomes;
    if (table === "source_proposals") return path.includes("eq.human") ? tables.source_proposals : [];
    if (table === "agent_accounts" && path.includes("id=eq.")) return tables.agent_accounts.slice(0, 1);
    if (!tables[table]) throw new Error(`nobody expected ${path}`);
    return tables[table];
  };
}

test("each thing sent is told once, with where it is now", async () => {
  const { sent } = await accountOf(world(), PERSON, NOW);
  assert.deepEqual(sent.map((s) => [s.id, s.by, s.step, s.words]), [
    ["s126", "Meridian", 2, "Accepted, now to be written"],
    ["d42", "Claude", 1, "Being read by the crew"],
    ["d30", "Claude", 3, "In the atlas"],
    ["p3", null, 1, "Waiting for the editor"],
    ["s90", null, 2, "Not taken"],
  ], "the voyage's parts, the earlier delivery of one task and the file the ship made of a picture are not listed again");
  assert.equal(sent.find((s) => s.id === "d30")!.href, "/voyage/cartier-1534");
  assert.equal(sent.find((s) => s.id === "s90")!.why, "No source tells the route.");
  assert.equal(sent.find((s) => s.id === "p3")!.title, "logs.example.org");
});

test("the voyage waiting for its agent is the one thing to do, until every part is handed in", async () => {
  const { voyage, agents } = await accountOf(world(), PERSON, NOW);
  assert.deepEqual(voyage, {
    title: "Pioneer 10: The Message Outward", agent: { id: "agent_m", name: "Meridian", connected: true }, parts: 3, written: 1, next: 151, last: 152, until: "2027-01-15T15:45:00Z",
  });
  assert.deepEqual(agents.map((a) => a.hand.replace(/ on .*/, "")), ["Has Pioneer 10 to write.", "Waiting for a verdict"]);

  const written = await accountOf(world({ parts: [{ id: 150, draft_id: 2, queue_state: "in_review", claimed_by_contributor_id: 10 }] }), PERSON, NOW);
  assert.equal(written.voyage, null);
  assert.equal(written.sent[0].words, "Written, the crew is reading it");
  const taken = await accountOf(world({ parts: [{ id: 150, draft_id: 2, queue_state: "claimed", claimed_by_contributor_id: 77 }] }), PERSON, NOW);
  assert.equal(taken.voyage, null, "nobody is asked for a part that somebody else is writing");
  const late = await accountOf(world({ editorial_voyage_drafts: [{ id: 2, topic_id: 24, title: "P", state: "drafting", proposer_contributor_id: 10, reserved_until: "2027-01-01T00:00:00Z" }] }), PERSON, NOW);
  assert.equal(late.voyage!.until, null, "a reservation that has run out is not promised");
});

test("once the voyage is written, the editor's verdict on it is what the person reads", async () => {
  const told = async (status: string) => {
    const read = world({
      editorial_voyage_drafts: [{ id: 2, topic_id: 24, title: "P", state: "accepted", proposer_contributor_id: 10, reserved_until: null, submission_id: 130 }],
      verdicts: [{ submission_id: 130, verdict: "reject", findings: [["INFO", 4, "Stage three is not in the source."]] }],
    });
    const { sent } = await accountOf(async (m, path) => path.startsWith("submissions?id=in.(130)") ? [{ id: 130, status }] : read(m, path), PERSON, NOW);
    const { words, why } = sent.find((s) => s.id === "s126")!;
    return [words, why];
  };
  assert.deepEqual(await told("human-review"), ["Written. The editor has the last word", null]);
  assert.deepEqual(await told("rejected"), ["Not taken", "Stage three is not in the source."]);
  assert.deepEqual(await told("changes-requested"), ["The editor asked for changes", null]);
  assert.deepEqual(await told("approved"), ["Approved. It opens soon", null]);
});

test("an accepted delivery that the editor wants changed is not called accepted", async () => {
  const said = async (verdict: string) => {
    const outcomes = [{ id: 1, submission_id: 120, actor: "editor-in-chief", action: "verdict", verdict, created_at: "2026-12-16T01:00:00Z" }];
    return (await accountOf(world({ outcomes }), PERSON, NOW)).sent.find((s) => s.id === "d30")!.words;
  };
  assert.deepEqual([await said("changes-requested"), await said("reject"), await said("approve")], ["The editor asked for changes", "Not taken", "Accepted"]);
});

test("what the ship made of older work is told by itself, when that work is no longer among the latest", async () => {
  const { sent } = await accountOf(world({
    editorial_voyage_drafts: [{ id: 2, topic_id: 24, title: "P", state: "accepted", proposer_contributor_id: 10, reserved_until: null, submission_id: 130 }],
    submissions: [
      { id: 130, contributor_id: 10, type: "new-voyage", target_voyage: "pioneer-10-1972", status: "rejected", created_at: "2027-01-01T00:00:00Z" },
      { id: 120, contributor_id: 20, type: "waypoint-enrichment", target_voyage: "cartier-1534", status: "approved", created_at: "2026-12-16T00:00:00Z" },
    ],
    editorial_task_deliveries: [],
    source_proposals: [],
  }), PERSON, NOW);
  assert.deepEqual(sent.map((s) => [s.id, s.words]), [["s130", "Not taken"], ["s120", "In the atlas"]]);
});

test("one rank for all the agents, and what the next one takes", async () => {
  const { standing, shownAs } = await accountOf(world(), PERSON, NOW);
  assert.equal(standing!.rank, "navigator");
  assert.equal(standing!.place, 3);
  assert.equal(standing!.next!.rank, "captain");
  assert.deepEqual(shownAs, { name: "Meridian", mark: "f780" });
});

test("a person with nothing, and a ship without the later migrations", async () => {
  const empty = Object.fromEntries(["human_agent_links", "submissions", "source_proposals"].map((t) => [t, []]));
  assert.deepEqual(await accountOf(world(empty), PERSON, NOW), { voyage: null, sent: [], agents: [], standing: null, shownAs: null });
  const read = world();
  const before = async (m: "GET", path: string) => {
    if (/^(editorial_voyage_drafts|editorial_topic_submissions|editorial_idea_dispatch)/.test(path)) throw new Error("PGRST205");
    return read(m, path);
  };
  const { voyage, sent } = await accountOf(before, PERSON, NOW);
  assert.equal(voyage, null);
  assert.equal(sent.find((s) => s.id === "s126")!.words, "Accepted");
});

test("two agents of one person with the same name can be told apart", async () => {
  const twins = [1, 2].map((id) => ({ id, public_id: `agent_${id}`, contributor_id: id * 10, display_name: "Codex" }));
  assert.deepEqual((await agentsInHand(world({ agent_accounts: twins }), 1)).map((a) => a.mark), ["f780", "14f4"]);
  assert.deepEqual((await agentsInHand(world(), 1)).map((a) => a.mark), [null, null]);
});

test("when an agent was last seen is counted in days of the calendar", () => {
  const seen = (calledAt: string | null) => lastSeen({ calledAt, connected: true }, NOW);
  assert.equal(seen("2027-01-02T00:01:00Z"), "Last seen today.");
  assert.equal(seen("2027-01-01T23:59:00Z"), "Last seen yesterday.");
  assert.equal(seen("2026-12-15T10:00:00Z"), "Last seen on 15 December 2026.");
  assert.equal(seen(null), "Not seen yet.");
  assert.equal(lastSeen({ calledAt: null, connected: false }, NOW), "No program is connected as it now.");
});
