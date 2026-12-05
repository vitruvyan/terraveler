import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import "./fixtures/backend-env";
import {
  CHUNK_CHARS, MAX_WINDOWS, MAX_WINDOW_CHARS, WINDOW_GAP_MARKER, WINDOW_SEPARATOR,
  findWindows, joinWindows, pageChunk, parseWindows,
} from "../lib/sourceTextWindows";
import { parseReadMode, readSourceText } from "../lib/sourceTextRead";
import { receiptFromRow } from "../lib/taskDeliveryTool";
import { checkDelivery } from "../lib/taskDelivery";
import { acceptedPlaceWords, findSourceGuidance, publicContract, shortPlaceName } from "../lib/taskQueue";
import { chooseExcerpt, placeTokens } from "../lib/dossierCompiler";
import { MAX_FETCHED_TEXT_CHARS } from "../lib/sourceSearch";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const URL_OK = "https://archive.org/download/voyageroundworld31lapr/voyageroundworld31lapr_djvu.txt";
const filler = (n: number, seed = "the ship lay at anchor and the crew rested. ") => seed.repeat(Math.ceil(n / seed.length)).slice(0, n);

/** A long book: narrative far past 60,000 characters, the place printed with long s. */
const HIT_A = "We anchored at last in the Baie de Caftries, a fine harbour on the coast.";
const HIT_B = "Of the Baie de Castries we have said enough elsewhere in this journal.";
const BOOK = filler(70_000) + HIT_A + filler(30_000, "weather fair, wind westerly. ") + HIT_B + filler(5_000);
const AT_A = BOOK.indexOf(HIT_A), AT_B = BOOK.indexOf(HIT_B);

// ------------------------------------------------------------------------------------------ find: matching
test("find: each s also matches f and the long s, case-insensitively, and the matched form is reported", () => {
  const r = findWindows(BOOK, "castries");
  assert.equal(r.total_matches, 2);
  assert.deepEqual(r.matched_forms.map((f) => f.form).sort(), ["Caftries", "Castries"]);
  assert.equal(findWindows("the Caſtries road", "Castries").total_matches, 1);
  assert.equal(findWindows("the CASTRIES road", "castries").total_matches, 1);
  assert.equal(findWindows("Ifland of Wight", "island").total_matches, 1);
  assert.equal(findWindows("a fine harbour", "Castries").total_matches, 0);
  // Only s is folded: a query with f does not match s.
  assert.equal(findWindows("Castries", "Caftries").total_matches, 0);
});

test("find: whitespace in the query matches a line break in the text, and regex characters are literal", () => {
  assert.equal(findWindows("the Baie de\n  Castries road", "Baie de Castries").total_matches, 1);
  assert.equal(findWindows("price (a+b) here and axb", "(a+b)").total_matches, 1);
  assert.equal(findWindows("an end. and endx", "end.").total_matches, 1);
});

test("find: offsets are correct against the full text", () => {
  const r = findWindows(BOOK, "Castries");
  assert.equal(r.windows.length, 2);
  for (const w of r.windows) {
    assert.equal(BOOK.slice(w.source_offset, w.source_offset + w.length), w.text);
    assert.ok(w.length >= 500 && w.length <= 700, String(w.length));
  }
  assert.ok(r.windows[0].source_offset <= AT_A && AT_A < r.windows[0].source_offset + r.windows[0].length);
  assert.ok(r.windows[0].text.includes("Baie de Caftries"));
  assert.ok(r.windows[1].source_offset <= AT_B && r.windows[1].text.includes("Baie de Castries"));
});

test("find: overlapping windows merge, distant ones do not", () => {
  const near = "x".repeat(2000) + "Castries and, a little further, Castries again" + "y".repeat(2000);
  const r = findWindows(near, "Castries");
  assert.equal(r.total_matches, 2); assert.equal(r.windows.length, 1);
  assert.ok(r.windows[0].text.includes("Castries and, a little further, Castries again"));
  const far = "x".repeat(2000) + "Castries" + "y".repeat(5000) + "Castries" + "z".repeat(2000);
  assert.equal(findWindows(far, "Castries").windows.length, 2);
});

