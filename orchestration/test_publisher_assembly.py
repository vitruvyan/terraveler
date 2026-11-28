#!/usr/bin/env python3
"""Tests for the pure assembly (orchestration/motus/nodes/publisher_assembly.py).

    python3 -m unittest orchestration.test_publisher_assembly -v      (from the repo root)

No database, no network, no git. The fixtures in orchestration/fixtures/ are
real: submission #97 (Aotourou's itinerary, a waypoint-enrichment of
boudeuse-1766), submission #102 (Verrazzano, new-voyage, with its verified
spans), and boudeuse-1766's bundle as it stood before #97 (data/bougainville.json
with the four stops #97 added removed). They were read SELECT-only from the live
database on 2026-11-28.

The parity tests run the OLD functions in scripts/publish_submission.py and the
NEW ones on the same fixtures and compare. That script is the oracle until it is
retired (PR 11), the way ingest/test_extract_parity.py keeps the retired Axis
graph. Where the new code deliberately differs, the test says so and normalises
exactly that difference, no more.
"""
from __future__ import annotations

import ast
import copy
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from orchestration.motus.nodes import publisher_assembly as A   # noqa: E402
import publish_submission as OLD                                 # noqa: E402

FIX = Path(__file__).resolve().parent / "fixtures"


def load(name):
    return json.loads((FIX / name).read_text(encoding="utf-8"))


PROV = {"ideator": "vitruvyan", "scribe_model": "m", "carta_version": "0.7",
        "date": "2026-09-24T20:14:02+00:00", "submission_id": 97}


def synthetic_spans(payload):
    """A verified span for every waypoint whose first claim quotes — what the
    Desk would have stored. #97 has no real verified_spans row."""
    spans = {}
    for w in payload["waypoints"]:
        claims = w.get("claims") or []
        q = ((claims[0].get("evidence") or {}).get("quote")) if claims else None
        if q:
            spans[f"{w['seq']}.1"] = {"reading_span": q, "raw_span": q, "transformations": [],
                                      "rights": None}
    return spans


def plate(**kw):
    p = {"url": "https://upload.wikimedia.org/wikipedia/commons/a/a1/X.jpg", "caption": "c",
         "credit": "cr", "license": "Public domain",
         "source_url": "https://commons.wikimedia.org/wiki/File:X.jpg", "date": "1768"}
    p.update(kw)
    return {k: v for k, v in p.items() if v is not None}


def strip_new_media_fields(bundle):
    """The script dropped plate `date` (design F4). Remove exactly the fields
    the script cannot carry so the rest compares equal."""
    b = copy.deepcopy(bundle)
    for w in b["waypoints"]:
        for m in w.get("media") or []:
            for f in ("date",) + A.PLATE_OPTIONAL:
                m.pop(f, None)
    return b


