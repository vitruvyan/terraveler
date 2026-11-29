#!/usr/bin/env python3
"""The waypoint-enrichment merge logic, pinned without a database.

    python3 -m unittest test_publish_submission -v          (from scripts/)

Mirrors test_embed_published.py's approach: the functions under test here
(find_existing_match_index, merge_enrichment_waypoint,
new_enrichment_waypoint, apply_waypoint_enrichment, resolve_data_file) are
either pure or read-only against the checked-out repo, so none of this needs
Postgres or the git-writing half of main() (fetch_submission,
record_publication, run_embed) that scripts/test_publisher.py-style
database-backed tests would exist for instead.

What matters most here is the bug this suite exists to pin: submission #97
(Aotourou's own itinerary, grafted onto boudeuse-1766) numbers its own
waypoints 1..8, which collide by pure coincidence with the target bundle's
existing seq 1..15 while describing almost entirely different stops — seq 1
is Tahiti in the submission and Brest in the bundle. A matcher that trusted
seq equality would silently overwrite Brest with Tahiti. The one this module
ships trusts place + date instead, and an earlier version of it had its own
near-miss: "Paris, France" and "Saint-Malo, France" share nothing but a
country, and briefly matched on that alone until place_modern's trailing
region got stripped before tokenizing — TestPlaceMatching pins that fix too.
"""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import types
import unittest
from pathlib import Path

import publish_submission as P


class DateBounds(unittest.TestCase):

    def test_a_full_date_is_its_own_lower_and_upper_bound(self):
        lo, hi = P._date_bounds("1768-04-06")
        self.assertEqual((str(lo), str(hi)), ("1768-04-06", "1768-04-06"))

    def test_month_only_spans_the_whole_month(self):
        lo, hi = P._date_bounds("1769-03")
        self.assertEqual((str(lo), str(hi)), ("1769-03-01", "1769-03-31"))

    def test_garbage_does_not_parse(self):
        self.assertIsNone(P._date_bounds("not a date"))
        self.assertIsNone(P._date_bounds(None))
        self.assertIsNone(P._date_bounds(""))


class DatesClose(unittest.TestCase):

    def test_within_the_existing_stay_matches(self):
        # boudeuse-1766 seq 6: arrived Tahiti 1768-04-06, sailed 1768-04-16.
        # Submission #97's own seq 1 places the Aotourou episode at
        # 1768-04-15 — inside that window, with room to spare.
        self.assertTrue(P._dates_close("1768-04-15", "1768-04-06", "1768-04-16"))

    def test_a_different_year_is_never_close(self):
        # boudeuse-1766 seq 13 (Isle de France, arrived 1768-11-08) versus
        # submission #97 seq 7 (also "Isle de France" historically, but
        # 1770-10-23) — same name, two years apart. This is the pairing that
        # would falsely merge Aotourou's 1770 return stop into the ship's own
        # 1768 layover if date alone were trusted without the place check,
        # or vice versa if place alone were trusted without this one.
        self.assertFalse(P._dates_close("1770-10-23", "1768-11-08", "1768-12-22"))

    def test_no_departure_still_gets_a_small_buffer(self):
        self.assertTrue(P._dates_close("1769-03-18", "1769-03-16", None))
        self.assertFalse(P._dates_close("1769-04-01", "1769-03-16", None))

    def test_unparseable_dates_never_match(self):
        self.assertFalse(P._dates_close(None, "1768-04-06", "1768-04-16"))
        self.assertFalse(P._dates_close("1768-04-15", None, None))


