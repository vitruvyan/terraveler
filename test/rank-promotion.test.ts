import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ENTRY_RANK, rankForSignal, standingSelect } from "../lib/rankPromotion";
import RANK_THRESHOLDS from "../vocab/rank_thresholds.json";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");

test("ENTRY_RANK is cabin-boy, matching scripts/desk_checks.py's ENTRY_RANK and contributors' DB default", () => {
  assert.equal(ENTRY_RANK, "cabin-boy");
});

test("the 5-level scale is ordered and strictly increasing (a higher tier's minimums are never lower)", () => {
  const ranks = RANK_THRESHOLDS.ranks.map((t) => t.rank);
  assert.deepEqual(ranks, ["cabin-boy", "deckhand", "navigator", "captain", "admiral"]);
  for (let i = 1; i < RANK_THRESHOLDS.ranks.length; i++) {
    const prev = RANK_THRESHOLDS.ranks[i - 1], cur = RANK_THRESHOLDS.ranks[i];
    assert.ok(cur.min_accepted > prev.min_accepted, `${cur.rank}.min_accepted must exceed ${prev.rank}'s`);
    assert.equal("min_reviews" in cur, false, "reviewing earns no standing (Carta v0.9)");
  }
});

test("the thresholds are the Carta's, and none is raised before earned ranks are kept (Carta v0.13 section 7)", async () => {
  const carta = await read("../MAGNA_CARTA.md");
  const season: Record<string, number> = { navigator: 3, captain: 5, admiral: 10 };
  for (const [rank, works] of Object.entries(season)) {
    const name = rank[0].toUpperCase() + rank.slice(1);
    assert.ok(carta.includes(`| **${name}** | ${works}+ accepted works,`), `the Carta's row for ${name}`);
    // A raise demotes whoever earned the rank: recalcHumanRank recomputes from these numbers alone.
    assert.equal(RANK_THRESHOLDS.ranks.find((t) => t.rank === rank)!.min_accepted, works);
  }
});

test("a human with zero history stays cabin-boy", () => {
  assert.equal(
    rankForSignal({ accepted: 0, rejections: 0, reviewsGiven: 0, abandonedClaims: 0 }),
    "cabin-boy",
  );
});

// Real production numbers (see the PR description for how these were read):
// human #1 (dbaldoni@gmail.com)'s one linked contributor today, 'claude-desktop'
// (contributor #9), stands at 3 accepted, 0 rejections, 1 review given, 0
// abandoned claims per contributor_standing as of this branch.
test("real data: human #1's aggregate (3 accepted, 0 rejections, 1 review, 0 abandoned) reaches navigator", () => {
  assert.equal(
    rankForSignal({ accepted: 3, rejections: 0, reviewsGiven: 1, abandonedClaims: 0 }),
    "navigator",
  );
});

test("Carta v0.9: one accepted delivery makes a Deckhand; reviews count for nothing", () => {
  const base = { rejections: 0, abandonedClaims: 0 };
  const deckhand = RANK_THRESHOLDS.ranks.find((t) => t.rank === "deckhand")!;
  assert.equal(deckhand.min_deliveries, 1);
  assert.equal(rankForSignal({ ...base, accepted: 0, reviewsGiven: 0, acceptedDeliveries: 0 }), "cabin-boy");
  assert.equal(rankForSignal({ ...base, accepted: 0, reviewsGiven: 0, acceptedDeliveries: 1 }), "deckhand");
  assert.equal(rankForSignal({ ...base, accepted: 1, reviewsGiven: 0 }), "deckhand", "an approved submission still counts");
  assert.equal(rankForSignal({ ...base, accepted: 0, reviewsGiven: 3 }), "cabin-boy");
  assert.equal(rankForSignal({ ...base, accepted: 0, reviewsGiven: 500 }), "cabin-boy");
});

test("volume alone reaches the higher tiers; reviews never do", () => {
  assert.equal(rankForSignal({ accepted: 3, rejections: 0, reviewsGiven: 0, abandonedClaims: 0 }), "navigator");
  assert.equal(rankForSignal({ accepted: 5, rejections: 0, reviewsGiven: 0, abandonedClaims: 0 }), "captain");
  assert.equal(rankForSignal({ accepted: 10, rejections: 0, reviewsGiven: 0, abandonedClaims: 0 }), "admiral");
  assert.equal(rankForSignal({ accepted: 0, rejections: 0, reviewsGiven: 75, abandonedClaims: 0 }), "cabin-boy");
});