class Parity(unittest.TestCase):
    """The new functions against the old ones, same inputs."""

    def test_helpers_agree(self):
        for text in ("Paris, France", "Saint-Malo, France", "Isle de France", "Taïti (New Cythera)", "", None):
            self.assertEqual(A._modern_tokens(text), OLD._modern_tokens(text))
            self.assertEqual(A._historical_tokens(text), OLD._historical_tokens(text))
        for d in ("1768-04-06", "1769-03", "1770", "x", None, "1768-02-31"):
            self.assertEqual(A._date_bounds(d), OLD._date_bounds(d))
        self.assertEqual(A._dates_close("1768-04-15", "1768-04-06", "1768-04-16"),
                         OLD._dates_close("1768-04-15", "1768-04-06", "1768-04-16"))
        self.assertEqual(A.slugify("Álvaro Núñez"), OLD.slugify("Álvaro Núñez"))
        self.assertEqual(A.truncate("word " * 80, 50), OLD.truncate("word " * 80, 50))
        self.assertEqual(A.RIGHTS_NOTE, OLD.RIGHTS_NOTE)

    def test_match_indices_agree_on_97_against_boudeuse(self):
        bundle, payload = load("boudeuse_pre97_bundle.json"), load("submission_97_payload.json")
        got = [(A.find_existing_match_index(w, bundle["waypoints"]),
                OLD.find_existing_match_index(w, bundle["waypoints"])) for w in payload["waypoints"]]
        self.assertTrue(all(a == b for a, b in got), got)
        # The documented trap: Tahiti (#97 seq 1) matches the bundle's Tahiti (seq 6, index 5),
        # not Brest (seq 1, index 0), although both are "seq 1".
        self.assertEqual(got[0][0], 5)
        self.assertNotEqual(got[0][0], 0)

    def _enrich_both(self, spans):
        bundle, payload = load("boudeuse_pre97_bundle.json"), load("submission_97_payload.json")
        old_b, old_notes, old_m = OLD.apply_waypoint_enrichment(copy.deepcopy(bundle), payload, spans)
        new_b, new_notes, new_m = A.apply_waypoint_enrichment(copy.deepcopy(bundle), payload, spans)
        return old_b, old_notes, old_m, new_b, new_notes, new_m

    def test_apply_enrichment_97_without_spans(self):
        old_b, old_notes, old_m, new_b, new_notes, new_m = self._enrich_both({})
        self.assertEqual(strip_new_media_fields(new_b), old_b)
        self.assertEqual(new_notes, old_notes)
        self.assertEqual([(s["seq"], w["seq"], n) for s, w, n in new_m],
                         [(s["seq"], w["seq"], n) for s, w, n in old_m])

    def test_apply_enrichment_97_with_spans_including_a_span_that_cannot_be_applied(self):
        spans = synthetic_spans(load("submission_97_payload.json"))
        old_b, old_notes, old_m, new_b, new_notes, new_m = self._enrich_both(spans)
        self.assertEqual(strip_new_media_fields(new_b), old_b)
        self.assertEqual(new_notes, old_notes)
        self.assertTrue(any("noted, not applied" in n for n in old_notes),
                        "fixture must exercise the not-applied path")

    def test_the_script_dropped_plate_date_the_port_keeps_it(self):
        spans = {}
        old_b, *_ , new_b, _n, _m = self._enrich_both(spans)
        urls = {p["url"] for w in load("submission_97_payload.json")["waypoints"] for p in w.get("plates") or []}
        old_media = [m for w in old_b["waypoints"] for m in w.get("media") or [] if m["url"] in urls]
        new_media = [m for w in new_b["waypoints"] for m in w.get("media") or [] if m["url"] in urls]
        self.assertTrue(old_media and all("date" not in m for m in old_media))
        self.assertTrue(new_media and all(m["date"] for m in new_media))
        self.assertEqual(len(old_media), len(new_media))

    def test_to_bundle_102_is_identical(self):
        payload, spans = load("submission_102_payload.json"), load("submission_102_spans.json")
        prov = {**PROV, "submission_id": 102}
        self.assertEqual(A.to_bundle(payload, spans, prov), OLD.to_bundle(payload, spans, prov))

    def test_assemble_create_102_equals_script_output_and_adds_no_new_keys(self):
        payload, spans = load("submission_102_payload.json"), load("submission_102_spans.json")
        prov = {**PROV, "submission_id": 102}
        res = A.assemble_create(payload, spans, prov, submission_id=102)
        self.assertTrue(res.ok, res.refusals)
        old = OLD.to_bundle(payload, spans, prov)
        self.assertEqual(res.bundle, old)                      # byte-compatible bundle
        for k in ("plates", "references", "diary", "editorial"):
            self.assertNotIn(k, res.bundle)
        self.assertEqual(res.visual_profile, OLD.visual_profile(old["voyage"], old["waypoints"]))
        blurb = OLD.truncate(old["voyage"]["summary"] or "", 180)
        self.assertEqual(A.render_atlas_entry(res.atlas_entry),
                         OLD.atlas_entry(old, blurb, res.visual_profile))

    def test_register_new_voyage_matches_script_text(self):
        payload, spans = load("submission_102_payload.json"), load("submission_102_spans.json")
        res = A.assemble_create(payload, spans, {**PROV, "submission_id": 102}, submission_id=102)
        atlas_text = (ROOT / "lib" / "voyages.ts").read_text(encoding="utf-8")
        data_text = (ROOT / "lib" / "data.ts").read_text(encoding="utf-8")
        # verrazzano-1524 is already live; rename the slug so it is a genuine new voyage
        bundle = copy.deepcopy(res.bundle)
        bundle["voyage"]["slug"] = "testvoy-1999"
        entry = A.atlas_entry_data(bundle, "blurb", "marine-chart")
        new_atlas, new_data, refusals = A.register_new_voyage(atlas_text, data_text, bundle, "testvoy-1999",
                                                              "blurb", "marine-chart")
        self.assertEqual(refusals, [])
        # Oracle: the script, pointed at temp copies.
        with tempfile.TemporaryDirectory() as d:
            lib = Path(d) / "data.ts"
            lib.write_text(data_text, encoding="utf-8")
            old_lib = OLD.LIB_DATA_TS
            OLD.LIB_DATA_TS = lib
            try:
                import io, contextlib
                with contextlib.redirect_stdout(io.StringIO()):
                    OLD.write_lib_data_entry("testvoy-1999", "testvoy-1999")
            finally:
                OLD.LIB_DATA_TS = old_lib
            self.assertEqual(new_data, lib.read_text(encoding="utf-8"))
        marker = "] as const satisfies readonly AtlasEntry[];"
        self.assertEqual(new_atlas, atlas_text.replace(marker, OLD.atlas_entry(bundle, "blurb", "marine-chart") + marker))
        self.assertIn('visualProfile: "marine-chart"', A.render_atlas_entry(entry))

    def test_register_refuses_a_taken_slug(self):
        atlas_text = (ROOT / "lib" / "voyages.ts").read_text(encoding="utf-8")
        data_text = (ROOT / "lib" / "data.ts").read_text(encoding="utf-8")
        res = A.assemble_create(load("submission_102_payload.json"), load("submission_102_spans.json"),
                                {**PROV, "submission_id": 102}, submission_id=102)
        _, _, refusals = A.register_new_voyage(atlas_text, data_text, res.bundle, "verrazzano-1524", "b", "mariner")
        self.assertEqual([r.code for r in refusals], ["slug_collision"])