test("find: at most 8 windows, the rest counted and reported as omitted; a dense cluster cannot grow a window without bound", () => {
  const many = Array.from({ length: 20 }, () => "Castries " + filler(2000)).join("");
  const r = findWindows(many, "Castries");
  assert.equal(r.windows.length, MAX_WINDOWS); assert.equal(r.total_matches, 20); assert.equal(r.windows_omitted, true);
  const dense = ("Castries " + "x".repeat(40) + " ").repeat(300);
  const d = findWindows(dense, "Castries");
  assert.ok(d.windows.length <= MAX_WINDOWS);
  for (const w of d.windows) assert.ok(w.length <= MAX_WINDOW_CHARS + 2, String(w.length));
  for (let i = 1; i < d.windows.length; i++) assert.ok(d.windows[i].source_offset >= d.windows[i - 1].source_offset + d.windows[i - 1].length, "windows never overlap");
  assert.equal(findWindows(many.slice(0, 5000), "Castries").windows_omitted, false);
});

test("find: a window never cuts a surrogate pair", () => {
  const t = "😀".repeat(400) + "Castries" + "😀".repeat(400);
  const r = findWindows(t, "Castries");
  const w = r.windows[0];
  assert.equal(w.text, w.text.toWellFormed?.() ?? w.text);
  assert.ok(!/^[\udc00-\udfff]/.test(w.text) && !/[\ud800-\udbff]$/.test(w.text));
  assert.equal(JSON.parse(JSON.stringify({ t: w.text })).t, w.text);
});

test("find: windows keep the documented cap, never overlap and never split a pair or a mark (fuzz, astral and combining characters)", () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const alphabet = ["😀", "𝒳", "e\u0301", "a", "b", " ", "Castries", "Caftries", "\u0301"];
  for (let round = 0; round < 60; round++) {
    let t = "";
    const n = 200 + Math.floor(rnd() * 3000);
    for (let i = 0; i < n; i++) t += alphabet[Math.floor(rnd() * alphabet.length)];
    const r = findWindows(t, "Castries");
    assert.ok(r.windows.length <= MAX_WINDOWS);
    let prevEnd = 0;
    for (const w of r.windows) {
      assert.ok(w.length <= MAX_WINDOW_CHARS, `window of ${w.length}`);
      assert.ok(w.source_offset >= prevEnd, "disjoint, in order"); prevEnd = w.source_offset + w.length;
      assert.equal(t.slice(w.source_offset, prevEnd), w.text);
      assert.ok(!/^[\udc00-\udfff]/.test(w.text) && !/[\ud800-\udbff]$/.test(w.text), "no split pair");
      assert.ok(w.source_offset === 0 || !/^\p{M}/u.test(w.text), "no leading mark cut from its base");
      const next = t[prevEnd];
      assert.ok(next === undefined || !/^\p{M}/u.test(next), "no mark left behind");
      assert.equal(JSON.parse(JSON.stringify(w.text)), w.text);
    }
  }
  const t = "e\u0301".repeat(400) + "Castries" + "e\u0301".repeat(400);
  const w = findWindows(t, "Castries").windows[0];
  assert.ok(!/^\p{M}/u.test(w.text) && !/^\p{M}/u.test(t[w.source_offset + w.length] ?? ""));
});

test("find length is counted in code points", () => {
  assert.ok(!("error" in (parseReadMode({ find: "😀".repeat(80) }) as any)));
  assert.ok("error" in (parseReadMode({ find: "😀".repeat(81) }) as any));
  assert.ok(!("error" in (parseReadMode({ find: "😀" + "😀" }) as any)));
  assert.ok("error" in (parseReadMode({ find: "😀" }) as any));
});

test("find: the windows join with a separator that is not whitespace, and the layout parses back", () => {
  const r = findWindows(BOOK, "Castries"), j = joinWindows(r.windows);
  assert.ok(j.text.includes(WINDOW_SEPARATOR)); assert.ok(!/^\s*$/.test(WINDOW_GAP_MARKER));
  assert.equal(j.windows[0].text_start, 0);
  assert.equal(j.windows[1].text_start, j.windows[0].length + WINDOW_SEPARATOR.length);
  assert.deepEqual(parseWindows(j.windows, j.text), j.windows);
  // A layout that does not match the stored text is not trusted.
  assert.equal(parseWindows(j.windows, j.text + "x"), null);
  assert.equal(parseWindows([{ ...j.windows[0], length: j.windows[0].length - 1 }, j.windows[1]], j.text), null);
  assert.equal(parseWindows([], j.text), null); assert.equal(parseWindows("nope", j.text), null);
  assert.equal(parseWindows([{ source_offset: -1, text_start: 0, length: 3 }], "abc"), null);
});

