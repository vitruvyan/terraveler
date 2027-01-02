import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DESK_EMAIL } from "../lib/contact";
import { SEARCHES_KEPT_DAYS } from "../lib/agentSearches";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");

test("public legal pages exist and expose canonical metadata", async () => {
  const privacy = await read("../app/privacy/page.tsx");
  const terms = await read("../app/terms/page.tsx");
  const cookies = await read("../app/cookies/page.tsx");

  assert.match(privacy, /canonical:\s*"\/privacy"/);
  assert.match(terms, /canonical:\s*"\/terms"/);
  assert.match(cookies, /canonical:\s*"\/cookies"/);

  // The reader must be told who answers for their data, by name.
  for (const page of [privacy, terms, await read("../app/data-deletion/page.tsx")]) {
    assert.match(page, /operated by <strong>\{OPERATOR\}/);
  }
  // Carta 5.1: humans decide, save the automatic publisher's narrow exception. The Terms must state both.
  assert.match(terms, /under human authority/);
  assert.match(terms, /A human editor decides what is published, with one exception/);
  assert.match(terms, /href="\/magna-carta"/);
  assert.doesNotMatch(terms, /not automatically published/);
  assert.match(cookies, /desk_token/);
  assert.match(cookies, /desk_refresh/);
});

test("the privacy page says how long an agent's searches are kept, and it is what the code does", async () => {
  // test/agent-searches.test.ts holds the reader and the daily purge to the same number.
  const privacy = await read("../app/privacy/page.tsx");
  assert.ok(privacy.includes(
    `We keep your linked agent's searches for up to ${SEARCHES_KEPT_DAYS} days. They are shown only to you, then deleted.`,
  ));
});

test("llms.txt states the same publication rule as the Terms", async () => {
  const llms = await read("../public/llms.txt");
  assert.match(llms, /a human editor publishes, save the verified/);
  assert.match(llms, /automatic publisher publishes under Carta §5\.1/);
  assert.doesNotMatch(llms, /editor alone publishes/);
});

test("site footer links the legal surface", async () => {
  const footer = await read("../components/SiteFooter.tsx");
  assert.match(footer, /href="\/privacy"/);
  assert.match(footer, /href="\/terms"/);
  assert.match(footer, /href="\/cookies"/);
  assert.match(footer, /href="\/support"/);
});

test("cookie policy does not claim a consent banner while tracking stays cookie-free", async () => {
  const cookies = await read("../app/cookies/page.tsx");
  const beacon = await read("../components/PageviewBeacon.tsx");
  const track = await read("../app/api/track/route.ts");

  assert.match(cookies, /does not show a generic.*accept cookies.*banner/s);
  assert.equal(beacon.includes("localStorage"), false);
  assert.equal(beacon.includes("document.cookie"), false);
  assert.match(track, /p_path:\s*path/);
  assert.match(track, /p_referrer_host:\s*referrer_host/);
});

test("every public way to write to us reaches the desk, never a person", async () => {
  for (const p of [
    "app/terms/page.tsx", "app/cookies/page.tsx", "app/data-deletion/page.tsx", "app/privacy/page.tsx", "app/connector/page.tsx", "app/support/page.tsx",
    "components/SiteFooter.tsx", "components/map/MapDoors.tsx",
  ]) {
    const written = (await read(`../${p}`)).match(/mailto:[^"`?]+/g) ?? [];
    assert.ok(written.length > 0, `${p} offers an address`);
    for (const m of written) assert.ok(m === "mailto:${DESK_EMAIL}" || m === `mailto:${DESK_EMAIL}`, `${p}: ${m}`);
  }
});

test("the plugin portal's proof of domain is served bare, and only when it is set", async () => {
  const { GET } = await import("../app/.well-known/openai-apps-challenge/route");
  const before = process.env.OPENAI_APPS_CHALLENGE;
  try {
    delete process.env.OPENAI_APPS_CHALLENGE;
    assert.equal(GET().status, 404);
    process.env.OPENAI_APPS_CHALLENGE = "token-123\n";
    const served = GET();
    assert.match(served.headers.get("content-type") ?? "", /^text\/plain/);
    assert.equal(await served.text(), "token-123");
  } finally {
    if (before === undefined) delete process.env.OPENAI_APPS_CHALLENGE; else process.env.OPENAI_APPS_CHALLENGE = before;
  }
});
