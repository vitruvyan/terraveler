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
from datetime import date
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

    # The script used to carry a verbatim copy of the merge and these tests
    # compared the two. It now delegates (one rule, one place), so comparing
    # them would compare the function with itself. What the comparison
    # protected — #97's published result — is pinned instead by a golden the
    # retired append-only code produced (fixtures/submission_97_append_golden.json,
    # generated at 6e0deb9). Every stop #97 adds is later than every stop
    # boudeuse-1766 had, so the chronological rule must reproduce it exactly.

    def test_the_script_delegates_its_merge_to_the_assembly(self):
        for name in ("find_existing_match_index", "merge_enrichment_waypoint",
                     "new_enrichment_waypoint", "_date_bounds", "_dates_close",
                     "_modern_tokens", "_historical_tokens"):
            self.assertIs(getattr(OLD, name), getattr(A, name), name)
        bundle, payload = load("boudeuse_pre97_bundle.json"), load("submission_97_payload.json")
        spans = synthetic_spans(payload)
        old_b, old_notes, _ = OLD.apply_waypoint_enrichment(copy.deepcopy(bundle), payload, spans)
        m = A.merge_waypoints(copy.deepcopy(bundle), payload, spans)
        self.assertEqual(old_b, m.bundle)
        self.assertEqual(old_notes, m.notes)

    def test_97_chronological_merge_reproduces_the_append_era_bundle(self):
        golden = load("submission_97_append_golden.json")
        payload = load("submission_97_payload.json")
        res = A.assemble_enrich(load("boudeuse_pre97_bundle.json"), payload, synthetic_spans(payload),
                                PROV, submission_id=97)
        self.assertTrue(res.ok, res.refusals)
        got, want = copy.deepcopy(res.bundle), copy.deepcopy(golden["bundle"])
        got_prov, want_prov = got.pop("provenance"), want.pop("provenance")
        self.assertEqual(got, want)                      # waypoints, ids, seqs, media: identical
        self.assertEqual(res.touched_seqs, golden["touched_seqs"])
        self.assertEqual({str(k): v for k, v in res.seq_map.items()}, golden["seq_map"])
        self.assertEqual(res.old_to_new, {s: s for s in range(1, 16)})   # appended: nobody moved
        # The one deliberate difference: Paris (1769-03) and St. Maloes
        # (1769-03-16) cannot be ordered by their dates, and now the
        # provenance entry says so. No `renumbered` key: nothing moved.
        self.assertEqual(got_prov[0].pop("order_uncertain"), [{"seq": 16, "with": [15]}])
        # And it records which stops it added (how a later load tells the
        # numberings apart — pending_renumbering).
        self.assertEqual(got_prov[0].pop("inserted"), [16, 17, 18, 19])
        self.assertEqual(got_prov, want_prov)

    def test_the_span_not_applied_path_is_still_exercised_and_plate_dates_kept(self):
        payload = load("submission_97_payload.json")
        m = A.merge_waypoints(load("boudeuse_pre97_bundle.json"), payload, synthetic_spans(payload))
        self.assertTrue(any("noted, not applied" in n for n in m.notes))
        urls = {p["url"] for w in payload["waypoints"] for p in w.get("plates") or []}
        media = [x for w in m.bundle["waypoints"] for x in w.get("media") or [] if x["url"] in urls]
        self.assertTrue(media and all(x["date"] for x in media))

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

    def test_97_assembles_with_one_provenance_entry(self):
        # Was: "equals the script plus provenance". The script now delegates
        # (see Parity); the bundle is pinned against the append-era golden
        # there. What stays here is the provenance shape the script defines.
        res = self.run97()
        self.assertTrue(res.ok, res.refusals)
        prov = res.bundle["provenance"]
        expected = OLD.provenance_entry(PROV, "waypoint-enrichment", res.touched_seqs)
        expected["order_uncertain"] = [{"seq": 16, "with": [15]}]     # Paris vs St. Maloes
        expected["inserted"] = [16, 17, 18, 19]
        self.assertEqual(prov, [expected])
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

    def test_text_only_hosts_never_supply_a_plate_and_match_gate_ts(self):
        text = (ROOT / "lib" / "gate.ts").read_text()
        block = re.search(r"export const TEXT_ONLY_DOMAINS = \[(.*?)\];", text, re.S).group(1)
        self.assertEqual(tuple(re.findall(r'"([^"]+)"', block)), A.TEXT_ONLY_DOMAINS)
        self.assertTrue(A.domain_ok("https://www.nasa.gov/history/a/"))
        self.assertFalse(A.image_domain_ok("https://www.nasa.gov/wp-content/uploads/x.jpg"))
        self.assertTrue(A.image_domain_ok("https://upload.wikimedia.org/x.jpg"))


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
                                    "datetime", "typing", "urllib", "json", "math"})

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


