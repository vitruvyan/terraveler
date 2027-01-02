import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
process.env.POSTGREST_URL = "https://data.invalid";
process.env.POSTGREST_SERVICE_KEY = "fixture";
import { callTool } from "./helpers/mcp";
import { hasQuotation } from "@/lib/dossierCompiler";
import { flybyStages } from "@/lib/flybyStages";
import { loadFlyby } from "@/lib/flybys";
import { badText } from "@/lib/gate";
import { PLANET_RADIUS_KM } from "@/lib/orrery-moons";

const guide = readFileSync("docs/FLY_PAST.md", "utf8");
const brief = /```\n(Flyby brief[\s\S]*?)\n```/.exec(guide)![1];
const km = (n: number) => Math.round(n).toLocaleString("en-US");

test("the guide is served whole, with the stages as they are now", async () => {
  const { result } = await (await callTool("get_flyby_guide")).json();
  const text: string = result.content[0].text;
  assert.equal(result.isError, false);
  assert.ok(text.startsWith(guide));
  for (const s of await flybyStages()) assert.ok(text.includes(`${s.voyage}, stage ${s.waypoint_seq}: ${s.planet}, ${s.day}.`));
});

test("the stages are the planets flown past, and never the launch", async () => {
  const stages = (await flybyStages()).filter((s) => s.voyage === "voyager-2");
  assert.deepEqual(stages.map((s) => s.planet), ["jupiter", "saturn", "uranus", "neptune"]);
  assert.ok(stages.every((s) => s.flown));
});

test("the brief an agent copies would be accepted, and its numbers are the flyby's", async () => {
  assert.equal(hasQuotation(brief), false);
  assert.ok(!badText({ description: brief }, ["description"]));
  const { closest } = (await loadFlyby("voyager-2", "saturn"))!;
  assert.ok(brief.includes(`${new Date(closest.t).toISOString().slice(0, 10)}, ${new Date(closest.t).toISOString().slice(11, 16)} UTC, ${km(closest.km)} km`));
  assert.ok(brief.includes(`is ${km(closest.km - PLANET_RADIUS_KM.saturn)} km`));
});

test("the radii it gives are the ones the site uses", () => {
  for (const planet of ["jupiter", "saturn", "uranus", "neptune"] as const)
    assert.match(guide, new RegExp(`${planet} ${km(PLANET_RADIUS_KM[planet])}\\b`, "i"));
});
