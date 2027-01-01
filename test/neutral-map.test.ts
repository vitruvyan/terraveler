import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { deepFlightLength, deepFlightShot, PLANET_RADII, type Shot } from "@/lib/orrery-camera";
import { projectRadius } from "@/lib/orrery-scale";
import { bodyRadiusAt, moonOrbitAt, moonRadiusAt, orbitAt } from "@/lib/orrery-truth";
import { MOONS, moonsOf, type MoonName } from "@/lib/moon-ephemeris";
import { ALL_PLANETS } from "@/lib/planet-ephemeris";
import { readStars } from "@/lib/sky";
import { AU_KM, factsOf, PHYSICAL } from "@/lib/solar-bodies";
import { solarDoors } from "@/lib/solar-doors";
import { ALL_BODIES } from "@/lib/solar-ephemeris";
import { ATLAS } from "@/lib/voyages";

/* docs/NEUTRAL_MAP.md: the map is neutral, a voyage lights it up. */

const source = (path: string) => readFileSync(path, "utf8");
/** What a reader or the scene can get from a file, without its comments. */
const code = (path: string) =>
  source(path)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const NEUTRAL = [
  "app/solar-system/page.tsx",
  "components/SolarMapExperience.tsx",
  "components/map/SkyBar.tsx",
  "components/map/BodyCard.tsx",
  "components/solar/sky.ts",
  "lib/solar-bodies.ts",
  "lib/solar-ephemeris.ts",
  "lib/orrery-truth.ts",
  "lib/sky.ts",
];