# --------------------------------------------------------------------------
# Chronological merge (owner's rule, 2026-11-29): a new stop is inserted in
# date order and the voyage renumbered, and everything keyed by seq follows.
# --------------------------------------------------------------------------

def _wp(seq, place, date, lat=None, lon=None, **kw):
    w = {"id": 100 + seq, "voyage_id": 7, "seq": seq, "place_historical": place, "place_modern": None,
         "latitude": float(seq) if lat is None else lat, "longitude": float(seq) if lon is None else lon,
         "arrival_date": date, "departure_date": None, "date_note": None, "event": f"event of {place}",
         "diary_excerpt": None, "diary_source_citation": None, "diary_source_url": None,
         "confidence": "certain", "media_url": None}
    w.update(kw)
    return w


def _sub(seq, place, date, text=None, **kw):
    w = {"seq": seq, "place_historical": place, "place_modern": None, "latitude": 50.0 + seq,
         "longitude": 10.0 + seq, "arrival_date": date, "confidence": "certain",
         "claims": [{"text": text or f"new claim at {place}", "evidence": {"source_title": "S"}}]}
    w.update(kw)
    return w


def _enrichment(*wps, **extra):
    p = {"meta": {"type": "waypoint-enrichment", "target_voyage": "testvoy-1700"}, "waypoints": list(wps)}
    p.update(extra)
    return p


TEN_PLACES = ["Alderney", "Bergen", "Cadiz", "Dakar", "Elmina", "Fernando", "Gorée", "Havana",
              "Ilheus", "Jamestown"]


def ten_stop_bundle():
    wps = [_wp(i, name, f"1700-{i:02d}-10") for i, name in enumerate(TEN_PLACES, 1)]
    return {"navigator": {"name": "N"}, "voyage": {"slug": "testvoy-1700"}, "waypoints": wps,
            "provenance": [{"submission_id": 1, "type": "new-voyage", "waypoints": list(range(1, 11))},
                           {"submission_id": 2, "type": "waypoint-enrichment", "waypoints": [3, 4, 9]}],
            "references": references(),
            "diary": {"submission_id": 2, "entries": [
                {"seq": 3, "date": "1700-03-10", "paragraphs": paragraphs()},
                {"seq": 4, "date": "1700-04-10", "paragraphs": paragraphs()},
                {"date": "1700-05", "paragraphs": paragraphs()}]}}