class EnrichAssembly(unittest.TestCase):

    def setUp(self):
        self.bundle = load("boudeuse_pre97_bundle.json")
        self.payload = load("submission_97_payload.json")
        self.spans = synthetic_spans(self.payload)

    def run97(self, payload=None, spans=None, bundle=None):
        return A.assemble_enrich(bundle if bundle is not None else self.bundle,
                                 payload or self.payload, self.spans if spans is None else spans,
                                 PROV, submission_id=97)

    def test_97_assembles_and_equals_script_plus_provenance(self):
        res = self.run97()
        self.assertTrue(res.ok, res.refusals)
        old_b, _, _ = OLD.apply_waypoint_enrichment(copy.deepcopy(self.bundle), self.payload, self.spans)
        got = strip_new_media_fields(res.bundle)
        prov = got.pop("provenance")
        self.assertEqual(got, old_b)
        self.assertEqual(prov, [OLD.provenance_entry(PROV, "waypoint-enrichment", res.touched_seqs)])
        self.assertEqual(res.touched_seqs, sorted({w["seq"] for _, w, _ in res.matches}))

    def test_input_bundle_is_not_mutated(self):
        before = copy.deepcopy(self.bundle)
        self.run97()
        self.assertEqual(self.bundle, before)

    def test_tahiti_does_not_overwrite_brest(self):
        res = self.run97()
        brest = next(w for w in res.bundle["waypoints"] if w["seq"] == 1)
        self.assertIn("Brest", brest["place_historical"])
        self.assertEqual(brest["event"], self.bundle["waypoints"][0]["event"])

    def test_span_not_applied_is_a_recorded_decision(self):
        res = self.run97()
        names = [d.name for d in res.decisions]
        self.assertIn("span_not_applied", names)
        self.assertEqual(len([n for n in res.notes if "noted, not applied" in n]), names.count("span_not_applied"))

    def test_provenance_is_appended_never_replaced(self):
        b = copy.deepcopy(self.bundle)
        b["provenance"] = {"submission_id": 1, "type": "new-voyage", "waypoints": [1]}   # the lone-object shape
        res = self.run97(bundle=b)
        self.assertEqual([p["submission_id"] for p in res.bundle["provenance"]], [1, 97])
        b["provenance"] = [{"submission_id": 1}, {"submission_id": 2}]
        self.assertEqual([p["submission_id"] for p in self.run97(bundle=b).bundle["provenance"]], [1, 2, 97])

    def test_quotations_without_spans_are_refused(self):
        res = self.run97(spans={})
        self.assertFalse(res.ok)
        self.assertEqual(res.refusals[0].code, "quotations_without_spans")

    def test_a_quoted_stage_missing_its_span_is_refused_even_with_other_spans(self):
        spans = dict(self.spans)
        spans.pop("5.1")   # Paris: a stop the bundle never had, so no excerpt to fall back on
        res = self.run97(spans=spans)
        self.assertFalse(res.ok)
        self.assertEqual(res.refusals[0].code, "span_missing_for_quoted_stage")

    def test_plate_missing_date_is_refused(self):
        p = copy.deepcopy(self.payload)
        p["waypoints"][0]["plates"][0].pop("date")
        res = self.run97(payload=p)
        self.assertFalse(res.ok)
        self.assertEqual(res.refusals[0].code, "invalid_content")
        self.assertIn("'date' missing", res.refusals[0].reason)

    def test_each_of_the_six_plate_fields_is_required(self):
        for f in A.PLATE_REQUIRED:
            p = copy.deepcopy(self.payload)
            p["waypoints"][0]["plates"][0].pop(f)
            self.assertFalse(self.run97(payload=p).ok, f)

    def test_plate_off_whitelist_or_not_pd_cc_is_refused(self):
        p = copy.deepcopy(self.payload)
        p["waypoints"][0]["plates"][0]["url"] = "https://evil.example/x.jpg"
        self.assertIn("not whitelisted", self.run97(payload=p).refusals[0].reason)
        p = copy.deepcopy(self.payload)
        p["waypoints"][0]["plates"][0]["license"] = "CC BY-NC 4.0"
        self.assertFalse(self.run97(payload=p).ok)
        p["waypoints"][0]["plates"][0]["license"] = "All rights reserved"
        self.assertFalse(self.run97(payload=p).ok)

    def test_optional_plate_fields_are_carried(self):
        p = copy.deepcopy(self.payload)
        p["waypoints"][0]["plates"][0].update(alt_text="alt", rights_note="rn", depiction="period-artwork",
                                              receipt_id=UUID, receipt_sha256="ab" * 32)
        res = self.run97(payload=p)
        media = [m for w in res.bundle["waypoints"] for m in w.get("media") or []
                 if m["url"] == p["waypoints"][0]["plates"][0]["url"]][0]
        for f in A.PLATE_REQUIRED + ("alt_text", "rights_note", "depiction", "receipt_id", "receipt_sha256"):
            self.assertIn(f, media)

    def test_wrong_type_is_refused(self):
        p = copy.deepcopy(self.payload)
        p["meta"]["type"] = "new-voyage"
        self.assertEqual(self.run97(payload=p).refusals[0].code, "type_mismatch")


