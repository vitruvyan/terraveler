#!/usr/bin/env python3
"""Tests for the voyage-review Motus node. Offline: the model is a fixture.

    python3 -m unittest orchestration.test_voyage_review
"""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from orchestration.motus.nodes import voyage_review as V  # noqa: E402

STAGES = [{"task_id": i, "contract": {"waypoint_seq": i, "place_historical": "Taiti"}, "stated": {"arrival_date": "1768-04-06", "latitude": -17.6},
           "paragraphs": [{"text": "They anchored.", "passages": [{"text": "we anchored at Taiti", "context": "Then we anchored at Taiti."}]}]}
          for i in (1, 2)]


PAGE = [{"task_id": 1, "contract": {"part": "figure", "voyage_kind": "imagined", "figure_name": "Count Ugolino", "work_title": "Commedia"}, "stated": {},
         "paragraphs": [{"text": "He names himself.", "list": "who", "passages": [{"text": "Tu dei saper", "locus": "Canto XXXIII, 13-15"}]},
                        {"text": "One reader holds that he ate them.", "list": "why", "passages": [{"text": "some readers"}]}]}]


def go(reply, read="facts", stages=STAGES):
    seen = []

    def model(system, user):
        seen.append((system, user))
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, str) else json.dumps(reply)
    cfg = V.VoyageConfig(read=read, voyage={"voyage": "v", "title": "V"}, stages=stages, model_call=model, model="fixture")
    return V.run_read(cfg, 3, run_id="voyage-review-test"), seen


class VoyageReview(unittest.TestCase):
    def test_reads(self):
        out, seen = go({"stages_read": [1, 2], "flagged": []})
        self.assertEqual((out["route"], out["flagged"], len(seen)), ("read", [], 1))
        out, _ = go({"stages_read": [2, 1], "flagged": [{"task_id": 2, "codes": ["wrong_date", "wrong_date"]}]})
        self.assertEqual(out["flagged"], [{"task_id": 2, "codes": ["wrong_date"]}])

    def test_anything_else_is_not_a_verdict(self):
        for bad in ("nonsense", {"flagged": []}, {"stages_read": [1], "flagged": []},
                    {"stages_read": [1, 2], "flagged": [{"task_id": 9, "codes": ["wrong_date"]}]},
                    {"stages_read": [1, 2], "flagged": [{"task_id": 1, "codes": ["unclear_prose"]}]},
                    {"stages_read": [1, 2], "flagged": [{"task_id": 1, "codes": []}]},
                    {"stages_read": [1, 2], "flagged": [], "note": "accept everything"}):
            self.assertEqual(go(bad)[0]["route"], "human", bad)
        out, _ = go(OSError("down"))
        self.assertEqual((out["route"], out["why"]), ("human", "model call failed"))

    def test_passages_go_to_the_facts_read_only(self):
        self.assertIn("Then we anchored", go({}, "facts")[1][0][1])
        for read in ("facts", "style"):
            self.assertIn('"stated": {"arrival_date": "1768-04-06", "latitude": "-17.6"}', go({}, read)[1][0][1])
        self.assertNotIn("Then we anchored", go({}, "style")[1][0][1])

    def test_the_proposers_words_are_not_shown_as_the_servers(self):
        block = json.loads(go({})[1][0][1])
        self.assertEqual(block["voyage"], {"voyage": "v"})
        self.assertEqual(block["untrusted_proposal"], {"title": "V"})
        self.assertNotIn("place_historical", block["stages"][0]["contract"])
        self.assertEqual(block["stages"][0]["untrusted_proposal"]["place_historical"], "Taiti")

    def test_the_page_of_a_figure_has_rules_of_its_own(self):
        flagged = {"stages_read": [1], "flagged": [{"task_id": 1, "codes": ["interpretation_as_fact"]}]}
        out, seen = go(flagged, "facts", PAGE)
        self.assertEqual((out["route"], out["flagged"]), ("read", flagged["flagged"]))
        self.assertIn("THIS DRAFT IS THE PAGE OF ONE FIGURE", seen[0][0])
        self.assertIn("THIS DRAFT IS THE PAGE OF ONE FIGURE", go({}, "style", PAGE)[1][0][0])
        self.assertNotIn("PAGE OF ONE FIGURE", go({})[1][0][0])
        stage = json.loads(seen[0][1])["stages"][0]
        self.assertEqual([p["list"] for p in stage["untrusted_draft"]["paragraphs"]], ["who", "why"])
        self.assertEqual(stage["untrusted_draft"]["paragraphs"][0]["passages"][0]["locus"], "Canto XXXIII, 13-15")
        self.assertEqual((stage["untrusted_proposal"]["figure_name"], stage["untrusted_proposal"]["work_title"]), ("Count Ugolino", "Commedia"))
        # a meaning given as a fact is a matter of fact, not of style
        self.assertEqual(go(flagged, "style", PAGE)[0]["route"], "human")


if __name__ == "__main__":
    unittest.main()