class ChronologicalMerge(unittest.TestCase):

    def run_enrich(self, bundle, payload, sid=50):
        return A.assemble_enrich(copy.deepcopy(bundle), payload, {}, {**PROV, "submission_id": sid},
                                 submission_id=sid)

    def test_owner_example_ten_stops_two_new_become_3_and_4_old_3_and_4_become_5_and_6(self):
        bundle = ten_stop_bundle()
        # Two stops between Bergen (1700-02-10) and Cadiz (1700-03-10).
        payload = _enrichment(_sub(1, "Kinsale", "1700-02-20"), _sub(2, "Lisbon", "1700-03-01"),
                              diary={"entries": [{"seq": 2, "date": "1700-03-01", "paragraphs": paragraphs()}],
                                     "supersedes": 2})
        res = self.run_enrich(bundle, payload)
        self.assertTrue(res.ok, res.refusals)
        wps = res.bundle["waypoints"]
        self.assertEqual([w["seq"] for w in wps], list(range(1, 13)))
        self.assertEqual([w["place_historical"] for w in wps],
                         ["Alderney", "Bergen", "Kinsale", "Lisbon", "Cadiz", "Dakar", "Elmina",
                          "Fernando", "Gorée", "Havana", "Ilheus", "Jamestown"])
        self.assertEqual(res.old_to_new, {1: 1, 2: 2, 3: 5, 4: 6, 5: 7, 6: 8, 7: 9, 8: 10, 9: 11, 10: 12})
        self.assertEqual(res.seq_map, {1: 3, 2: 4})
        self.assertEqual(res.inserted, [3, 4])
        # Every row carries its OWN stop's data after the move (no row took
        # another stop's event, as the old upsert-by-seq would have).
        for w in wps:
            if w["place_historical"] in TEN_PLACES:
                self.assertEqual(w["event"], f"event of {w['place_historical']}")
                self.assertEqual(w["latitude"], float(TEN_PLACES.index(w["place_historical"]) + 1))
        prov = res.bundle["provenance"]
        self.assertEqual(prov[0]["waypoints"], [1, 2] + list(range(5, 13)))     # 3,4 moved to 5,6
        self.assertEqual(prov[1]["waypoints"], [5, 6, 11])
        self.assertEqual(prov[2]["waypoints"], [3, 4])
        self.assertEqual(prov[2]["renumbered"], {str(o): o + 2 for o in range(3, 11)})
        self.assertNotIn("order_uncertain", prov[2])
        # The superseding diary's anchor is translated through sub_to_bundle.
        self.assertEqual(res.bundle["diary"]["entries"][0]["seq"], 4)
        self.assertEqual(A.validate_bundle(res.bundle, mode="enrich", touched_seqs=res.touched_seqs), [])

    def test_an_existing_diary_not_replaced_is_remapped(self):
        res = self.run_enrich(ten_stop_bundle(), _enrichment(_sub(1, "Kinsale", "1700-02-20"),
                                                             _sub(2, "Lisbon", "1700-03-01")))
        self.assertTrue(res.ok, res.refusals)
        self.assertEqual([e.get("seq") for e in res.bundle["diary"]["entries"]], [5, 6, None])
        cadiz = res.bundle["waypoints"][4]
        self.assertEqual((cadiz["seq"], cadiz["place_historical"]), (5, "Cadiz"))

    def test_gazetteer_visits_follow_the_renumbering(self):
        res = self.run_enrich(ten_stop_bundle(), _enrichment(_sub(1, "Kinsale", "1700-02-20"),
                                                             _sub(2, "Lisbon", "1700-03-01")))
        gaz = {"places": [
            {"qid": "Q1", "visits": [{"voyage": "testvoy-1700", "seq": 3, "called_it": "Cadiz"},
                                     {"voyage": "other-1600", "seq": 3, "called_it": "Cadiz"}]},
            {"qid": "Q2", "visits": [{"voyage": "testvoy-1700", "seq": 4, "called_it": "Dakar"}]},
            {"qid": "Q3", "visits": [{"voyage": "testvoy-1700", "seq": 1, "called_it": "Alderney"}]}]}
        before = copy.deepcopy(gaz)
        out, moved = A.remap_gazetteer(gaz, "testvoy-1700", res.old_to_new)
        self.assertEqual(gaz, before)                      # pure
        self.assertEqual(moved, 2)
        key = {f"{v['voyage']}:{v['seq']}": v["called_it"] for p in out["places"] for v in p["visits"]}
        self.assertEqual(key, {"testvoy-1700:5": "Cadiz", "other-1600:3": "Cadiz",
                               "testvoy-1700:6": "Dakar", "testvoy-1700:1": "Alderney"})
        for name, seq in (("Cadiz", 5), ("Dakar", 6), ("Alderney", 1)):
            self.assertEqual(res.bundle["waypoints"][seq - 1]["place_historical"], name)

    def test_db_pointer_updates_move_only_the_renumbered_stops_in_one_statement_per_table(self):
        stmts = A.seq_pointer_updates("testvoy-1700", {1: 1, 2: 2, 3: 5, 4: 6, 5: 7})
        self.assertEqual(len(stmts), 2)
        for sql, params in stmts:
            self.assertIn("unnest(%s::int[], %s::int[])", sql)
            self.assertEqual(params, ([3, 4, 5], [5, 6, 7], "testvoy-1700"))
        self.assertIn("editorial_gaps", stmts[0][0])
        self.assertIn("source_proposal_intents", stmts[1][0])
        self.assertEqual(A.seq_pointer_updates("testvoy-1700", {1: 1, 2: 2}), [])

    def test_a_same_day_new_stop_goes_after_the_published_one(self):
        res = self.run_enrich(ten_stop_bundle(), _enrichment(_sub(1, "Kinsale", "1700-03-10")))
        names = [w["place_historical"] for w in res.bundle["waypoints"]]
        self.assertEqual(names[2:4], ["Cadiz", "Kinsale"])

    def test_before_the_first_and_after_the_last(self):
        res = self.run_enrich(ten_stop_bundle(), _enrichment(_sub(1, "Zanzibar", "1701"),
                                                             _sub(2, "Yarmouth", "1699-12-31")))
        self.assertTrue(res.ok, res.refusals)
        names = [w["place_historical"] for w in res.bundle["waypoints"]]
        self.assertEqual((names[0], names[-1]), ("Yarmouth", "Zanzibar"))
        self.assertEqual(res.old_to_new[1], 2)

    def test_an_undated_new_stop_is_refused_never_appended(self):
        for bad in (None, "", "spring 1700", "1700-13", "1700-02-30", "about 1700"):
            res = self.run_enrich(ten_stop_bundle(), _enrichment(_sub(1, "Kinsale", "1700-02-20"),
                                                                 _sub(2, "Nowhere", bad)))
            self.assertFalse(res.ok, bad)
            self.assertEqual(res.refusals[0].code, "undated_waypoint")
            self.assertIn("Nowhere", res.refusals[0].reason)
            self.assertEqual(res.refusals[0].detail["submission_seqs"], [2])
        with self.assertRaises(SystemExit):           # the script's path refuses too
            OLD.apply_waypoint_enrichment(ten_stop_bundle(), _enrichment(_sub(1, "Nowhere", None)), {})

    def test_an_undated_stop_that_matches_a_published_one_is_not_a_new_stop_and_is_fine(self):
        # A match needs a date (find_existing_match_index), so an undated
        # submission stop can never match: it is new, and refused. Pinned so
        # nobody "fixes" matching by letting undated stops through.
        res = self.run_enrich(ten_stop_bundle(), _enrichment(_sub(1, "Cadiz", None)))
        self.assertEqual(res.refusals[0].code, "undated_waypoint")

    def test_a_pure_enrichment_renumbers_nothing(self):
        bundle = ten_stop_bundle()
        res = self.run_enrich(bundle, _enrichment(_sub(1, "Cadiz", "1700-03-11", text="More at Cadiz.")))
        self.assertTrue(res.ok, res.refusals)
        self.assertEqual([w["seq"] for w in res.bundle["waypoints"]], list(range(1, 11)))
        self.assertEqual(res.inserted, [])
        self.assertNotIn("renumbered", res.bundle["provenance"][-1])
        self.assertEqual(res.bundle["provenance"][:2], bundle["provenance"])
        self.assertIn("More at Cadiz.", res.bundle["waypoints"][2]["event"])

    def test_published_order_is_never_repaired_and_the_disorder_is_recorded(self):
        bundle = ten_stop_bundle()
        bundle["waypoints"][4]["arrival_date"] = "1699-01-01"     # Elmina, published out of order
        res = self.run_enrich(bundle, _enrichment(_sub(1, "Kinsale", "1700-07-20")))
        self.assertTrue(res.ok, res.refusals)
        names = [w["place_historical"] for w in res.bundle["waypoints"]]
        self.assertEqual(names[:7], TEN_PLACES[:7])                   # published order kept
        self.assertEqual(names[7], "Kinsale")                         # after Gorée (07-10)
        self.assertIn("existing_out_of_order", [d.name for d in res.decisions])

    def test_a_stop_that_contradicts_published_dates_wherever_it_goes_is_flagged(self):
        bundle = ten_stop_bundle()
        bundle["waypoints"][1]["arrival_date"] = "1700-09-01"     # Bergen published "after" Havana
        res = self.run_enrich(bundle, _enrichment(_sub(1, "Kinsale", "1700-05-20")))
        self.assertTrue(res.ok, res.refusals)
        self.assertIn("chronology_conflict", [d.name for d in res.decisions])
        self.assertEqual([w["place_historical"] for w in res.bundle["waypoints"]][:2], ["Alderney", "Bergen"])

    def test_an_undated_published_neighbour_makes_the_order_uncertain(self):
        bundle = ten_stop_bundle()
        bundle["waypoints"][2]["arrival_date"] = None              # Cadiz: legacy, no date
        res = self.run_enrich(bundle, _enrichment(_sub(1, "Kinsale", "1700-03-20")))
        self.assertTrue(res.ok, res.refusals)
        names = [w["place_historical"] for w in res.bundle["waypoints"]]
        self.assertEqual(names[1:4], ["Bergen", "Kinsale", "Cadiz"])  # directly after Bergen
        self.assertEqual(res.bundle["provenance"][-1]["order_uncertain"], [{"seq": 3, "with": [4]}])

    def test_new_stops_that_share_a_slot_are_ordered_by_date_not_by_submission_order(self):
        res = self.run_enrich(ten_stop_bundle(), _enrichment(_sub(1, "Lisbon", "1700-03-01"),
                                                             _sub(2, "Kinsale", "1700-02-20")))
        self.assertEqual([w["place_historical"] for w in res.bundle["waypoints"]][2:4], ["Kinsale", "Lisbon"])
        self.assertEqual(res.seq_map, {1: 4, 2: 3})

    def test_a_bundle_whose_provenance_names_a_stage_it_does_not_have_is_refused_before_renumbering(self):
        bundle = ten_stop_bundle()
        bundle["provenance"][1]["waypoints"] = [3, 44]
        res = self.run_enrich(bundle, _enrichment(_sub(1, "Kinsale", "1700-02-20")))
        self.assertEqual(res.refusals[0].code, "unmapped_seq_reference")
        self.assertIn("provenance_anchor", [r.code for r in A.validate_bundle(bundle, mode="enrich")])

    def test_the_input_bundle_is_not_mutated(self):
        bundle = ten_stop_bundle()
        before = copy.deepcopy(bundle)
        self.run_enrich(bundle, _enrichment(_sub(1, "Kinsale", "1700-02-20")))
        A.merge_waypoints(bundle, _enrichment(_sub(1, "Kinsale", "1700-02-20")), {})
        self.assertEqual(bundle, before)

    def test_republishing_the_same_enrichment_is_a_no_op_for_numbering(self):
        payload = _enrichment(_sub(1, "Kinsale", "1700-02-20"), _sub(2, "Lisbon", "1700-03-01"))
        first = self.run_enrich(ten_stop_bundle(), payload)
        again = A.merge_waypoints(first.bundle, payload, {})
        self.assertEqual(again.inserted, [])
        self.assertEqual(again.renumbered, {})

    def test_generic_feature_words_are_not_a_shared_place_name(self):
        maouna = {"place_historical": "Maouna (Tutuila), Navigator Islands", "place_modern": "Tutuila, American Samoa",
                  "arrival_date": "1787-12-09", "departure_date": "1787-12-14"}
        tonga = {"place_historical": "Friendly Islands (Tongataboo, Vavao)", "place_modern": "Tonga",
                 "arrival_date": "1787-12"}
        self.assertIsNone(A.find_existing_match_index(tonga, [maouna]))
        same = dict(tonga, place_historical="Maouna (Navigator Islands)")
        self.assertEqual(A.find_existing_match_index(same, [maouna]), 0)


