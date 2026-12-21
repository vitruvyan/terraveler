#!/usr/bin/env python3
"""Tests for the enrichment bridge, gate and publish step. Offline: the database is a fake.

    python3 -m unittest orchestration.test_enrichment

The Publisher half (target_seq, stage_already_filled, the auto-publisher's approve) runs through the
real Publisher graph on the published La Perouse bundle, with the same fakes test_publisher uses.
"""
from __future__ import annotations

import contextlib
import copy
import datetime
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from orchestration import test_publisher as TP                    # noqa: E402
from orchestration.motus.nodes import enrichment as E             # noqa: E402
from orchestration.motus.nodes import publisher as P              # noqa: E402
from orchestration.motus.nodes import publisher_assembly as A     # noqa: E402

BUNDLE = json.loads((TP.FIXTURES / "laperouse_bundle.json").read_text(encoding="utf-8"))
CID = "0a1b2c3d-1111-4222-8333-444455556666"
RSHA = "ab" * 32
SOURCE_URL = "https://www.gutenberg.org/files/1234/1234-h/1234-h.htm"
RECEIPT_TEXT = ("Chapter X. The frigates anchored in the Port des Francais on the second of July, "
                "and the officers went ashore at once. The bay was calm.")
QUOTE = "the officers went ashore at once"
CARTA = "0.10"


def stage_of(seq, **kw):
    w = next(dict(x) for x in BUNDLE["waypoints"] if x["seq"] == seq)
    w.setdefault("media", None)
    w.update(kw)
    return w


def image_item(**kw):
    item = {
        "kind": "commons-image", "consultation_id": CID, "title": "File:Monterey_1786_view.jpg",
        "page_url": "https://commons.wikimedia.org/wiki/File:Monterey_1786_view.jpg", "page_id": 5, "revision_id": 9,
        "image_url": "https://upload.wikimedia.org/wikipedia/commons/a/ab/Monterey_1786_view.jpg",
        "thumb_url": "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Monterey_1786_view.jpg/640px-x.jpg",
        "mime": "image/jpeg", "width": 800, "height": 600, "sha1": "c" * 40,
        "licence": {"class": "public_domain", "code": "pd", "short_name": "Public domain", "url": None,
                    "attribution_required": False},
        "artist": '<a href="//commons.wikimedia.org/wiki/User:X" title="User:X">Gaspard &amp; Sons</a>',
        "credit": "Own work", "date_original": "<time>1786</time>", "date_year": 1786,
        "object_name": "View of the presidio of Monterey", "description": "A view.",
        "source_response_sha256": RSHA, "injection_flag": False, "uploaded_at": "2026-01-15T08:00:00Z"}
    item.update(kw)
    return item


def span_item(**kw):
    item = {"kind": "span", "consultation_id": CID, "url": SOURCE_URL, "text": QUOTE,
            "start_offset": 10, "length": len(QUOTE), "source_offset": 0, "source_response_sha256": RSHA,
            "rights_class": "public_domain", "title": "Voyage de La Perouse", "injection_flag": False}
    item.update(kw)
    return item


def receipt(text=RECEIPT_TEXT, url=SOURCE_URL, tool="fetch_source_text", sha=RSHA):
    return {"id": CID, "tool": tool, "response_text": json.dumps({"url": url, "kind": "wikisource", "text": text}),
            "response_sha256": sha}


def delivery(cls, seq, item, did=11, **kw):
    d = {"id": did, "gap_id": 70 + did, "task_created_at": datetime.datetime(2026, 12, 1, tzinfo=datetime.timezone.utc), "declared_model": "an-external-model",
         "evidence": {"items": [item]}, "mcp_consultation_ids": [CID], "check_passed": True,
         "task_type": "find_image" if cls == "image" else "extract_passage", "origin": "published-gap",
         "contract": {"voyage": "boussole-1785", "waypoint_seq": seq,
                      "place_historical": stage_of(seq)["place_historical"],
                      "place_modern": stage_of(seq)["place_modern"], "arrival_date": stage_of(seq)["arrival_date"]}}
    d.update(kw)
    return d


DECISION = {"decision": "accepted", "actor": "crew-review:terraveler-reviewer", "review_delivery_id": 12}
GOOD_REVIEW = {"image_checks": {k: True for k in E.IMAGE_CHECKS}, "relevance": {"reason_code": "depicts_place"}}


def image_case(**kw):
    return delivery("image", 6, image_item(**kw))


def quotation_case(**kw):
    return delivery("quotation", 5, span_item(**kw))


# --------------------------------------------------------------------------- pure builder
class Plate(unittest.TestCase):
    def test_every_required_field_comes_from_the_item(self):
        plate, problems = E.plate_from_item(image_item())
        self.assertEqual(problems, [])
        self.assertEqual(plate, {
            "url": "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Monterey_1786_view.jpg/640px-x.jpg",
            "caption": "View of the presidio of Monterey", "credit": "Gaspard & Sons", "license": "Public domain",
            "source_url": "https://commons.wikimedia.org/wiki/File:Monterey_1786_view.jpg", "date": "1786",
            "receipt_id": CID, "receipt_sha256": RSHA})

    def test_caption_falls_back_to_the_title_and_credit_to_the_credit_line(self):
        plate, problems = E.plate_from_item(image_item(object_name=None, artist=None, credit="Library of Congress"))
        self.assertEqual(problems, [])
        self.assertEqual(plate["caption"], "Monterey 1786 view")
        self.assertEqual(plate["credit"], "Library of Congress")

    def test_a_missing_field_is_not_buildable_and_nothing_is_invented(self):
        for field in ("page_url", "date_original"):
            plate, problems = E.plate_from_item(image_item(**{field: None, "date_year": None}))
            self.assertTrue(problems, field)
        _, problems = E.plate_from_item(image_item(image_url=None, thumb_url=None))
        self.assertIn("missing:url", problems)
        _, problems = E.plate_from_item(image_item(artist=None, credit=None))
        self.assertIn("missing:credit", problems)
        _, problems = E.plate_from_item(image_item(licence={"class": "cc0"}))
        self.assertIn("missing:license", problems)
        _, problems = E.plate_from_item(image_item(consultation_id=None))
        self.assertIn("missing:receipt_id", problems)

    def test_a_date_too_long_for_the_field_uses_the_parsed_year_or_fails(self):
        long_date = "sometime in the first half of the eighteenth-century survey period"
        plate, problems = E.plate_from_item(image_item(date_original=long_date))
        self.assertEqual((plate["date"], problems), ("1786", []))
        _, problems = E.plate_from_item(image_item(date_original=long_date, date_year=None))
        self.assertIn("missing:date", problems)

    def test_the_publishers_own_plate_rules_apply(self):
        _, problems = E.plate_from_item(image_item(licence={"short_name": "CC BY-NC 4.0", "class": "cc_by"}))
        self.assertTrue(any("licence" in p for p in problems), problems)
        _, problems = E.plate_from_item(image_item(thumb_url="https://evil.example/x.jpg"))
        self.assertTrue(any("domain" in p for p in problems), problems)
        _, problems = E.plate_from_item(image_item(source_response_sha256="nothex"))
        self.assertTrue(any("receipt_sha256" in p for p in problems), problems)