// ------------------------------------------------------------------------------------------ offset paging
test("offset: chunks tile the text exactly, next_offset walks them, null at the end", () => {
  let at = 0, rebuilt = "", n = 0;
  for (;;) {
    const c = pageChunk(BOOK, at)!;
    assert.equal(c.source_offset, at); assert.ok(c.text.length <= CHUNK_CHARS + 1);
    rebuilt += c.text; n++;
    if (c.next_offset === null) break;
    at = c.next_offset;
  }
  assert.equal(rebuilt, BOOK); assert.equal(n, Math.ceil(BOOK.length / CHUNK_CHARS));
  assert.equal(pageChunk(BOOK, BOOK.length), null); assert.equal(pageChunk(BOOK, BOOK.length + 5), null);
  assert.equal(pageChunk("abc", 1)!.text, "bc"); assert.equal(pageChunk("abc", 1)!.next_offset, null);
});

test("offset: a position inside a surrogate pair starts at the pair", () => {
  const t = "ab😀cd";
  const c = pageChunk(t, 3)!;   // index 3 is the low surrogate of the emoji
  assert.equal(c.source_offset, 2); assert.equal(c.text, "😀cd");
});

// ------------------------------------------------------------------------------------------ the read
test("arguments: mutually exclusive and validated", () => {
  assert.deepEqual(parseReadMode({}), {}); assert.deepEqual(parseReadMode({ find: null, offset: null }), {});
  assert.deepEqual(parseReadMode({ find: "  Castries " }), { find: "Castries" });
  assert.deepEqual(parseReadMode({ offset: 0 }), { offset: 0 }); assert.deepEqual(parseReadMode({ offset: 123456 }), { offset: 123456 });
  assert.match((parseReadMode({ find: "Castries", offset: 5 }) as any).error, /mutually exclusive/);
  assert.match((parseReadMode({ find: "Castries", offset: 0 }) as any).error, /mutually exclusive/);
  for (const bad of ["", "a", " a ", "x".repeat(81), 5, {}, ["Castries"]]) assert.ok("error" in (parseReadMode({ find: bad }) as any), JSON.stringify(bad));
  assert.equal("error" in (parseReadMode({ find: "ab" }) as any), false); assert.equal("error" in (parseReadMode({ find: "x".repeat(80) }) as any), false);
  for (const bad of [-1, 1.5, "10", NaN, Infinity, 2 ** 60, {}]) assert.ok("error" in (parseReadMode({ offset: bad }) as any), String(bad));
});

type Recorded = { tool: string; args: any; response: any };
async function read(args: any, text = BOOK) {
  const recorded: Recorded[] = [], fetchedWith: any[] = [];
  const result = await readSourceText({ url: URL_OK, kind: "archive", ...args }, {
    fetchText: async (...a: any[]) => {
      fetchedWith.push(a[6]);
      const full = a[6]?.full;
      return full || text.length <= MAX_FETCHED_TEXT_CHARS
        ? { text, truncated: false, total_length: text.length }
        : { text: text.slice(0, MAX_FETCHED_TEXT_CHARS), truncated: true, total_length: text.length };
    },
    recordConsultation: async (tool: any, a: any, response: any) => {
      recorded.push({ tool, args: a, response });
      return { id: "11111111-1111-4111-8111-111111111111", response_sha256: sha(JSON.stringify(response)), arguments_sha256: "0".repeat(64), created_at: "2026-11-30T00:00:00Z" };
    },
  } as any);
  return { result, recorded, fetchedWith };
}

test("read: a bad mode is refused before anything is fetched or recorded", async () => {
  const both = await read({ find: "Castries", offset: 3 });
  assert.deepEqual(both.result, { ok: false, error: "find and offset are mutually exclusive: use find to locate a place, then offset to read around it." });
  assert.equal(both.recorded.length, 0);
  assert.equal((await read({ find: "x" })).recorded.length, 0);
});