def laperouse_payload():
    """topic 14's dossier waypoints (editorial_results, read SELECT-only on
    2026-11-29) mapped into the waypoint-enrichment shape. The dossier ->
    submission compiler does not exist yet; this is the mapping it needs:
    `sequence` -> `seq`, `event` -> the first claim, `source_ids` -> the
    claim's evidence title. No quotations, so no spans."""
    out = []
    for w in load("laperouse_topic14_dossier_waypoints.json"):
        out.append({"seq": w["sequence"], "place_historical": w["place_historical"],
                    "place_modern": w["place_modern"], "latitude": w["latitude"],
                    "longitude": w["longitude"], "arrival_date": w["arrival_date"],
                    "date_note": w.get("date_note"), "confidence": w.get("confidence"),
                    "claims": [{"text": w["event"],
                                "evidence": {"source_title": ", ".join(w.get("source_ids") or [])}}]})
    return _enrichment(*out) | {"meta": {"type": "waypoint-enrichment", "target_voyage": "boussole-1785"}}


class LaPerouse(unittest.TestCase):
    """The real case: data/laperouse.json (11 stops, Brest -> Vanikoro) and
    the dossier's 7 candidates."""

    def setUp(self):
        self.bundle = load("laperouse_bundle.json")
        self.res = A.assemble_enrich(copy.deepcopy(self.bundle), laperouse_payload(), {},
                                     {**PROV, "submission_id": 140}, submission_id=140)

    def test_merged_order(self):
        self.assertTrue(self.res.ok, self.res.refusals)
        got = [(w["seq"], w["place_historical"].split(",")[0].split(" (")[0])
               for w in self.res.bundle["waypoints"]]
        self.assertEqual(got, [
            (1, "Brest"), (2, "Concepción"), (3, "Easter Island"), (4, "Sandwich Islands"),
            (5, "Port des Français"), (6, "Monterey"), (7, "Macao"),
            (8, "Baie de Langle"), (9, "Baie de Castries"),
            (10, "Petropavlovsk"), (11, "Maouna"),
            (12, "Friendly Islands"), (13, "Norfolk Island"),
            (14, "Botany Bay"), (15, "Mannicolo")])

    def test_three_dossier_stops_enrich_published_ones_four_are_new(self):
        by_sub = {s["seq"]: (w["seq"], new) for s, w, new in self.res.matches}
        self.assertEqual(by_sub, {13: (9, True), 14: (8, True), 15: (10, False), 16: (11, False),
                                  17: (12, True), 18: (13, True), 19: (14, False)})
        wps = self.res.bundle["waypoints"]
        for seq, original in ((10, 8), (11, 9), (14, 10)):
            orig = self.bundle["waypoints"][original - 1]
            self.assertEqual((wps[seq - 1]["latitude"], wps[seq - 1]["arrival_date"]),
                             (orig["latitude"], orig["arrival_date"]))      # its own row, moved
            self.assertTrue(wps[seq - 1]["event"].startswith(orig["event"]))  # enriched, not replaced

    def test_castries_langle_and_tonga_maouna_are_flagged_uncertain(self):
        prov = self.res.bundle["provenance"][-1]
        self.assertEqual(prov["order_uncertain"], [{"seq": 9, "with": [8]}, {"seq": 12, "with": [11]}])
        self.assertEqual(prov["renumbered"], {"8": 10, "9": 11, "10": 14, "11": 15})
        reasons = [d.reason for d in self.res.decisions if d.name == "order_uncertain"]
        self.assertTrue(any("Castries" in r and "Langle" in r for r in reasons))

    def test_validates(self):
        self.assertEqual(A.validate_bundle(self.res.bundle, mode="enrich",
                                           touched_seqs=self.res.touched_seqs), [])