class PlaceMatching(unittest.TestCase):

    def test_shared_city_overlaps(self):
        self.assertTrue(P._modern_tokens("Jakarta, Indonesia") & P._modern_tokens("Jakarta, Indonesia"))

    def test_shared_country_alone_does_not_overlap(self):
        # The bug this test pins: two different French waypoints must not
        # match on "France" alone once the trailing region is stripped.
        self.assertFalse(P._modern_tokens("Paris, France") & P._modern_tokens("Saint-Malo, France"))

    def test_historical_names_are_not_region_stripped(self):
        # place_historical has no "<place>, <region>" convention (free-form
        # names like "Isle de France"), so it is tokenized whole.
        self.assertTrue(P._historical_tokens("Isle de France") & P._historical_tokens("Isle de France"))

    def test_generic_geography_words_are_stopped_but_a_shared_proper_name_is_not(self):
        # "Port" alone is filtered — but "Louis" is a specific enough token
        # to survive, so "Port Louis" (Falklands) and "Port-Louis"
        # (Mauritius) DO share a token on place alone. This is exactly why
        # find_existing_match_index requires place AND date to agree: see
        # DatesClose.test_a_different_year_is_never_close, which is what
        # actually keeps these two apart in boudeuse-1766 (Falklands 1767 vs
        # Mauritius 1770) — not the place heuristic by itself.
        self.assertTrue(P._historical_tokens("Port Louis") & P._historical_tokens("Port-Louis"))
        self.assertNotIn("port", P._historical_tokens("Port Louis"))


BOUDEUSE = [
    {"id": 101, "seq": 1, "place_historical": "Brest (departure from Nantes)",
     "place_modern": "Brest, France", "arrival_date": "1766-11-21", "departure_date": "1766-12-05",
     "event": "Start of the expedition.", "diary_excerpt": "The 5th at noon we got under sail.",
     "diary_source_citation": "Bougainville (1772)", "diary_source_url": "https://example/1",
     "confidence": "certain"},
    {"id": 106, "seq": 6, "place_historical": "Taïti (New Cythera / Nouvelle-Cythère)",
     "place_modern": "Tahiti, French Polynesia", "arrival_date": "1768-04-06",
     "departure_date": "1768-04-16",
     "event": "Bougainville claimed the island for France.",
     "diary_excerpt": "I thought I was transported into the garden of Eden.",
     "diary_source_citation": "Bougainville (1772)", "diary_source_url": "https://example/2",
     "confidence": "certain"},
    {"id": 115, "seq": 15, "place_historical": "St. Maloes", "place_modern": "Saint-Malo, France",
     "arrival_date": "1769-03-16", "departure_date": None,
     "event": "Bougainville brought the Boudeuse home to Saint-Malo.",
     "diary_excerpt": "I entered it on the 16th in the afternoon.",
     "diary_source_citation": "Bougainville (1772)", "diary_source_url": "https://example/3",
     "confidence": "certain"},
]

BUNDLE = {"navigator": {"name": "Bougainville"},
          "voyage": {"slug": "boudeuse-1766", "title": "Test"},
          "waypoints": [dict(w) for w in BOUDEUSE]}

SUBMISSION_97_LIKE = {
    "waypoints": [
        {"seq": 1, "place_historical": "Taiti (Hitia'a)", "place_modern": "Hitia'a, Tahiti, French Polynesia",
         "arrival_date": "1768-04-15", "confidence": "certain",
         "claims": [{"text": "Ereti asked that Aotourou be allowed to sail with the French.",
                     "evidence": {"quote": "...", "source_title": "Bougainville (1772)",
                                  "source_url": "https://example/2"}}],
         "plates": [{"url": "https://example/plate1.jpg", "caption": "A plate"}]},
        {"seq": 4, "place_historical": "St. Maloes", "place_modern": "Saint-Malo, France",
         "arrival_date": "1769-03-16", "confidence": "certain",
         "claims": [{"text": "Aotourou arrived at Saint-Malo on 16 March 1769.",
                     "evidence": {"quote": "...", "source_title": "Wikipedia",
                                  "source_url": "https://example/wiki"}}]},
        # Paris: same month-ish as seq15's arrival but a different city —
        # must NOT merge into St. Maloes (the bug PlaceMatching pins).
        # (Positions added when the merge began refusing a new stop without
        # one: the database's waypoints_has_a_position would reject it.)
        {"seq": 5, "place_historical": "Paris", "place_modern": "Paris, France",
         "latitude": 48.8566, "longitude": 2.3522,
         "arrival_date": "1769-03", "confidence": "certain",
         "claims": [{"text": "Bougainville spared no expense for Aotourou's stay in Paris.",
                     "evidence": {}}]},
        # Madagascar: nowhere in the bundle at all — must append as new.
        {"seq": 8, "place_historical": "Fort Dauphin", "place_modern": "Tolanaro (Fort Dauphin), Madagascar",
         "latitude": -25.0319, "longitude": 46.9833,
         "arrival_date": "1771-11-06", "confidence": "certain",
         "claims": [{"text": "Aotourou died of smallpox at Fort Dauphin.", "evidence": {}}]},
    ]
}


