import { test } from "node:test";
import assert from "node:assert/strict";
import { along, between, HATCH, passage } from "../components/orrery/passage";
import { hostOf, settingOf, vesselFor, vesselNote, vesselOf, type VesselId } from "../lib/crewSetting";
import { RIO_STORY, type StoryLine } from "../lib/crewStory";
import { modeOf, REALMS, realmOf } from "../lib/realms";
import { ATLAS } from "../lib/voyages";

/* Where a line is acted out: at the table, aboard, or out on the world. */

const line = (speaker: StoryLine["speaker"], to?: StoryLine["speaker"], more: Partial<StoryLine> = {}): StoryLine => ({
  speaker, to, words: "Words.", record: "record", ref: { task: 1 }, guestAt: "table", ...more,
} as StoryLine);
const where = (vessel: VesselId | null) => ({ realm: "earth" as const, vessel, at: null });

test("a ship is for voyages by sea, a rocket for landings, a wheel for space", () => {
  for (const voyage of ATLAS) {
    const realm = realmOf(voyage).id, vessel = vesselFor(voyage);
    if (realm === "earth") assert.equal(vessel, modeOf(voyage) === "sea" ? "ship" : null, voyage.slug);
    if (realm === "surface") assert.equal(vessel, "rocket", voyage.slug);
    if (realm === "space") assert.equal(vessel, "wheel", voyage.slug);
  }
  assert.ok(ATLAS.some((v) => realmOf(v).id === "earth" && !vesselFor(v)), "a voyage overland must have been checked");
  for (const { id } of REALMS) if (!["earth", "surface", "space"].includes(id)) assert.equal(vesselFor({ kind: id }), null, id);
});

test("Rio starts at the table, is worked on aboard, and ends over Rio", () => {
  const voyage = ATLAS.find((v) => v.slug === RIO_STORY.voyage)!, vessel = vesselFor(voyage);
  assert.equal(vessel, "ship");
  const settings = RIO_STORY.lines.map((l) => settingOf(l, vessel));
  const aboard = settings.filter((s) => s === "aboard").length;
  assert.ok(aboard > settings.length / 2);
  // One way in and one way out: the reader is never carried back and forth.
  assert.equal(settings.join(" "), ["table", "table", ...Array(aboard).fill("aboard"), "world"].join(" "));
});

test("without a vessel a story is told where it always was", () => {
  for (const l of RIO_STORY.lines) {
    assert.equal(settingOf(l, null), l.guestAt);
    assert.equal(vesselOf(l, null), null);
  }
});

test("a line that names its own place goes there, and to no other vessel", () => {
  assert.equal(vesselOf(line("guest", "gate", { where: where("wheel") }), "ship"), "wheel");
  assert.equal(vesselOf(line("guest", "gate", { where: where(null) }), "ship"), null);
  assert.equal(vesselOf(line("guest", "gate"), "ship"), "ship");
  assert.equal(vesselOf(line("guest", "list", { where: where("ship") }), null), null);
});

test("the guest goes to whoever it has to do with, and stays while the others talk", () => {
  const lines = [line("guest", "list"), line("guest"), line("guest", "gate"), line("gate", "guest"), line("reviewer", "publisher"), line("reviewer", "guest")];
  assert.deepEqual(lines.map((_, i) => hostOf(lines, i, "ship")), ["list", "guest", "gate", "gate", "gate", "reviewer"]);
  // Nobody is remembered from one vessel to the next.
  const two = [line("guest", "gate", { where: where("ship") }), line("reviewer", "publisher", { where: where("wheel") })];
  assert.equal(hostOf(two, 1, null), "guest");
});

test("the page says whose vessel it is, and only where there is one", () => {
  assert.equal(vesselNote(RIO_STORY.lines, null), "");
  assert.equal(vesselNote([line("guest", "list")], "ship"), "");
  assert.match(vesselNote(RIO_STORY.lines, "ship"), /^The ship is the crew’s own/);
  assert.match(vesselNote([line("guest", "gate", { where: where("ship") }), line("guest", "gate", { where: where("wheel") })], null), /^The vessels/);
});

test("the passage begins as the orrery and ends as the vessel", () => {
  const outside = { x: 0, y: 2, z: 0, w: 30, h: 15, pitch: 0.4, yaw: 0 }, world = { x: 9, y: 3, z: 1, w: 8, h: 7, pitch: 0.26, yaw: 0 };
  const whole = { ...world, w: 12, h: 9 }, inside = { x: 8, y: 1, z: 1, w: 3, h: 2, pitch: 0.05, yaw: 0 };
  for (const ringed of [false, true]) {
    const at = passage(0, ringed), end = passage(1, ringed);
    assert.deepEqual([at.down, at.globe, at.seen, at.vessel, at.cleared, at.night], [0, 0, false, 0, 0, 0]);
    assert.deepEqual([end.down, end.globe, end.seen, end.vessel, end.yaw, end.spin], [1, 1, true, 1, 0, 0]);
    assert.equal(passage(HATCH, ringed).down, 0, "the guest goes in only once the vessel is there");
  }
  assert.deepEqual(along(0, outside, world, { whole, inside }), outside);
  assert.deepEqual(along(1, outside, world, { whole, inside }), inside);
  // No jump anywhere on the way, or the camera would cut.
  for (let way = 0; way < 1; way += 0.002) {
    const a = along(way, outside, world, { whole, inside }), b = along(way + 0.002, outside, world, { whole, inside });
    assert.ok(Math.abs(Math.log(b.w / a.w)) < 0.06 && Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) < 0.4, `a jump at ${way.toFixed(3)}`);
  }
  const { w } = between(outside, world, 0.5);
  assert.ok(w > world.w && w < outside.w);
});
