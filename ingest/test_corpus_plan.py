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


# ---------------------------------------------------------------- review fixes

import json
import sys
import types

import archive_item_verification as V

MEYJES = "https://archive.org/download/dereizenvanabelj00tasm/dereizenvanabelj00tasm_djvu.txt"
LEUPE = "https://archive.org/download/jstor-25733727/25733727_djvu.txt"
WRITE_VOYAGE = {"eu_clearance": True, "texts": [
    {"kind": "archive", "tier": "original", "lang": "nl", "title": "Meyjes 1919", "url": MEYJES,
     "source_url": "https://archive.org/details/dereizenvanabelj00tasm", "license": "Public domain",
     "contributors": [["Reinier Posthumus Meyjes", 1939]]},
    {"kind": "archive", "tier": "original", "lang": "nl", "title": "Leupe 1855", "url": LEUPE,
     "source_url": "https://archive.org/details/jstor-25733727", "license": "Public domain",
     "contributors": [["Pieter Arend Leupe", 1888]]},
    {"kind": "wikisource", "tier": "translation", "lang": "nl", "title": "Tasman fixture page",
     "label": "A Wikisource page", "license": "CC BY-SA 4.0", "contributors": [["Someone", 1900]]},
]}
MACHINE = {"id": 10, "verdict": "public_domain", "reason_code": "accepted_publication_year"}
CLEARED = {"id": 11, "verdict": "public_domain", "reason_code": "human_cleared"}


def meta(ident):
    return json.loads((FIX / "archive_metadata" / f"{ident}.json").read_text(encoding="utf-8"))


class Gates(unittest.TestCase):
    def test_admits(self):
        self.assertTrue(V.admits("public_domain", MACHINE)[0])
        self.assertTrue(V.admits("needs_human_review", CLEARED)[0])
        # Stale: an older machine acceptance does not admit today's hold.
        ok, why = V.admits("needs_human_review", MACHINE)
        self.assertFalse(ok)
        self.assertIn("stale", why)
        self.assertFalse(V.admits("public_domain", None)[0])
        self.assertFalse(V.admits("rejected", CLEARED)[0])

    def test_eu_contributors(self):
        self.assertTrue(V.eu_contributors_clear([["Heeres", 1932], ["Pinkerton", 1826]], 2026)[0])
        self.assertTrue(V.eu_contributors_clear([["x", 1955]], 2026)[0])
        self.assertFalse(V.eu_contributors_clear([["x", 1956]], 2026)[0])
        self.assertFalse(V.eu_contributors_clear([["x", None]], 2026)[0])
        self.assertFalse(V.eu_contributors_clear([], 2026)[0])
        self.assertFalse(V.eu_contributors_clear(None, 2026)[0])

    def test_tasman_pack_opted_in(self):
        self.assertTrue(sources.VOYAGE_SOURCES["tasman-1642"].get("eu_clearance"))


class WriteRefusals(unittest.TestCase):
    """--write reaches the database only through admitted_in_db/existing_rows
    and the graph only through run.main — all three replaced here."""

    def setUp(self):
        P.VOYAGE_SOURCES["t-write"] = WRITE_VOYAGE
        self.saved = (P.Network, P.admitted_in_db, P.existing_rows, sys.modules.get("run"))
        P.Network = lambda: P.Recorded(FIX)
        self.calls = []
        fake = types.ModuleType("run")
        fake.main = lambda: self.calls.append(list(sys.argv))
        sys.modules["run"] = fake
        self.argv = sys.argv

    def tearDown(self):
        P.Network, P.admitted_in_db, P.existing_rows, run = self.saved
        if run is None:
            sys.modules.pop("run", None)
        else:
            sys.modules["run"] = run
        sys.argv = self.argv
        P.VOYAGE_SOURCES.pop("t-write", None)

    def go(self, recorded, rows=0, extra=()):
        P.admitted_in_db = lambda ids: {i: recorded.get(i) for i in ids}
        P.existing_rows = lambda v: rows
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            return P.main(["--voyage", "t-write", "--network", "--write", "--today", "2026-11-28", *extra])

    def test_stale_machine_acceptance_refused(self):
        with self.assertRaises(SystemExit) as e:
            self.go({"dereizenvanabelj00tasm": MACHINE, "jstor-25733727": MACHINE})
        self.assertIn("stale", str(e.exception))
        self.assertEqual(self.calls, [])

    def test_unrecorded_item_refused(self):
        with self.assertRaises(SystemExit) as e:
            self.go({"dereizenvanabelj00tasm": CLEARED})
        self.assertIn("jstor-25733727", str(e.exception))
        self.assertEqual(self.calls, [])

    def test_existing_rows_need_explicit_wipe(self):
        ok = {"dereizenvanabelj00tasm": CLEARED, "jstor-25733727": MACHINE}
        with self.assertRaises(SystemExit) as e:
            self.go(ok, rows=42)
        self.assertIn("--wipe", str(e.exception))
        self.assertEqual(self.calls, [])
        self.go(ok, rows=42, extra=("--wipe",))
        self.assertEqual(self.calls, [["run.py", "--voyage", "t-write", "--policy", "strict", "--wipe"]])

    def test_clean_write_hands_over_without_wipe(self):
        self.go({"dereizenvanabelj00tasm": CLEARED, "jstor-25733727": MACHINE})
        self.assertEqual(self.calls, [["run.py", "--voyage", "t-write", "--policy", "strict"]])

    def test_eu_refusal_blocks_write(self):
        conf = json.loads(json.dumps(WRITE_VOYAGE))
        conf["texts"][2]["contributors"] = [["Someone", 1960]]
        P.VOYAGE_SOURCES["t-write"] = conf
        with self.assertRaises(SystemExit) as e:
            self.go({"dereizenvanabelj00tasm": CLEARED, "jstor-25733727": MACHINE})
        self.assertIn("refused", str(e.exception))
        self.assertEqual(self.calls, [])

    def test_wikisource_label_is_the_gates(self):
        rows = [P.assess(i, P.Recorded(FIX), TODAY) for i in P.plan_items("t-write")]
        ws = [r for r in rows if r["kind"] == "wikisource"][0]
        self.assertEqual(ws["license"], "Public domain")   # declared CC BY-SA ignored


