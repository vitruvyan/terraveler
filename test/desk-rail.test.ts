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

/* Every address the old index offered, and where each one lives now. None may
   be lost: mail, Telegram buttons, audit rows and bookmarks still carry them. */
const MOVED: Record<string, string> = {
  "/desk/home": "/desk/today",
  "/desk?tab=workspace": "/desk/voyages",
  "/desk?tab=submissions&sub=needs_verdict": "/desk/voyages?show=needs-you",
  "/desk?tab=content": "/desk/voyages?show=all",
  "/desk/projects": "/desk/voyages?show=under-way#projects",
  "/desk?tab=submissions&sub=peer_review": "/desk/voyages?show=under-way",
  "/desk?tab=sources&sub=dossier": "/desk/sources",
  "/desk?tab=sources&sub=pending": "/desk/sources?show=proposals",
  "/desk?tab=sources&sub=reverify": "/desk/sources?show=checks",
  "/desk/team": "/desk/crew",
  "/desk?tab=users&sub=agents": "/desk/crew?show=outside-agents",
  "/desk?tab=users&sub=humans": "/desk/crew?show=people",
  "/desk?tab=waypoints": "/desk/voyages?show=under-way#claimed",
  "/desk?tab=submissions&sub=history": "/desk/ledger",
  "/desk?tab=overview": "/desk/ledger?show=activity",
  "/desk?tab=analytics": "/desk/ledger?show=analytics",
  "/desk?tab=prompts": "/desk/settings",
};
const moved = (address: string, oldDeskAddress: (path: string, query: URLSearchParams) => string | null) => {
  const [path, query = ""] = address.split("?");
  return oldDeskAddress(path, new URLSearchParams(query));
};

test("every page of the old index has one new home, and its address still arrives", async () => {
  const { oldDeskAddress, DESK_PLACES, RAIL_PLACES, deskHref, deskShow } = await import("../lib/deskPlaces");
  for (const [from, to] of Object.entries(MOVED)) assert.equal(moved(from, oldDeskAddress), to, `${from} lost its way`);
  /* Each new home is a real page: a place, and a filter that place has. */
  for (const to of new Set(Object.values(MOVED))) {
    const url = new URL(to, "https://terraveler.test");
    const place = DESK_PLACES.find((p: any) => `/desk/${p.id}` === url.pathname);
    assert.ok(place, `${to} is not a place`);
    const show = url.searchParams.get("show");
    if (show) assert.equal(deskShow(place.id, show), show, `${to} names a filter the place does not have`);
  }
  assert.deepEqual(RAIL_PLACES.map((p: any) => p.label), ["Today", "Voyages", "Sources", "Crew", "Ledger"]);
  assert.equal(deskHref("voyages", "everything"), "/desk/voyages", "the default filter is the place itself");
  assert.equal(deskShow("sources", "nonsense"), "registry");
});

test("an old link keeps what it carried, and what was never an address is left alone", async () => {
  const { oldDeskAddress } = await import("../lib/deskPlaces");
  /* Old links with no ?sub= land on the page that needs a decision, as they did. */
  assert.equal(moved("/desk?tab=sources", oldDeskAddress), "/desk/sources?show=proposals");
  assert.equal(moved("/desk?tab=submissions", oldDeskAddress), "/desk/voyages?show=needs-you");
  /* The Telegram button and the audit rows name one submission. */
  assert.equal(moved("/desk?tab=submissions&submission=115", oldDeskAddress), "/desk/voyages?show=needs-you&submission=115");
  assert.equal(moved("/desk?tab=submissions&sub=history&submission=115", oldDeskAddress), "/desk/voyages?show=needs-you&submission=115");
  assert.equal(moved("/desk?tab=submissions&submission_id=9", oldDeskAddress), "/desk/voyages?show=needs-you&submission=9");
  assert.equal(moved("/desk?tab=submissions&sub=needs_verdict&filter=appealed", oldDeskAddress), "/desk/voyages?show=needs-you&filter=appealed");
  assert.equal(moved("/desk?tab=workspace&lane=ready", oldDeskAddress), "/desk/voyages?lane=ready");
  assert.equal(moved("/desk?tab=content&contentStatus=open", oldDeskAddress), "/desk/voyages?show=all&contentStatus=open");
  assert.equal(moved("/desk/projects?topic_id=26", oldDeskAddress), "/desk/voyages?show=under-way&topic_id=26");
  assert.equal(moved("/desk", oldDeskAddress), null);
  assert.equal(moved("/desk?tab=nonsense", oldDeskAddress), null);
  assert.equal(moved("/desk/voyages?tab=workspace", oldDeskAddress), null);
});

test("the Desk has one name, and its frame offers no second way round", () => {
  const { readFileSync } = require("node:fs");
  const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const frame = read("components/desk/DeskRail.tsx");
  for (const gone of ["Editorial studio", "Editorial desk", "Return to the atlas", "desk-pages", "SiteHeader"]) assert.ok(!frame.includes(gone), `the frame still carries ${gone}`);
  assert.ok(!/\/desk[/?]/.test(frame.replace(/\/\*[\s\S]*?\*\//g, "")), "the frame spells an address instead of asking lib/deskPlaces");
  const account = read("components/AccountPanel.tsx");
  assert.equal((account.match(/href: "\/desk/g) ?? []).length, 1, "the account menu repeats the rail");
  assert.ok(!read("components/desk/EditorialWorkspace.tsx").includes("Administration"));
  for (const page of ["app/desk/LegacyDesk.tsx", "app/desk/today/page.tsx"]) assert.ok(!/<SiteHeader \/>\s*<DeskRail/.test(read(page)), `${page} sets the site header over the Desk`);
});

test("a contribution with no title of its own is named by its voyage, not by a slug", () => {
  const { rowTitle } = withoutCss(() => require("../components/desk/SubmissionQueue"));
  const { ATLAS } = require("../lib/voyages");
  const voyage = ATLAS[0];
  assert.equal(rowTitle({ id: 1, type: "waypoint-enrichment", payload: {}, target_voyage: voyage.slug }), voyage.title);
  assert.equal(rowTitle({ id: 2, type: "idea", payload: { title: "Named" }, target_voyage: voyage.slug }), "Named");
  assert.equal(rowTitle({ id: 3, type: "idea", payload: {}, target_voyage: "not-in-the-atlas" }), "not-in-the-atlas");
});