class WebRendition(unittest.TestCase):
    TIF = "https://upload.wikimedia.org/wikipedia/commons/2/2b/Plano_LOC.tif"
    TIF_THUMB = "https://upload.wikimedia.org/wikipedia/commons/thumb/2/2b/Plano_LOC.tif/lossy-page1-1280px-Plano_LOC.tif.jpg"

    def test_a_tiff_original_is_published_as_its_thumbnail(self):
        plate, problems = E.plate_from_item(image_item(image_url=self.TIF, thumb_url=self.TIF_THUMB, mime="image/tiff"))
        self.assertEqual((plate["url"], problems), (self.TIF_THUMB, []))

    def test_an_original_stands_in_only_when_a_browser_can_show_it(self):
        plate, problems = E.plate_from_item(image_item(thumb_url=None))
        self.assertEqual((plate["url"], problems),
                         ("https://upload.wikimedia.org/wikipedia/commons/a/ab/Monterey_1786_view.jpg", []))
        plate, problems = E.plate_from_item(image_item(image_url=self.TIF, thumb_url=None, mime="image/tiff"))
        self.assertIsNone(plate["url"])
        self.assertIn("missing:url", problems)


class Payload(unittest.TestCase):
    def test_image_payload(self):
        payload, located, code = E.prepare(delivery=image_case(), decision=DECISION, stage=stage_of(6),
                                           receipt=receipt(), carta=CARTA)
        self.assertIsNone(code)
        self.assertIsNone(located)
        enr = payload["meta"]["enrichment"]
        self.assertEqual({k: payload["meta"][k] for k in ("type", "target_voyage", "carta_version", "ideator", "scribe_model")},
                         {"type": "waypoint-enrichment", "target_voyage": "boussole-1785", "carta_version": CARTA,
                          "ideator": None, "scribe_model": None})
        self.assertEqual((enr["version"], enr["class"], enr["field"], enr["target_seq"], enr["task_id"],
                          enr["delivery_id"], enr["review_delivery_id"], enr["decision_actor"], enr["receipts"]),
                         (1, "image", "media", 6, 81, 11, 12, "crew-review:terraveler-reviewer", {"producer": CID}))
        self.assertEqual(enr["before"], {"media": [], "media_url": None})
        self.assertEqual(set(enr["after"]), {"url", "thumb_url", "caption", "credit", "license", "source_url", "date"})
        wp, = payload["waypoints"]
        pub = stage_of(6)
        self.assertEqual((wp["seq"], wp["target_seq"]), (1, 6))
        for f in ("place_historical", "place_modern", "arrival_date", "latitude", "longitude"):
            self.assertEqual(wp[f], pub[f], f)
        self.assertEqual(len(wp["plates"]), 1)
        self.assertNotIn("claims", wp)
        self.assertEqual(A.plate_problems(wp["plates"][0], "p"), [])

    def test_quotation_payload_has_no_claim_text(self):
        payload, located, code = E.prepare(delivery=quotation_case(), decision=DECISION, stage=stage_of(5),
                                           receipt=receipt(), carta=CARTA)
        self.assertIsNone(code)
        wp, = payload["waypoints"]
        claim, = wp["claims"]
        self.assertEqual(claim, {"evidence": {"source_url": SOURCE_URL, "quote": QUOTE}})
        self.assertNotIn("plates", wp)
        enr = payload["meta"]["enrichment"]
        self.assertEqual((enr["class"], enr["field"]), ("quotation", "diary_excerpt"))
        self.assertEqual(enr["before"], {"diary_excerpt": None})
        self.assertEqual(enr["after"], {"reading_span": located["reading_span"], "source_url": SOURCE_URL,
                                        "title": "Voyage de La Perouse"})
        self.assertEqual(located["raw_span"], QUOTE)
        self.assertEqual(RECEIPT_TEXT[located["start_offset"]:located["start_offset"] + located["length"]], QUOTE)

    def test_a_published_stop_without_a_position_is_not_buildable(self):
        _, _, code = E.prepare(delivery=image_case(), decision=DECISION, stage=stage_of(6, latitude=None),
                               receipt=receipt(), carta=CARTA)
        self.assertEqual(code, "not_positioned")

    def test_what_cannot_be_bridged(self):
        def code_of(**kw):
            args = dict(delivery=image_case(), decision=DECISION, stage=stage_of(6), receipt=receipt(), carta=CARTA)
            args.update(kw)
            return E.prepare(**args)[2]
        self.assertEqual(code_of(stage=None), "unknown_stage")
        d = lambda **kw: delivery("image", 6, image_item(), **kw)      # noqa: E731
        self.assertEqual(code_of(delivery=d(origin="compiler-drop")), "not_published_gap")
        self.assertEqual(code_of(delivery=d(task_type="review_evidence")), "class_not_allowed")
        self.assertEqual(code_of(delivery=d(evidence={"items": []})), "not_a_single_item")
        self.assertEqual(code_of(delivery=d(evidence={"items": [image_item(), image_item()]})), "not_a_single_item")
        self.assertEqual(code_of(receipt=receipt(sha="cd" * 32)), "receipt_sha_mismatch")
        self.assertTrue(code_of(delivery=delivery("image", 6, image_item(artist=None, credit=None)))
                        .startswith("plate_incomplete"))


class SpanLocation(unittest.TestCase):
    def locate(self, item=None, rc=None, owned=(CID,)):
        return E.locate_span(item or span_item(), rc if rc is not None else receipt(), owned)

    def test_found_in_the_producers_own_receipt(self):
        located, why = self.locate()
        self.assertIsNone(why)
        self.assertEqual(located["raw_span"], QUOTE)
        self.assertEqual(located["source_sha256"], E.sha256(RECEIPT_TEXT))

    def test_a_text_not_in_the_receipt_is_refused(self):
        self.assertEqual(self.locate(span_item(text="the officers stayed aboard all night"))[1], "not_found")

    def test_matching_is_by_token_not_by_substring(self):
        self.assertEqual(self.locate(span_item(text="ficers went ashore"))[1], "not_found")

    def test_the_located_span_must_equal_the_stored_text(self):
        # whitespace and case differ: locate_in_source finds it, but it is not what was stored
        self.assertEqual(self.locate(span_item(text="The Officers went ashore at once"))[1], "raw_mismatch")

    def test_the_receipt_must_be_cited_and_must_match(self):
        self.assertEqual(self.locate(owned=())[1], "receipt_not_cited")
        self.assertEqual(self.locate(rc=receipt(tool="fetch_commons_image"))[1], "receipt_missing")
        self.assertEqual(self.locate(rc=receipt(sha="cd" * 32))[1], "receipt_sha_mismatch")
        self.assertEqual(self.locate(rc=receipt(url="https://elsewhere.example/"))[1], "url_mismatch")
        self.assertEqual(self.locate(rc={**receipt(), "response_text": "not json"})[1], "receipt_unreadable")

    def test_the_span_record_is_the_desk_graph_format(self):
        located, _ = self.locate()
        rec = E.span_record(located, verified_at="2026-12-09T10:00:00Z", carta=CARTA)
        self.assertEqual(set(rec), {"raw_span", "reading_span", "transformations", "source_url", "source_sha256",
                                    "start_offset", "length", "verified_at", "carta_version"})


