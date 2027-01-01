// A voyage in space on the agents' path: what a Scribe states, where the orrery draws it, what reaches the Publisher.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CARTA_VERSION } from "../lib/carta";
import { stage0 } from "../lib/gate";
import { spaceRoute } from "../lib/spaceRoute";
import { checkStageDraft, factsOf } from "../lib/stageDraft";
import { compileVoyage } from "../lib/voyageCompile";
import { publicContract } from "../lib/taskQueue";

const route = (...s: any[]) => { const r = spaceRoute(s); assert.ok(Array.isArray(r), String(r)); return r; };
const EARTH = { arrival_date: "1977-08-20", planet: "earth" }, JUPITER = { arrival_date: "1979-07-09", planet: "jupiter" };

test("the published Voyager 2 encounters come out where data/voyager2.json has them", () => {
  const stops = JSON.parse(readFileSync(join(__dirname, "../data/voyager2.json"), "utf8")).waypoints.filter((w: any) => w.is_flyby);
  const names = ["earth", "jupiter", "saturn", "uranus", "neptune"];
  const drawn = route(...stops.map((w: any, i: number) => ({ arrival_date: w.arrival_date, planet: names[i] })));
  stops.forEach((w: any, i: number) => { assert.ok(Math.abs(drawn[i].theta_deg - w.theta_deg) <= 0.02, `${w.body} ${drawn[i].theta_deg}`); assert.ok(Math.abs(drawn[i].r_au - w.r_au) < 0.1); assert.equal(drawn[i].is_flyby, true); });
});

test("between planets a stage is interpolated and says so; after the last one the angle is held", () => {
  const [, mid] = route(EARTH, { arrival_date: "1978-06-01" }, JUPITER);
  const [, , far, , end] = route(EARTH, { arrival_date: "1978-06-01" }, { arrival_date: "1979-01", distance_au: 4.5 }, JUPITER, { arrival_date: "2003-01-23", distance_au: 80 });
  // voyager2.json, seq 2: 2.74 AU, 36.57 degrees for the same day
  assert.ok(Math.abs(mid.theta_deg - 36.57) < 1.5 && Math.abs(mid.r_au - 2.74) < 0.02, JSON.stringify(mid)); assert.match(mid.note, /interpolated/); assert.equal(mid.is_flyby, false);
  assert.equal(far.r_au, 4.5); assert.match(far.note, /approximate/);
  assert.equal(end.theta_deg, 132.78); assert.equal(end.r_au, 80);
  // the shorter arc across 0 degrees, always inside [0, 360)
  for (const p of route(EARTH, ...["1977-10", "1977-12", "1978-02"].map((arrival_date) => ({ arrival_date })), JUPITER)) assert.ok(p.theta_deg >= 0 && p.theta_deg < 360);
  // two stages of the same day do not divide by zero
  assert.ok(route(EARTH, { arrival_date: "1977-08-20" }, { ...JUPITER, arrival_date: "1977-08-20" }).every((p) => Number.isFinite(p.r_au) && Number.isFinite(p.theta_deg)));
});

test("a craft that stays with a planet follows it", () => {
  const [a, b] = route({ arrival_date: "2022-01-24", planet: "earth" }, { arrival_date: "2022-07-12", planet: "earth" });
  assert.ok(Math.abs(b.theta_deg - a.theta_deg) > 150);
});

test("an angle that rounds to a full turn is zero", () => {
  assert.equal(route({ arrival_date: "1989-09-21", planet: "earth" })[0].theta_deg, 0);
});

test("a route that cannot be drawn says why", () => {
  assert.match(String(spaceRoute([{ arrival_date: "1972", distance_au: 1 }])), /start at a planet/);
  assert.match(String(spaceRoute([EARTH, { arrival_date: "1980" }])), /last stage/);
  assert.match(String(spaceRoute([EARTH, { arrival_date: "1979-07", planet: "jupiter" }])), /stage 2/);
});

