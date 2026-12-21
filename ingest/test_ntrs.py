"""NTRS (NASA Technical Reports Server): the rights rule, its verification, its fetch.

    python3 -m unittest test_ntrs -v          (from ingest/)

No network. Two records saved in the shape NTRS serves them:
  - 20040111379: PUBLIC_USE_PERMITTED, admissible.
  - 19770021111: Pioneer Odyssey (SP-349), GOV_PERMITTED (co-authors outside
    NASA, a science writer) — must be refused.
"""
import copy
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.append(os.path.dirname(__file__))
import fetch as F
import ntrs
import whitelist

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "test" / "fixtures" / "ntrs"
OK = json.loads((FIX / "20040111379.json").read_text(encoding="utf-8"))
ODYSSEY = json.loads((FIX / "19770021111.json").read_text(encoding="utf-8"))
URL = "https://ntrs.nasa.gov/citations/20040111379"
URL_BAD = "https://ntrs.nasa.gov/citations/19770021111"


def records(extra=None):
    table = {ntrs.metadata_url("20040111379"): OK, ntrs.metadata_url("19770021111"): ODYSSEY}
    table.update(extra or {})
    return lambda u: table[u]


def mutated(**changes):
    rec = copy.deepcopy(OK)
    for dotted, value in changes.items():
        cur = rec
        parts = dotted.split("__")
        for p in parts[:-1]:
            cur = cur[p]
        if value is ...:
            del cur[parts[-1]]
        else:
            cur[parts[-1]] = value
    return rec


class CitableUrl(unittest.TestCase):
    def test_a_citation_url_is_citable(self):
        for u in [URL, URL + "/", "https://ntrs.nasa.gov:443/citations/19770021111", "https://ntrs.nasa.gov/citations/123456789012"]:
            self.assertTrue(ntrs.is_citation_url(u), u)

    def test_nothing_else_on_the_host_is_a_citable_item(self):
        for bad in [
            "https://ntrs.nasa.gov/search?q=pioneer",
            "https://ntrs.nasa.gov/citations/",
            "https://ntrs.nasa.gov/citations/1234567",            # 7 digits
            "https://ntrs.nasa.gov/citations/1234567890123",      # 13 digits
            "https://ntrs.nasa.gov/citations/2004011137a",
            "https://ntrs.nasa.gov/citations/20040111379/../x",
            "https://ntrs.nasa.gov/citations/20040111379?x=1",
            "https://ntrs.nasa.gov/citations/20040111379#frag",
            "https://ntrs.nasa.gov/api/citations/20040111379",
            "https://ntrs.nasa.gov/api/citations/20040111379/downloads/20040111379.txt",
            "http://ntrs.nasa.gov/citations/20040111379",
            "https://ntrs.nasa.gov:8443/citations/20040111379",
            "https://user:pw@ntrs.nasa.gov/citations/20040111379",
            "https://ntrs.nasa.gov.evil.example/citations/20040111379",
            "https://evilntrs.nasa.gov/citations/20040111379",
            "https://ntrs.nasa.gov@evil.example/citations/20040111379",
            "", "not a url",
        ]:
            self.assertFalse(ntrs.is_citation_url(bad), bad)