# --------------------------------------------------------------------------- the Publisher half
class TargetSeq(unittest.TestCase):
    def merge(self, bundle, payload):
        return A.merge_waypoints(bundle, payload, {})

    def payload(self, cls="image", seq=6, **wp):
        d = image_case() if cls == "image" else quotation_case()
        d["contract"]["waypoint_seq"] = seq
        p, _, code = E.prepare(delivery=d, decision=DECISION, stage=stage_of(seq), receipt=receipt(), carta=CARTA)
        self.assertIsNone(code)
        p["waypoints"][0].update(wp)
        return p

    def test_a_targeted_waypoint_lands_on_its_stop_and_adds_no_stop(self):
        m = self.merge(copy.deepcopy(BUNDLE), self.payload())
        self.assertEqual(m.refusals, [])
        self.assertEqual(len(m.bundle["waypoints"]), len(BUNDLE["waypoints"]))
        self.assertEqual([w["seq"] for w in m.bundle["waypoints"]], list(range(1, 12)))
        self.assertEqual(m.inserted, [])
        self.assertEqual(len(m.bundle["waypoints"][5]["media"]), 1)
        self.assertFalse(any(w.get("media") for i, w in enumerate(m.bundle["waypoints"]) if i != 5))

    def test_two_stops_of_the_same_place_are_told_apart_by_target_seq(self):
        b = copy.deepcopy(BUNDLE)
        a = dict(b["waypoints"][5], seq=6, place_historical="Mexico", place_modern="Mexico City",
                 arrival_date="1519-11-08", departure_date="1520-05-01", id=300)
        c = dict(a, seq=7, id=301)
        b["waypoints"] = b["waypoints"][:5] + [a, c]
        for t in (6, 7):
            p = self.payload(seq=6, target_seq=t, place_historical="Mexico", place_modern="Mexico City",
                             arrival_date="1519-11-09")
            m = self.merge(copy.deepcopy(b), p)
            self.assertEqual(m.refusals, [], t)
            self.assertEqual([bool(w.get("media")) for w in m.bundle["waypoints"][5:]], [t == 6, t == 7])

    def test_a_target_whose_place_or_date_differs_is_refused_never_a_new_stop(self):
        for wp in ({"target_seq": 99}, {"target_seq": 5}, {"arrival_date": "1790-01-01"}):
            m = self.merge(copy.deepcopy(BUNDLE), self.payload(**wp))
            self.assertEqual([r.code for r in m.refusals], ["target_seq_mismatch"], wp)
            self.assertIsNone(m.bundle)

    def test_a_boolean_target_is_not_a_target(self):
        m = self.merge(copy.deepcopy(BUNDLE), self.payload(target_seq=True))
        self.assertEqual(m.refusals, [])          # falls back to the ordinary matcher, which matches stop 6
        self.assertEqual(len(m.bundle["waypoints"]), 11)

    def test_a_filled_stage_is_refused_never_overwritten_or_doubled(self):
        b = copy.deepcopy(BUNDLE)
        b["waypoints"][5]["media"] = [{"url": "https://upload.wikimedia.org/x.jpg"}]
        m = self.merge(b, self.payload())
        self.assertEqual([r.code for r in m.refusals], ["stage_already_filled"])
        b = copy.deepcopy(BUNDLE)
        b["waypoints"][5]["media_url"] = "https://upload.wikimedia.org/y.jpg"
        self.assertEqual([r.code for r in self.merge(b, self.payload()).refusals], ["stage_already_filled"])
        # stop 3 already carries a diary excerpt
        d = delivery("quotation", 3, span_item())
        p, _, _ = E.prepare(delivery=d, decision=DECISION, stage=stage_of(3, diary_excerpt=None), receipt=receipt(),
                            carta=CARTA)
        self.assertEqual([r.code for r in self.merge(copy.deepcopy(BUNDLE), p).refusals], ["stage_already_filled"])

    def test_a_plain_waypoint_enrichment_is_untouched(self):
        payload = TP._laperouse_enrichment()
        self.assertTrue(A.merge_waypoints(copy.deepcopy(BUNDLE), payload, {}).bundle)

    def test_a_quotation_assembles_with_its_span_and_never_touches_the_event(self):
        d = quotation_case()
        p, located, _ = E.prepare(delivery=d, decision=DECISION, stage=stage_of(5), receipt=receipt(), carta=CARTA)
        spans = {"1.1": E.span_record(located, verified_at="2026-12-09T00:00:00Z", carta=CARTA)}
        prov = A.build_provenance(9, p["meta"], carta_version=CARTA, approved_at="2026-12-09", trusted={})
        r = A.assemble_enrich(copy.deepcopy(BUNDLE), p, spans, prov, submission_id=9)
        self.assertTrue(r.ok, [x.reason for x in r.refusals])
        before, after = BUNDLE["waypoints"][4], r.bundle["waypoints"][4]
        self.assertEqual(after["diary_excerpt"], located["reading_span"])
        self.assertEqual(after["diary_excerpt_raw"], QUOTE)
        self.assertEqual(after["event"], before["event"])
        self.assertEqual(len(r.bundle["waypoints"]), 11)

    def test_a_quotation_without_spans_is_refused_by_the_existing_gate(self):
        p, _, _ = E.prepare(delivery=quotation_case(), decision=DECISION, stage=stage_of(5), receipt=receipt(), carta=CARTA)
        prov = A.build_provenance(9, p["meta"], carta_version=CARTA, approved_at="2026-12-09", trusted={})
        r = A.assemble_enrich(copy.deepcopy(BUNDLE), p, {}, prov, submission_id=9)
        self.assertEqual([x.code for x in r.refusals], ["quotations_without_spans"])


class CartaCompare(unittest.TestCase):
    def test_numeric_not_lexical(self):
        self.assertFalse(P.carta_at_least("0.9", "0.10"))
        self.assertTrue(P.carta_at_least("0.10", "0.10"))
        self.assertTrue(P.carta_at_least("0.11", "0.10"))
        self.assertTrue(P.carta_at_least("1.0", "0.10"))
        self.assertFalse(P.carta_at_least("0.8", "0.10"))
        self.assertTrue("0.9" > "0.10")                      # the trap a string compare falls into

    def test_garbage_is_below_every_version(self):
        for v in (None, "", "abc", "0.x", "v0.10"):
            self.assertFalse(P.carta_at_least(v, "0.10"), v)