class FindExistingMatchIndex(unittest.TestCase):

    def test_matches_the_right_existing_waypoint_despite_colliding_seq(self):
        # Submission seq 1 ("Tahiti") must match bundle seq 6 ("Tahiti"),
        # never bundle seq 1 ("Brest") even though both are numbered 1.
        sub = SUBMISSION_97_LIKE["waypoints"][0]
        idx = P.find_existing_match_index(sub, BOUDEUSE)
        self.assertEqual(BOUDEUSE[idx]["seq"], 6)

    def test_exact_place_and_date_match(self):
        sub = SUBMISSION_97_LIKE["waypoints"][1]  # Saint-Malo, seq 4
        idx = P.find_existing_match_index(sub, BOUDEUSE)
        self.assertEqual(BOUDEUSE[idx]["seq"], 15)

    def test_paris_does_not_match_saint_malo(self):
        sub = SUBMISSION_97_LIKE["waypoints"][2]  # Paris
        self.assertIsNone(P.find_existing_match_index(sub, BOUDEUSE))

    def test_a_place_absent_from_the_bundle_matches_nothing(self):
        sub = SUBMISSION_97_LIKE["waypoints"][3]  # Fort Dauphin, Madagascar
        self.assertIsNone(P.find_existing_match_index(sub, BOUDEUSE))

    def test_a_shared_place_token_three_years_apart_still_does_not_match(self):
        # "Port Louis" (Falklands) shares a token with "Port-Louis"
        # (Mauritius) — see PlaceMatching above — so the date check is the
        # only thing standing between this and a false merge.
        falklands = [{"seq": 3, "place_historical": "Isles Malouines (Falkland Islands), Port Louis",
                      "place_modern": "Falkland Islands (Port Louis, East Falkland)",
                      "arrival_date": "1767-03-23", "departure_date": "1767-06-02"}]
        sub = {"seq": 7, "place_historical": "Isle de France",
               "place_modern": "Port-Louis, Mauritius", "arrival_date": "1770-10-23"}
        self.assertIsNone(P.find_existing_match_index(sub, falklands))


class MergeEnrichmentWaypoint(unittest.TestCase):

    def test_new_claim_text_is_appended_not_replacing_the_existing_event(self):
        existing = dict(BOUDEUSE[1])  # Tahiti, seq 6
        sub = SUBMISSION_97_LIKE["waypoints"][0]
        notes = []
        out = P.merge_enrichment_waypoint(existing, sub, spans={}, notes=notes)
        self.assertIn("Bougainville claimed the island for France.", out["event"])
        self.assertIn("Ereti asked", out["event"])

    def test_an_existing_diary_excerpt_is_never_overwritten(self):
        existing = dict(BOUDEUSE[1])
        original_excerpt = existing["diary_excerpt"]
        sub = SUBMISSION_97_LIKE["waypoints"][0]
        # A verified span WOULD be available here...
        spans = {"1.1": {"reading_span": "A brand new quotation.", "source_url": "https://example/x"}}
        notes = []
        out = P.merge_enrichment_waypoint(existing, sub, spans, notes)
        # ...but the waypoint already has one, so it is left untouched.
        self.assertEqual(out["diary_excerpt"], original_excerpt)
        self.assertTrue(any("already carries a diary_excerpt" in n for n in notes))

    def test_plates_are_added_to_media_deduped_by_url(self):
        existing = dict(BOUDEUSE[1])
        sub = SUBMISSION_97_LIKE["waypoints"][0]
        notes = []
        out = P.merge_enrichment_waypoint(existing, sub, spans={}, notes=notes)
        self.assertEqual(len(out["media"]), 1)
        self.assertEqual(out["media"][0]["url"], "https://example/plate1.jpg")
        # Re-merging the same plate must not duplicate it.
        out2 = P.merge_enrichment_waypoint(out, sub, spans={}, notes=notes)
        self.assertEqual(len(out2["media"]), 1)

    def test_empty_fields_are_filled_but_populated_ones_are_never_clobbered(self):
        existing = {"seq": 20, "place_historical": None, "place_modern": "Somewhere",
                    "arrival_date": "1700-01-01", "date_note": None, "latitude": None,
                    "longitude": None, "event": None, "diary_excerpt": None,
                    "diary_source_citation": None, "diary_source_url": None}
        sub = {"seq": 20, "place_historical": "New Name", "place_modern": "Elsewhere",
               "arrival_date": "1701-01-01", "date_note": "a note", "latitude": 1.0,
               "longitude": 2.0, "claims": []}
        out = P.merge_enrichment_waypoint(existing, sub, spans={}, notes=[])
        self.assertEqual(out["place_historical"], "New Name")  # filled: was empty
        self.assertEqual(out["place_modern"], "Somewhere")     # kept: was populated
        self.assertEqual(out["date_note"], "a note")