class ReviewRound1(unittest.TestCase):
    """Findings of the adversarial review of PR #151."""

    def merge(self, bundle, *stops):
        return A.merge_waypoints(copy.deepcopy(bundle), _enrichment(*stops), {})

    # B2 — undated published neighbours must not send a stop to the start
    def test_undated_leading_stops_do_not_pull_a_new_stop_to_the_start(self):
        b = ten_stop_bundle()
        for i in (0, 1):
            b["waypoints"][i]["arrival_date"] = None          # Alderney, Bergen: undated
        m = self.merge(b, _sub(1, "Kinsale", "1700-02-20"))      # before Cadiz (03-10)
        names = [w["place_historical"] for w in m.bundle["waypoints"]]
        self.assertEqual(names[:4], ["Alderney", "Bergen", "Kinsale", "Cadiz"])   # not seq 1
        self.assertEqual(m.order_uncertain, [{"seq": 3, "with": [1, 2]}])

    def test_xuanzang_return_dated_6451_is_refused_not_placed(self):
        b = json.loads((ROOT / "data" / "xuanzang-629.json").read_text(encoding="utf-8"))
        m = self.merge(b, _sub(15, "Chang'an return", "6451-01-07"))
        self.assertEqual([r.code for r in m.refusals], ["date_outside_voyage"])
        self.assertIn("6451-01-07", m.refusals[0].reason)
        ok = self.merge(b, _sub(15, "Chang'an return", "0645-01-07"))
        self.assertFalse([r for r in ok.refusals if r.code == "date_outside_voyage"])

    def test_leo_africanus_real_bundle_new_stop_lands_mid_voyage(self):
        m = self.merge(json.loads((ROOT / "data" / "leoafricanus-1510.json").read_text(encoding="utf-8")),
                       _sub(1, "Ouadane", "1513"))
        self.assertFalse(m.refusals)
        self.assertEqual(m.inserted, [11])                      # after Tunis c.1513, not seq 1
        self.assertEqual(m.bundle["waypoints"][9]["place_historical"], "Tunis")

    def test_cortes_undated_stop_in_the_middle(self):
        m = self.merge(json.loads((ROOT / "data" / "cortes.json").read_text(encoding="utf-8")),
                       _sub(1, "Chalco", "1520-01"))
        names = [w["place_historical"] for w in m.bundle["waypoints"]]
        self.assertEqual(m.inserted, [11])
        self.assertTrue(names[9].startswith("Iztapalapan"))
        self.assertEqual(m.bundle["waypoints"][11]["arrival_date"], None)  # the undated Mexico, after it
        self.assertEqual(m.order_uncertain, [{"seq": 11, "with": [12]}])

    def test_a_voyage_with_no_dated_stop_cannot_be_merged_into(self):
        b = ten_stop_bundle()
        for w in b["waypoints"]:
            w["arrival_date"] = None
        m = self.merge(b, _sub(1, "Kinsale", "1700-02-20"))
        self.assertEqual(m.refusals[0].code, "unplaceable_waypoint")

    # M4 — names made only of feature words
    def test_a_feature_word_only_name_still_matches_itself_and_by_position(self):
        bay = {"place_historical": "Bay of Islands", "place_modern": None, "latitude": -35.2,
               "longitude": 174.15, "arrival_date": "1769-11-29", "departure_date": "1769-12-05"}
        self.assertEqual(A.find_existing_match_index(
            {"place_historical": "Bay of Islands", "arrival_date": "1769-12-01"}, [bay]), 0)
        self.assertEqual(A.find_existing_match_index(
            {"place_historical": "Cape May", "latitude": -35.25, "longitude": 174.2,
             "arrival_date": "1769-12-01"}, [bay]), 0)                 # ~7 km away
        self.assertIsNone(A.find_existing_match_index(
            {"place_historical": "Cape May", "latitude": 38.93, "longitude": -74.9,
             "arrival_date": "1769-12-01"}, [bay]))
        self.assertIsNone(A.find_existing_match_index(                # distinct names still distinct
            {"place_historical": "Friendly Islands", "latitude": -21.1, "longitude": -175.2,
             "arrival_date": "1769-12-01"}, [bay]))

    # M5 — space and off-Earth voyages
    def test_space_and_moon_voyages_refuse_new_stops(self):
        for f in ("voyager2.json", "apollo-11.json"):
            b = json.loads((ROOT / "data" / f).read_text(encoding="utf-8"))
            m = self.merge(b, _sub(1, "Somewhere", "1978-06-15"))
            self.assertEqual(m.refusals[0].code, "non_earth_voyage", f)
        b = json.loads((ROOT / "data" / "voyager2.json").read_text(encoding="utf-8"))
        res = A.assemble_enrich(b, {"meta": {"type": "waypoint-enrichment"}, "waypoints": []}, {},
                                {**PROV, "submission_id": 999}, submission_id=999)
        self.assertTrue(res.ok)                                    # sections-only stays allowed

    def test_a_new_stop_without_a_position_is_refused(self):
        m = self.merge(ten_stop_bundle(), _sub(1, "Kinsale", "1700-02-20", latitude=None))
        self.assertEqual(m.refusals[0].code, "waypoint_without_position")

    # M7 — ancient and approximate dates
    def test_ancient_ranges_and_circa_dates_parse(self):
        d = A._date_bounds
        self.assertEqual(d("399"), (date(399, 1, 1), date(399, 12, 31)))
        self.assertEqual(d("629-630"), (date(629, 1, 1), date(630, 12, 31)))
        self.assertEqual(d("400-12"), (date(400, 12, 1), date(400, 12, 31)))     # a month
        self.assertEqual(d("1345-1346"), (date(1345, 1, 1), date(1346, 12, 31)))
        self.assertEqual(d("c. 1512"), (date(1511, 1, 1), date(1513, 12, 31)))
        self.assertEqual(d("c.1512"), d("c. 1512"))
        for bad in ("1346-1345", "1345-13", "0", "c.", "spring 1700"):
            self.assertIsNone(d(bad), bad)

    def test_faxian_and_xuanzang_accept_a_new_stop(self):
        for f, stop in (("faxian-399.json", _sub(1, "Khotan", "401")),
                        ("xuanzang-629.json", _sub(1, "Kucha", "630"))):
            m = self.merge(json.loads((ROOT / "data" / f).read_text(encoding="utf-8")), stop)
            self.assertFalse(m.refusals, f)
            self.assertEqual(len(m.inserted), 1, f)

    def test_every_published_date_now_parses(self):
        unparsed = []
        for f in sorted((ROOT / "data").glob("*.json")):
            try:
                b = json.loads(f.read_text(encoding="utf-8"))
            except ValueError:
                continue
            if isinstance(b, dict):
                unparsed += [(f.name, w.get("arrival_date")) for w in b.get("waypoints") or []
                             if w.get("arrival_date") and A._date_bounds(w["arrival_date"]) is None]
        self.assertEqual(unparsed, [])

    # LOW — order_uncertain of an earlier entry follows a later renumbering
    def test_an_earlier_order_uncertain_is_remapped_by_a_later_renumbering(self):
        r1 = A.assemble_enrich(ten_stop_bundle(), _enrichment(_sub(1, "Kinsale", "1700-03")), {},
                               {**PROV, "submission_id": 60}, submission_id=60)
        first = r1.bundle["provenance"][-1]
        r2 = A.assemble_enrich(r1.bundle, _enrichment(_sub(1, "Yarmouth", "1699-12-01")), {},
                               {**PROV, "submission_id": 61}, submission_id=61)
        again = r2.bundle["provenance"][-2]
        self.assertEqual(again["renumbered"], first["renumbered"])          # history untouched
        self.assertEqual(again["waypoints"], [s + 1 for s in first["waypoints"]])
        self.assertTrue(first["order_uncertain"])
        self.assertEqual(again["order_uncertain"],
                         [{"seq": u["seq"] + 1, "with": [x + 1 for x in u["with"]]}
                          for u in first["order_uncertain"]])

    # B1 support — which renumberings the database has not taken yet
    def test_pending_renumbering_reads_the_database_state(self):
        b0 = ten_stop_bundle()
        b1 = A.assemble_enrich(b0, _enrichment(_sub(1, "Kinsale", "1700-02-20")), {},
                               {**PROV, "submission_id": 60}, submission_id=60).bundle
        b2 = A.assemble_enrich(b1, _enrichment(_sub(1, "Azores", "1700-01-20")), {},
                               {**PROV, "submission_id": 61}, submission_id=61).bundle
        rows = lambda b: [{k: w.get(k) for k in ("seq", "latitude", "longitude", "place_historical",
                                                 "place_modern")} for w in b["waypoints"]]
        self.assertEqual(A.pending_renumbering(rows(b2), b2), {"old_to_new": {}, "submission_ids": []})
        p1 = A.pending_renumbering(rows(b1), b2)
        self.assertEqual(p1["submission_ids"], [61])
        p0 = A.pending_renumbering(rows(b0), b2)
        self.assertEqual(p0["submission_ids"], [60, 61])
        self.assertEqual(p0["old_to_new"][3], 5)                              # Cadiz
        drifted = rows(b0)
        drifted[2].update(latitude=99.0, place_historical="Elsewhere")
        self.assertIsNone(A.pending_renumbering(drifted, b2))
        self.assertEqual(A.translate_seq(3, [{3: 4}, {4: 5}]), 5)