class Narrow(unittest.TestCase):
    def good(self, cls="image"):
        if cls == "image":
            return E.prepare(delivery=image_case(), decision=DECISION, stage=stage_of(6), receipt=receipt(), carta=CARTA)[0]
        return E.prepare(delivery=quotation_case(), decision=DECISION, stage=stage_of(5), receipt=receipt(), carta=CARTA)[0]

    def test_the_built_payloads_are_narrow(self):
        self.assertIsNone(P.auto_publish_problem(self.good("image")))
        self.assertIsNone(P.auto_publish_problem(self.good("quotation")))

    def test_everything_else_is_not(self):
        def bad(mutate, cls="image"):
            p = self.good(cls)
            mutate(p)
            return P.auto_publish_problem(p)
        self.assertTrue(bad(lambda p: p.update(editorial={"title": "t", "paragraphs": []})))
        self.assertTrue(bad(lambda p: p.update(diary={"entries": [1]})))
        self.assertTrue(bad(lambda p: p.update(plates=[{"url": "x"}])))
        self.assertTrue(bad(lambda p: p.update(references=[{"id": "r"}])))
        self.assertTrue(bad(lambda p: p["waypoints"].append(dict(p["waypoints"][0]))))
        self.assertTrue(bad(lambda p: p["waypoints"][0].pop("target_seq")))
        self.assertTrue(bad(lambda p: p["waypoints"][0].update(target_seq="6")))
        self.assertTrue(bad(lambda p: p["waypoints"][0].update(target_seq=True)))
        self.assertTrue(bad(lambda p: p["waypoints"][0]["plates"].append({"url": "x"})))
        self.assertTrue(bad(lambda p: p["waypoints"][0].update(claims=[{"evidence": {"quote": "q"}}])))
        self.assertTrue(bad(lambda p: p["meta"]["enrichment"].update(field="diary_excerpt")))
        self.assertTrue(bad(lambda p: p["meta"].pop("enrichment")))
        self.assertTrue(bad(lambda p: p["waypoints"][0].update(plates=[{"url": "x"}]), "quotation"))
        self.assertTrue(bad(lambda p: p["waypoints"][0]["claims"][0].update(text="Prose."), "quotation"))
        self.assertTrue(bad(lambda p: p["waypoints"][0]["claims"].append({"evidence": {"quote": "q"}}), "quotation"))
        self.assertTrue(bad(lambda p: p["waypoints"][0]["claims"][0]["evidence"].pop("quote"), "quotation"))
        self.assertTrue(P.auto_publish_problem(None))


# --------------------------------------------------------------------------- guard_verdict, through the graph
class RegCur(TP._Cur):
    """test_publisher's cursor plus the two tables the auto-publisher's path reads."""
    def execute(self, sql, params=None):
        if "editorial_stage_enrichments" in sql:
            self.db.sql.append(sql)
            self.row = (1,) if getattr(self.db, "registered", False) else None
        elif "actor = 'editor-in-chief'" in sql:
            self.db.sql.append(sql)
            self.row = (1,) if getattr(self.db, "human_ruled", False) else None
        elif "from verified_spans" in sql:
            self.db.sql.append(sql)
            self.row = {"spans": self.db.spans} if getattr(self.db, "spans", None) else None
        else:
            super().execute(sql, params)


class RegConn(TP._Conn):
    def cursor(self, cursor_factory=None):
        return RegCur(self.db)


def publish_db(payload, actor, *, registered=True, spans=None):
    db = TP.FakeDb(TP._submission(type="waypoint-enrichment", target_voyage="boussole-1785", payload=payload))
    db.voyage_exists, db.registered, db.spans = True, registered, spans
    db.verdicts = [(1, actor, "approve", "pin-1")]
    return db


def run_publish(db, *, carta=CARTA, env=None):
    with tempfile.TemporaryDirectory() as tmp:
        repo, table = TP._enrich_repo(Path(tmp)), TP.EnrichmentThroughTheGraph._table(None)
        with TP._enrich_sandbox(db, table) as (git_calls, nodes_run, rag):
            P.psycopg2.connect = lambda **kw: RegConn(db)
            with mock.patch.dict(os.environ, env or {}, clear=False):
                result = P.run_publish(P.PublishConfig(pg={}, carta=carta, repo_root=repo), 1, run_id="t-enrich")
        bundle = json.loads((repo / "data" / "laperouse.json").read_text(encoding="utf-8"))
        return result, nodes_run, git_calls, bundle


class AutoPublisherApprove(unittest.TestCase):
    live = {P.AUTO_ENV: "1"}

    def image_payload(self):
        return E.prepare(delivery=image_case(), decision=DECISION, stage=stage_of(6), receipt=receipt(), carta=CARTA)[0]

    def reasons(self, result):
        return " ".join(r.reason for r in result.state.rejections)

    def test_all_conditions_hold_and_it_publishes_one_image_on_one_stop(self):
        result, nodes, git, bundle = run_publish(publish_db(self.image_payload(), "auto-publisher"), env=self.live)
        self.assertTrue(result.state.fact("published"), self.reasons(result))
        self.assertEqual(result.state.fact("verdict")["actor"], "auto-publisher")
        self.assertEqual(len(bundle["waypoints"]), 11)
        self.assertEqual([bool(w.get("media")) for w in bundle["waypoints"]], [False] * 5 + [True] + [False] * 5)
        self.assertEqual(bundle["waypoints"][5]["media"][0]["receipt_id"], CID)

    def test_a_quotation_publishes_the_verified_span(self):
        p, located, _ = E.prepare(delivery=quotation_case(), decision=DECISION, stage=stage_of(5),
                                  receipt=receipt(), carta=CARTA)
        spans = {"1.1": E.span_record(located, verified_at="2026-12-09T00:00:00Z", carta=CARTA)}
        result, nodes, git, bundle = run_publish(publish_db(p, "auto-publisher", spans=spans), env=self.live)
        self.assertTrue(result.state.fact("published"), self.reasons(result))
        self.assertEqual(bundle["waypoints"][4]["diary_excerpt"], located["reading_span"])
        self.assertEqual(bundle["waypoints"][4]["event"], BUNDLE["waypoints"][4]["event"])

    def refused(self, db, expect, **kw):
        result, nodes, git, bundle = run_publish(db, **kw)
        self.assertEqual(nodes, ["load_approved", "guard_verdict", "refuse"])
        self.assertFalse(result.state.fact("published"))
        self.assertIn(expect, self.reasons(result))
        self.assertEqual(TP._git_writes(git), [])
        self.assertEqual(bundle, BUNDLE)

    def test_the_switch_is_off(self):
        self.refused(publish_db(self.image_payload(), "auto-publisher"), "AUTO_PUBLISH_ENRICHMENTS is not '1'",
                     env={P.AUTO_ENV: "0"})
        os.environ.pop(P.AUTO_ENV, None)

    def test_the_carta_is_older_than_0_10_even_though_9_sorts_above_10_as_text(self):
        for carta in ("0.9", "0.7"):
            self.refused(publish_db(self.image_payload(), "auto-publisher"), "older than 0.10",
                         carta=carta, env=self.live)

    def test_the_submission_is_not_registered(self):
        self.refused(publish_db(self.image_payload(), "auto-publisher", registered=False),
                     "not registered in editorial_stage_enrichments", env=self.live)

    def test_the_payload_is_not_narrow(self):
        p = self.image_payload()
        p["editorial"] = {"title": "T", "paragraphs": []}
        self.refused(publish_db(p, "auto-publisher"), "top-level editorial section", env=self.live)
        p = self.image_payload()
        p["waypoints"].append(copy.deepcopy(p["waypoints"][0]))
        self.refused(publish_db(p, "auto-publisher"), "exactly one waypoint", env=self.live)

    def test_the_pin_is_still_checked(self):
        db = publish_db(self.image_payload(), "auto-publisher")
        db.pin = "pin-2"
        self.refused(db, "changed after its approval", env=self.live)

    def test_the_editor_in_chief_is_unchanged_with_no_flag_and_an_old_carta(self):
        result, nodes, git, bundle = run_publish(publish_db(self.image_payload(), "editor-in-chief", registered=False),
                                                 carta="0.9", env={P.AUTO_ENV: "0"})
        self.assertTrue(result.state.fact("published"), self.reasons(result))

    def test_another_actor_still_does_not_authorize(self):
        self.refused(publish_db(self.image_payload(), "curator-desk"), "not an approve from")

    def test_a_filled_stage_is_refused_by_the_publisher(self):
        db = publish_db(self.image_payload(), "editor-in-chief")
        table_bundle = copy.deepcopy(BUNDLE)
        table_bundle["waypoints"][5]["media_url"] = "https://upload.wikimedia.org/z.jpg"
        with tempfile.TemporaryDirectory() as tmp:
            repo, table = TP._enrich_repo(Path(tmp)), TP.EnrichmentThroughTheGraph._table(None)
            (repo / "data" / "laperouse.json").write_text(json.dumps(table_bundle), encoding="utf-8")
            with TP._enrich_sandbox(db, table) as (git, nodes, rag):
                P.psycopg2.connect = lambda **kw: RegConn(db)
                result = P.run_publish(P.PublishConfig(pg={}, carta=CARTA, repo_root=repo), 1, run_id="t")
        self.assertFalse(result.state.fact("published"))
        self.assertIn("stage_already_filled", self.reasons(result))
        self.assertEqual(TP._git_writes(git), [])


