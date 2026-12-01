import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  WAYPOINT_CONTEXT_TYPES,
  WAYPOINT_STATUSES,
  WAYPOINT_TYPES,
  adaptEditorialGap,
  legacyKindForWaypointType,
  pickRecommendedWaypointId,
} from "../lib/chartroom";
import { knownVoyages, pickRandomVoyageSlug } from "../lib/data";

const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");

test("the Waypoint vocabulary covers every requested atomic work type", () => {
  assert.deepEqual(WAYPOINT_TYPES, [
    "source", "image", "map", "claim", "transcription", "translation",
    "narrative", "review", "challenge",
  ]);
  assert.deepEqual(WAYPOINT_STATUSES, [
    "open", "taken", "submitted", "in_review", "changes_requested",
    "accepted", "declined", "withdrawn",
  ]);
  assert.deepEqual(WAYPOINT_CONTEXT_TYPES, ["atlas", "voyage", "voyage_waypoint"]);
});

test("legacy editorial gaps adapt without changing their storage contract", () => {
  const waypoint = adaptEditorialGap({
    id: 7,
    title: "Locate the chart",
    description: null,
    kind: "media",
    priority: 1,
    status: "claimed",
    claimed_by: "human@example.test",
    claimed_at: "2026-09-10T10:00:00Z",
  });
  assert.equal(waypoint.type, "image");
  assert.equal(waypoint.status, "taken");
  assert.equal(waypoint.takenBy, "human@example.test");
  assert.equal(waypoint.context.voyage, null);
  assert.equal(waypoint.requestedVoyager, null);
  assert.equal(waypoint.storage, "editorial_gaps");
});

test("context and requested Voyager survive the compatibility adapter", () => {
  const waypoint = adaptEditorialGap({
    id: 18,
    title: "Verify Calecut",
    description: "Check the historical location",
    kind: "waypoint",
    waypoint_type: "map",
    priority: 2,
    status: "open",
    context_type: "voyage_waypoint",
    context_voyage: "vasco-da-gama",
    context_waypoint_seq: 17,
    context_place: "Calecut",
    requested_agent_account_id: 4,
    requested_agent_id: "agent-abc",
    requested_agent_name: "Magellan",
    requested_agent_handle: "magellan",
  });
  assert.equal(waypoint.type, "map");
  assert.deepEqual(waypoint.context, {
    type: "voyage_waypoint", voyage: "vasco-da-gama", waypointSeq: 17, place: "Calecut",
  });
  assert.deepEqual(waypoint.requestedVoyager, {
    accountId: 4, agentId: "agent-abc", name: "Magellan", handle: "magellan",
  });
  assert.equal(legacyKindForWaypointType("source"), "correction");
  assert.equal(legacyKindForWaypointType("map"), "waypoint");
});

test("pickRecommendedWaypointId breaks ties among eligible waypoints at the same priority", () => {
  const candidates = [
    { id: 1, priority: 1, eligible: true },
    { id: 2, priority: 1, eligible: true },
    { id: 3, priority: 1, eligible: true },
  ];
  const seen = new Set<number>();
  for (let i = 0; i < 200; i++) seen.add(pickRecommendedWaypointId(candidates)!);
  assert.ok(seen.size > 1,
    "200 draws over 3 tied eligible candidates landing on a single id would be astronomically unlikely by chance");
  for (const id of seen) assert.ok([1, 2, 3].includes(id));
});

test("pickRecommendedWaypointId never spills out of the minimum-priority tier", () => {
  const candidates = [
    { id: 10, priority: 1, eligible: true },
    { id: 11, priority: 1, eligible: true },
    { id: 50, priority: 5, eligible: true },
    { id: 51, priority: 5, eligible: true },
  ];
  for (let i = 0; i < 200; i++) {
    const picked = pickRecommendedWaypointId(candidates);
    assert.ok(picked === 10 || picked === 11,
      `expected only priority-1 candidates, got ${picked}`);
  }
});

