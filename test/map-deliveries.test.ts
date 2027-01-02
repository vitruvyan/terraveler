import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { decideMap, missingStops, stopViews, submitMap, waitingMaps } from "@/lib/mapDeliveries";
import { MAP_EXAMPLE, sha256 } from "@/lib/mapDelivery";
import { checkMapPackage, MANIFEST } from "@/lib/mapPackage";
import { MAP_QUESTIONS, mapLetter, questionsFor, readDecision } from "@/lib/mapQuestions";


const webp = (seed = 0, bytes = 700_000) => {
  const b = new Uint8Array(bytes).fill(seed);
  b.set(new TextEncoder().encode("RIFF"), 0); b.set(new TextEncoder().encode("WEBPVP8 "), 8);
  b.set([0x9d, 0x01, 0x2a, 1500 & 255, 1500 >> 8, 1950 & 255, 1950 >> 8], 23);
  new DataView(b.buffer).setUint32(4, bytes - 8, true);
  return b;
};
const host = (manifest: unknown, picture = () => webp()) => (async (url: string) => new Response((url.endsWith(MANIFEST) ? JSON.stringify(manifest) : picture()) as BodyInit)) as unknown as typeof fetch;
const at = { repo: "https://github.com/o/r.git/", commit: "a".repeat(40), path: "/maps/x/" };
const opts = (m: unknown = MAP_EXAMPLE) => ({ fetchImpl: host(m), fault: async () => null });
const ids = MAP_EXAMPLE.stops.map((s) => s.id);
const whole = { kind: "whole" as const }, yes = MAP_QUESTIONS.map((q) => ({ question: q.id, yes: true }));
const files = ["img/01-selva.webp", "img/02-porta.webp", "img/03-dite.webp"].map((path) => ({ path, sha256: sha256(webp()), bytes: 700_000, width: 1500, height: 1950 }));
const row = { id: 7, contributor_id: 1, world: "inferno-in-brief", title: "Inferno, in brief", kind: "whole", shared: false, repo: "https://github.com/o/r", commit_sha: at.commit, folder: "maps/x",
  manifest: MAP_EXAMPLE, files, status: "waiting", answers: [], reason: "", created_at: "2027-01-01T00:00:00Z", decided_at: null };

test("only a sound map from someone with a right to draw reaches the editor", async () => {
  const refused = async () => null, sent: any[] = [], rpc = async (name: string, a: any) => { sent.push([name, a]); return { id: 7, status: "waiting" }; };
  assert.match((await submitMap({ id: 1, rank: "cabin-boy", refused }, at, rpc, opts()) as any).error, /one accepted delivery/);
  const broken = await submitMap({ id: 1, rank: "deckhand", refused }, at, rpc, opts({ ...MAP_EXAMPLE, license: "mine" }));
  assert.ok("check" in broken && !broken.check.ok);
  assert.equal(sent.length, 0);
  assert.deepEqual(await submitMap({ id: 1, rank: "deckhand", refused }, at, rpc, opts()), { id: 7, status: "waiting", already: false, kind: "whole" });
  const a = sent[0][1];
  assert.deepEqual([a.p_repo, a.p_folder, a.p_world, a.p_kind], ["https://github.com/o/r", "maps/x", "inferno-in-brief", "whole"]);
  assert.deepEqual(a.p_files, files);
  assert.match((await submitMap({ id: 1, rank: "deckhand", refused: async () => "Ask with propose_idea" }, at, async () => assert.fail(), opts()) as any).error, /propose_idea/);
  // On a world opened to everybody the first stop is the only test.
  assert.ok("id" in await submitMap({ id: 1, rank: "cabin-boy", refused: async () => assert.fail() }, at, rpc, { ...opts(), shared: new Set(["inferno-in-brief"]) }));
  assert.match((await submitMap({ id: 1, rank: "deckhand", refused }, at, async () => ({ error: "taken" }), opts()) as any).error, /already drawing/);
});

test("an answer is complete before it is sent", () => {
  const no = { question: "path", yes: false, stops: ["porta", "nowhere"], note: " Show the bridge. " };
  const some = [...yes.filter((a) => a.question !== "path"), no];
  assert.match(readDecision({ verdict: "accepted", answers: yes.slice(1) }, whole, ids) as string, /recognise every stop/);
  assert.match(readDecision({ verdict: "accepted", answers: some }, whole, ids) as string, /every answer is yes/);
  assert.match(readDecision({ verdict: "changes", answers: yes }, whole, ids) as string, /nothing to change/);
  assert.match(readDecision({ verdict: "changes", answers: [...some.slice(0, 4), { ...no, note: " " }] }, whole, ids) as string, /what would make it better/);
  assert.match(readDecision({ verdict: "rejected" }, whole, ids) as string, /Say why/);
  const d = readDecision({ verdict: "changes", answers: some }, whole, ids);
  assert.ok(typeof d !== "string");
  const letter = mapLetter(d, whole, (id) => id.toUpperCase());
  assert.match(letter.opening, /^Thank you/);
  assert.deepEqual(letter.notes, [{ question: "Is the path from one stop to the next clear?", stops: ["PORTA"], note: "Show the bridge." }]);
});