class NewEnrichmentWaypoint(unittest.TestCase):

    def test_uses_only_the_first_claim_like_to_bundle_does_for_new_voyage(self):
        sub = {"seq": 8, "place_historical": "Fort Dauphin", "place_modern": "Madagascar",
               "arrival_date": "1771-11-06", "confidence": "certain",
               "claims": [{"text": "First claim.", "evidence": {"source_title": "S"}},
                          {"text": "Second claim, never used.", "evidence": {}}]}
        wp = P.new_enrichment_waypoint(sub, spans={}, seq=16, wp_id=116)
        self.assertEqual(wp["seq"], 16)
        self.assertEqual(wp["id"], 116)
        self.assertEqual(wp["event"], "First claim.")
        self.assertIsNone(wp["diary_excerpt"])  # no verified span supplied

    def test_a_verified_span_becomes_the_excerpt_never_the_typed_quote(self):
        sub = {"seq": 8, "claims": [{"text": "x", "evidence": {"quote": "typed by the contributor"}}]}
        spans = {"8.1": {"reading_span": "the actual source text", "raw_span": "raw"}}
        wp = P.new_enrichment_waypoint(sub, spans, seq=16, wp_id=116)
        self.assertEqual(wp["diary_excerpt"], "the actual source text")
        self.assertNotEqual(wp["diary_excerpt"], "typed by the contributor")


class ApplyWaypointEnrichment(unittest.TestCase):

    # BOUDEUSE is a sparse three-stop excerpt of the real bundle (seq 1, 6,
    # 15). These two tests used to pin the old rule — new stops appended as
    # 16/17, existing seqs untouched. The rule is now chronological insertion
    # with renumbering 1..n (owner's decision, 2026-11-29; see
    # publisher_assembly.merge_waypoints), so a sparse excerpt is compacted:
    # Brest 1, Tahiti 2, St. Maloes 3, then Paris 4 and Fort Dauphin 5 — both
    # later than every published stop, so still at the end.

    def test_full_submission_97_shape_matches_inserts_and_never_touches_unrelated_waypoints(self):
        bundle = {"navigator": {}, "voyage": {"slug": "boudeuse-1766"},
                  "waypoints": [dict(w) for w in BOUDEUSE]}
        new_bundle, notes, matches = P.apply_waypoint_enrichment(bundle, SUBMISSION_97_LIKE, spans={})
        by_place = {w["place_historical"]: w for w in new_bundle["waypoints"]}

        # Brest is wholly unrelated to submission seq 1 (Tahiti) and must be
        # untouched.
        self.assertEqual(by_place["Brest (departure from Nantes)"]["event"], "Start of the expedition.")
        # Tahiti picked up the new claim; Saint-Malo picked up its own.
        self.assertIn("Ereti asked", by_place["Taïti (New Cythera / Nouvelle-Cythère)"]["event"])
        self.assertIn("16 March 1769", by_place["St. Maloes"]["event"])

        # Paris and Fort Dauphin matched nothing and were inserted in date
        # order — after St. Maloes — with fresh bundle-scoped ids.
        self.assertEqual([w["place_historical"] for w in new_bundle["waypoints"]],
                         ["Brest (departure from Nantes)", "Taïti (New Cythera / Nouvelle-Cythère)",
                          "St. Maloes", "Paris", "Fort Dauphin"])
        self.assertEqual([w["seq"] for w in new_bundle["waypoints"]], [1, 2, 3, 4, 5])
        self.assertEqual({w["id"] for w in new_bundle["waypoints"][3:]}, {116, 117})

        new_flags = {sub["seq"]: is_new for sub, _, is_new in matches}
        self.assertEqual(new_flags, {1: False, 4: False, 5: True, 8: True})

    def test_existing_waypoints_are_never_reordered_and_keep_their_ids(self):
        bundle = {"navigator": {}, "voyage": {"slug": "boudeuse-1766"},
                  "waypoints": [dict(w) for w in BOUDEUSE]}
        new_bundle, _, _ = P.apply_waypoint_enrichment(bundle, SUBMISSION_97_LIKE, spans={})
        original_ids = [w["id"] for w in BOUDEUSE]
        kept = [w["id"] for w in new_bundle["waypoints"] if w["id"] in original_ids]
        self.assertEqual(kept, original_ids)          # same relative order, same identity