class Rule(unittest.TestCase):
    def test_the_admissible_record_passes(self):
        self.assertIsNone(ntrs.rights_failure(OK, "20040111379"))

    def test_pioneer_odyssey_is_refused_on_its_determination(self):
        why = ntrs.rights_failure(ODYSSEY, "19770021111")
        self.assertIn("determinationType", why)
        self.assertIn("GOV_PERMITTED", why)

    def test_a_us_government_work_is_admitted(self):
        # NTRS: "Work of the US Gov. Public Use Permitted" (e.g. 19990064262, Pioneer 10/11 CRT).
        self.assertIsNone(ntrs.rights_failure(mutated(copyright__determinationType="GOV_PUBLIC_USE_PERMITTED"), "20040111379"))
        self.assertIsNotNone(ntrs.rights_failure(mutated(copyright__determinationType=["GOV_PUBLIC_USE_PERMITTED"]), "20040111379"))

    def test_every_required_value_matters(self):
        for rec in [
            mutated(distribution="NASA"),
            mutated(distribution=...),
            mutated(disseminated="METADATA_ONLY"),
            mutated(downloadsAvailable=False),
            mutated(downloadsAvailable=...),
            mutated(copyright__determinationType="PUBLIC_USE_PERMITTED_WITH_CONDITIONS"),
            mutated(copyright__determinationType=...),
            mutated(copyright=...),
        ]:
            self.assertIsNotNone(ntrs.rights_failure(rec, "20040111379"), rec.get("copyright"))

    def test_every_rights_flag_refuses_when_true(self):
        for flag in ["containsThirdPartyMaterial", "containsIndication", "belongsToPublisher",
                     "belongsToContractor", "belongsToAuthors"]:
            why = ntrs.rights_failure(mutated(**{f"copyright__{flag}": True}), "20040111379")
            self.assertIn(flag, why)

    def test_a_record_without_its_own_plain_text_is_refused(self):
        draft = mutated(downloads=[{**OK["downloads"][0], "draft": True}])
        self.assertIn("plain-text", ntrs.rights_failure(draft, "20040111379"))
        self.assertIn("plain-text", ntrs.rights_failure(mutated(downloads=[]), "20040111379"))
        self.assertIn("plain-text", ntrs.rights_failure(mutated(downloads=...), "20040111379"))
        no_link = mutated(downloads=[{"draft": False, "links": {"pdf": "/api/citations/20040111379/downloads/x.pdf"}}])
        self.assertIn("plain-text", ntrs.rights_failure(no_link, "20040111379"))

    def test_the_text_link_must_be_that_records_own_txt(self):
        for link in ["/api/citations/19770021111/downloads/19770021111.txt",     # another record
                     "https://evil.example/api/citations/20040111379/downloads/x.txt",
                     "/api/citations/20040111379/downloads/x.pdf",
                     "/api/citations/20040111379/downloads/../x.txt",
                     "/api/citations/20040111379/downloads/x.txt?y=1"]:
            rec = mutated(downloads=[{"draft": False, "links": {"fulltext": link}}])
            self.assertIn("plain-text", ntrs.rights_failure(rec, "20040111379"), link)

    def test_a_draft_download_is_skipped_for_the_next_good_one(self):
        good = OK["downloads"][0]
        rec = mutated(downloads=[{**good, "draft": True}, good])
        self.assertIsNone(ntrs.rights_failure(rec, "20040111379"))

    def test_the_record_must_be_the_one_asked_for_and_a_dict(self):
        self.assertIn("does not match", ntrs.rights_failure(OK, "19770021111"))
        for junk in [None, [], "x", 3]:
            self.assertIsNotNone(ntrs.rights_failure(junk, "20040111379"))


class Verification(unittest.TestCase):
    def test_an_admissible_record_is_admitted_with_the_licence_label(self):
        ok, why = ntrs.verify_ntrs_item(URL, fetch_json=records())
        self.assertTrue(ok, why)
        self.assertEqual(why, "Public domain (NASA NTRS: public use permitted, no copyright indication, no third-party material)")

    def test_pioneer_odyssey_is_refused_with_the_reason(self):
        ok, why = ntrs.verify_ntrs_item(URL_BAD, fetch_json=records())
        self.assertFalse(ok)
        self.assertIn("GOV_PERMITTED", why)

    def test_a_non_citation_url_is_refused_without_fetching_anything(self):
        called = []
        ok, why = ntrs.verify_ntrs_item("https://ntrs.nasa.gov/search?q=x", fetch_json=lambda u: called.append(u))
        self.assertFalse(ok)
        self.assertEqual(called, [])
        self.assertIn("not an NTRS citation URL", why)

    def test_an_unreachable_record_is_refused_on_the_safe_side(self):
        def boom(u):
            raise ConnectionError("timed out")
        ok, why = ntrs.verify_ntrs_item(URL, fetch_json=boom)
        self.assertFalse(ok)
        self.assertIn("unreachable", why)

    def test_an_unexpected_response_is_refused(self):
        for junk in [{}, {"error": "x"}, [], None]:
            ok, _ = ntrs.verify_ntrs_item(URL, fetch_json=lambda u, j=junk: j)
            self.assertFalse(ok)