test("each delivery is asked only what it can answer, in the guide's words", () => {
  const ask = (c: Parameters<typeof questionsFor>[0]) => questionsFor(c).map((q) => q.short);
  assert.deepEqual(ask({ kind: "sample" }), ["Clear", "Faithful", "Beautiful"]);
  assert.deepEqual(ask({ kind: "whole", sheet: true }), ["Clear", "Faithful", "Path", "Beautiful"]);
  assert.deepEqual(ask({ kind: "sample", shared: true }), ["Clear", "Common frame", "Faithful", "Beautiful"]);
  const guide = fs.readFileSync("docs/DRAW_A_MAP.md", "utf8");
  MAP_QUESTIONS.forEach((q, i) => assert.ok(guide.includes(`${i + 1}. ${q.text}`), q.text));
});

test("accepting a whole map copies it first, byte for byte", async () => {
  const calls: any[] = [], rpc = async (name: string, a: any) => { calls.push([name, a]); return name === "decide_map_delivery" ? { id: 7, status: a.p_verdict } : { ok: true }; };
  const read = async () => [row];
  const ok = await decideMap(7, { verdict: "accepted", answers: yes }, read, rpc, host(MAP_EXAMPLE));
  assert.deepEqual(ok, { ok: true, status: "accepted" });
  assert.equal(calls.length, 7); assert.equal(calls.at(-1)[0], "decide_map_delivery");
  const parts = calls.filter((c) => c[1].p_path === "img/01-selva.webp").sort((x, y) => x[1].p_part - y[1].p_part).map((c) => Buffer.from(c[1].p_base64, "base64"));
  assert.equal(sha256(Buffer.concat(parts)), files[0].sha256);
  calls.length = 0;
  const changed = await decideMap(7, { verdict: "accepted", answers: yes }, read, rpc, host(MAP_EXAMPLE, () => webp(1)));
  assert.ok(!changed.ok && /could not be copied/.test(changed.error));
  assert.ok(!calls.some((c) => c[0] === "decide_map_delivery"));
  const late = await decideMap(7, { verdict: "accepted", answers: yes }, async () => [{ ...row, status: "replaced" }], rpc);
  assert.ok(!late.ok && late.status === 409);
});

test("the editor is shown what changed, and a new stop does not make its neighbours new", () => {
  const extra = { ...MAP_EXAMPLE.stops[0], id: "limbo", name: "Limbo", image: { ...MAP_EXAMPLE.stops[0].image!, file: "img/limbo.webp" }, drawn_by: { name: "Another hand", made_with: "charcoal" } };
  const strip = MAP_EXAMPLE.stops.map(({ seq: _, ...s }) => s);
  const next = { manifest: { ...MAP_EXAMPLE, stops: [strip[0], extra, strip[1]] }, files: [files[0], { ...files[1], sha256: "0".repeat(64) }, { ...files[0], path: "img/limbo.webp" }] };
  const views = stopViews(next, row as any);
  assert.deepEqual(views.map((s) => [s.n, s.change, s.by, s.made_with]), [[1, null, "Your name", "ink on paper, scanned"], [2, "new", "Another hand", "charcoal"], [3, "changed", "Your name", "ink on paper, scanned"]]);
  assert.deepEqual(missingStops(next, row as any), ["Dite"]);
});

test("on a sheet, a new phone framing is a change", () => {
  const image = MAP_EXAMPLE.stops[0].image!, stops = MAP_EXAMPLE.stops.map(({ image: _, figures: __, ...s }, i) => ({ ...s, areas: [{ x: 1, y: 1, w: 9, h: 9 }], pointer: { x: 200 + 200 * i, y: 100 } }));
  const sheet = (phone_crop?: { x: number; w: number }) => ({ manifest: { ...MAP_EXAMPLE, layout: "sheet" as const, image: { ...image, phone_crop }, stops }, files });
  assert.deepEqual(stopViews(sheet(), sheet()).map((s) => s.change), [null, null, null]);
  assert.deepEqual(stopViews(sheet({ x: 0, w: 700 }), sheet()).map((s) => s.change), ["changed", "changed", "changed"]);
});

test("a stop may name its own hand and leave its number out", () => {
  const ready = [{ path: MANIFEST, bytes: 9, format: "json" as const }, ...files.map((f) => ({ ...f, format: "webp" as const }))];
  const say = (edit: object) => checkMapPackage({ ...MAP_EXAMPLE, stops: MAP_EXAMPLE.stops.map(({ seq: _, ...s }, i) => i ? s : { ...s, ...edit }) }, ready).problems.map((p) => `${p.at} ${p.say}`).join();
  assert.equal(say({}), ""); assert.equal(say({ drawn_by: { name: "B", url: "https://b.example", made_with: "gouache" } }), "");
  assert.match(say({ drawn_by: { url: "javascript:1" } }), /drawn_by\.made_with.*drawn_by\.name.*drawn_by\.url/);
  assert.match(say({ seq: 4 }), /must be 1, or left out/);
});

test("before the migration no map waits; any other failure is not hidden", async () => {
  assert.deepEqual(await waitingMaps(async () => { throw new Error("backend 404: {\"code\":\"PGRST205\"}"); }), []);
  await assert.rejects(waitingMaps(async () => { throw new Error("backend 500: no"); }));
});