class NormalizeProvenance(unittest.TestCase):
    """The three shapes "provenance" has actually held in a checked-in bundle,
    reconciled to one. See the function's own docstring for why there are
    three rather than two."""

    def test_absent_becomes_an_empty_list(self):
        self.assertEqual(P.normalize_provenance(None), [])

    def test_a_lone_object_from_before_this_fix_becomes_a_one_item_list(self):
        block = {"ideator": "x", "submission_id": 24}
        self.assertEqual(P.normalize_provenance(block), [block])

    def test_a_list_passes_through_unchanged(self):
        entries = [{"submission_id": 1}, {"submission_id": 2}]
        self.assertEqual(P.normalize_provenance(entries), entries)


class ProvenanceAccumulation(unittest.TestCase):
    """Pins the bug this whole fix exists for: submission #97 (a
    waypoint-enrichment) had its provenance computed and printed, then
    dropped on the floor — apply_waypoint_enrichment() only ever touched
    "waypoints", and nothing wrote a "provenance" key into the merged
    bundle at all. This exercises the same append_provenance() +
    provenance_entry() calls publish_waypoint_enrichment() makes, against
    the real BUNDLE/SUBMISSION_97_LIKE fixtures above."""

    def test_a_bundle_with_no_prior_provenance_gets_a_one_entry_list(self):
        # BUNDLE, like the real bougainville.json before this fix, carries no
        # "provenance" key at all — it was authored outside the submission
        # pipeline, same as Bougainville's own original bundle.
        bundle = {k: v for k, v in BUNDLE.items() if k != "provenance"}
        provenance = {"ideator": "vitruvyan", "scribe_model": "deepseek", "carta_version": "0.7",
                      "date": "2026-09-24T00:00:00Z", "submission_id": 97}
        _, _, matches = P.apply_waypoint_enrichment(bundle, SUBMISSION_97_LIKE, spans={})
        touched = sorted({out_wp["seq"] for _, out_wp, _ in matches})
        entry = P.provenance_entry(provenance, "waypoint-enrichment", touched)
        result = P.append_provenance(bundle, entry)
        self.assertEqual(result, [{**provenance, "type": "waypoint-enrichment", "waypoints": touched}])
        # Same merge ApplyWaypointEnrichment.test_full_submission_97_shape_...
        # exercises: Tahiti and Saint-Malo are enriched, Paris and Fort
        # Dauphin inserted after them; the sparse excerpt is renumbered 1..5
        # (Tahiti 2, St. Maloes 3, Paris 4, Fort Dauphin 5). Brest (1)
        # matches nothing and stays out of the list.
        self.assertEqual(touched, [2, 3, 4, 5])

    def test_a_second_publication_is_appended_beside_the_first_not_over_it(self):
        first = {"ideator": "alice", "submission_id": 24, "type": "new-voyage", "waypoints": [1, 6, 15]}
        bundle = {**BUNDLE, "provenance": [first]}
        second = P.provenance_entry(
            {"ideator": "vitruvyan", "submission_id": 97, "carta_version": "0.7", "date": None},
            "waypoint-enrichment", [6, 16])
        result = P.append_provenance(bundle, second)
        self.assertEqual(result, [first, second])
        # Alice's original authorship is still the first entry, unshortened —
        # this is the data-loss the bug report was actually worried about.
        self.assertEqual(result[0]["ideator"], "alice")

    def test_a_pre_fix_lone_object_is_folded_into_the_list_rather_than_replaced(self):
        # The shape every bundle published between 6457eab and this fix was
        # left in: a single provenance object, not yet a list.
        legacy = {"ideator": "alice", "submission_id": 24}
        bundle = {**BUNDLE, "provenance": legacy}
        second = P.provenance_entry({"ideator": "bob", "submission_id": 97}, "waypoint-enrichment", [6])
        result = P.append_provenance(bundle, second)
        self.assertEqual(result, [legacy, second])