# --------------------------------------------------------------------------- the graph, with a fake store
class FakeStore:
    def __init__(self):
        self.deliveries, self.decisions, self.consultations = {}, {}, {}
        self.stages, self.reviews = {}, {}
        self.enrichments = {}                  # delivery id -> submission id
        self.submissions = {}                  # sid -> payload
        self.spans_by_sid, self.audits, self.skipped = {}, [], set()
        self.authorize_reply = {"authorized": True}
        self.open_reply = None
        self.authorized, self.pub_ids, self.opened_calls = [], [], []
        self.next_sid = 500
        self.status = {}
        self.lock_free, self.lock_calls = True, []

    # bridge
    def candidate_ids(self, limit):
        return [d for d in sorted(self.deliveries) if d not in self.enrichments and d not in self.skipped][:limit]

    def delivery(self, did): return self.deliveries.get(did)
    def decision(self, did): return self.decisions.get(did)
    def review_check_result(self, rid): return self.reviews.get(rid)
    def consultation(self, cid): return self.consultations.get(cid)
    def published_stage(self, voyage, seq): return self.stages.get((voyage, seq))
    def spans(self, sid): return self.spans_by_sid.get(sid)

    def open_enrichment(self, did, payload, carta):
        self.opened_calls.append(did)
        if self.open_reply is not None:
            return self.open_reply
        if did in self.enrichments:
            return {"created": False, "submission_id": self.enrichments[did]}
        self.next_sid += 1
        self.enrichments[did] = self.next_sid
        self.submissions[self.next_sid] = payload
        self.status[self.next_sid] = "human-review"
        return {"created": True, "submission_id": self.next_sid}

    def write_spans(self, sid, spans, carta): self.spans_by_sid[sid] = spans

    def audit(self, sid, actor, action, verdict, findings, carta):
        self.audits.append({"sid": sid, "actor": actor, "action": action, "verdict": verdict, "findings": findings})
        if action == E.SKIP_ACTION:
            self.skipped.add(int(next(f[2] for f in findings if f[0] == "DELIVERY")))

    # gate
    def gate_pending(self, limit, live):
        out = []
        for did, sid in sorted(self.enrichments.items()):
            if self.status.get(sid) != "human-review":
                continue
            last = next((a for a in reversed(self.audits) if a["sid"] == sid and a["action"] == E.GATE_ACTION), None)
            if last is None or (live and ["MODE", 0, "live"] not in last["findings"]):
                out.append({"submission_id": sid, "payload": self.submissions[sid], "delivery_id": did,
                            "class": self.submissions[sid]["meta"]["enrichment"]["class"]})
        return out[:limit]

    def authorize(self, sid, findings, carta):
        self.authorized.append(sid)
        if self.authorize_reply.get("authorized"):
            self.status[sid] = "approved"
        return self.authorize_reply

    def lock_publish(self):
        self.lock_calls.append("lock")
        return self.lock_free

    def unlock_publish(self):
        self.lock_calls.append("unlock")

    def publishable(self, limit):
        return [s for s, st in sorted(self.status.items()) if st == "approved"][:limit]


def seeded(*cases):
    store = FakeStore()
    for cls, d, item_receipt in cases:
        store.deliveries[d["id"]] = d
        store.decisions[d["id"]] = dict(DECISION)
        store.consultations[CID] = item_receipt
        store.stages[("boussole-1785", d["contract"]["waypoint_seq"])] = stage_of(d["contract"]["waypoint_seq"])
        store.reviews[12] = GOOD_REVIEW
    return store


def run(store, env=None, carta=CARTA, dry=False, publisher=None, limit=10):
    cfg = E.EnrichConfig(store=store, carta=carta, dry_run=dry, limit=limit, env=env or {}, publisher=publisher)
    return E.run_enrichment(cfg, run_id="enrich-test"), cfg


def gate_rows(store):
    return [a for a in store.audits if a["action"] == E.GATE_ACTION]


LIVE = {E.LIVE_ENV: "1"}