UUID = "123e4567-e89b-42d3-a456-426614174000"


def references():
    return [{"id": "r1", "title": "Bougainville (1772)", "url": "https://www.gutenberg.org/ebooks/73429",
             "rights": "Public domain",
             "receipt": {"source_receipt_id": UUID, "mcp_snapshot_sha256": "a" * 64,
                         "source_response_sha256": "b" * 64}}]


def paragraphs(ref="r1"):
    return [{"text": "Prose in Terraveler's voice.", "citations": [{"ref": ref}]}]


class Sections(unittest.TestCase):

    def setUp(self):
        self.bundle = load("boudeuse_pre97_bundle.json")
        self.payload = load("submission_97_payload.json")
        self.spans = synthetic_spans(self.payload)

    def run97(self, extra, bundle=None):
        p = copy.deepcopy(self.payload)
        p.update(extra)
        return A.assemble_enrich(bundle if bundle is not None else self.bundle, p, self.spans, PROV, submission_id=97)

    def test_sections_are_assembled_and_stamped(self):
        res = self.run97({"references": references(),
                          "editorial": {"title": "T", "paragraphs": paragraphs()},
                          "diary": {"entries": [{"seq": 1, "date": "1768-04-15", "place": "Tahiti",
                                                 "paragraphs": paragraphs()}]},
                          "plates": [plate()]})
        self.assertTrue(res.ok, res.refusals)
        b = res.bundle
        self.assertEqual(b["editorial"]["submission_id"], 97)
        self.assertEqual(b["references"][0]["receipt"]["source_receipt_id"], UUID)
        self.assertEqual(b["plates"][0]["date"], "1768")
        self.assertEqual(A.validate_bundle(b, mode="enrich"), [])

    def test_diary_seq_is_translated_from_submission_to_bundle_numbering(self):
        res = self.run97({"references": references(),
                          "diary": {"entries": [{"seq": 1, "date": "1768-04-15", "paragraphs": paragraphs()}]}})
        # submission seq 1 is Tahiti = bundle seq 6, never bundle seq 1 (Brest)
        self.assertEqual(res.bundle["diary"]["entries"][0]["seq"], 6)

    def test_diary_seq_not_in_the_submission_is_refused(self):
        res = self.run97({"references": references(),
                          "diary": {"entries": [{"seq": 99, "date": "1768", "paragraphs": paragraphs()}]}})
        self.assertFalse(res.ok)

    def test_section_quote_is_refused(self):
        paras = [{"text": "x", "citations": [{"ref": "r1", "quote": "the navigator's own words"}]}]
        res = self.run97({"references": references(), "editorial": {"title": "T", "paragraphs": paras}})
        self.assertFalse(res.ok)
        self.assertIn("section quotations are refused", res.refusals[0].reason)

    def test_unknown_citation_ref_is_refused(self):
        res = self.run97({"references": references(), "editorial": {"title": "T", "paragraphs": paragraphs("zz")}})
        self.assertFalse(res.ok)
        self.assertIn("not in references", res.refusals[0].reason)

    def test_uncited_paragraph_is_refused(self):
        res = self.run97({"references": references(),
                          "editorial": {"title": "T", "paragraphs": [{"text": "x", "citations": []}]}})
        self.assertFalse(res.ok)

    def test_reference_with_text_off_whitelist_or_without_receipt_is_refused(self):
        r = references()
        r[0]["text"] = "copyrighted body"
        self.assertFalse(self.run97({"references": r}).ok)
        r = references()
        r[0]["url"] = "https://example.com/book"
        self.assertFalse(self.run97({"references": r}).ok)
        r = references()
        r[0]["receipt"].pop("mcp_snapshot_sha256")
        self.assertFalse(self.run97({"references": r}).ok)

    def test_supersedes_is_enforced(self):
        b = copy.deepcopy(self.bundle)
        b["editorial"] = {"title": "old", "paragraphs": paragraphs(), "submission_id": 50}
        extra = {"references": references(), "editorial": {"title": "new", "paragraphs": paragraphs()}}
        res = self.run97(extra, bundle=b)
        self.assertFalse(res.ok)
        self.assertEqual(res.refusals[0].code, "would_overwrite")
        extra["editorial"]["supersedes"] = 49
        self.assertFalse(self.run97(extra, bundle=b).ok)
        extra["editorial"]["supersedes"] = 50
        res = self.run97(extra, bundle=b)
        self.assertTrue(res.ok, res.refusals)
        self.assertEqual(res.bundle["editorial"]["title"], "new")
        self.assertEqual(res.bundle["editorial"]["supersedes"], 50)

    def test_an_existing_section_with_no_recorded_author_cannot_be_superseded(self):
        b = copy.deepcopy(self.bundle)
        b["diary"] = {"entries": []}
        extra = {"references": references(), "diary": {"entries": [
            {"date": "1768", "paragraphs": paragraphs()}], "supersedes": 1}}
        self.assertFalse(self.run97(extra, bundle=b).ok)

    def test_voyage_plates_append_and_dedupe_by_url(self):
        b = copy.deepcopy(self.bundle)
        b["plates"] = [plate()]
        res = self.run97({"plates": [plate(), plate(url="https://upload.wikimedia.org/wikipedia/commons/b/b2/Y.jpg")]}, bundle=b)
        self.assertEqual(len(res.bundle["plates"]), 2)

    def test_plates_missing_a_field_are_refused_at_voyage_level_too(self):
        self.assertFalse(self.run97({"plates": [plate(date=None)]}).ok)


