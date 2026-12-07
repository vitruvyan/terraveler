import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
function withoutCss<T>(load: () => T): T {
  const extensions = require.extensions;
  const previous = extensions[".css"];
  extensions[".css"] = () => {};
  try { return load(); } finally { if (previous) extensions[".css"] = previous; else delete extensions[".css"]; }
}

/* Every address the old seventeen-link sidebar offered. None may be lost by folding it into the rail. */
const OLD = ["/desk/projects", "/desk/team", "/desk?tab=workspace", "/desk?tab=content", "/desk?tab=sources&sub=dossier",
  "/desk?tab=sources&sub=pending", "/desk?tab=sources&sub=reverify", "/desk?tab=submissions&sub=peer_review",
  "/desk?tab=users&sub=humans", "/desk?tab=users&sub=agents", "/desk?tab=waypoints", "/desk?tab=overview",
  "/desk?tab=submissions&sub=history", "/desk?tab=prompts", "/desk?tab=analytics", "/specimen"];

test("the one rail still reaches every page the old sidebar reached, each in exactly one place", () => {
  const { DESK_RAIL, placeOf } = withoutCss(() => require("../components/desk/DeskRail"));
  const pages: string[] = DESK_RAIL.flatMap((place: any) => place.pages.map((page: any) => page.href));
  for (const href of OLD) assert.ok(pages.includes(href), `${href} is no longer reachable`);
  assert.equal(new Set(pages).size, pages.length, "a page is listed in two places");
  assert.equal(placeOf("/desk?tab=waypoints"), "crew");
  assert.equal(placeOf("/desk?tab=submissions&sub=history"), "ledger");
  assert.equal(placeOf("/somewhere/else"), "desk");
});

test("a contribution with no title of its own is named by its voyage, not by a slug", () => {
  const { rowTitle } = withoutCss(() => require("../components/desk/SubmissionQueue"));
  const { ATLAS } = require("../lib/voyages");
  const voyage = ATLAS[0];
  assert.equal(rowTitle({ id: 1, type: "waypoint-enrichment", payload: {}, target_voyage: voyage.slug }), voyage.title);
  assert.equal(rowTitle({ id: 2, type: "idea", payload: { title: "Named" }, target_voyage: voyage.slug }), "Named");
  assert.equal(rowTitle({ id: 3, type: "idea", payload: {}, target_voyage: "not-in-the-atlas" }), "not-in-the-atlas");
});