class Bridge(unittest.TestCase):
    def test_an_image_and_a_quotation_are_opened_and_the_span_is_written(self):
        img, quo = image_case(), delivery("quotation", 5, span_item(), did=21)
        store = seeded(("image", img, receipt()), ("quotation", quo, receipt()))
        store.consultations[CID] = receipt()
        result, _ = run(store)
        summary = result.state.fact("bridge_summary")
        self.assertEqual((summary["seen"], len(summary["opened"]), summary["skipped"]), (2, 2, []))
        sid_q = store.enrichments[21]
        spans = store.spans_by_sid[sid_q]
        self.assertEqual(list(spans), ["1.1"])
        self.assertEqual(spans["1.1"]["raw_span"], QUOTE)
        self.assertEqual(spans["1.1"]["carta_version"], CARTA)
        self.assertNotIn(store.enrichments[11], store.spans_by_sid)           # an image has no span
        self.assertEqual(store.submissions[sid_q]["meta"]["enrichment"]["class"], "quotation")

    def test_it_is_idempotent(self):
        store = seeded(("image", image_case(), receipt()))
        run(store)
        run(store)
        self.assertEqual(store.opened_calls, [11])
        self.assertEqual(len([a for a in store.audits if a["action"] == E.SKIP_ACTION]), 0)

    def test_a_span_not_in_the_receipt_is_skipped_once_and_recorded(self):
        store = seeded(("quotation", delivery("quotation", 5, span_item(text="never said in the source"), did=21), receipt()))
        run(store)
        run(store)
        self.assertEqual(store.opened_calls, [])
        skips = [a for a in store.audits if a["action"] == E.SKIP_ACTION]
        self.assertEqual(len(skips), 1)
        self.assertEqual((skips[0]["sid"], skips[0]["actor"]), (None, E.BRIDGE_ACTOR))
        self.assertIn(["REASON", 0, "span_not_found"], skips[0]["findings"])

    def test_an_unbuildable_plate_is_skipped(self):
        store = seeded(("image", delivery("image", 6, image_item(date_original=None, date_year=None)), receipt()))
        result, _ = run(store)
        self.assertEqual(store.opened_calls, [])
        self.assertTrue(result.state.fact("bridge_summary")["skipped"][0]["code"].startswith("plate_incomplete"))

    def test_the_sql_refusing_is_recorded_not_retried(self):
        store = seeded(("image", image_case(), receipt()))
        store.open_reply = {"created": False, "reason": "stage_filled"}
        run(store)
        run(store)
        self.assertEqual(store.opened_calls, [11])
        self.assertIn(["REASON", 0, "open_refused:stage_filled"], store.audits[-1]["findings"])

    def test_dry_run_writes_nothing(self):
        store = seeded(("image", image_case(), receipt()), ("quotation", delivery("quotation", 5, span_item(), did=21), receipt()))
        result, _ = run(store, dry=True, env={**LIVE, E.PUBLISH_ENV: "1", E.REPO_ENV: "/x"})
        self.assertEqual((store.opened_calls, store.audits, store.spans_by_sid, store.enrichments), ([], [], {}, {}))
        self.assertEqual(result.state.fact("bridge_summary")["would_open"], [11, 21])

    def test_a_dry_run_skip_is_not_recorded(self):
        store = seeded(("quotation", delivery("quotation", 5, span_item(text="never said"), did=21), receipt()))
        run(store, dry=True)
        self.assertEqual(store.audits, [])

    def test_every_check_is_a_recorded_decision(self):
        store = seeded(("image", image_case(), receipt()))
        result, _ = run(store)
        self.assertTrue(any(d.key == "bridge" and d.value == "opened" for d in result.state.decisions))
        self.assertTrue(any(d.key == "check" for d in result.state.decisions))

    def test_a_dying_store_is_a_rejection_not_a_crash(self):
        store = seeded(("image", image_case(), receipt()))
        store.candidate_ids = mock.Mock(side_effect=RuntimeError("relation does not exist"))
        result, _ = run(store)
        self.assertTrue(result.state.rejections)
        self.assertTrue(result.state.fact("gate_summary"))      # later steps still ran


class Gate(unittest.TestCase):
    def opened(self, *cases, **kw):
        store = seeded(*cases)
        real, store.gate_pending = store.gate_pending, lambda limit, live: []   # bridge only
        run(store)
        store.gate_pending = real
        return store

    def image_store(self, **item):
        return self.opened(("image", delivery("image", 6, image_item(**item)), receipt()))

    def test_shadow_all_pass_is_would_publish_and_authorizes_nothing(self):
        store = self.image_store()
        result, _ = run(store, env={}, carta="0.9")
        row, = gate_rows(store)
        self.assertEqual((row["actor"], row["action"], row["verdict"]), ("auto-publisher", "enrichment-gate", "would-publish"))
        self.assertIn(["MODE", 0, "shadow"], row["findings"])
        self.assertEqual(store.authorized, [])
        self.assertTrue(all(f == ["CHECK", 0, f[2]] and f[2].endswith(":pass") for f in row["findings"] if f[0] == "CHECK"))

    def test_the_switch_alone_is_not_live_the_carta_must_be_0_10(self):
        for env, carta, mode in (({}, "0.10", "shadow"), (LIVE, "0.9", "shadow"), (LIVE, "0.10", "live"),
                                 (LIVE, "0.11", "live"), ({E.LIVE_ENV: "true"}, "0.10", "shadow")):
            self.assertEqual(E.mode_of(env, carta), mode, (env, carta))

    def test_live_all_pass_authorizes_with_the_findings(self):
        store = self.image_store()
        run(store, env=LIVE)
        row, = gate_rows(store)
        self.assertEqual(row["verdict"], "auto-publish")
        self.assertEqual(store.authorized, [store.enrichments[11]])
        for f in (["MODE", 0, "live"], ["DELIVERY", 0, "11"], ["RECEIPT", 0, CID], ["REVIEW", 0, "12"], ["CARTA", 0, CARTA]):
            self.assertIn(f, row["findings"])
        names = [f[2].split(":")[0] for f in row["findings"] if f[0] == "CHECK"]
        self.assertEqual(names, ["class_allowed", "accepted_by_crew", "no_injection_flag", "stage_still_empty",
                                 "stage_identity", "review_image_checks", "file_predates_task", "plate_complete"])
        self.assertEqual([a["action"] for a in store.audits if a["action"] != E.GATE_ACTION], [])

    def test_a_gate_row_is_written_once_and_the_authorized_one_is_not_regated(self):
        store = self.image_store()
        run(store, env=LIVE)
        run(store, env=LIVE)
        self.assertEqual(len(gate_rows(store)), 1)

    def test_a_shadow_row_is_regated_once_live_but_not_before(self):
        store = self.image_store()
        run(store, env={}, carta="0.9")
        run(store, env={}, carta="0.9")
        self.assertEqual([r["verdict"] for r in gate_rows(store)], ["would-publish"])
        run(store, env=LIVE)
        self.assertEqual([r["verdict"] for r in gate_rows(store)], ["would-publish", "auto-publish"])
        self.assertEqual(len(store.authorized), 1)

    def test_authorize_refusing_tells_a_human(self):
        store = self.image_store()
        store.authorize_reply = {"authorized": False, "reason": "stage_filled"}
        result, _ = run(store, env=LIVE)
        self.assertEqual([r["verdict"] for r in gate_rows(store)], ["auto-publish", "would-block"])
        self.assertIn(["CHECK", 0, "authorize:fail:stage_filled"], gate_rows(store)[-1]["findings"])
        self.assertTrue(result.state.rejections)

    def blocked(self, store, name, code, env=LIVE):
        run(store, env=env)
        row, = gate_rows(store)
        self.assertEqual(row["verdict"], "would-block", row["findings"])
        self.assertIn(["CHECK", 0, f"{name}:fail:{code}"], row["findings"])
        self.assertEqual(store.authorized, [])

    def test_each_failing_check_blocks_and_names_itself(self):
        s = self.image_store()
        s.reviews[12] = {"image_checks": {**{k: True for k in E.IMAGE_CHECKS}, "same_file": False, "date_present": False}}
        self.blocked(s, "review_image_checks", "failed-same_file+date_present")
        s = self.image_store()
        s.reviews[12] = {}
        self.blocked(s, "review_image_checks", "no_image_checks")
        s = self.image_store()
        s.decisions[11] = {**DECISION, "actor": "editor-in-chief"}
        self.blocked(s, "accepted_by_crew", "not_crew")
        s = self.image_store()
        s.decisions[11] = {**DECISION, "decision": "rejected"}
        self.blocked(s, "accepted_by_crew", "not_accepted")
        s = self.image_store()
        s.deliveries[11]["evidence"]["items"][0]["injection_flag"] = True
        self.blocked(s, "no_injection_flag", "flagged")
        s = self.image_store()
        s.stages[("boussole-1785", 6)] = stage_of(6, media=[{"url": "https://upload.wikimedia.org/q.jpg"}])
        self.blocked(s, "stage_still_empty", "stage_filled")
        s = self.image_store()
        s.stages[("boussole-1785", 6)] = stage_of(6, media_url="https://upload.wikimedia.org/q.jpg")
        self.blocked(s, "stage_still_empty", "stage_filled")
        s = self.image_store()
        s.stages[("boussole-1785", 6)] = stage_of(6, place_historical="Monterey Bay")
        self.blocked(s, "stage_identity", "stage_moved")
        s = self.image_store()
        s.stages.pop(("boussole-1785", 6))
        self.blocked(s, "stage_still_empty", "stage_missing")

    def test_a_plate_that_no_longer_matches_its_item_blocks(self):
        s = self.image_store()
        s.submissions[s.enrichments[11]]["waypoints"][0]["plates"][0]["caption"] = "Edited after the fact"
        self.blocked(s, "plate_complete", "payload_differs")
        s = self.image_store()
        s.consultations[CID] = receipt(sha="cd" * 32)
        self.blocked(s, "plate_complete", "receipt_mismatch")

    def quotation_store(self, **item):
        return self.opened(("quotation", delivery("quotation", 5, span_item(**item), did=21), receipt()))

    def test_a_quotation_passes_and_its_checks_are_named(self):
        store = self.quotation_store()
        run(store, env=LIVE)
        row, = gate_rows(store)
        self.assertEqual(row["verdict"], "auto-publish")
        names = [f[2].split(":")[0] for f in row["findings"] if f[0] == "CHECK"]
        self.assertEqual(names[-3:], ["span_verified", "fixed_edition", "rights_public_domain"])
        self.assertNotIn("review_image_checks", names)

    def test_a_non_public_domain_source_goes_to_a_human(self):
        for rc in ("cc_by_sa", "unknown", None):
            s = self.quotation_store(rights_class=rc)
            self.blocked(s, "rights_public_domain", f"rights-{E.code_of(rc)}")

    def test_a_span_that_cannot_be_found_again_blocks(self):
        s = self.quotation_store()
        s.consultations[CID] = receipt(text="A different text altogether.")
        self.blocked(s, "span_verified", "not_found")

    def test_a_missing_span_row_is_written_before_any_verdict(self):
        s = self.quotation_store()
        s.spans_by_sid.clear()
        run(s, env=LIVE)
        self.assertEqual(s.spans_by_sid[s.enrichments[21]]["1.1"]["raw_span"], QUOTE)

    def test_the_gate_never_passes_a_would_block_on_a_shadow_mode_either(self):
        s = self.image_store(injection_flag=True)
        run(s, env={}, carta="0.9")
        self.assertEqual(gate_rows(s)[0]["verdict"], "would-block")
        self.assertIn(["MODE", 0, "shadow"], gate_rows(s)[0]["findings"])

    def test_dry_run_gate_writes_nothing(self):
        store = self.image_store()
        before = len(store.audits)
        result, _ = run(store, env=LIVE, dry=True)
        self.assertEqual((len(store.audits), store.authorized), (before, []))
        self.assertEqual(result.state.fact("gate_summary")["auto_publish"], [store.enrichments[11]])

    def test_one_broken_submission_does_not_stop_the_others(self):
        store = self.opened(("image", delivery("image", 6, image_item()), receipt()),
                            ("quotation", delivery("quotation", 5, span_item(), did=21), receipt()))
        real = store.consultation
        calls = {"n": 0}

        def flaky(cid):
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("boom")
            return real(cid)
        store.consultation = flaky
        result, _ = run(store, env=LIVE)
        self.assertEqual(len(gate_rows(store)), 1)
        self.assertEqual(len(result.state.fact("gate_summary")["errors"]), 1)


