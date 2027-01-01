import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pinsOf, tally, type Blank, type Hanging } from "../lib/blanks";
import { blankKind, blankOf, isFree, monthOf } from "../lib/blankStops";
import { blankPath, CHARTROOM_ROOMS, connectFor } from "../lib/nav";
import { safeReturnPath } from "../lib/returnPath";

const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const task = (voyage: string | null, waypointSeq: number | null) =>
  ({ id: 7, context: { type: "voyage_waypoint" as const, voyage, waypointSeq, place: null } });

test("a blank is told by its published stop, not by the task", () => {
  const blank = blankOf(task("dias-1487", 4), "words")!;
  assert.equal(blank.place, "Angra Pequena");
  assert.equal(blank.traveller, "Bartolomeu Dias");
  assert.equal(blank.when, "December 1487");
  assert.match(blank.story, /three are alive/);
  assert.equal(blank.href, "/voyage/dias-1487/log#stage-4");
  assert.equal(blankOf(task("boussole-1785", 10), "picture")!.place, "Friendly Islands");
  assert.equal(blankOf(task("dias-1487", 5), "words")!.today, "Open ocean, south-west of the Cape");
  assert.match(blankOf(task("cartier-1534", 20), "words")!.story, /^One of the \d+ stops of “Jacques Cartier/, "a stop with no event still says something true");
});

test("a task without a published stop is not a blank, and a stop the chart cannot show has no pin", () => {
  assert.equal(blankOf(task(null, null), "words"), null);
  assert.equal(blankOf(task("dias-1487", 999), "words"), null);
  assert.equal(blankOf(task("not-a-voyage", 1), "words"), null);
  assert.equal(blankOf(task("voyager-2", 1), "picture")!.at, null, "Jupiter is not on a world chart");
  assert.equal(blankOf(task("shackleton-1914", 5), "picture")!.at, null, "the chart ends at 56 south");
  assert.equal(blankKind("find_image"), "picture");
  assert.equal(blankKind("review_evidence"), null);
  assert.equal(blankKind(undefined), null);
});

test("free is what the claim would grant: open, or left past its time, but never a lapsed offer", () => {
  const now = Date.parse("2026-12-31T12:00:00Z"), past = "2026-12-31T11:00:00Z", later = "2026-12-31T13:00:00Z";
  const free = (queue_state: string | null, claim: string | null = null, offer: string | null = null) =>
    isFree({ task_type: "find_image", queue_state, claim_expires_at: claim, offer_expires_at: offer }, now);
  assert.ok(free("open") && free(null) && free("expired") && free("claimed", past));
  assert.ok(!free("claimed", later) && !free("claimed") && !free("delivered") && !free("assigned", null, later) && !free("assigned", null, past) && !free("open", null, past));
});

test("a date never says more than the record", () => {
  assert.equal(monthOf("1768-09-13"), "September 1768");
  assert.equal(monthOf("1503-01"), "January 1503");
  assert.equal(monthOf("0399"), "399");
  assert.equal(monthOf(null), null);
});

test("pins too close to press apart are one pin, and none is lost", () => {
  const at = (id: number, lon: number, lat: number | null): Blank =>
    ({ id, kind: "words", place: "", today: null, traveller: "", when: null, stop: 1, story: "", href: "", at: lat === null ? null : [lon, lat] });
  const wall: Hanging = { sheet: [360, 134], from: [0, 0], to: [1, 1] };
  const pins = pinsOf([at(1, 0, 0), at(2, 3, 0), at(3, 90, 0), at(4, 0, null)], wall, 10);
  assert.deepEqual(pins.map((p) => p.blanks.map((b) => b.id)), [[1, 2], [3]]);
  assert.equal(pins[1].x, 0.75);
});

test("the keeper says how many, none, or that the list was not read", () => {
  assert.equal(tally(12), "Twelve blanks today.");
  assert.equal(tally(1), "One blank today.");
  assert.equal(tally(0), "No blanks today.");
  assert.equal(tally(41), "41 blanks today.");
  assert.equal(tally(null), "I cannot read my list.");
});

test("the chosen blank survives connecting an agent and signing in", () => {
  assert.equal(safeReturnPath(blankPath(130)), "/contribute?task=130");
  assert.equal(safeReturnPath(connectFor(130)), "/contribute?mode=agent-setup&task=130");
  assert.match(read("components/connect/ConnectAgent.tsx"), /useFirstTask\(aboard\?\.id, true, task\)/);
});

test("the Chartroom offers only what an agent may take, keeps the voyages off the page's own code, and shows drawings that are there", () => {
  const page = read("app/contribute/page.tsx");
  assert.match(page, /known \? isFree\(known\) : wp\.status === "open"/);
  assert.match(page, /read = loaded\.contextualReady && !!typed;[\s\S]*blanks=\{read \? blanks : null\}/, "an unread list is not an empty one");
  const chart = read("components/chartroom/BlankChart.tsx");
  assert.doesNotMatch(chart, /blankStops|lib\/data/, "every voyage would travel to the browser");
  assert.match(chart, />Send your agent</, "the button names no product");
  for (const name of ["room", "room-narrow", "looks", "checks", "filled"]) assert.ok(existsSync(join(ROOT, `public/chartroom/${name}.avif`)), name);
  assert.equal(CHARTROOM_ROOMS[0].href, "/contribute?mode=ongoing");
});