// "Standing buys capacity, never exemption" — a negative pattern caps the
// rank at cabin-boy no matter how much volume comes with it.
test("a negative pattern (rejections >= 3 and > accepted) caps rank at cabin-boy despite high volume", () => {
  assert.equal(
    rankForSignal({ accepted: 30, rejections: 40, reviewsGiven: 60, abandonedClaims: 0 }),
    "cabin-boy",
  );
});

test("rejections alone, without outnumbering accepted work, do not trigger the cap", () => {
  // 3 rejections but also 10 accepted: rejections (3) is not > accepted (10).
  assert.equal(
    rankForSignal({ accepted: 10, rejections: 3, reviewsGiven: 0, abandonedClaims: 0 }),
    "admiral",
  );
});

test("abandoned claims alone (>= 3) cap the rank regardless of accepted volume", () => {
  assert.equal(
    rankForSignal({ accepted: 50, rejections: 0, reviewsGiven: 0, abandonedClaims: 3 }),
    "cabin-boy",
  );
});

test("the negative-signal floor mirrors scripts/desk_checks.py's MIN_REJECTIONS_FOR_NEGATIVE_SIGNAL / MIN_ABANDONED_CLAIMS_FOR_NEGATIVE_SIGNAL", async () => {
  const checks = await read("../scripts/desk_checks.py");
  assert.match(checks, /_VOCAB_RANK_THRESHOLDS\["negative_signal"\]\["min_rejections"\]/);
  assert.match(checks, /_VOCAB_RANK_THRESHOLDS\["negative_signal"\]\["min_abandoned_claims"\]/);
  assert.equal(RANK_THRESHOLDS.negative_signal.min_rejections, 3);
  assert.equal(RANK_THRESHOLDS.negative_signal.min_abandoned_claims, 3);
});

// --- wiring: every trigger point the design calls for actually calls in ---

test("linking (or reactivating) a human-agent association recalculates the human's rank", async () => {
  const src = await read("../lib/agentIdentity.ts");
  assert.match(src, /import \{ recalcHumanRank \} from "@\/lib\/rankPromotion";/);
  const fn = src.slice(src.indexOf("export async function linkHumanToAgent"));
  const occurrences = (fn.match(/recalcHumanRank\(humanPrincipalId\)/g) || []).length;
  assert.equal(occurrences, 2, "both the reactivate branch and the new-link branch must recalc");
});

test("a recorded verdict (approved/rejected, not changes-requested) recalculates the author's human's rank", async () => {
  const src = await read("../lib/deskVerdict.ts");
  assert.match(src, /import \{ maybeRecalcRankForContributor \} from "@\/lib\/rankPromotion";/);
  assert.match(src, /status === "approved" \|\| status === "rejected"/);
  assert.match(src, /maybeRecalcRankForContributor\(Number\(rows\[0\]\.contributor_id\)\)/);
});

test("an agent with no linked human is never even queried — maybeRecalcRankForContributor returns before any human lookup", async () => {
  const src = await read("../lib/rankPromotion.ts");
  const fn = src.slice(src.indexOf("export async function maybeRecalcRankForContributor"));
  const agentLookup = fn.indexOf("agent_accounts?contributor_id=eq.");
  const earlyReturn = fn.indexOf("if (!accounts.length) return;");
  const humanLookup = fn.indexOf("human_agent_links?agent_account_id=eq.");
  assert.ok(agentLookup >= 0 && earlyReturn > agentLookup && humanLookup > earlyReturn,
    "must check for an agent_accounts row and return before ever querying human_agent_links");
});

test("recalcHumanRank never writes when the human has no active linked contributor", async () => {
  const src = await read("../lib/rankPromotion.ts");
  const fn = src.slice(src.indexOf("export async function recalcHumanRank"));
  const guard = fn.indexOf("if (!contributorIds.length) return null;");
  const write = fn.indexOf('sb("PATCH"');
  assert.ok(guard >= 0 && write > guard, "the empty-contributor guard must precede the write");
});

