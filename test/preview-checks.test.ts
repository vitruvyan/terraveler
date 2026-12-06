import test from "node:test";
import assert from "node:assert/strict";
import { checkPreview, flagged, hasQuotation, issuesNaming, mark, plateFindings } from "../lib/previewChecks";
import { hasQuotation as compilerHasQuotation } from "../lib/dossierCompiler";
import type { EditorialPreview, EditorialPreviewWaypoint } from "../lib/editorialPreview";

const stop = (over: Partial<EditorialPreviewWaypoint>): EditorialPreviewWaypoint => ({
  id: "a", sequence: 1, place_historical: "Malhado", place_modern: "Galveston Island", latitude: 29.3, longitude: -94.8,
  arrival_date: "1528-11-06", departure_date: "1529-04-01", date_note: null, event: "The survivors came ashore.",
  coordinate_note: "Island centroid.", source_ids: ["s1"], confidence: "approximate", uncertainty: null, ...over });
const draft = (over: Partial<EditorialPreview>): EditorialPreview => ({
  topic: { id: 7, title: "T" }, result_id: 41, task_id: 19, created_at: "2026-12-01T00:00:00Z", title: "T",
  paragraphs: [{ text: "A sourced paragraph.", source_ids: ["s1"] }],
  sources: [{ id: "s1", title: "Naufragios", href: null, rights: "PD" }],
  waypoints: [stop({})], waypoints_omitted: 0, review: null, images: null, ...over });
const texts = (preview: EditorialPreview, i = 0) => checkPreview(preview).stops[i].findings.map(f => `${f.level}:${f.text}`);

test("a stop with nothing wrong carries no finding, and that is not called verified", () => {
  const checks = checkPreview(draft({}));
  assert.deepEqual(checks.stops[0].findings, []);
  assert.equal(mark(checks.stops[0].findings), "clear");
  assert.equal(flagged(checks.stops) + flagged(checks.paragraphs) + flagged(checks.plates), 0);
});

test("what the compiler leaves out is said before the editor reads", () => {
  const found = texts(draft({ waypoints: [stop({ arrival_date: null, source_ids: [], event: "He wrote “we were all naked” there." })] }));
  assert.equal(found.filter(t => t.startsWith("out:")).length, 3);
  assert.match(found.join("\n"), /No arrival date/);
  assert.match(found.join("\n"), /quotation/);
  assert.match(found.join("\n"), /No source is cited/);
});

test("a cited source the draft does not list is told apart from no source", () => {
  assert.match(texts(draft({ waypoints: [stop({ source_ids: ["ghost"] })] })).join(), /out:None of the cited sources/);
  assert.match(texts(draft({ waypoints: [stop({ source_ids: ["s1", "ghost"] })] })).join(), /look:One cited source is not in/);
});

test("dates that run backwards, reconstructed coordinates and recorded uncertainty are to read", () => {
  const preview = draft({ waypoints: [
    stop({ id: "a", sequence: 1, arrival_date: "1529-01-01", departure_date: "1528-12-01" }),
    stop({ id: "b", sequence: 2, arrival_date: "1528-06-01", departure_date: null, confidence: "reconstructed", uncertainty: "The bay is disputed." }),
  ] });
  assert.match(texts(preview, 0).join(), /look:The departure \(1528-12-01\) is recorded before the arrival/);
  const second = texts(preview, 1).join("\n");
  assert.match(second, /look:Arrives 1528-06-01, before stop 1/);
  assert.match(second, /reconstructed/);
  assert.match(second, /uncertainty/);
  assert.equal(mark(checkPreview(preview).stops[1].findings), "look");
});

test("a reviewer issue is attached to the stop it names, and the rest stay unplaced", () => {
  const issues = ["Malhado: the arrival date differs from the source.", "Waypoint 2 has no modern place.", "The tone of the introduction is too certain."];
  assert.deepEqual(issuesNaming(stop({}), issues), [issues[0]]);
  assert.deepEqual(issuesNaming(stop({ sequence: 2, place_historical: "Culiacán", place_modern: null }), issues), [issues[1]]);
  assert.deepEqual(issuesNaming(stop({ sequence: 12, place_historical: "Rio Grande", place_modern: null }), ["Waypoint 1 is misplaced."]), [], "stop 12 is not stop 1");
  const checks = checkPreview(draft({ review: { verdict: "changes-requested", issues } }));
  assert.match(checks.stops[0].findings.map(f => f.text).join(), /The reviewer names this stop: Malhado/);
  assert.deepEqual(checks.unplaced_issues, [issues[1], issues[2]]);
});

test("paragraphs and plates are checked by the compiler's own rules", () => {
  const checks = checkPreview(draft({ paragraphs: [{ text: "Unsourced.", source_ids: [] }, { text: "Fine.", source_ids: ["s1"] }] }));
  assert.deepEqual(checks.paragraphs.map(p => p.findings.length), [1, 0]);
  const plate = { receipt_id: "r", src: "", page_url: "", caption: "", alt_text: "", artist: null, credit: null, licence: "PD", licence_url: null, date_original: null, depiction: "unknown", width: null, height: null };
  assert.deepEqual(plateFindings(plate).map(f => f.level), ["out", "out", "look"]);
  assert.deepEqual(plateFindings({ ...plate, artist: "Hodges", date_original: "1787", depiction: "period-artwork" }), []);
});

test("the quotation rule gives the compiler's own answers", () => {
  for (const sample of ["plain prose", "the ship 'Victoria' sailed", "he said \"we were all naked\" there", "\u201Cone two\u201D", "\u00ABnous avons vu la terre\u00BB", "a \"b\" c", "", null, 7])
    assert.equal(hasQuotation(sample), compilerHasQuotation(sample), String(sample));
});