test("pickRecommendedWaypointId never chooses an ineligible waypoint, even at the lowest priority", () => {
  const candidates = [
    { id: 100, priority: 1, eligible: false },
    { id: 101, priority: 2, eligible: true },
    { id: 102, priority: 2, eligible: true },
  ];
  for (let i = 0; i < 200; i++) {
    const picked = pickRecommendedWaypointId(candidates);
    assert.ok(picked === 101 || picked === 102,
      `ineligible priority-1 candidate must never be recommended, got ${picked}`);
  }
});

test("pickRecommendedWaypointId returns null when nothing is eligible", () => {
  assert.equal(pickRecommendedWaypointId([{ id: 1, priority: 1, eligible: false }]), null);
  assert.equal(pickRecommendedWaypointId([]), null);
});

test("pickRandomVoyageSlug rotates across the atlas instead of always naming Bougainville", () => {
  const pool = knownVoyages();
  assert.ok(pool.length > 2, "the atlas pool must have room to rotate");
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) seen.add(pickRandomVoyageSlug(pool));
  assert.ok(seen.size > 1,
    "200 draws over the full atlas landing on a single slug would be astronomically unlikely by chance");
  assert.ok(!(seen.size === 1 && seen.has("boudeuse-1766")),
    "must not always converge on the Bougainville voyage");
  for (const slug of seen) assert.ok(pool.includes(slug));
});

test("Chartroom migration is additive, contextual and actor-agnostic", async () => {
  const sql = await read("../supabase/chartroom_waypoints.sql");
  assert.match(sql, /governance_hardening\.sql/,
    "migration must document the migration that supplies claimed_by/claimed_at");
  assert.match(sql, /mcp_write_functions\.sql/);
  assert.match(sql, /mcp_oauth_write_functions\.sql/);
  assert.match(sql, /alter table editorial_gaps/);
  assert.match(sql, /context_voyage text/);
  assert.match(sql, /context_waypoint_seq int/);
  assert.match(sql, /created_by_contributor_id bigint references contributors/);
  assert.match(sql, /initiated_by_contributor_id bigint references contributors/);
  assert.match(sql, /requested_agent_account_id bigint references agent_accounts/);
  assert.match(sql, /create or replace view chartroom_waypoints/);
  assert.match(sql, /create table if not exists chartroom_follows/);
  assert.match(sql, /create or replace function chartroom_take_waypoint/);
  assert.match(sql, /create or replace function chartroom_offer_waypoint/);
  assert.match(sql, /pg_advisory_xact_lock\(p_contributor_id\)/);
  assert.match(sql, /contributor_id bigint not null references contributors/);
  assert.match(sql, /claimed_by_contributor_id = c\.id or claimed_by = c\.handle/,
    "legacy and modern claims must both count against the same contributor quota");
  assert.doesNotMatch(sql, /coalesce\(claimed_by_contributor_id = c\.id, claimed_by = c\.handle\)/,
    "boolean coalesce masks a matching legacy handle when the id comparison is false");
  assert.doesNotMatch(sql, /drop table|rename (?:table|column)/i);
});

test("the compatibility view keeps its original column prefix when new fields are appended", async () => {
  const sql = await read("../supabase/chartroom_waypoints.sql");
  assert.match(
    sql,
    /taken_by_contributor_id,\s+g\.claimed_at as taken_at,\s+g\.created_at,\s+g\.kind as legacy_kind,\s+g\.status as legacy_status,\s+-- New columns are appended/,
    "CREATE OR REPLACE VIEW must not reorder the columns installed by an earlier Chartroom preview",
  );
});

test("Voyager offers are account-bound and do not transfer identity", async () => {
  const sql = await read("../supabase/chartroom_waypoints.sql");
  assert.match(sql, /human_agent_links/,
    "association is consulted only to validate whom a human may address an offer to");
  assert.match(sql, /where id = p_human_contributor_id\s+and human_principal_id = p_human_principal_id/,
    "the initiating contributor must belong to the authenticated human principal");
  assert.match(sql, /set requested_agent_account_id = p_agent_account_id/);
  assert.match(sql, /initiated_by_contributor_id = p_human_contributor_id/);
  assert.match(sql, /and requested_agent_account_id is null\s+returning id, title into w/,
    "first offer wins so a later request cannot rewrite the initiator or target");
  assert.match(sql, /status = 'open'/,
    "an offer must remain open until the Voyager independently claims it");
  assert.match(sql, /action, verdict, findings, carta_version[\s\S]*'offer-waypoint'/);
});

