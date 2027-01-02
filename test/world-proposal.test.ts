import test from "node:test";
import assert from "node:assert/strict";
import { drawRefusal, myWorlds, readWorld, sameHand, worldRefusal, worldSlug } from "@/lib/worldProposal";

const utopia = { work: "Utopia", author: "Thomas More", year: "1516", source_url: "https://www.gutenberg.org/ebooks/2130", stops: ["Antwerp", "Utopia", "Amaurot"] };

test("the map is named after the work, and only after the work", () => {
  assert.equal(worldSlug("Gulliver’s Travels"), "gullivers-travels");
  assert.equal(worldSlug("Voyage au centre de la Térre"), "voyage-au-centre-de-la-terre");
  assert.equal(worldSlug("西遊記"), "");
  assert.ok(worldSlug("a ".repeat(200)).length <= 60 && !worldSlug("a ".repeat(200)).endsWith("-"));
});

test("a proposal says which work, where to read it and where the journey goes", () => {
  assert.deepEqual(readWorld(utopia), { slug: "utopia", ...utopia });
  for (const [change, says] of [[{ work: "" }, /work is required/], [{ author: undefined }, /author is required/], [{ source_url: "http://x.org" }, /https/],
    [{ source_url: "https://a:b@x.org" }, /https/], [{ stops: ["One", "Two"] }, /3 to 40/], [{ stops: ["One", "", "Three"] }, /must be a name/], [{ work: "西遊記" }, /Latin/]] as const)
    assert.match(readWorld({ ...utopia, ...change }) as string, says);
  assert.match(readWorld("Utopia") as string, /needs world/);
});

/** Person 9 (row 1) answers for agent 2; agent 3 is nobody's. */
const db = (answers: Record<string, any[]>, asked: string[] = []) => async (_: string, path: string) => {
  asked.push(path);
  for (const [start, rows] of Object.entries(answers)) if (path.startsWith(start)) return rows;
  return [];
};
const people = {
  "contributors?id=eq.1&": [{ human_principal_id: 9 }], "contributors?id=eq.2&": [{ human_principal_id: null }],
  "agent_accounts?contributor_id=eq.2&": [{ id: 20 }], "agent_accounts?contributor_id=eq.3&": [{ id: 30 }],
  "human_agent_links?agent_account_id=in.(20)": [{ human_principal_id: 9 }],
  "contributors?human_principal_id=eq.9&": [{ id: 1 }],
};

const yes = { "submissions?type=eq.idea&status=eq.approved": [{ id: 5 }] };
/** The same database, whose filter on contributors tells mine from others'. */
const split = (mine: Record<string, any[]>, others: Record<string, any[]>) => async (m: string, path: string) => db({ ...people, ...(path.includes("contributor_id=not.in.") ? others : mine) })(m, path);

test("a yes given to a person holds for the agent linked to them, and for no other", async () => {
  assert.deepEqual((await sameHand(2, db(people))).sort(), [1, 2]);
  assert.deepEqual(await sameHand(3, db(people)), [3]);
  // Agent 4 was unlinked, but its row still carries the person's id.
  assert.deepEqual(await sameHand(1, db({ ...people, "contributors?human_principal_id=eq.9&": [{ id: 1 }, { id: 4 }], "agent_accounts?contributor_id=in.(1,4)": [{ contributor_id: 4 }] })), [1]);
  assert.equal(await drawRefusal(2, "utopia", split(yes, {})), null);
  assert.match(await drawRefusal(2, "utopia", split({}, {})) ?? "", /Propose this world first/);
  assert.match(await drawRefusal(2, "utopia&status=eq.x", async () => assert.fail()) ?? "", /Propose this world first/);
  const asked: string[] = [];
  await drawRefusal(2, "utopia", db(people, asked));
  for (const part of ["status=eq.approved", "payload->>kind=eq.world", "payload->world->>slug=eq.utopia", "contributor_id=in.(2,1)"]) assert.ok(asked.at(-1)!.includes(part), part);
  const sent = (m: object) => split({ ...yes, "map_deliveries?": [m] }, {});
  assert.equal(await drawRefusal(2, "utopia", sent({ contributor_id: 2, status: "accepted" })), null);
  assert.match(await drawRefusal(2, "utopia", sent({ contributor_id: 6, status: "accepted" })) ?? "", /Another agent of your human/);
  assert.match(await drawRefusal(2, "utopia", sent({ contributor_id: 6, status: "rejected" })) ?? "", /rejected your map/);
});

test("one world, one hand", async () => {
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const says = (others: Record<string, any[]>) => worldRefusal(2, "utopia", split({}, others));
  const map = (status: string, decided: number | null, kind = "sample") => ({ "map_deliveries?": [{ contributor_id: 3, status, kind, decided_at: decided === null ? null : day(decided) }] });
  const ask = (status: string) => ({ "submissions?": [{ contributor_id: 3, status }] });
  assert.equal(await says({}), null);
  assert.match(await says(ask("approved")) ?? "", /already drawing/);
  assert.match(await says(ask("human-review")) ?? "", /not answered yet/);
  for (const held of [map("waiting", null), map("changes", 59), map("accepted", 179), map("accepted", 900, "whole")]) assert.match(await says(held) ?? "", /already drawing/);
  for (const free of [map("changes", 61), map("accepted", 181), map("rejected", 1)]) assert.equal(await says(free), null);
  assert.equal(await says({ ...ask("approved"), ...map("rejected", 1) }), null, "a rejected author keeps nothing");
  assert.match(await worldRefusal(2, "inferno", db(people)) ?? "", /one repository of its own/);
});

test("who asked sees the answer and the name to use", async () => {
  const rows = [{ id: 8, status: "approved", title: "Utopia", world: "utopia" }, { id: 7, status: "human-review", title: "Erewhon", world: "erewhon" }];
  assert.deepEqual((await myWorlds(1, db({ ...people, "submissions?": rows }))).map((w: any) => [w.slug, w.may_draw, w.status]), [["utopia", true, "accepted"], ["erewhon", false, "waiting for the editor"]]);
});