class Hardening(unittest.TestCase):
    """Review findings: host parsing, payload text, reference merge, no-crash, legacy bundles."""

    def setUp(self):
        self.bundle = load("boudeuse_pre97_bundle.json")
        self.payload = load("submission_97_payload.json")
        self.spans = synthetic_spans(self.payload)

    def run97(self, extra, bundle=None, sid=97, spans=None, drop_wps=False):
        p = copy.deepcopy(self.payload)
        p.update(extra)
        if drop_wps:
            p["waypoints"] = []
        return A.assemble_enrich(copy.deepcopy(bundle if bundle is not None else self.bundle), p,
                                 self.spans if spans is None else spans, {**PROV, "submission_id": sid},
                                 submission_id=sid)

    # 1 host parsing
    def test_hosts_that_a_browser_reads_differently_are_refused(self):
        for bad in ("https://evil.com\\.wikimedia.org/x.jpg", "https://evil.com;.wikimedia.org/x.jpg",
                    "https://evil.com%2f.wikimedia.org/x.jpg", "https://evil.com%5c.wikimedia.org/x",
                    "https://wikimedia.org\\@evil.com/x", "https://a@wikimedia.org/x",
                    "https://wikimedia.org./x", "https://.wikimedia.org/x", "https://wiki media.org/x",
                    "https://upload.wikimedia.org/a\\b.jpg", "https://upload.wikimedia.org/x\n.jpg",
                    "https://WIKIMEDIA.org:444/x", "https://üwikimedia.org/x"):
            self.assertFalse(A.domain_ok(bad), bad)
        self.assertTrue(A.domain_ok("https://Upload.Wikimedia.org:443/x.jpg"))
        res = self.run97({"plates": [plate(url="https://evil.com\\.wikimedia.org/x.jpg")]})
        self.assertFalse(res.ok)

    # 2 payload text
    def test_payload_free_text_is_typed_capped_and_cleaned(self):
        r = references(); r[0]["rights"] = {"excerpt": "FULL CHAPTER " * 50}
        self.assertFalse(self.run97({"references": r}).ok)
        r = references(); r[0]["rights"] = "x" * 201
        self.assertFalse(self.run97({"references": r}).ok)
        r = references(); r[0]["title"] = ["a"]
        self.assertFalse(self.run97({"references": r}).ok)
        r = references(); r[0]["rights"] = "Public\x00 domain"
        self.assertEqual(self.run97({"references": r}).bundle["references"][0]["rights"], "Public  domain")
        ed = {"title": {"x": 1}, "paragraphs": paragraphs()}
        self.assertFalse(self.run97({"references": references(), "editorial": ed}).ok)
        for bad in ({"big": "x"}, "x" * 201):
            d = {"entries": [{"date": "1768", "place": bad, "paragraphs": paragraphs()}]}
            self.assertFalse(self.run97({"references": references(), "diary": d}).ok)
        d = {"entries": [{"date": {"x": 1}, "paragraphs": paragraphs()}]}
        self.assertFalse(self.run97({"references": references(), "diary": d}).ok)
        for f in ("depiction", "rights_note", "alt_text"):
            for bad in ({"x": 1}, "x" * 2000):
                self.assertFalse(self.run97({"plates": [plate(**{f: bad})]}).ok, f)

    def test_supersedes_must_be_an_integer_even_with_nothing_to_supersede(self):
        for bad in ({"text": "LONG " * 50}, "50", True, 1.5):
            ed = {"title": "T", "paragraphs": paragraphs(), "supersedes": bad}
            self.assertFalse(self.run97({"references": references(), "editorial": ed}).ok, bad)

    def test_receipts_are_hashes_and_uuids(self):
        for f, bad in (("source_receipt_id", "rc1"), ("mcp_snapshot_sha256", "A" * 64),
                       ("source_response_sha256", "z" * 64), ("mcp_snapshot_sha256", "a" * 63)):
            r = references(); r[0]["receipt"][f] = bad
            self.assertFalse(self.run97({"references": r}).ok, (f, bad))
        self.assertFalse(self.run97({"plates": [plate(receipt_sha256="nope")]}).ok)
        self.assertFalse(self.run97({"plates": [plate(receipt_id="nope")]}).ok)

    # 3 references merge
    def test_references_merge_by_id_and_existing_citations_keep_resolving(self):
        first = self.run97({"references": references(), "diary": {"entries": [
            {"date": "1768", "paragraphs": paragraphs()}]}})
        self.assertTrue(first.ok, first.refusals)
        other = references(); other[0]["id"] = "zz"; other[0]["url"] = "https://archive.org/details/other"
        second = self.run97({"references": other, "editorial": {"title": "T", "paragraphs": paragraphs("zz")}},
                            bundle=first.bundle, sid=200, drop_wps=True, spans={})
        self.assertTrue(second.ok, second.refusals)
        self.assertEqual([r["id"] for r in second.bundle["references"]], ["r1", "zz"])
        self.assertEqual(A.validate_bundle(second.bundle, mode="enrich", touched_seqs=[]), [])
        # the same id re-declared identically is fine; re-pointed is refused
        same = self.run97({"references": references()}, bundle=first.bundle, sid=201, drop_wps=True, spans={})
        self.assertTrue(same.ok, same.refusals)
        self.assertEqual(len(same.bundle["references"]), 1)
        moved = references(); moved[0]["url"] = "https://archive.org/details/SOMETHING_ELSE"
        res = self.run97({"references": moved}, bundle=first.bundle, sid=202, drop_wps=True, spans={})
        self.assertEqual([r.code for r in res.refusals][-1], "reference_conflict")
        newrc = references(); newrc[0]["receipt"]["mcp_snapshot_sha256"] = "c" * 64
        self.assertFalse(self.run97({"references": newrc}, bundle=first.bundle, sid=203,
                                    drop_wps=True, spans={}).ok)

    # 4 legacy bundles
    def test_a_noop_enrichment_of_every_bundle_in_data_validates(self):
        checked = 0
        for f in sorted((ROOT / "data").glob("*.json")):
            try:
                b = json.loads(f.read_text(encoding="utf-8"))
            except ValueError:
                continue
            if not isinstance(b, dict) or "waypoints" not in b:
                continue
            res = A.assemble_enrich(b, {"meta": {"type": "waypoint-enrichment"}, "waypoints": []}, {},
                                    {**PROV, "submission_id": 999}, submission_id=999)
            self.assertTrue(res.ok, (f.name, res.refusals))
            v = A.validate_bundle(res.bundle, mode="enrich", touched_seqs=res.touched_seqs)
            self.assertEqual(v, [], (f.name, [x.reason for x in v][:3]))
            checked += 1
        self.assertGreater(checked, 10)

    def test_enrich_validate_still_checks_touched_waypoints(self):
        res = self.run97({})
        self.assertTrue(res.ok, res.refusals)
        b = copy.deepcopy(res.bundle)
        b["waypoints"][res.touched_seqs[0] - 1]["latitude"] = None
        self.assertTrue(A.validate_bundle(b, mode="enrich", touched_seqs=res.touched_seqs))

    # 5 never crash
    def test_malformed_plates_and_payloads_refuse_instead_of_raising(self):
        self.assertFalse(self.run97({"plates": [plate(url=["x"])]}).ok)
        self.assertFalse(self.run97({"plates": "nope"}).ok)
        p = copy.deepcopy(self.payload)
        p["waypoints"][0]["plates"] = ["https://upload.wikimedia.org/x.jpg"]
        res = A.assemble_enrich(copy.deepcopy(self.bundle), p, self.spans, PROV, submission_id=97)
        self.assertFalse(res.ok)
        p["waypoints"][0]["plates"] = {"a": 1}
        self.assertEqual(A.assemble_enrich(copy.deepcopy(self.bundle), p, self.spans, PROV,
                                           submission_id=97).refusals[0].code, "payload_shape")
        p["waypoints"] = ["x"]
        self.assertEqual(A.assemble_enrich(copy.deepcopy(self.bundle), p, self.spans, PROV,
                                           submission_id=97).refusals[0].code, "payload_shape")
        sp = load("submission_102_payload.json")
        sp["waypoints"][0]["plates"] = ["str"]
        self.assertFalse(A.assemble_create(sp, load("submission_102_spans.json"), {**PROV, "submission_id": 102},
                                           submission_id=102).ok)

    # low
    def test_provenance_must_name_the_submission(self):
        res = A.assemble_enrich(self.bundle, self.payload, self.spans, {**PROV, "submission_id": 5},
                                submission_id=97)
        self.assertEqual(res.refusals[0].code, "provenance_mismatch")

    def test_diary_source_url_prefers_the_spans_own(self):
        spans = copy.deepcopy(self.spans)
        for v in spans.values():
            v["source_url"] = "https://www.gutenberg.org/cache/epub/1/span.txt"
        res = self.run97({}, spans=spans)
        added = [w for _, w, _ in res.matches if w.get("diary_source_url", "").endswith("span.txt")]
        self.assertTrue(added)