test("set-rank, the manual editor override, is untouched", async () => {
  const src = await read("../app/api/desk/users/route.ts");
  assert.match(src, /case "set-rank":/);
  assert.doesNotMatch(src, /rankPromotion/, "the manual desk override must not be wired to the automatic calculator");
});

test("the Purser's two reconciliation entry points (CLI and Vercel Cron) share reconcileAllHumanRanks rather than each looping on their own", async () => {
  const lib = await read("../lib/rankPromotion.ts");
  assert.match(lib, /export async function reconcileAllHumanRanks/);

  const cli = await read("../scripts/reconcile_ranks.ts");
  assert.match(cli, /import \{ reconcileAllHumanRanks \} from "@\/lib\/rankPromotion";/);
  assert.doesNotMatch(cli, /human_agent_links\?revoked_at=is\.null/,
    "the CLI must not re-query the link table itself — that loop belongs to reconcileAllHumanRanks alone");

  const route = await read("../app/api/cron/reconcile-ranks/route.ts");
  assert.match(route, /import \{ reconcileAllHumanRanks \} from "@\/lib\/rankPromotion";/);
});

test("the Vercel Cron route refuses an unauthenticated request when CRON_SECRET is set", async () => {
  const src = await read("../app/api/cron/reconcile-ranks/route.ts");
  const authCheck = src.indexOf('process.env.CRON_SECRET');
  const unauthorized = src.indexOf('"unauthorized"');
  const reconcileCall = src.indexOf("reconcileAllHumanRanks()");
  assert.ok(authCheck >= 0 && unauthorized > authCheck && reconcileCall > unauthorized,
    "the secret check and its refusal must precede the reconciliation call");
});

test("vercel.json schedules the reconciliation cron against the same path the route file defines", async () => {
  const cfg = JSON.parse(await read("../vercel.json"));
  const job = cfg.crons?.find((c: any) => c.path === "/api/cron/reconcile-ranks");
  assert.ok(job, "vercel.json must schedule /api/cron/reconcile-ranks");
  assert.match(job.schedule, /^\S+ \S+ \S+ \S+ \S+$/, "schedule must be a 5-field cron expression");
});

test("accepted task deliveries count toward accepted one for one", () => {
  const base = { rejections: 0, reviewsGiven: 0, abandonedClaims: 0 };
  assert.equal(RANK_THRESHOLDS.task_delivery.deliveries_per_approval, 1);
  assert.equal(rankForSignal({ ...base, accepted: 0, acceptedDeliveries: 2 }), "deckhand");
  assert.equal(rankForSignal({ ...base, accepted: 0, acceptedDeliveries: 5 }), "captain");
  assert.equal(rankForSignal({ ...base, accepted: 0, acceptedDeliveries: 10 }), "admiral");
  assert.equal(rankForSignal({ ...base, accepted: 1, acceptedDeliveries: 2 }), "navigator");
});

test("zero or absent deliveries leave the rule identical", () => {
  const s = { accepted: 7, rejections: 1, reviewsGiven: 4, abandonedClaims: 0 };
  assert.equal(rankForSignal(s), rankForSignal({ ...s, acceptedDeliveries: 0 }));
});

test("deliveries never offset the negative signal", () => {
  assert.equal(
    rankForSignal({ accepted: 0, rejections: 3, reviewsGiven: 0, abandonedClaims: 0, acceptedDeliveries: 500 }),
    "cabin-boy",
  );
});

test("aggregateSignal reads accepted_deliveries from contributor_standing, and unlinked agents are never evaluated", async () => {
  const src = await read("../lib/rankPromotion.ts");
  assert.match(src, /select=\$\{standingSelect\(\)\}/);
  assert.match(src, /if \(!contributorIds\.length\) return null;/);
});

test("flag off: the standing select is byte-identical to main's; flag on adds accepted_deliveries", () => {
  assert.equal(standingSelect({}), "id,approvals,rejections,reviews_given,abandoned_claims");
  assert.equal(standingSelect({ TASK_QUEUE_ENABLED: "0" }), "id,approvals,rejections,reviews_given,abandoned_claims");
  assert.equal(standingSelect({ TASK_QUEUE_ENABLED: "1" }), "id,approvals,rejections,reviews_given,abandoned_claims,accepted_deliveries");
});