class PublishWaypointEnrichmentLaPerouse(unittest.TestCase):
    """The script's whole enrichment path on the real La Pérouse case, with
    data/ redirected to a temp copy and the database call replaced by a
    recorder — no file in the checkout and no database row is touched."""

    FIX = Path(__file__).resolve().parent.parent / "orchestration" / "fixtures"

    def payload(self):
        wps = json.loads((self.FIX / "laperouse_topic14_dossier_waypoints.json").read_text(encoding="utf-8"))
        return {"meta": {"type": "waypoint-enrichment", "target_voyage": "boussole-1785"},
                "waypoints": [{"seq": w["sequence"], "place_historical": w["place_historical"],
                               "place_modern": w["place_modern"], "latitude": w["latitude"],
                               "longitude": w["longitude"], "arrival_date": w["arrival_date"],
                               "confidence": w.get("confidence"),
                               "claims": [{"text": w["event"], "evidence": {}}]} for w in wps]}

    def run_script(self, dry_run):
        real = (P.ROOT, P.DATA, P.LIB_DATA_TS, P.record_publication)
        calls = []
        with tempfile.TemporaryDirectory() as d:
            data = Path(d) / "data"
            data.mkdir()
            # Frozen pre-publication data, not the live data/ files: once #113
            # was published the live bundle already holds these stops.
            for f, fix in (("laperouse.json", "laperouse_bundle.json"),
                           ("gazetteer.json", "laperouse_gazetteer.json")):
                (data / f).write_text((self.FIX / fix).read_text(encoding="utf-8"), encoding="utf-8")
            P.ROOT, P.DATA, P.LIB_DATA_TS = Path(d), data, Path(d) / "missing-data.ts"
            P.record_publication = lambda *a, **kw: calls.append((a, kw))
            args = types.SimpleNamespace(submission_id=140, dry_run=dry_run, no_embed=True)
            row = {"status": "approved", "target": "boussole-1785", "payload": self.payload()}
            prov = {"ideator": "x", "scribe_model": "m", "carta_version": "0.7", "date": None,
                    "submission_id": 140}
            out = io.StringIO()
            try:
                with contextlib.redirect_stdout(out):
                    P.publish_waypoint_enrichment(args, row, row["payload"]["meta"], {}, prov)
            finally:
                P.ROOT, P.DATA, P.LIB_DATA_TS, P.record_publication = real
            bundle = json.loads((data / "laperouse.json").read_text(encoding="utf-8"))
            gaz = json.loads((data / "gazetteer.json").read_text(encoding="utf-8"))
        return out.getvalue(), bundle, gaz, calls

    def test_a_real_run_writes_the_merged_bundle_the_remapped_gazetteer_and_the_pointer_map(self):
        printed, bundle, gaz, calls = self.run_script(dry_run=False)
        self.assertEqual(len(bundle["waypoints"]), 15)
        visits = {v["seq"]: v["called_it"] for p in gaz["places"] for v in p["visits"]
                  if v["voyage"] == "boussole-1785"}
        by_seq = {w["seq"]: w["place_historical"] for w in bundle["waypoints"]}
        for seq, called in visits.items():
            self.assertEqual(by_seq[seq], called, seq)          # every place still joins its own stop
        self.assertEqual(visits[14], "Botany Bay")
        self.assertEqual(len(calls), 1)                      # the audit row, nothing else
        self.assertNotIn("renumbered", calls[0][1])
        self.assertIn("order uncertain", printed)
        self.assertIn("NOT moved now", printed)
        self.assertEqual(bundle["provenance"][-1]["renumbered"], {"8": 10, "9": 11, "10": 14, "11": 15})

    def test_a_dry_run_writes_nothing(self):
        before = json.loads((self.FIX / "laperouse_bundle.json").read_text(encoding="utf-8"))
        printed, bundle, gaz, calls = self.run_script(dry_run=True)
        self.assertEqual(bundle, before)
        self.assertEqual(calls, [])
        self.assertIn("4 inserted -> 15 total", printed)

    def test_publishing_moves_no_database_pointer(self):
        """Pointers move only with the rows (load_bundles / waypoint_store):
        a discarded diff or a rerun publish must leave them where they are."""
        sent = []
        real = P.subprocess.run
        P.subprocess.run = lambda cmd, **kw: sent.append(cmd) or types.SimpleNamespace(returncode=0, stderr="")
        try:
            P.record_publication(140, "boussole-1785", "0.7", approved=True)
        finally:
            P.subprocess.run = real
        sql = sent[0][-1].lower()
        self.assertIn("insert into audit_log", sql)
        self.assertNotIn("update", sql)
        self.assertNotIn("editorial_gaps", sql)