class Create(unittest.TestCase):

    def setUp(self):
        self.payload = load("submission_102_payload.json")
        self.spans = load("submission_102_spans.json")
        self.prov = {**PROV, "submission_id": 102}

    def run102(self, payload=None, spans=None, **kw):
        return A.assemble_create(payload or self.payload, self.spans if spans is None else spans,
                                 self.prov, submission_id=102, **kw)

    def test_the_verified_span_is_the_only_excerpt_source(self):
        res = self.run102()
        for w, src in zip(res.bundle["waypoints"], self.payload["waypoints"]):
            self.assertEqual(w["diary_excerpt"], self.spans[f"{src['seq']}.1"]["reading_span"])
            self.assertEqual(w["diary_excerpt_raw"], self.spans[f"{src['seq']}.1"]["raw_span"])

    def test_no_spans_with_quotations_is_refused(self):
        res = self.run102(spans={})
        self.assertEqual(res.refusals[0].code, "quotations_without_spans")

    def test_visual_profile_is_always_on_the_atlas_entry(self):
        res = self.run102()
        self.assertIn(res.atlas_entry["visualProfile"], A.VISUAL_PROFILES)
        self.assertEqual(self.run102(visual_profile_override="mariner").atlas_entry["visualProfile"], "mariner")
        self.assertEqual(self.run102(visual_profile_override="bogus").refusals[0].code, "bad_profile")

    def test_dirty_slug_is_refused(self):
        for slug in ("../etc", "Bad Slug", "1523-x", "a--b", "x'; drop"):
            p = copy.deepcopy(self.payload)
            p["voyage"]["slug"] = slug
            self.assertEqual(self.run102(payload=p).refusals[0].code, "bad_slug", slug)

    def test_waypoint_plates_become_media_with_six_fields(self):
        p = copy.deepcopy(self.payload)
        p["waypoints"][0]["plates"] = [plate()]
        res = self.run102(payload=p)
        self.assertTrue(res.ok, res.refusals)
        self.assertEqual({k for k in res.bundle["waypoints"][0]["media"][0]}, set(A.PLATE_REQUIRED))
        self.assertNotIn("media", res.bundle["waypoints"][1])      # no key when no plates (script-compatible)
        p["waypoints"][0]["plates"] = [plate(date=None)]
        self.assertFalse(self.run102(payload=p).ok)

    def test_diary_seq_follows_the_renumbering(self):
        p = copy.deepcopy(self.payload)
        p["references"] = references()
        last = p["waypoints"][-1]["seq"]
        p["diary"] = {"entries": [{"seq": last, "date": "1524", "paragraphs": paragraphs()}]}
        res = self.run102(payload=p)
        self.assertTrue(res.ok, res.refusals)
        self.assertEqual(res.bundle["diary"]["entries"][0]["seq"], len(p["waypoints"]))

    def test_validate_accepts_the_output_and_catches_damage(self):
        res = self.run102()
        self.assertEqual(A.validate_bundle(res.bundle, mode="create", atlas_entry=res.atlas_entry), [])
        broken = copy.deepcopy(res.bundle)
        broken["waypoints"][1]["seq"] = broken["waypoints"][0]["seq"]
        self.assertEqual(A.validate_bundle(broken, mode="create")[0].code, "seq_not_unique")
        broken = copy.deepcopy(res.bundle)
        broken["provenance"] = []
        self.assertTrue(A.validate_bundle(broken, mode="create"))
        bad_atlas = dict(res.atlas_entry)
        del bad_atlas["visualProfile"]
        self.assertTrue(A.validate_bundle(res.bundle, mode="create", atlas_entry=bad_atlas))