class LoadSourcesEU(unittest.TestCase):
    """`run.py --voyage X` on an opted-in voyage: the graph itself refuses."""

    def run_node(self, conf, admissions):
        from vitruvyan_motus import GraphSpec, Runtime, State
        import pipeline_native as PN
        from test_codex import _FakeStaging
        spec = GraphSpec.from_dict({"schema_version": "1.0.0", "name": "ls", "version": "1.0.0",
                                    "entry": "load_sources",
                                    "nodes": [{"name": "load_sources", "effect_class": "recorded_effect"}],
                                    "transitions": {"load_sources": {"kind": "terminal"}}})
        store = _FakeStaging()
        saved = (PN.staging, PN.F.fetch_archive_text, PN.F.fetch_gutenberg, PN.F.fetch_wikisource,
                 PN.F.commons_images, PN.V.fetch_metadata, PN._item_admission)
        PN.VOYAGE_SOURCES["t-eu"] = conf
        PN.staging = store
        PN.F.fetch_archive_text = PN.F.fetch_gutenberg = lambda url: "body " * 200
        PN.F.fetch_wikisource = lambda lang, title: "body " * 200
        PN.F.commons_images = lambda q, n: []
        PN.V.fetch_metadata = lambda ident, timeout=40: meta(ident)
        PN._item_admission = lambda cfg, ident: admissions.get(ident)
        try:
            cfg = PN.IngestConfig(voyage="t-eu")
            node = PN.make_ingestion_nodes(cfg, "r")["load_sources"]
            state = Runtime(spec, {"load_sources": node}).run(State.empty("t"), run_id="r").state
        finally:
            (PN.staging, PN.F.fetch_archive_text, PN.F.fetch_gutenberg, PN.F.fetch_wikisource,
             PN.F.commons_images, PN.V.fetch_metadata, PN._item_admission) = saved
            PN.VOYAGE_SOURCES.pop("t-eu", None)
        return state, store.get(cfg, "r", store.RAW)

    def test_held_unrecorded_and_undated_never_ingested(self):
        conf = {"eu_clearance": True, "texts": [
            *WRITE_VOYAGE["texts"],
            {"kind": "gutenberg", "title": "Modern translator", "lang": "en",
             "url": "https://www.gutenberg.org/cache/epub/1/pg1.txt", "license": "Public domain",
             "contributors": [["Old author", 1700], ["Translator", 1961]]},
            {"kind": "gutenberg", "title": "Undated", "lang": "en",
             "url": "https://www.gutenberg.org/cache/epub/2/pg2.txt", "license": "Public domain"}]}
        # Meyjes is held today and only machine-accepted on record (stale);
        # Leupe is accepted and recorded.
        state, raw = self.run_node(conf, {"dereizenvanabelj00tasm": MACHINE, "jstor-25733727": MACHINE})
        self.assertEqual(sorted(r["title"] for r in raw), ["A Wikisource page", "Leupe 1855"])
        why = {r.what: r.reason for r in state.rejections}
        self.assertIn("stale", why["Meyjes 1919"])
        self.assertIn("Translator died 1961", why["Modern translator"])
        self.assertIn("no dated contributors", why["Undated"])
        ws = [r for r in raw if r["title"] == "A Wikisource page"][0]
        self.assertEqual(ws["license"], "Public domain")   # gate's, not the declared CC BY-SA

    def test_cleared_hold_is_ingested(self):
        state, raw = self.run_node(WRITE_VOYAGE, {"dereizenvanabelj00tasm": CLEARED, "jstor-25733727": MACHINE})
        self.assertIn("Meyjes 1919", [r["title"] for r in raw])

    def test_opt_out_voyage_unchanged(self):
        conf = {"texts": [{"kind": "gutenberg", "title": "Legacy", "lang": "en",
                           "url": "https://www.gutenberg.org/cache/epub/3/pg3.txt", "license": "Public domain"}]}
        state, raw = self.run_node(conf, {})
        self.assertEqual([r["title"] for r in raw], ["Legacy"])


if __name__ == "__main__":
    unittest.main()


class GraphDeclarationTest(unittest.TestCase):
    """Every Fact/Decision key load_sources writes must be declared on the node:
    the Motus runtime aborts the node on an undeclared write, which mocked
    load_sources tests cannot see (the first real tasman-1642 run failed so)."""

    def test_load_sources_writes_are_declared(self):
        import inspect
        import re
        import pipeline_native as P
        node = [n for n in P.INGESTION_SPEC.nodes if n.name == "load_sources"][0]
        source = inspect.getsource(P)
        body = source[source.index("def load_sources"):]
        body = body[:body.index("\n    def ", 1)] if "\n    def " in body[1:] else body
        keys = set(re.findall(r'(?:Decision|Fact)\(\s*"([a-z_]+)"', body))
        self.assertTrue(keys, "expected at least one written key")
        self.assertFalse(keys - set(node.writes_declared), f"undeclared: {keys - set(node.writes_declared)}")
