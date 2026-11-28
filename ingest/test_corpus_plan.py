"""The curated-corpus dry-run planner and the tasman-1642 source pack.

    python3 -m unittest test_corpus_plan -v      (from ingest/)

Offline. fixtures/corpus_plan/archive_metadata/ holds the observed
archive.org/metadata of two Tasman items (trimmed); fixtures/corpus_plan/texts/
holds SYNTHETIC bodies, marked as such, long enough to pass the Codex gate.
"""
import datetime as dt
import io
import re
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import corpus_plan as P
import sources

HERE = Path(__file__).resolve().parent
FIX = HERE / "fixtures" / "corpus_plan"
TODAY = dt.date(2026, 11, 28)

PACK = sources.VOYAGE_SOURCES["tasman-1642"]["texts"]

TEST_VOYAGE = {"texts": [
    {"kind": "archive", "tier": "original", "lang": "nl", "title": "Meyjes 1919",
     "url": "https://archive.org/download/dereizenvanabelj00tasm/dereizenvanabelj00tasm_djvu.txt",
     "source_url": "https://archive.org/details/dereizenvanabelj00tasm", "license": "Public domain",
     "work": "tasman-journal-1642"},
    {"kind": "archive", "tier": "original", "lang": "nl", "title": "Leupe 1855",
     "url": "https://archive.org/download/jstor-25733727/25733727_djvu.txt",
     "source_url": "https://archive.org/details/jstor-25733727", "license": "Public domain"},
    {"kind": "wikisource", "tier": "translation", "lang": "nl", "title": "Tasman fixture page",
     "label": "A Wikisource page", "license": "Public domain"},
    {"kind": "dbnl", "tier": "translation", "lang": "nl", "title": "no loader for this"},
    {"kind": "archive", "tier": "encountered", "lang": "en", "title": "metadata never recorded",
     "url": "https://archive.org/download/notrecorded/notrecorded_djvu.txt", "license": "Public domain"},
]}