test("read find: the receipt is exactly what was returned, with the find argument, windows, totals and the full-text hash", async () => {
  const { result, recorded, fetchedWith } = await read({ find: "Castries", lang: "en" });
  assert.ok(result.ok); if (!result.ok) return;
  assert.deepEqual(fetchedWith, [{ full: true }]);
  const s = result.snapshot;
  assert.equal(s.mode, "find"); assert.equal(s.find, "Castries"); assert.equal(s.total_matches, 2);
  assert.equal(s.total_length, BOOK.length); assert.equal(s.full_text_sha256, sha(BOOK)); assert.equal(s.truncated, true);
  assert.ok(s.text.length < 2000, "only the windows, not the book");
  assert.ok(s.text.includes("Baie de Caftries") && s.text.includes(WINDOW_SEPARATOR));
  assert.deepEqual(s.matched_forms!.map((f) => f.form).sort(), ["Caftries", "Castries"]);
  // The recorded snapshot IS the returned snapshot; the arguments carry find; url matches (the receipt RPC requires it).
  assert.equal(recorded.length, 1); assert.equal(recorded[0].tool, "fetch_source_text");
  assert.deepEqual(recorded[0].args, { url: URL_OK, kind: "archive", lang: "en", find: "Castries" });
  assert.equal(recorded[0].response, s); assert.equal(recorded[0].response.url, recorded[0].args.url);
  assert.deepEqual(result.body, { ...s, consultation: result.consultation, consultation_status: "recorded" });
  // The text carries nothing beyond the windows: every character is in a window or is the separator.
  const parsed = parseWindows(s.windows, s.text)!;
  assert.equal(parsed.reduce((n, w) => n + w.length, 0) + WINDOW_SEPARATOR.length * (parsed.length - 1), s.text.length);
  for (const w of parsed) assert.equal(s.text.slice(w.text_start, w.text_start + w.length), BOOK.slice(w.source_offset, w.source_offset + w.length));
  assert.ok(Buffer.byteLength(JSON.stringify(s), "utf8") < 1048576);
});

test("read find: no match is not_found-like, never recorded", async () => {
  const { result, recorded } = await read({ find: "Zanzibar" });
  assert.equal(result.ok, false); assert.ok("missing" in result);
  assert.equal((result as any).body.error, "no_match"); assert.equal((result as any).body.consultation_status, "not_recorded");
  assert.equal(recorded.length, 0);
});

test("read offset: one chunk with source_offset, next_offset and the hash; the receipt is that chunk only", async () => {
  const { result, recorded } = await read({ offset: AT_A - 100 });
  assert.ok(result.ok); if (!result.ok) return;
  const s = result.snapshot;
  assert.equal(s.mode, "offset"); assert.equal(s.offset, AT_A - 100); assert.equal(s.source_offset, AT_A - 100);
  assert.equal(s.text, BOOK.slice(AT_A - 100, AT_A - 100 + CHUNK_CHARS)); assert.equal(s.next_offset, AT_A - 100 + CHUNK_CHARS);
  assert.equal(s.total_length, BOOK.length); assert.equal(s.full_text_sha256, sha(BOOK));
  assert.deepEqual(recorded[0].args, { url: URL_OK, kind: "archive", lang: null, offset: AT_A - 100 });
  assert.equal(recorded[0].response, s);
  // The end of the text.
  const last = await read({ offset: BOOK.length - 50 });
  assert.ok(last.result.ok && last.result.snapshot.next_offset === null && last.result.snapshot.text === BOOK.slice(-50));
  assert.match((await read({ offset: BOOK.length })).result.ok ? "" : ((await read({ offset: BOOK.length })).result as any).error, /past the end/);
});

test("read default: unchanged byte for byte (arguments, snapshot keys, 60k cut)", async () => {
  const { result, recorded, fetchedWith } = await read({});
  assert.ok(result.ok); if (!result.ok) return;
  assert.deepEqual(fetchedWith, [{ full: false }]);
  assert.deepEqual(recorded[0].args, { url: URL_OK, kind: "archive", lang: null });
  assert.deepEqual(Object.keys(result.snapshot), ["url", "kind", "lang", "text", "truncated", "total_length", "note"]);
  assert.equal(result.snapshot.text.length, MAX_FETCHED_TEXT_CHARS); assert.equal(result.snapshot.truncated, true);
  assert.equal(result.snapshot.total_length, BOOK.length);
  assert.ok(!result.snapshot.text.includes("Caftries"), "the narrative is past 60,000 characters: unreachable without find/offset");
});