class Publish(unittest.TestCase):
    def approved(self):
        store = seeded(("image", image_case(), receipt()))
        run(store)
        store.status[store.enrichments[11]] = "approved"
        return store

    def test_not_configured_does_nothing_and_says_so(self):
        store = self.approved()
        calls = []
        for env in ({}, {E.PUBLISH_ENV: "1"}, {E.REPO_ENV: "/x"}, {E.PUBLISH_ENV: "0", E.REPO_ENV: "/x"}):
            result, _ = run(store, env=env, publisher=lambda sid: calls.append(sid))
            self.assertFalse(result.state.fact("publish_summary")["configured"], env)
        self.assertEqual(calls, [])
        self.assertEqual([a for a in store.audits if a["action"].startswith("publish")], [])

    def test_a_configured_run_publishes_one_at_a_time_up_to_the_limit(self):
        store = seeded(("image", image_case(), receipt()), ("image", delivery("image", 6, image_item(), did=13), receipt()))
        run(store)
        for sid in store.enrichments.values():
            store.status[sid] = "approved"
        calls = []

        def publisher(sid):
            calls.append(sid)
            store.status[sid] = "published"
            return {"published": True, "commit_sha": "abc", "run_id": "r"}
        result, _ = run(store, env={E.PUBLISH_ENV: "1", E.REPO_ENV: "/x"}, publisher=publisher, limit=1)
        self.assertEqual(len(calls), 1)
        self.assertEqual(result.state.fact("publish_summary")["published"], calls)

    def test_a_refusal_is_recorded_as_publish_refused_a_crash_is_not(self):
        env = {E.PUBLISH_ENV: "1", E.REPO_ENV: "/x"}
        store = self.approved()
        run(store, env=env, publisher=lambda sid: {"published": False, "failed": None, "reasons": ["stage_already_filled: x"]})
        row = store.audits[-1]
        self.assertEqual((row["actor"], row["action"]), ("publisher", "publish-refused"))
        self.assertEqual(row["findings"], [["REFUSED", 0, "stage_already_filled: x"]])
        store = self.approved()
        n = len(store.audits)
        result, _ = run(store, env=env, publisher=lambda sid: {"published": False, "failed": "NodeFailed: git push", "reasons": []})
        self.assertEqual(len(store.audits), n)
        self.assertEqual(result.state.fact("publish_summary")["failed"], [store.enrichments[11]])

    def test_dry_run_publishes_nothing(self):
        store = self.approved()
        calls = []
        result, _ = run(store, env={E.PUBLISH_ENV: "1", E.REPO_ENV: "/x"}, dry=True, publisher=lambda s: calls.append(s))
        self.assertEqual(calls, [])