class WithTestVoyage(unittest.TestCase):
    def setUp(self):
        sources.VOYAGE_SOURCES["t-plan"] = TEST_VOYAGE
        P.VOYAGE_SOURCES["t-plan"] = TEST_VOYAGE

    def tearDown(self):
        sources.VOYAGE_SOURCES.pop("t-plan", None)
        P.VOYAGE_SOURCES.pop("t-plan", None)

    def rows(self):
        src = P.Recorded(FIX)
        return {r["title"]: r for r in (P.assess(i, src, TODAY) for i in P.plan_items("t-plan"))}

    def test_gates_from_fixtures(self):
        r = self.rows()
        self.assertEqual(r["Leupe 1855"]["status"], "ingest")
        self.assertEqual(r["Leupe 1855"]["item"]["verdict"], "public_domain")
        self.assertEqual(r["Leupe 1855"]["license"], "Public domain")
        # US-clear but EU life+70 unproven: ingestible, unreadable by research.
        self.assertEqual(r["Meyjes 1919"]["status"], "ingest-but-research-blocked")
        self.assertEqual(r["Meyjes 1919"]["item"]["verdict"], "needs_human_review")
        self.assertIn("Meyjes", r["Meyjes 1919"]["item"]["reason"])
        self.assertEqual(r["Meyjes 1919"]["work_id"], "tasman-journal-1642")
        self.assertEqual(r["A Wikisource page"]["status"], "ingest")
        self.assertEqual(r["no loader for this"]["status"], "refused")
        # Missing metadata is a refusal on the safe side, never a pass.
        self.assertEqual(r["metadata never recorded"]["status"], "refused")
        self.assertEqual(r["metadata never recorded"]["item"]["verdict"], "rejected")
        for k in ("Leupe 1855", "Meyjes 1919", "A Wikisource page"):
            self.assertGreater(r[k]["chunks"], 0)

    def test_summary_counts(self):
        rows = list(self.rows().values())
        s = P.summarise("t-plan", rows)
        self.assertEqual(s["would_ingest"], 3)
        self.assertEqual(s["refused"], 2)
        self.assertEqual(s["research_blocked"], ["dereizenvanabelj00tasm"])
        self.assertEqual(s["chunks"], sum(r.get("chunks", 0) for r in rows if r["status"].startswith("ingest")))
        self.assertEqual(s["embed_calls"], -(-s["chunks"] // P.EMBED_BATCH))
        steps = P.human_steps("t-plan", rows)
        self.assertTrue(any("dereizenvanabelj00tasm --clear --write" in x for x in steps))
        self.assertFalse(any("jstor-25733727 --clear" in x for x in steps))

    def test_offline_fetches_nothing(self):
        r = [P.assess(i, None, TODAY) for i in P.plan_items("t-plan")]
        self.assertTrue(all(x["status"] in ("declared", "refused") for x in r))
        self.assertTrue(all("chunks" not in x for x in r))

    def test_write_requires_network(self):
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            P.main(["--voyage", "t-plan", "--fixtures", str(FIX), "--write"])

    def test_dry_run_cli(self):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(io.StringIO()):
            self.assertEqual(P.main(["--voyage", "t-plan", "--fixtures", str(FIX), "--today", "2026-11-28"]), 0)
        text = out.getvalue()
        self.assertIn("ingest-but-research-blocked", text)
        self.assertIn("corpus_plan.py --voyage t-plan --network --write", text)


class TierOrder(unittest.TestCase):
    def test_warns_on_misorder(self):
        items = [{"kind": "archive", "tier": "translation", "title": "a"},
                 {"kind": "archive", "tier": "original", "title": "b"},
                 {"kind": "archive", "tier": None, "title": "c"}]
        w = P.tier_warnings(items)
        self.assertEqual(len(w), 2)


class TasmanPack(unittest.TestCase):
    """The pack as committed: ordered by the editor's rule, every contributor
    dated and past EU life+70, every host one the ingestion gate knows."""

    def test_tiers_in_order_and_complete(self):
        self.assertEqual(P.tier_warnings(P.plan_items("tasman-1642")), [])
        tiers = [s["tier"] for s in PACK if s["kind"] != "wikipedia"]
        self.assertEqual(tiers[0], "original")
        self.assertIn("encountered", tiers)

    def test_contributors_past_life_plus_70(self):
        for s in PACK:
            if s["kind"] == "wikipedia":
                continue
            self.assertTrue(s.get("contributors"), s["title"])
            for name, died in s["contributors"]:
                self.assertLessEqual(died, TODAY.year - 71, f"{name} in {s['title'][:40]}")

    def test_every_source_is_loadable(self):
        for i in P.plan_items("tasman-1642"):
            self.assertFalse(i.get("unloadable"), i["title"])
            self.assertTrue(re.match(r"^https://[A-Za-z0-9.-]+/[^?#]*$", i["source_url"]), i["source_url"])
            if i["kind"] == "archive":
                self.assertIn(f"/details/{P.W.archive_identifier(i['fetch_url'])}", i["source_url"])

    def test_original_language_first(self):
        first = [s for s in PACK if s["kind"] != "wikipedia"][0]
        self.assertEqual(first["lang"], "nl")


class Pins(unittest.TestCase):
    def test_embed_batch_matches_graph(self):
        src = (HERE / "pipeline_native.py").read_text(encoding="utf-8")
        self.assertIn(f"\nBATCH = {P.EMBED_BATCH}\n", src)


class CuratedWikisourceLoader(unittest.TestCase):
    """load_sources used to drop a wikisource entry without a word."""

    def test_wikisource_loaded_and_unknown_kind_rejected(self):
        from vitruvyan_motus import GraphSpec, Runtime, State
        import pipeline_native as PN
        from test_codex import _FakeStaging

        conf = {"texts": [
            {"kind": "wikisource", "lang": "nl", "title": "Some Page", "label": "Ws text",
             "license": "Public domain", "work": "w1"},
            {"kind": "dbnl", "title": "nobody loads me"}]}
        spec = GraphSpec.from_dict({"schema_version": "1.0.0", "name": "ls", "version": "1.0.0",
                                    "entry": "load_sources",
                                    "nodes": [{"name": "load_sources", "effect_class": "recorded_effect"}],
                                    "transitions": {"load_sources": {"kind": "terminal"}}})
        store, calls = _FakeStaging(), []
        saved = (PN.staging, PN.F.fetch_wikisource, PN.F.commons_images)
        PN.VOYAGE_SOURCES["t-ws"] = conf
        PN.staging = store
        PN.F.fetch_wikisource = lambda lang, title: calls.append((lang, title)) or "body " * 200
        PN.F.commons_images = lambda q, n: []
        try:
            cfg = PN.IngestConfig(voyage="t-ws")
            node = PN.make_ingestion_nodes(cfg, "r")["load_sources"]
            state = Runtime(spec, {"load_sources": node}).run(State.empty("t"), run_id="r").state
        finally:
            PN.staging, PN.F.fetch_wikisource, PN.F.commons_images = saved
            PN.VOYAGE_SOURCES.pop("t-ws", None)
        self.assertEqual(calls, [("nl", "Some Page")])
        raw = store.get(cfg, "r", store.RAW)
        self.assertEqual([(r["title"], r["url"], r["license"], r["work_id"]) for r in raw],
                         [("Ws text", "https://nl.wikisource.org/wiki/Some_Page", "Public domain", "w1")])
        self.assertTrue(any("no curated loader for kind='dbnl'" in r.reason for r in state.rejections))


if __name__ == "__main__":
    unittest.main()