// ------------------------------------------------------------------------------------------ delivery
const row = (snapshot: object, args: object = { url: URL_OK, kind: "archive" }) => {
  const response_text = JSON.stringify(snapshot);
  return { id: "11111111-1111-4111-8111-111111111111", tool: "fetch_source_text", arguments: args, response_text, response_sha256: sha(response_text) };
};
const registry = () => ({ whitelisted: true, retained: true, rights_class: "public_domain", decision_id: 5, title: "Voyage round the world" });
const task = { type: "find_source", contract: { place_historical: "Baie de Castries", place_modern: "De-Kastri", arrival_date: "1787-07-12" } } as any;
const deliver = (r: any, span: string) => checkDelivery(task, { consultation_id: r.consultation_id, span }, { receipts: [r], registry });

test("find receipt: a span inside one window passes, with a receipt-relative start_offset and the absolute source_offset", async () => {
  const { result } = await read({ find: "Castries" });
  if (!result.ok) throw new Error("read failed");
  const r = receiptFromRow(row(result.snapshot, { url: URL_OK, kind: "archive", lang: null, find: "Castries" }))!;
  assert.ok(r && r.mode === "find" && r.windows!.length === 2);
  const span = "We anchored at last in the Baie de Caftries, a fine harbour";
  const ok = deliver(r, span);
  assert.equal(ok.ok, true, JSON.stringify(ok.findings));
  const ev: any = ok.evidence[0];
  assert.equal(ev.text, span);
  assert.equal(ev.start_offset, r.response_text.indexOf(span), "start_offset keeps its meaning: an index into the stored text");
  assert.equal(ev.source_offset, AT_A, "source_offset is the position in the full text");
  assert.equal(BOOK.slice(ev.source_offset, ev.source_offset + ev.length), ev.text);
  assert.equal(ev.receipt_mode, "find"); assert.equal(ev.source_total_length, BOOK.length); assert.equal(ev.full_text_sha256, sha(BOOK));
  // A span in the second window is placed by ITS window.
  const b = deliver(r, "Of the Baie de Castries we have said enough");
  assert.equal(b.ok, true, JSON.stringify(b.findings));
  assert.equal((b.evidence[0] as any).source_offset, AT_B);
});

test("find receipt: a span that straddles two windows fails, whether or not it names the gap marker", async () => {
  const { result } = await read({ find: "Castries" });
  if (!result.ok) throw new Error("read failed");
  const r = receiptFromRow(row(result.snapshot))!;
  const [w0, w1] = r.windows!;
  const tail = r.response_text.slice(w0.text_start + w0.length - 120, w0.text_start + w0.length);
  const head = r.response_text.slice(w1.text_start, w1.text_start + 80);
  // Typed with the marker, copied verbatim across the separator, or joined by a plain space.
  for (const span of [`${tail}\n\n${WINDOW_GAP_MARKER}\n\n${head}`, r.response_text.slice(w0.text_start + w0.length - 120, w1.text_start + 80), `${tail} ${head}`, `${tail}${WINDOW_GAP_MARKER}${head}`]) {
    const res = deliver(r, span);
    assert.equal(res.ok, false, span.slice(0, 40));
    assert.ok(["span_crosses_windows", "span_not_in_receipt", "span_length"].includes(res.findings[0].code), res.findings[0].code);
  }
  assert.equal(deliver(r, `${tail} ${WINDOW_GAP_MARKER} ${head}`).findings[0].code, "span_crosses_windows");
  // Even a receipt the server stored without a usable layout cannot place a span across the gap: the marker is not whitespace.
  const bare = { ...r, windows: undefined, mode: undefined };
  assert.equal(deliver(bare, `${tail}\n\n${WINDOW_GAP_MARKER}\n\n${head}`).ok, false);
  assert.equal(deliver(bare, `${tail} ${head}`).ok, false);
});

test("find receipt: a layout that does not hold together is not loaded", async () => {
  const { result } = await read({ find: "Castries" });
  if (!result.ok) throw new Error("read failed");
  assert.equal(receiptFromRow(row({ ...result.snapshot, windows: [{ source_offset: 0, text_start: 0, length: 5 }] })), null);
  assert.equal(receiptFromRow(row({ ...result.snapshot, windows: undefined })), null);
});