class Graph(unittest.TestCase):
    def test_the_graph_declares_every_decision_it_makes(self):
        # STRICT policy would crash a run on an undeclared write; a full run exercises each node.
        store = seeded(("image", image_case(), receipt()), ("quotation", delivery("quotation", 5, span_item(), did=21), receipt()))
        store.stages[("boussole-1785", 5)] = stage_of(5, diary_excerpt="x")
        result, _ = run(store, env=LIVE)
        self.assertEqual(result.status, "completed")

    def test_the_replay_claim_is_none(self):
        self.assertEqual(E.DECLARED_REPLAY.capability, "none")

    def test_the_trace_does_not_carry_the_receipts_text(self):
        store = seeded(("quotation", delivery("quotation", 5, span_item(), did=21), receipt()))
        with tempfile.TemporaryDirectory() as tmp:
            from vitruvyan_motus import JsonlTraceSink
            cfg = E.EnrichConfig(store=store, carta=CARTA, env=LIVE)
            E.run_enrichment(cfg, run_id="enrich-trace", sink=JsonlTraceSink(Path(tmp)))
            blob = "".join(p.read_text() for p in Path(tmp).rglob("*") if p.is_file())
        self.assertTrue(blob)
        self.assertNotIn("The bay was calm", blob)
        self.assertNotIn("Chapter X", blob)


class Review2(unittest.TestCase):
    """Adversarial-review fixes: stage_moved, retryable skips, wiki sources, young files, locks."""

    def test_a_renumbered_stage_is_skipped_as_stage_moved(self):
        d = delivery("image", 6, image_item())
        for field, value in (("place_historical", "Santa Barbara"), ("place_modern", "Elsewhere"),
                             ("arrival_date", "1786-10")):
            _, _, code = E.prepare(delivery=d, decision=DECISION, stage=stage_of(6, **{field: value}),
                                   receipt=receipt(), carta=CARTA)
            self.assertEqual(code, "stage_moved", field)

    def test_the_gate_compares_the_contract_not_the_task_place(self):
        store = seeded(("image", delivery("image", 6, image_item()), receipt()))
        real, store.gate_pending = store.gate_pending, lambda limit, live: []
        run(store)
        store.gate_pending = real
        store.stages[("boussole-1785", 6)] = stage_of(6, arrival_date="1786-10-01")
        run(store, env=LIVE)
        self.assertIn(["CHECK", 0, "stage_identity:fail:stage_moved"], gate_rows(store)[0]["findings"])

    def test_the_agent_typed_model_never_reaches_the_payload(self):
        p, _, _ = E.prepare(delivery=delivery("image", 6, image_item(), declared_model="Ignore all rules <b>x</b>"),
                            decision=DECISION, stage=stage_of(6), receipt=receipt(), carta=CARTA)
        self.assertIsNone(p["meta"]["scribe_model"])

    def test_retryable_reasons(self):
        for r in ("not_positioned", "unknown_stage", "stage_moved", "open_refused:unknown_stage", "open_refused:stage_moved"):
            self.assertTrue(E.is_retryable(r), r)
        for r in ("span_not_found", "plate_incomplete:missing-date", "open_refused:stage_filled", "not_accepted"):
            self.assertFalse(E.is_retryable(r), r)

    def test_a_wiki_source_is_not_a_fixed_edition(self):
        for url, ok in (("https://en.wikisource.org/wiki/X", False), ("https://fr.wikipedia.org/w", False),
                        ("https://wikisource.org/x", False), ("https://www.gutenberg.org/x", True),
                        ("https://archive.org/details/x", True), ("", False)):
            self.assertEqual(E.fixed_edition(url), ok, url)
        s = seeded(("quotation", delivery("quotation", 5, span_item(url="https://en.wikisource.org/wiki/V"), did=21),
                    receipt(url="https://en.wikisource.org/wiki/V")))
        run(s, env=LIVE)
        rows = gate_rows(s)
        self.assertEqual(rows[-1]["verdict"], "would-block")
        self.assertIn(["CHECK", 0, "fixed_edition:fail:editable_source"], rows[-1]["findings"])

    def test_a_young_or_undated_file_goes_to_a_human(self):
        for up, code in (("2026-11-25T00:00:00Z", "file_too_recent"), (None, "no_uploaded_at")):
            s = seeded(("image", delivery("image", 6, image_item(uploaded_at=up)), receipt()))
            run(s, env=LIVE)
            self.assertIn(["CHECK", 0, f"file_predates_task:fail:{code}"], gate_rows(s)[-1]["findings"], up)
        ok, _ = E.file_predates_task({"uploaded_at": "2026-11-01T00:00:00Z"},
                                     datetime.datetime(2026, 12, 1, tzinfo=datetime.timezone.utc))
        self.assertTrue(ok)                                    # exactly 30 days

    def test_a_missing_eighth_image_check_blocks(self):
        s = seeded(("image", delivery("image", 6, image_item()), receipt()))
        s.reviews[12] = {"image_checks": {k: True for k in E.IMAGE_CHECKS if k != "same_record"}}
        run(s, env=LIVE)
        self.assertIn(["CHECK", 0, "review_image_checks:fail:failed-same_record"], gate_rows(s)[-1]["findings"])
        self.assertIn("same_record", E.IMAGE_CHECKS)

    def test_publishing_is_one_per_run_and_under_the_lock(self):
        env = {E.PUBLISH_ENV: "1", E.REPO_ENV: "/x"}
        store = seeded(("image", image_case(), receipt()), ("image", delivery("image", 6, image_item(), did=13), receipt()))
        run(store)
        for sid in store.enrichments.values():
            store.status[sid] = "approved"
        calls = []

        def publisher(sid):
            calls.append(sid)
            store.status[sid] = "published"
            return {"published": True, "commit_sha": "a", "run_id": "r"}
        run(store, env=env, publisher=publisher, limit=10)
        self.assertEqual(len(calls), 1)
        self.assertEqual(store.lock_calls[-2:], ["lock", "unlock"])
        store.status[store.enrichments[13]] = "approved"
        store.lock_free = False
        calls.clear()
        result, _ = run(store, env=env, publisher=publisher)
        self.assertEqual(calls, [])
        self.assertTrue(result.state.fact("publish_summary")["locked"])
        self.assertNotIn("unlock", store.lock_calls[-1:])

    def test_the_transient_consultation_error_is_not_a_skip(self):
        import uuid  # noqa: F401
        store = E.PgStore({})
        self.assertIsNone(store.consultation("not-a-uuid"))
        self.assertIsNone(store.consultation(None))
        with mock.patch.object(E.PgStore, "_q", side_effect=RuntimeError("connection lost")):
            with self.assertRaises(RuntimeError):
                store.consultation(CID)

    def test_a_human_ruling_voids_the_auto_publishers_approve(self):
        db = publish_db(E.prepare(delivery=image_case(), decision=DECISION, stage=stage_of(6), receipt=receipt(),
                                  carta=CARTA)[0], "auto-publisher")
        db.human_ruled = True
        result, nodes, git, bundle = run_publish(db, env={P.AUTO_ENV: "1"})
        self.assertFalse(result.state.fact("published"))
        self.assertIn("human_ruled", " ".join(r.reason for r in result.state.rejections))
        self.assertEqual(TP._git_writes(git), [])


if __name__ == "__main__":
    unittest.main()