test("the neutral map is given no voyage", () => {
  const page = code("components/SolarMapExperience.tsx");
  assert.ok(page.includes("<SolarSystem3D"));
  assert.doesNotMatch(page, /\bvoyage=/);
  for (const file of NEUTRAL) assert.doesNotMatch(code(file), /voyage-layer|moonVisits|visitOn|flyby/i, file);
  // Only a voyage's own pages open a flyby; the scene is handed one or is not.
  assert.doesNotMatch(code("components/SolarSystem3D.tsx"), /loadFlyby|data\/flybys/);
  assert.match(code("components/SpaceVoyageExperience.tsx"), /loadFlyby\(voyage\.slug/);
});

test("the neutral map names no mission", () => {
  const missions = /\b(Voyager|Cassini|Huygens|Apollo|Pioneer|Galileo|Juno|New Horizons|Viking|Dawn|Magellan|Rosetta|Soyuz|Artemis)\b/;
  for (const file of NEUTRAL) {
    assert.doesNotMatch(code(file), missions, file);
    for (const v of ATLAS) assert.ok(!code(file).includes(v.slug), `${file} names ${v.slug}`);
  }
});

test("only the voyage layer draws what belongs to a voyage", () => {
  const scene = code("components/SolarSystem3D.tsx");
  // It is built on one condition, and nothing that draws a route is at hand.
  assert.match(scene, /propsRef\.current\.voyage\s*\?\s*buildVoyageLayer\(/);
  assert.equal(scene.match(/buildVoyageLayer\(/g)?.length, 1);
  assert.doesNotMatch(scene, /buildProbe|LineGeometry|samplePath/);
  assert.match(code("components/solar/voyage-layer.ts"), /buildProbe\(\)/);
});

test("a voyage is on the map only as a door, and the door opens on the day", async () => {
  const doors = await solarDoors();
  const at = (place: keyof typeof doors) => (doors[place] ?? []).map((d) => d.href);
  for (const giant of ["jupiter", "saturn", "uranus", "neptune"] as const)
    assert.ok(at(giant).some((h) => /^\/voyage\/voyager-2\?at=19\d\d-\d\d-\d\d$/.test(h)), giant);
  assert.ok(at("triton").some((h) => h.startsWith("/voyage/voyager-2?at=1989-08-25")));
  assert.ok(at("moon").length > 0);
  assert.ok(at("earth").some((h) => h.startsWith("/voyages")));
  assert.equal(doors.pluto, undefined);
  for (const list of Object.values(doors)) for (const d of list) assert.ok(d.title && d.when);
});

test("the proportions go from the drawing to one scale", () => {
  const unit = projectRadius(1, "linear");
  for (const key of ALL_BODIES) {
    assert.equal(bodyRadiusAt(key, 0), PLANET_RADII[key]);
    assert.ok(Math.abs(bodyRadiusAt(key, 1) / unit - PHYSICAL[key].radius_km / AU_KM) < 1e-12, key);
  }
  for (const key of Object.keys(MOONS) as MoonName[]) {
    assert.ok(Math.abs(moonOrbitAt(key, 1) / unit - MOONS[key].a_km / AU_KM) < 1e-12, key);
    assert.ok(moonRadiusAt(key, 1) < moonRadiusAt(key, 0), key);
  }
  for (const au of [0.39, 1, 5.2, 39.5]) {
    assert.equal(orbitAt(au, "log", 0), projectRadius(au, "log"));
    assert.ok(Math.abs(orbitAt(au, "log", 1) - au * unit) < 1e-9);
  }
  // At the truth no moon is inside its planet, and the giants' ones are far out.
  for (const planet of ALL_PLANETS)
    for (const moon of moonsOf(planet)) assert.ok(moonOrbitAt(moon, 1) > bodyRadiusAt(planet, 1), moon);
});

test("a flight across true distances arrives, and never goes through the ground", () => {
  const system: Shot = { target: { x: 0, y: 0, z: 0 }, distance: 700, azimuth: 1, elevation: 0.5 };
  const pluto: Shot = { target: { x: 200, y: 20, z: -150 }, distance: 1e-4, azimuth: 2, elevation: 0.3 };
  for (const [from, to] of [[system, pluto], [pluto, system]]) {
    assert.deepEqual(deepFlightShot(from, to, 1).target, to.target);
    assert.ok(Math.abs(deepFlightShot(from, to, 1).distance / to.distance - 1) < 1e-6);
    assert.ok(Math.abs(deepFlightShot(from, to, 0).distance / from.distance - 1) < 1e-6);
    for (let k = 0; k <= 1; k += 0.05) {
      const d = deepFlightShot(from, to, k).distance;
      assert.ok(Number.isFinite(d) && d >= 1e-4 * 0.999, `${k}: ${d}`);
    }
    assert.ok(deepFlightLength(from, to) > 0);
  }
});

test("the stars are where they are in the sky", () => {
  const raw = readFileSync("public/sky/stars.bin");
  const stars = readStars(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
  assert.ok(stars.length > 5000);
  const near = (longitude: number, latitude: number) => {
    const [l, b] = [(longitude * Math.PI) / 180, (latitude * Math.PI) / 180];
    const v = [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
    return stars.filter((s) => s.at[0] * v[0] + s.at[1] * v[1] + s.at[2] * v[2] > Math.cos(Math.PI / 360));
  };
  // Ecliptic J2000: Sirius, Vega, and Betelgeuse, which is the red one.
  assert.ok(near(104.1, -39.6).some((s) => s.magnitude < -1));
  assert.ok(near(285.3, 61.7).some((s) => s.magnitude < 0.2 && Math.abs(s.colour) < 0.1));
  assert.ok(near(88.8, -16.0).some((s) => s.magnitude < 1 && s.colour > 1.3));
});

test("a card's figures are those of the day", () => {
  const day = Date.UTC(1969, 6, 20);
  const fact = (key: Parameters<typeof factsOf>[0], label: RegExp) =>
    factsOf(key, day).find((f) => label.test(f.label))?.value ?? "";
  assert.match(fact("saturn", /From the Sun/), /^9\.\d+ AU$/);
  assert.match(fact("pluto", /From the Sun/), /^3\d\.\d+ AU$/);
  assert.match(fact("venus", /Turns/), /backwards/);
  assert.match(fact("earth", /Diameter/), /12,7\d\d km/);
});