const CID = "11111111-1111-4111-8111-111111111111", SHA = "a".repeat(64), URL_OK = "https://en.wikipedia.org/wiki/Pioneer_10";
const TEXT = "Pioneer 10 passed closest to Jupiter on December 4, 1973. It was then 5 AU from the Sun and went on outward.";
const ctx: any = { registry: () => ({ whitelisted: true, retained: true, rights_class: "public_domain", decision_id: 1, title: "Pioneer 10" }), receipts: [{ consultation_id: CID, tool: "fetch_source_text", url: URL_OK, response_text: TEXT }] };
const prose = "The probe came closest to the giant planet at the start of December, and then left it behind on a path that led away from the Sun. ".repeat(2);
const check = (facts: any, over: any = {}) => checkStageDraft({ type: "write_stage", contract: { place_historical: "Jupiter", draft_id: 3, voyage_kind: "space", ...over } } as any,
  { confidence: "certain", ...facts, paragraphs: [{ text: prose, passages: [{ consultation_id: CID, span: "Pioneer 10 passed closest to Jupiter on December 4, 1973." }] }] }, ctx);
const code = (facts: any, over?: any) => { const r = check(facts, over); assert.equal(r.ok, false); return r.findings[0].code; };

test("a stage in space states a planet, a distance or neither, never coordinates", () => {
  const at = { arrival_date: "1973-12-04", planet: "jupiter" };
  const r = check(at); assert.equal(r.ok, true, JSON.stringify(r.findings)); assert.deepEqual(factsOf(r.evidence), { ...at, confidence: "certain" });
  assert.equal(check({ arrival_date: "1973-12" }).ok, true); assert.equal(check({ arrival_date: "1973-12", distance_au: 5 }, { route_end: "last" }).ok, true);
  assert.equal(code({ ...at, latitude: 1, longitude: 1 }), "unknown_field"); assert.equal(code({ ...at, distance_au: 5 }), "space_position");
  assert.equal(code({ ...at, planet: "Pluto" }), "space_position"); assert.equal(code({ ...at, arrival_date: "1973-12" }), "arrival_date"); assert.equal(code({ ...at, arrival_date: "1973-02-31" }), "arrival_date");
  for (const au of [0, -1, "5", 5000, NaN, null]) assert.equal(code({ arrival_date: "1973", distance_au: au }), "space_position", String(au));
  assert.equal(code({ arrival_date: "1973", distance_au: 1 }, { route_end: "first" }), "space_position"); assert.equal(code({ arrival_date: "1973" }, { route_end: "last" }), "space_position");
  assert.equal(code({ ...at, confidence: "sure" }), "confidence"); assert.equal(code(at, { voyage_kind: undefined }), "unknown_field");
  assert.equal(check({ arrival_date: "1969-07-20", latitude: 0.67, longitude: 23.47 }, { voyage_kind: "surface", voyage_body: "moon" }).ok, true);
  assert.equal(publicContract({ voyage_kind: "space", route_end: "last" }).route_end, "last");
});

const passage = (text: string) => ({ consultation_id: CID, url: URL_OK, title: "Pioneer 10", text, start_offset: 0, length: text.length, source_offset: 0, source_response_sha256: SHA, rights_class: "public_domain" });
const part = (setting: any, seq: number, place: string | null, text: string, facts: any): any => ({ agent_key: "ag_1", model: "kimi", contract: { waypoint_seq: seq, ...(place ? { place_historical: place } : { part: "voyage" }), ...setting },
  items: [{ kind: "draft-paragraph", text, passages: [passage(place ?? "Pioneer 10")] }, { kind: "draft-facts", facts }] });