class Provenance(unittest.TestCase):

    def test_plain_entry_equals_the_scripts(self):
        prov = A.build_provenance(5, {"ideator": "me", "scribe_model": "m", "carta_version": "0.1"},
                                  carta_version="0.7", approved_at="2026-01-01")
        self.assertEqual(prov, {"ideator": "me", "scribe_model": "m", "carta_version": "0.7",
                                "date": "2026-01-01", "submission_id": 5})

    def test_trusted_and_declared_are_separate_and_cleaned(self):
        prov = A.build_provenance(
            5, {"ideator": "me\x00x", "scribe_model": "m"}, carta_version="0.7", approved_at="d",
            trusted={"verdict_audit_id": 9, "approving_actor": "editor-in-chief", "payload_sha256": "h",
                     "publish_run_id": "run", "commit_parent": "abc", "evil": "dropped"},
            declared={"dossier": {"topic_id": "t\n1", "result_ids": ["a", "b"], "content_sha256": "c"},
                      "agents": [{"role": "r", "model": "m", "extra": "dropped"}],
                      "reviews": [{"task_id": "7", "verdict": "approve"}],
                      "compiler": {"name": "n", "version": "1"},
                      "payload_sha256": "FORGED", "verdict_audit_id": 1})
        self.assertEqual(prov["ideator"], "me x")
        self.assertEqual(prov["payload_sha256"], "h")                # the ledger's, not the payload's
        self.assertEqual(prov["verdict_audit_id"], 9)
        self.assertNotIn("evil", prov)
        self.assertEqual(prov["dossier"]["topic_id"], "t 1")
        self.assertEqual(set(prov["agents"][0]), {"role", "agent_key", "version", "model"})
        self.assertEqual(prov["compiler"], {"name": "n", "version": "1"})