class RegistryIntegration(unittest.TestCase):
    def setUp(self):
        self.mode = os.environ.get("SOURCE_AUTHORITY_MODE")
        os.environ["SOURCE_AUTHORITY_MODE"] = "registry"

    def tearDown(self):
        if self.mode is None:
            os.environ.pop("SOURCE_AUTHORITY_MODE", None)
        else:
            os.environ["SOURCE_AUTHORITY_MODE"] = self.mode

    REG = {"matched": True, "decision": "requires_item_verification", "endpoint_id": 99,
           "host_pattern": "ntrs.nasa.gov", "trust_mode": "item_verified",
           "verification_strategy": "ntrs_citation", "rights_class": "mixed", "policy_decision_id": 99}

    def test_the_strategy_is_registered(self):
        self.assertIn("ntrs_citation", whitelist._verification_strategies())

    @patch("source_governance_shadow.resolve_trust_from_db")
    def test_the_curators_gate_admits_the_good_record_and_refuses_odyssey(self, mock_resolve):
        mock_resolve.return_value = dict(self.REG)
        ok, why = whitelist.verify_source(URL, fetch_json=records())
        self.assertTrue(ok, why)
        ok, why = whitelist.verify_source(URL_BAD, fetch_json=records())
        self.assertFalse(ok)
        self.assertIn("GOV_PERMITTED", why)


class FetchText(unittest.TestCase):
    TXT = b"Pioneer 10 crossed the orbit of Jupiter.\n\nThe spacecraft returned data.\n"

    def test_fetch_reads_only_the_records_own_text_link(self):
        asked = []

        def get(u):
            asked.append(u)
            return self.TXT
        text = ntrs.fetch_ntrs_text(URL, fetch_json=records(), fetch_bytes=get)
        self.assertEqual(asked, ["https://ntrs.nasa.gov/api/citations/20040111379/downloads/20040111379.txt"])
        self.assertIn("Pioneer 10 crossed", text)

    def test_a_refused_record_is_never_read(self):
        asked = []
        with self.assertRaises(ValueError) as cm:
            ntrs.fetch_ntrs_text(URL_BAD, fetch_json=records(), fetch_bytes=lambda u: asked.append(u))
        self.assertIn("GOV_PERMITTED", str(cm.exception))
        self.assertEqual(asked, [])

    def test_the_size_cap(self):
        big = b"x" * (ntrs.MAX_FULLTEXT_BYTES + 1)
        with self.assertRaises(ValueError):
            ntrs.fetch_ntrs_text(URL, fetch_json=records(), fetch_bytes=lambda u: big)

    def test_off_host_urls_are_refused_by_the_http_layer(self):
        for u in ["https://evil.example/x", "http://ntrs.nasa.gov/x", "https://ntrs.nasa.gov:8443/x",
                  "https://user:pw@ntrs.nasa.gov/x"]:
            with self.assertRaises(ValueError):
                ntrs._get(u, 10)

    def test_kind_ntrs_returns_the_text_through_fetch_by_kind(self):
        with patch.object(ntrs, "fetch_record", side_effect=lambda url, fj=None: OK), \
             patch.object(ntrs, "_get", return_value=self.TXT):
            text = F.fetch_by_kind({"kind": "ntrs", "url": URL})
        self.assertIn("returned data", text)

    def test_kind_ntrs_refuses_a_non_citation_url(self):
        with self.assertRaises(ValueError):
            F.fetch_by_kind({"kind": "ntrs", "url": "https://ntrs.nasa.gov/search?q=x"})


class SharedVocab(unittest.TestCase):
    def test_the_shared_vocab_is_what_the_python_rule_reads(self):
        shape = json.loads((ROOT / "vocab" / "ntrs.json").read_text(encoding="utf-8"))
        self.assertEqual(shape["host"], ntrs.HOST)
        self.assertEqual(shape["licence"], ntrs.LICENCE)
        self.assertEqual(shape["required"]["copyright.determinationType"], ["PUBLIC_USE_PERMITTED", "GOV_PUBLIC_USE_PERMITTED"])


if __name__ == "__main__":
    unittest.main()