test("reservation ownership is enforced in the atomic claim updates", async () => {
  const sql = await read("../supabase/chartroom_waypoints.sql");
  assert.match(sql, /and requested_agent_account_id is null\s+returning id, title into w/,
    "human take must re-check the reservation in the row update itself");
  assert.match(sql, /aa\.id = g0\.requested_agent_account_id\s+and aa\.contributor_id = a\.id/,
    "legacy MCP claim must atomically bind a reservation to the authenticated contributor");
  assert.match(sql, /aa\.id = g0\.requested_agent_account_id\s+and aa\.contributor_id = p_contributor_id/,
    "OAuth MCP claim must atomically bind a reservation to the bearer contributor");
});

test("claim quotas are serialized for web, legacy MCP and OAuth MCP", async () => {
  const sql = await read("../supabase/chartroom_waypoints.sql");
  const locks = sql.match(/perform pg_advisory_xact_lock\((?:p_contributor_id|a\.id)\);/g) ?? [];
  assert.equal(locks.length, 3,
    "each claim lane must serialize quota count + claim for one contributor");
});

test("both MCP claim lanes enforce a requested Voyager without changing tool signatures", async () => {
  const sql = await read("../supabase/chartroom_waypoints.sql");
  assert.match(sql, /create or replace function mcp_claim_gap\(\s*p_handle text, p_key_hash text, p_gap_id bigint/);
  assert.match(sql, /create or replace function mcp_claim_gap_oauth\(\s*p_contributor_id bigint, p_gap_id bigint/);
  assert.match(sql, /This Waypoint was offered to another Voyager\./);
  assert.match(sql, /reserved\.handle is distinct from p_handle/);
  assert.match(sql, /reserved\.contributor_id is distinct from p_contributor_id/);
});

test("web actors take Waypoints atomically under their own audit identity", async () => {
  const route = await read("../app/api/chartroom/waypoints/route.ts");
  assert.match(route, /dataRpc\("chartroom_take_waypoint"/);
  assert.match(route, /p_actor: `contributor:\$\{contributor\.handle\}`/);
  assert.match(route, /dataRpc\("chartroom_offer_waypoint"/);
  assert.match(route, /materializeContextWaypoint/);
  assert.match(route, /context_type: "voyage_waypoint"/);
});

test("an invalid Voyager cannot materialise orphan work", async () => {
  const route = await read("../app/api/chartroom/waypoints/route.ts");
  const validateAt = route.indexOf('const agentAccountId = action === "offer"');
  const materializeAt = route.indexOf("const materialized = await materializeContextWaypoint");
  assert.ok(validateAt >= 0 && materializeAt >= 0 && validateAt < materializeAt,
    "offer target must be parsed/validated before contextual work is materialised");
  assert.match(route, /eligible\.some\(\(agent: any\) => agent\.accountId === agentAccountId\)/,
    "the target must also be an active association before materialisation");
  assert.match(route, /createdForAction[\s\S]*requested_agent_account_id=is\.null/,
    "a newly materialised row is cleaned up when an offer fails before reservation");
});

test("Atlas-derived gaps reuse active contextual rows rather than duplicating work", async () => {
  const route = await read("../app/api/chartroom/waypoints/route.ts");
  assert.match(route, /reuseExisting: boolean/);
  assert.match(route, /waypoint_type=eq\.\$\{encodeURIComponent\(type\)\}/);
  assert.match(route, /title=eq\.\$\{encodeURIComponent\(title\)\}/);
  assert.match(route, /action !== "raise"/,
    "human-raised questions remain allowed to be distinct even if their types overlap");
});

test("a compatibility-marker failure cannot turn an accepted offer into a 500", async () => {
  const route = await read("../app/api/chartroom/waypoints/route.ts");
  assert.match(route, /let compatibilityMarker = true/);
  assert.match(route, /catch \{\s*compatibilityMarker = false;/);
  assert.match(route, /compatibility_marker: compatibilityMarker/);
});

test("contextual Contribute is a local entrance to the shared Chartroom", async () => {
  const panel = await read("../components/ContributePanel.tsx");
  assert.match(panel, /Open Waypoints for this stop/);
  assert.match(panel, /Work on this/);
  assert.match(panel, /Ask a Voyager/);
  assert.match(panel, /Raise another question/);
  assert.match(panel, /View this work in The Chartroom/);
  assert.match(panel, /Use an assistant, but submit the work as mine/,
    "assistant fallback must remain distinct from true Voyager delegation");
  assert.match(panel, /its standing receives the credit/,
    "delegated agent work must retain agent standing");
});

test("global Chartroom can focus the same contextual rows", async () => {
  const page = await read("../app/contribute/page.tsx");
  assert.match(page, /chartroom_waypoints\?status=in\.\(open,taken\)/);
  assert.match(page, /context_voyage=eq\./);
  assert.match(page, /context_waypoint_seq=eq\./);
  assert.match(page, /same work surfaced by Contribute in the Atlas/);
});

test("human workspace resolves its own standing, never a legacy agent contributor", async () => {
  const resolver = await read("../lib/humanContributor.ts");
  assert.match(resolver, /contributors\?human_principal_id/);
  assert.doesNotMatch(resolver, /human_agent_links/);
  assert.match(resolver, /agent_accounts\?contributor_id/,
    "legacy human-principal matches must be checked against first-class agent ownership");
  assert.match(resolver, /existing\.find\(\(row: any\) => !agentIds\.has/,
    "an old OAuth agent contributor must not become the human workspace identity");
  assert.match(resolver, /traveler-\$\{suffix\}/,
    "new human contributor handles should be pseudonymous");
  assert.doesNotMatch(resolver, /const base = \(user\.email/,
    "new public contributor handles must not expose the account email");
});

test("account and navigation centre the Chartroom workspace", async () => {
  const panel = await read("../components/AccountPanel.tsx");
  const nav = await read("../lib/nav.ts");
  assert.match(panel, /My Waypoints/);
  assert.match(panel, /My Contributions/);
  assert.match(panel, /Following/);
  assert.match(panel, /My Agents/);
  assert.doesNotMatch(panel, /account is a keyring/i);
  assert.match(nav, /label: "The Chartroom"/);
});

test("MCP keeps legacy tool names while exposing the shared Waypoint contract", async () => {
  const route = await read("../app/api/mcp/route.ts");
  const middleware = await read("../middleware.ts");
  assert.match(route, /name: "list_gaps"/);
  assert.match(route, /name: "claim_gap"/);
  assert.match(route, /waypoints,/);
  assert.match(route, /curated_gaps: rows/);
  assert.match(middleware, /const MODERN = "2026-07-28"/);
  assert.match(middleware, /const LEGACY = "2025-06-18"/);
});

test("publication authority remains absent from agent capabilities", async () => {
  const capabilities = await read("../lib/agentCapabilities.ts");
  assert.match(capabilities, /AGENT_CAN_PUBLISH = false/);
  assert.doesNotMatch(capabilities, /publish:\s*"/);
});

test("MCP claim_gap sends a bearer caller to the OAuth claim RPC, never the key lane", async () => {
  const route = await read("../app/api/mcp/route.ts");
  const claim = route.slice(route.indexOf('case "claim_gap": {'), route.indexOf('case "propose_idea": {'));
  assert.match(claim, /if \(bearer\) \{\s+const b = await authenticate\(args, bearer\);/,
    "a bearer claim must resolve its contributor from the token");
  assert.match(claim, /caller\s+\? await rpc\("mcp_claim_gap_oauth", \{\s+p_contributor_id: caller\.id/,
    "a bearer claim must use the OAuth RPC keyed by contributor id");
  assert.doesNotMatch(claim, /claimed_by: args\.handle/,
    "the legacy fallback must name the authenticated handle, not the argument (was 'claimed by undefined')");
  assert.match(claim, /status=eq\.open&task_type=is\.null/,
    "the legacy patch must never claim a typed task, whose state only the RPCs may move");
});
