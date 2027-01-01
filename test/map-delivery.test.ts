import test from "node:test";
import assert from "node:assert/strict";
import { checkMapDelivery as check, MAP_EXAMPLE, pictureFault } from "@/lib/mapDelivery";
import { MANIFEST } from "@/lib/mapPackage";

process.env.POSTGREST_URL = "https://data.invalid";
process.env.POSTGREST_SERVICE_KEY = "fixture";
process.env.MAP_DRAWING_ENABLED = "1";
/** These pictures are headers with padding: what opens a real one is tested at the end. */
const checkMapDelivery = (d: Parameters<typeof check>[0], f: typeof fetch) => check(d, f, { fault: async () => null });
const at = { repo: "https://github.com/o/r", commit: "a".repeat(40), path: "maps/x" };

/** 1500 by 1950 pixels, the example's proportions, then padding. */
const webp = (bytes = 1000) => {
  const b = new Uint8Array(bytes);
  [..."RIFF"].forEach((c, i) => { b[i] = c.charCodeAt(0); }); [..."WEBPVP8 "].forEach((c, i) => { b[8 + i] = c.charCodeAt(0); });
  b.set([0x9d, 0x01, 0x2a, 1500 & 255, 1500 >> 8, 1950 & 255, 1950 >> 8], 23);
  new DataView(b.buffer).setUint32(4, bytes - 8, true);
  return b;
};
const asked: string[] = [];
const host = (manifest: unknown, picture: (file: string) => Response = () => new Response(webp())) => (async (url: string, init: RequestInit) => {
  asked.push(url); assert.equal(init.redirect, "manual");
  return url.endsWith(MANIFEST) ? new Response(typeof manifest === "string" ? manifest : JSON.stringify(manifest)) : picture(url.split("/").pop()!);
}) as unknown as typeof fetch;

test("the example an agent copies passes the check it will meet", async () => {
  asked.length = 0;
  const r = await checkMapDelivery(at, host(MAP_EXAMPLE));
  assert.ok("ok" in r); assert.deepEqual(r.problems, []); assert.equal(r.counts.pictures, 3);
  assert.ok(asked.every((u) => u.startsWith(`https://raw.githubusercontent.com/o/r/${at.commit}/maps/x/`)));
});

test("nothing is fetched outside the three hosts, or from a branch", async () => {
  const never = (async () => { throw new Error("fetched"); }) as unknown as typeof fetch;
  for (const d of [{ ...at, repo: "https://169.254.169.254/a/b" }, { ...at, commit: "main" }, { ...at, path: "../.." }]) assert.match((await checkMapDelivery(d, never) as any).error, /public repository/);
});

test("a missing or heavy picture is the author's to fix; a silent host is not", async () => {
  const say = async (p: (f: string) => Response) => { const r = await checkMapDelivery(at, host(MAP_EXAMPLE, p)); return "error" in r ? r.error : r.problems.map((x) => `${x.at} ${x.say}`).join("\n"); };
  assert.match(await say((f) => f === "02-porta.webp" ? new Response("", { status: 404 }) : new Response(webp())), /02-porta\.webp is not in the delivery/);
  assert.match(await say((f) => f === "02-porta.webp" ? new Response(null, { status: 302, headers: { location: "https://evil.example" } }) : new Response(webp())), /02-porta\.webp is not in the delivery/);
  assert.match(await say((f) => new Response(webp(f === "02-porta.webp" ? 5e6 : 1000))), /02-porta\.webp weighs/);
  assert.match(await say(() => new Response("", { status: 503 })), /did not answer in time/);
});

test("a broken manifest is said plainly", async () => {
  assert.match((await checkMapDelivery(at, host("{ nope")) as any).error, /not valid JSON/);
  assert.match((await checkMapDelivery(at, host("x".repeat(300_000))) as any).error, /larger than 200 KB/);
  for (const m of [null, [], { stops: [null, 3, { image: 4 }] }]) assert.equal((await checkMapDelivery(at, host(m)) as any).ok, false);
});

test("the tools exist only when the operator turns them on", async () => {
  const { TOOL_NAMES } = await import("../lib/mcp/catalogue");
  const { MUTATING_TOOLS } = await import("../lib/mcp/server");
  assert.ok(TOOL_NAMES.has("get_map_guide") && TOOL_NAMES.has("check_map"));
  assert.ok(MUTATING_TOOLS.has("check_map"), "one call moves megabytes: it rides the limits");
  const { callTool } = await import("./helpers/mcp");
  const guide = JSON.stringify(await (await callTool("get_map_guide")).json());
  assert.match(guide, /Before you paint/); assert.match(guide, /farinata/);
  // Off is the default, and test/mcp-server.test.ts pins the catalogue without them.
  const { mapDrawingEnabled } = await import("../lib/agentCapabilities");
  assert.equal(mapDrawingEnabled({}), false);
});

test("a hostile manifest gets a short answer", async () => {
  for (const m of [{ ...MAP_EXAMPLE, stops: Array(60_000).fill(0) }, { ...MAP_EXAMPLE, stops: [{ figures: Array(60_000).fill({}) }] }, { ...MAP_EXAMPLE, ["x".repeat(150_000)]: 1 }]) {
    const r = await checkMapDelivery(at, host(m));
    assert.ok(JSON.stringify(r).length < 40_000);
  }
});

test("a first stop is checked as a sample, a damaged picture is named", async () => {
  const one = { ...MAP_EXAMPLE, stops: MAP_EXAMPLE.stops.slice(0, 1) };
  assert.equal((await checkMapDelivery(at, host(one)) as any).ok, false);
  assert.equal((await checkMapDelivery({ ...at, sample: true }, host(one)) as any).ok, true);
  assert.match(JSON.stringify(await checkMapDelivery(at, host(MAP_EXAMPLE, () => new Response(webp().slice(0, 500))))), /ends too early/);
});

test("a picture is opened to the end, not only measured", async () => {
  const sharp = (await import("sharp")).default;
  const real = new Uint8Array(await sharp({ create: { width: 1500, height: 1950, channels: 3, background: "#a33" } }).webp().toBuffer());
  assert.equal(await pictureFault(real), null);
  assert.match((await pictureFault(webp()))!, /cannot be opened/);
  const said = async (b: Uint8Array) => JSON.stringify(await check(at, host(MAP_EXAMPLE, () => new Response(b as BodyInit))));
  assert.match(await said(webp()), /01-selva\.webp.*cannot be opened/);
  assert.match(await said(real), /"ok":true/);
});