class ResolveDataFile(unittest.TestCase):
    """Read-only against the checked-out repo — no writes, just the mapping."""

    def test_boudeuse_resolves_to_bougainville_json_despite_the_name_mismatch(self):
        path = P.resolve_data_file("boudeuse-1766")
        self.assertEqual(path.name, "bougainville.json")
        self.assertTrue(path.exists())

    def test_a_slug_lib_data_ts_and_every_data_file_agree_is_not_needed(self):
        path = P.resolve_data_file("cortes-1519")
        self.assertEqual(path.name, "cortes.json")

    def test_an_unknown_slug_refuses_rather_than_guessing(self):
        with self.assertRaises(SystemExit):
            P.resolve_data_file("no-such-voyage-slug-anywhere")


class LibDataVarName(unittest.TestCase):
    def test_hyphens_become_underscores(self):
        self.assertEqual(P.lib_data_var_name("verrazzano-1524", taken=set()), "verrazzano_1524")

    def test_a_digit_led_slug_gets_a_leading_underscore(self):
        # Not reachable through slugify() today (voyage names lead every
        # slug), but a valid identifier either way rather than a SyntaxError
        # nobody sees until `npm run build`.
        self.assertEqual(P.lib_data_var_name("1524-something", taken=set()), "_1524_something")

    def test_a_real_collision_refuses_rather_than_inventing_a_second_name(self):
        with self.assertRaises(SystemExit):
            P.lib_data_var_name("verrazzano-1524", taken={"verrazzano_1524"})