class PendingRenumberingExhaustive(unittest.TestCase):
    """Re-review N1: the empty map won whenever a new stop shared its name or
    position with the stop it was inserted before (a return to the home port;
    Magellan's two Rio de Janeiro calls), so a load moved no pointer. Every
    bundle in data/, every insertion position, the new stop a twin of its
    next AND of its previous neighbour: the plan must be exactly right."""

    def rows(self, wps):
        return [{k: w.get(k) for k in ("seq", "latitude", "longitude", "place_historical",
                                       "place_modern", "body")} for w in wps]

    def test_every_bundle_every_position_every_twin(self):
        wrong, checked = [], 0
        for f in sorted((ROOT / "data").glob("*.json")):
            try:
                b = json.loads(f.read_text(encoding="utf-8"))
            except ValueError:
                continue
            if not isinstance(b, dict) or not b.get("waypoints"):
                continue
            before = [dict(w) for w in b["waypoints"]]
            n = len(before)
            for p in range(n + 1):
                for twin_of in (p, p - 1):
                    if not 0 <= twin_of < n:
                        continue
                    twin = {**before[twin_of], "id": 99999}
                    after = [dict(w) for w in before[:p]] + [twin] + [dict(w) for w in before[p:]]
                    true_map = {}
                    for i, w in enumerate(after, 1):
                        if w is not twin and w["seq"] != i:
                            true_map[w["seq"]] = i
                        w["seq"] = i
                    entry = {"submission_id": 900, "type": "waypoint-enrichment",
                             "waypoints": [p + 1], "inserted": [p + 1]}
                    if true_map:
                        entry["renumbered"] = {str(o): v for o, v in true_map.items()}
                    bundle = {**b, "waypoints": after,
                              "provenance": A.normalize_provenance(b.get("provenance")) + [entry]}
                    want = ({"old_to_new": true_map, "submission_ids": [900]} if true_map
                            else {"old_to_new": {}, "submission_ids": []})
                    got = A.pending_renumbering(self.rows(before), bundle)
                    if got != want:
                        wrong.append((f.name, p, twin_of, got))
                    if A.pending_renumbering(self.rows(after), bundle) != {"old_to_new": {}, "submission_ids": []}:
                        wrong.append((f.name, p, twin_of, "reload moved something"))
                    checked += 1
        self.assertGreater(checked, 900)
        self.assertEqual(wrong, [], f"{len(wrong)} wrong of {checked}: {wrong[:5]}")

    def test_two_numberings_that_both_fit_are_refused_as_ambiguous(self):
        # Two renumbering entries from before `inserted` existed leave the
        # counts unknown; with indistinguishable stops both earlier numberings
        # fit the rows, and nothing tells them apart.
        wps = [{"seq": i, "place_historical": "Brest", "latitude": 1.0, "longitude": 1.0}
               for i in range(1, 5)]
        bundle = {"waypoints": wps, "provenance": [
            {"submission_id": 900, "type": "waypoint-enrichment", "renumbered": {"2": 3}},
            {"submission_id": 901, "type": "waypoint-enrichment", "renumbered": {"3": 4}}]}
        got = A.pending_renumbering(self.rows(wps[:2]), bundle)
        self.assertIn(A.AMBIGUOUS, got)


if __name__ == "__main__":
    unittest.main()
