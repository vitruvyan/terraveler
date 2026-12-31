import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { EXAMPLE_STOP, INFERNO_STOPS } from "@/lib/imaginaryWorlds";

test("every painting the section shows is there, and light enough for a phone", () => {
  const sizes = INFERNO_STOPS.map((s) => fs.statSync(`public/worlds/previews/${s.picture}`).size);
  assert.equal(sizes.length, 14);
  assert.ok(sizes.reduce((a, b) => a + b, 0) < 2_000_000);
  assert.ok(fs.existsSync(`public${EXAMPLE_STOP.picture}`));
});

test("both pages stay shut until the operator opens them", () => {
  for (const p of ["app/worlds/page.tsx", "app/worlds/draw/page.tsx"]) assert.match(fs.readFileSync(p, "utf8"), /if \(!mapDrawingEnabled\(\)\) notFound\(\);/, p);
});