class Drift(unittest.TestCase):
    """Copies kept in step with their source of truth."""

    def test_domains_equal_gate_ts(self):
        text = (ROOT / "lib" / "gate.ts").read_text(encoding="utf-8")
        block = re.search(r"export const DOMAINS = \[(.*?)\];", text, re.S).group(1)
        self.assertEqual(tuple(re.findall(r'"([^"]+)"', block)), A.DOMAINS)

    def test_licence_regexes_equal_gate_ts(self):
        text = (ROOT / "lib" / "gate.ts").read_text(encoding="utf-8")
        ok = re.search(r"LICENSE_OK = /(.*)/i;", text).group(1)
        closed = re.search(r"LICENSE_CLOSED = /(.*)/i;", text).group(1)
        self.assertEqual(A.LICENSE_OK.pattern, ok)
        self.assertEqual(A.LICENSE_CLOSED.pattern, closed)

    def test_slug_re_equals_the_node(self):
        text = (ROOT / "orchestration" / "motus" / "nodes" / "publisher.py").read_text(encoding="utf-8")
        node = re.search(r'^SLUG_RE = re\.compile\(r"(.*)"\)', text, re.M).group(1)
        self.assertEqual(A.SLUG_RE.pattern, node)

    def test_domain_ok_mirrors_gate_semantics(self):
        self.assertTrue(A.domain_ok("https://upload.wikimedia.org/x.jpg"))
        self.assertTrue(A.domain_ok("https://commons.wikimedia.org/wiki/File:X.jpg"))
        for bad in ("https://evilwikimedia.org/x", "https://user:pw@wikimedia.org/x",
                    "https://wikimedia.org:8443/x", "ftp://wikimedia.org/x", "javascript:alert(1)", "", None):
            self.assertFalse(A.domain_ok(bad), bad)


class Purity(unittest.TestCase):

    def test_module_imports_only_the_standard_library(self):
        tree = ast.parse((ROOT / "orchestration" / "motus" / "nodes" / "publisher_assembly.py").read_text())
        mods = set()
        for n in ast.walk(tree):
            if isinstance(n, ast.Import):
                mods |= {a.name.split(".")[0] for a in n.names}
            elif isinstance(n, ast.ImportFrom):
                mods.add((n.module or "").split(".")[0])
        self.assertLessEqual(mods, {"__future__", "calendar", "copy", "re", "unicodedata", "dataclasses",
                                    "datetime", "typing", "urllib", "json"})

    def test_module_does_no_io(self):
        tree = ast.parse((ROOT / "orchestration" / "motus" / "nodes" / "publisher_assembly.py").read_text())
        called = set()
        for n in ast.walk(tree):
            if isinstance(n, ast.Call):
                f = n.func
                called.add(f.id if isinstance(f, ast.Name) else ast.unparse(f))
        self.assertFalse(called & {"open", "print", "input", "exit", "sys.exit", "Path", "os.environ.get"}, called)
        names = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
        self.assertFalse(names & {"subprocess", "psycopg2", "os", "sys"})

    def test_assembly_is_deterministic(self):
        a = A.assemble_enrich(load("boudeuse_pre97_bundle.json"), load("submission_97_payload.json"),
                              synthetic_spans(load("submission_97_payload.json")), PROV, submission_id=97)
        b = A.assemble_enrich(load("boudeuse_pre97_bundle.json"), load("submission_97_payload.json"),
                              synthetic_spans(load("submission_97_payload.json")), PROV, submission_id=97)
        self.assertEqual(a.bundle, b.bundle)


if __name__ == "__main__":
    unittest.main()