class WriteLibDataEntry(unittest.TestCase):
    """Isolated from the checked-out lib/data.ts by pointing P.LIB_DATA_TS at
    a throwaway copy of its real shape for the duration of each test."""

    FIXTURE = (
        'import { ATLAS, isVoyageSlug, type VoyageSlug } from "./voyages";\n'
        'import bougainville from "@/data/bougainville.json";\n'
        'import cortes from "@/data/cortes.json";\n'
        "\n"
        "const LOCAL: Record<VoyageSlug, unknown> = {\n"
        '  "boudeuse-1766": bougainville,\n'
        '  "cortes-1519": cortes,\n'
        "};\n"
        "\n"
        "export function knownVoyages() {}\n"
    )

    def setUp(self):
        import tempfile
        self.tmp = Path(tempfile.mkstemp(suffix=".ts")[1])
        self.tmp.write_text(self.FIXTURE, encoding="utf-8")
        self.original = P.LIB_DATA_TS
        P.LIB_DATA_TS = self.tmp

    def tearDown(self):
        P.LIB_DATA_TS = self.original
        self.tmp.unlink(missing_ok=True)

    def test_adds_the_import_after_the_last_data_import_and_the_local_entry(self):
        P.write_lib_data_entry("verrazzano-1524", "verrazzano-1524")
        text = self.tmp.read_text(encoding="utf-8")
        self.assertIn('import verrazzano_1524 from "@/data/verrazzano-1524.json";\n\nconst LOCAL', text)
        self.assertIn('"verrazzano-1524": verrazzano_1524,\n};', text)
        # The pre-existing entries must survive untouched.
        self.assertIn('"boudeuse-1766": bougainville,', text)
        self.assertIn('"cortes-1519": cortes,', text)

    def test_an_already_present_slug_is_left_untouched(self):
        P.write_lib_data_entry("cortes-1519", "cortes")
        text = self.tmp.read_text(encoding="utf-8")
        self.assertEqual(text, self.FIXTURE, "an existing entry must not be duplicated or rewritten")

    def test_the_stem_can_differ_from_the_slug(self):
        # data/bougainville.json holds voyage.slug boudeuse-1766 — the file
        # stem and the slug are not the same thing (resolve_data_file's own
        # docstring), so the import path must follow the stem, not the slug.
        P.write_lib_data_entry("boudeuse-2000", "some-other-file")
        text = self.tmp.read_text(encoding="utf-8")
        self.assertIn('import boudeuse_2000 from "@/data/some-other-file.json";', text)
        self.assertIn('"boudeuse-2000": boudeuse_2000,', text)


class RightsOnThePage(unittest.TestCase):
    """A quotation whose licence could not be read as open says so beside its
    citation — the reader is never left to assume an open licence."""

    EV = {"source_title": "Tekst X", "source_url": "https://www.dbnl.org/tekst/x"}

    def test_an_open_source_prints_its_citation_unchanged(self):
        self.assertEqual(P.citation_of(self.EV, {"reading_span": "q"}), "Tekst X")
        self.assertEqual(P.citation_of(self.EV, {"rights": {"profile": "open", "licence": "CC BY-SA"}}), "Tekst X")
        self.assertIsNone(P.rights_of({"reading_span": "q"}))

    def test_a_quote_only_source_says_so(self):
        span = {"rights": {"profile": "quote-only", "licence": None, "basis": "default"}}
        cite = P.citation_of(self.EV, span)
        self.assertTrue(cite.startswith("Tekst X ("))
        self.assertIn("rights not verified", cite)
        self.assertIn("Carta §3.2", cite)
        self.assertEqual(P.rights_of(span)["profile"], "quote-only")

    def test_a_quote_only_source_with_no_title_still_says_so(self):
        cite = P.citation_of({}, {"rights": {"profile": "quote-only"}})
        self.assertIn("ights not verified", cite)

    def test_the_new_voyage_bundle_carries_the_note_and_the_record(self):
        payload = {
            "meta": {"carta_version": "0.7"},
            "voyage": {"slug": "x-1500", "title": "X", "evidence_basis": "contemporary-journal",
                       "what_was_lost": "nothing"},
            "navigator": {"name": "N"},
            "waypoints": [{"seq": 1, "place_historical": "A", "place_modern": "A", "latitude": 1.0,
                           "longitude": 2.0, "arrival_date": "1500-01-01", "confidence": "certain",
                           "claims": [{"text": "t", "evidence": dict(self.EV, quote="q")}]}],
        }
        spans = {"1.1": {"reading_span": "q", "raw_span": "q", "transformations": [],
                         "rights": {"profile": "quote-only", "licence": None, "basis": "default"}}}
        prov = {"ideator": None, "scribe_model": None, "carta_version": "0.7"}
        wp = P.to_bundle(payload, spans, prov)["waypoints"][0]
        self.assertIn("rights not verified", wp["diary_source_citation"])
        self.assertEqual(wp["diary_source_rights"]["profile"], "quote-only")


if __name__ == "__main__":
    unittest.main()