test("offset receipt: source_offset is the chunk's position plus the span's index in it", async () => {
  const { result } = await read({ offset: AT_A - 1000 });
  if (!result.ok) throw new Error("read failed");
  const r = receiptFromRow(row(result.snapshot, { url: URL_OK, kind: "archive", lang: null, offset: AT_A - 1000 }))!;
  assert.equal(r.mode, "offset");
  const ok = deliver(r, "We anchored at last in the Baie de Caftries, a fine harbour");
  assert.equal(ok.ok, true, JSON.stringify(ok.findings));
  const ev: any = ok.evidence[0];
  assert.equal(ev.start_offset, 1000); assert.equal(ev.source_offset, AT_A); assert.equal(ev.receipt_mode, "offset");
});

test("default receipt: source_offset equals start_offset (the text is the head of the source)", () => {
  const text = "Preface.\n\nOn the 26th of January we anchored in the Baie de Castries, on the coast of Tartary.";
  const r = receiptFromRow(row({ url: URL_OK, kind: "archive", lang: null, text, truncated: false, total_length: text.length }))!;
  const ok = deliver(r, "we anchored in the Baie de Castries");
  assert.equal(ok.ok, true);
  const ev: any = ok.evidence[0];
  assert.equal(ev.source_offset, ev.start_offset); assert.equal(ev.receipt_mode, "default"); assert.equal(ev.full_text_sha256, null);
});

// ------------------------------------------------------------------------------------------ guidance
test("search_guidance is generated from the task's own place, never one fixed example", () => {
  const g = findSourceGuidance("Baie de Castries");
  assert.match(g, /find="Baie de Castries"/); assert.match(g, /"castries" as "caftries"/); assert.match(g, /offset=/); assert.match(g, /long-s/);
  const other = findSourceGuidance("Port Jackson");
  assert.ok(!other.includes("Caftries")); assert.match(other, /find="Port Jackson"/);
  assert.ok(!findSourceGuidance("Lima").includes("as \""), "no invented OCR spelling when the name has no inner s");
  assert.match(findSourceGuidance(null), /find=<the place name as the book prints it>/);
  assert.ok(findSourceGuidance("x".repeat(500)).length <= 900);
});
test("search_guidance names the SHORT place, the way a book prints it, and the words the span check accepts", () => {
  // The whole place_historical string never occurs in a book.
  const long = "Baie de Langle, Tchoka (Ségalien) Island";
  assert.equal(shortPlaceName(long), "Baie de Langle");
  const g = findSourceGuidance(long, "Chekhov, Sakhalin, Russia");
  assert.match(g, /find="Baie de Langle"/);
  assert.ok(!g.includes("Tchoka"), "nothing after the first comma or parenthesis reaches find=");
  assert.match(g, /find="langle"/, "a single word to fall back on");
  assert.equal(shortPlaceName("Maouna (Opoun) Island"), "Maouna");
  assert.match(findSourceGuidance("Maouna (Opoun) Island"), /find="Maouna"/);
  // Agreement with the span check: every word offered is a placeTokens() token, and nothing generic is.
  for (const place of [long, "Maouna (Opoun) Island", "Baie de Castries", "Port Jackson", "Low's Harbour"]) {
    const words = acceptedPlaceWords(place);
    assert.deepEqual(words, placeTokens(place));
    for (const w of words) assert.match(findSourceGuidance(place), new RegExp(`\\b${w}\\b`));
  }
  assert.ok(!acceptedPlaceWords(long).includes("baie") && !acceptedPlaceWords(long).includes("island"));
  // A passage the guidance sends an agent to is one chooseExcerpt accepts.
  assert.ok(chooseExcerpt("We anchored in the bay of Langle on the 12th.", { place_historical: long, place_modern: null, arrival_date: null }));
});
test("a stored search_guidance is regenerated at read time for find_source and extract_passage", () => {
  const stored = { place_historical: "Baie de Langle, Tchoka (Ségalien) Island",
    search_guidance: 'Search in the voyage\'s original language first. On a long source, call fetch_source_text with find="Baie de Langle, Tchoka (Ségalien) Island" ...' };
  for (const type of ["find_source", "extract_passage"]) {
    const out = String(publicContract(stored, type).search_guidance);
    assert.match(out, /find="Baie de Langle"/); assert.ok(!out.includes("Tchoka"));
  }
  assert.equal(publicContract(stored, "find_image").search_guidance, stored.search_guidance, "other types keep what they stored");
  const legacy = publicContract({ place_historical: "Port Jackson", search_guidance: "Search ... ('Caftries') are expected" }, "find_source");
  assert.match(String(legacy.search_guidance), /find="Port Jackson"/); assert.ok(!String(legacy.search_guidance).includes("Caftries"));
});