const page = (setting: any) => part(setting, 0, null, "The first probe to cross the asteroid belt.", { navigator: "Pioneer 10", sponsor: "NASA", evidence_basis: "contemporary-journal", what_was_lost: "The last telemetry was too weak to read." });
const voyage = (slug: string, title: string, parts: any[]): any => ({ draft_id: 4, topic_id: 21, voyage: slug, title, carta: CARTA_VERSION, ideator: "anna", receipts: { [CID]: SHA }, review: { id: 9, reviewer: "terraveler-reviewer" }, parts });
const S = { voyage_kind: "space" }, sure = { confidence: "certain" };
const pioneer = () => voyage("test-pioneer-1972", "A test probe", [page(S), part(S, 1, "Earth", "It left Earth.", { arrival_date: "1972-03-03", planet: "earth", ...sure }),
  part(S, 2, "The asteroid belt", "It crossed the belt.", { arrival_date: "1972-07", ...sure }), part(S, 3, "Jupiter", "It passed Jupiter.", { arrival_date: "1973-12-04", planet: "jupiter", ...sure }),
  part(S, 4, "The last signal", "It fell silent.", { arrival_date: "2003-01-23", distance_au: 80, ...sure })]);

// orchestration/test_publisher.py publishes this same payload.
test("an accepted voyage in space passes the gate with positions and no latitude", () => {
  const { payload, problems } = compileVoyage(pioneer());
  assert.deepEqual(problems, []); assert.equal(payload.voyage.kind, "space");
  assert.deepEqual(payload.waypoints.map((w: any) => w.is_flyby), [true, false, true, false]); assert.ok(payload.waypoints.every((w: any) => !("latitude" in w)));
  assert.deepEqual(payload.waypoints.map((w: any) => w.confidence), ["certain", "approximate", "certain", "approximate"]);
  const file = join(__dirname, "../orchestration/fixtures/voyage_draft_space_payload.json");
  if (process.env.UPDATE_FIXTURE === "1") writeFileSync(file, JSON.stringify(payload, null, 1) + "\n");
  const stored = JSON.parse(readFileSync(file, "utf8")); stored.meta.carta_version = CARTA_VERSION; assert.deepEqual(stored, JSON.parse(JSON.stringify(payload)));
  const spoil = (f: (p: any) => void) => { const p = structuredClone(payload); f(p); return stage0(p).join(); };
  assert.match(spoil((p) => { delete p.waypoints[1].theta_deg; }), /needs r_au and theta_deg/); assert.match(spoil((p) => { p.waypoints[1].theta_deg = 360; }), /needs r_au/);
  assert.match(spoil((p) => { p.voyage.kind = "dream"; }), /voyage.kind/); assert.match(spoil((p) => { delete p.voyage.kind; }), /latitude/);
});

test("a place with no long word can still be named", () => {
  const io = { ...ctx, receipts: [{ ...ctx.receipts[0], response_text: "The probe passed Io in the night. A riot of colour was seen there. 鄭和下西洋，其船大者長四十四丈，闊一十八丈，自蘇州劉家河泛海至福建。" }] };
  const on = (place: string, span: string) => checkStageDraft({ type: "write_stage", contract: { place_historical: place, voyage_kind: "space" } } as any, { arrival_date: "1973-12", confidence: "certain", paragraphs: [{ text: prose, passages: [{ consultation_id: CID, span }] }] }, io);
  const io1 = on("Io", "The probe passed Io in the night."); assert.equal(io1.ok, true, JSON.stringify(io1.findings)); assert.equal(on("Io", "A riot of colour was seen there.").findings[0].code, "place_not_named");
  assert.equal(on("鄭和", "鄭和下西洋，其船大者長四十四丈，闊一十八丈，自蘇州劉家河泛海至福建。").ok, true); assert.equal(on("Jupiter", "The probe passed Io in the night.").findings[0].code, "place_not_named");
});

test("a walk on another world keeps its coordinates and names the world", () => {
  const M = { voyage_kind: "surface", voyage_body: "moon" };
  const { payload, problems } = compileVoyage(voyage("test-moon-1969", "A test walk", [page(M), part(M, 1, "Tranquility Base", "They landed.", { arrival_date: "1969-07-20", latitude: 0.67, longitude: 23.47, ...sure })]));
  assert.deepEqual(problems, []); assert.deepEqual([payload.voyage.kind, payload.voyage.body, payload.waypoints[0].latitude], ["surface", "moon", 0.67]);
  payload.voyage.body = "titan"; assert.match(stage0(payload).join(), /voyage.body/);
});
