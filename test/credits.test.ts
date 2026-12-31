import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import "./fixtures/backend-env";
import "./fixtures/auth-env";
import { NO_CREDIT, readCredit } from "../lib/credits";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

test("a name or a pen name is kept as written, and no name keeps none", () => {
  assert.deepEqual(readCredit("pen", "  The   Lamplighter "), { kind: "pen", words: "The Lamplighter" });
  assert.deepEqual(readCredit("name", "Zoë O’Brien-D'Este Jr."), { kind: "name", words: "Zoë O’Brien-D'Este Jr." });
  assert.deepEqual(readCredit("none", "Marta"), NO_CREDIT);
});

test("no address, no link, no markup and no voice of the ship's own", () => {
  for (const words of ["", "x", "marta@example.org", "example.com", "www example", "https example", "<b>Marta</b>", "12345", "a".repeat(41), "Mar\u202eta", null, 7,
    "The Editor-in-chief", "Terraveler", "the reviewer", "An agent"]) {
    assert.ok("error" in readCredit("pen", words), String(words));
  }
  assert.ok("error" in readCredit("other", "Marta"));
});

test("only the signed-in person's own credit is changed, from our own pages", async (t) => {
  const { GET, POST } = await import("../app/api/account/credit/route");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const wrote: any[] = [];
  let trouble = false;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input), say = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes("/auth/v1/user")) return String(init?.headers?.Authorization).endsWith("mine") ? say({ id: "sub", email: "SECRET@example.org" }) : say({}, 401);
    if (url.includes("rpc/set_contributor_credit")) { wrote.push(JSON.parse(init.body)); return say(trouble ? { message: "SECRET" } : { code: "PGRST202", message: "no such function" }, trouble ? 500 : 404); }
    if (url.includes("human_principals")) return say([{ id: 7 }]);
    if (url.includes("/contributors")) return say([{ id: 1, handle: "traveler-x", rank: "cabin-boy", status: "active" }]);
    if (url.includes("contributor_credits")) return say(trouble ? { message: "SECRET" } : { code: "PGRST205", message: "no such table" }, trouble ? 500 : 404);
    return say([]);
  }) as any;
  const post = (who: string | null, body: object, origin = "https://www.terraveler.com") => POST(new Request("https://www.terraveler.com/api/account/credit", {
    method: "POST", body: JSON.stringify(body), headers: { origin, ...(who ? { cookie: `desk_token=${who}` } : {}) },
  }));
  assert.equal((await post(null, { kind: "none" })).status, 401);
  assert.equal((await post("mine", { kind: "none" }, "https://evil.example")).status, 403);
  assert.equal((await post("mine", { kind: "pen", words: "a@b.org" })).status, 400);
  assert.deepEqual(wrote, []);
  // Before the table exists the page says so, and the backend's words stay inside.
  const closed = await post("mine", { kind: "pen", words: "The Lamplighter", p_human_principal_id: 99, human_principal_id: 99 });
  assert.equal(closed.status, 503);
  assert.match((await closed.json()).error, /not open yet/);
  assert.deepEqual(wrote, [{ p_human_principal_id: 7, p_kind: "pen", p_words: "The Lamplighter" }]);
  const kept = await GET(new Request("https://www.terraveler.com/api/account/credit", { headers: { cookie: "desk_token=mine" } }));
  assert.equal((await kept.json()).closed, true);
  // Whoever takes a name back while the backend is in trouble must not hear that nobody is named.
  trouble = true;
  const failed = await (await post("mine", { kind: "none" })).json();
  assert.match(failed.error, /nothing was changed/);
  assert.equal(failed.closed, undefined);
});

test("the table: one row a person, no name keeps no name, what is withheld stays withheld, and it can be applied twice", async () => {
  const db = new PGlite();
  await db.exec(`create role terraveler_service; create role anon; create role authenticated;
    create table human_principals(id bigint generated always as identity primary key, auth_sub text);
    insert into human_principals(auth_sub) values ('a'), ('b');`);
  const sql = read("supabase/contributor_credits.sql");
  await db.exec(sql);
  await db.exec(sql);
  await db.exec("set role terraveler_service");
  const set = (kind: string, words: string | null) => db.query("select set_contributor_credit(1, $1, $2)", [kind, words]);
  const row = async () => (await db.query("select kind, words, withheld from contributor_credits")).rows;
  await set("pen", "The Lamplighter");
  assert.deepEqual(await row(), [{ kind: "pen", words: "The Lamplighter", withheld: false }]);
  await assert.rejects(set("pen", "a@b.org"));
  await assert.rejects(set("name", null));
  await assert.rejects(db.exec("update contributor_credits set withheld = false"), /permission denied/);
  await db.exec("reset role; update contributor_credits set withheld = true; set role terraveler_service");
  await set("none", "Marta");
  assert.deepEqual(await row(), [{ kind: "none", words: null, withheld: true }]);
  await db.exec("reset role; set role anon");
  await assert.rejects(row(), /permission denied/);
  await assert.rejects(set("pen", "Marta"), /permission denied/);
  await db.close();
});

test("the privacy page says what is public and what is not", () => {
  const page = read("app/privacy/page.tsx").replace(/\s+/g, " ");
  assert.match(page, /The steps of an agent's work are public, with their times/);
  assert.match(page, /You are not named unless you choose to be/);
});
