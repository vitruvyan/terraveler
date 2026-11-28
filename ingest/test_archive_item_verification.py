"""The per-item archive.org verifier, pinned against recorded metadata.

    python3 -m unittest test_archive_item_verification -v      (from ingest/)

Offline: every real fixture in fixtures/archive_metadata/ is the observed
archive.org/metadata response of an item already in the corpus (files trimmed
to the text derivatives the lending check reads). Synthetic cases are built by
altering one of them, so each refusal is tested against an otherwise-good item.
"""
import copy
import datetime as dt
import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import archive_item_verification as V

HERE = Path(__file__).resolve().parent
FIXTURES = HERE / "fixtures" / "archive_metadata"
TODAY = dt.date(2026, 11, 28)


def fixture(ident):
    return json.loads((FIXTURES / f"{ident}.json").read_text(encoding="utf-8"))


def judge(payload, ident="x"):
    return V.evaluate(ident, payload, today=TODAY)


def altered(ident="reportsondiscove00markrich", files=None, **meta):
    p = copy.deepcopy(fixture(ident))
    for k, v in meta.items():
        k = k.replace("__", "-")
        if v is None:
            p["metadata"].pop(k, None)
        else:
            p["metadata"][k] = v
    if files is not None:
        p["files"] = files
    return p


class TheCorpusItems(unittest.TestCase):
    """What the verifier decides for the archive.org items already ingested."""
    EXPECTED = {
        "reportsondiscove00markrich": ("needs_human_review", 1872, "unverified"),  # Pizarro (Estete, Sancho undated)
        # Cartier: only Cartier (d. 1557) is dated; Biggar, the 1924 editor, is named nowhere.
        "voyagesofjacques0000cart_f4g3": ("needs_human_review", 1924, "unverified"),
        "worldencompassed16drak": ("public_domain", 1854, "cleared_by_age"),     # Drake
        "in.ernet.dli.2015.49333": ("needs_human_review", 1884, "unverified"),     # Xuanzang (Beal undated)
        "bim_eighteenth-century_a-voyage-round-the-world_la-prouse-jean-franoi_1799": ("public_domain", 1799, "cleared_by_age"),
        "lettersofcorts01cortuoft": ("public_domain", 1908, "edition_cleared"),     # MacNutt 1863-1927
        "travelsofmarcopo92polo": ("public_domain", 1892, "edition_cleared"),       # Wright 1810-1877
        "historyanddescr02porygoog": ("needs_human_review", 1896, "unverified"),
        "verrazanosvoyage00verr": ("needs_human_review", 1916, "unverified"),
    }

    def test_each_recorded_item(self):
        for ident, (verdict, year, life) in self.EXPECTED.items():
            with self.subTest(ident):
                r = V.evaluate(ident, fixture(ident), today=TODAY)
                self.assertEqual(r["verdict"], verdict, r["reason"])
                self.assertEqual(r["rights_basis"], "us_publication_year" if verdict == "public_domain" else None)
                self.assertEqual(r["evidence"]["publication_year"], year)
                self.assertEqual(r["evidence"]["life_plus_70"]["status"], life)

    def test_every_fixture_is_decided_and_the_evidence_is_complete(self):
        for path in sorted(FIXTURES.glob("*.json")):
            ident = path.stem
            r = V.evaluate(ident, fixture(ident), today=TODAY)
            e = r["evidence"]
            self.assertIn(r["verdict"], ("public_domain", "creative_commons", "needs_human_review", "rejected"))
            self.assertEqual(e["verifier_version"], V.VERIFIER_VERSION)
            self.assertEqual(e["metadata_url"], f"https://archive.org/metadata/{ident}")
            for field in ("date", "collection", "mediatype"):
                self.assertIn(field, e["metadata"], ident)
            self.assertRegex(e["raw_sha256"], r"^[0-9a-f]{64}$")
            self.assertTrue(e["text_files"], ident)
            self.assertTrue(e["cannot_prove"])

    def test_gibb_1929_is_never_public_domain(self):
        # Gibb (1895-1971) appears only, undated, in the description: EU
        # life+70 runs to the end of 2041. Held for a human, not admitted.
        r = V.evaluate("pli.kerala.rare.27987", fixture("pli.kerala.rare.27987"), today=TODAY)
        self.assertIn(r["verdict"], ("needs_human_review", "rejected"))
        self.assertIsNone(r["rights_basis"])
        self.assertIn("Ibn Battuta", r["evidence"]["life_plus_70"]["undated"])

    def test_a_held_item_lists_the_names_a_human_must_check(self):
        r = V.evaluate("in.ernet.dli.2015.49333", fixture("in.ernet.dli.2015.49333"), today=TODAY)
        self.assertEqual(r["reason_code"], "life_plus_70_unverified")
        self.assertIn("Beal, Samuel", r["reason"])
        self.assertEqual(r["evidence"]["life_plus_70"]["undated"], ["Beal, Samuel"])

    def test_deterministic(self):
        a = V.evaluate("worldencompassed16drak", fixture("worldencompassed16drak"), today=TODAY)
        b = V.evaluate("worldencompassed16drak", fixture("worldencompassed16drak"), today=TODAY)
        self.assertEqual(json.dumps(a, sort_keys=True), json.dumps(b, sort_keys=True))


class Refusals(unittest.TestCase):
    def assertRefused(self, payload, code):
        r = judge(payload)
        self.assertEqual(r["verdict"], "rejected", r["reason"])
        self.assertEqual(r["reason_code"], code, r["reason"])
        self.assertIsNone(r["rights_basis"])

    def test_no_metadata(self):
        self.assertRefused(None, "metadata_unavailable")
        self.assertRefused({}, "metadata_unavailable")
        self.assertRefused({"metadata": {}}, "metadata_unavailable")

    def test_dark_item(self):
        p = altered(); p["is_dark"] = True
        self.assertRefused(p, "item_dark")

    def test_no_file_list_cannot_prove_it_is_not_lending(self):
        self.assertRefused(altered(files=[]), "files_unavailable")

    def test_not_a_text(self):
        self.assertRefused(altered(mediatype="movies"), "not_texts")

    def test_lending_only_access_restricted(self):
        # Columbus's Diario, Dunn & Kelley 1989: the edition that first fooled us.
        self.assertRefused(altered(access__restricted__item="true"), "access_restricted")

    def test_lending_collection(self):
        self.assertRefused(altered(collection=["inlibrary", "printdisabled", "americana"]), "lending_collection")

    def test_private_text_derivatives_mean_lending(self):
        files = [{"name": "x_djvu.txt", "format": "DjVuTXT", "private": "true"}]
        self.assertRefused(altered(files=files), "lending_files_private")

    def test_user_upload_with_a_self_applied_licence(self):
        # Gibb's Hakluyt Ibn Battuta (1958-94) under a "public domain mark" in community.
        self.assertRefused(altered(collection=["community"], licenseurl="http://creativecommons.org/publicdomain/mark/1.0/"),
                           "unvetted_collection")

    def test_copyright_status_other_than_not_in_copyright(self):
        self.assertRefused(altered(possible__copyright__status="UNDETERMINED"), "copyright_status_restrictive")
        self.assertRefused(altered(possible__copyright__status="IN_COPYRIGHT"), "copyright_status_restrictive")

    def test_restrictive_licence_or_rights(self):
        self.assertRefused(altered(licenseurl="https://creativecommons.org/licenses/by-nc/4.0/"), "rights_statement_restrictive")
        self.assertRefused(altered(rights="All rights reserved"), "rights_statement_restrictive")

    def test_legible_death_within_seventy_years(self):
        # A 1929 translation whose translator died in 1971: US public domain,
        # but life+70 has not run. Refused when the catalogue says so.
        p = altered("pli.kerala.rare.27987", creator=["Ibn Battuta, 1304-1377", "Gibb, H. A. R. (Hamilton Alexander Rosskeen), 1895-1971"])
        r = judge(p)
        self.assertEqual(r["reason_code"], "life_plus_70_unexpired", r["reason"])
        self.assertEqual(r["evidence"]["life_plus_70"]["unexpired"][0]["death"], 1971)

    def test_death_in_1955_has_run_in_2026_but_1956_has_not(self):
        self.assertEqual(judge(altered(creator="Someone, 1880-1955", **{"associated-names": None}))["verdict"], "public_domain")
        self.assertEqual(judge(altered(creator="Someone, 1880-1956"))["reason_code"], "life_plus_70_unexpired")

    def test_a_death_in_the_description_condemns(self):
        p = altered("pli.kerala.rare.27987", description="<p>Pages: 421</p><p>Gibb, H. A. R. (1895-1971) (Tr.)</p>")
        r = judge(p)
        self.assertEqual(r["reason_code"], "life_plus_70_unexpired", r["reason"])
        self.assertEqual(r["evidence"]["life_plus_70"]["unexpired"][0]["death"], 1971)
        self.assertEqual(judge(altered("pli.kerala.rare.27987", description="translated by Gibb, died 1971"))["reason_code"],
                         "life_plus_70_unexpired")

    def test_the_description_never_clears_and_voyage_years_are_not_lives(self):
        # "1785-1788" is a voyage, not a life; an old range in the description
        # cannot clear an undated catalogue name.
        r = judge(altered("in.ernet.dli.2015.49333", description="Voyages of 1785-1788; Beal (1825-1889)"))
        self.assertEqual(r["verdict"], "needs_human_review")

    def test_no_date(self):
        self.assertRefused(altered(date=None, year=None), "no_publication_date")

    def test_work_date_is_not_the_edition(self):
        self.assertRefused(altered(date="1354"), "date_is_work_not_edition")

    def test_modern_reprint(self):
        # Ibn Battuta, Cambridge UP reprint of 2012 carrying an 1829 title.
        self.assertRefused(altered(date="2012", publisher="Cambridge University Press"), "published_after_cutoff")
        self.assertRefused(altered(date="1930"), "published_after_cutoff")

    def test_a_range_is_as_young_as_its_last_volume(self):
        self.assertRefused(altered(date="1925-1931"), "published_after_cutoff")


class Acceptances(unittest.TestCase):
    def test_explicit_open_licence_from_an_institution(self):
        r = judge(altered(date="1985", licenseurl="https://creativecommons.org/licenses/by-sa/4.0/"))
        self.assertEqual((r["verdict"], r["rights_basis"]), ("creative_commons", "explicit_licence"))
        r = judge(altered(date="1985", licenseurl="http://creativecommons.org/publicdomain/zero/1.0/"))
        self.assertEqual((r["verdict"], r["rights_basis"]), ("public_domain", "explicit_licence"))

    def test_cutoff_year_itself(self):
        self.assertEqual(judge(altered(date="1929", creator="Someone, 1800-1900", **{"associated-names": None}))["verdict"],
                         "public_domain")

    def test_basis_a_needs_a_creativecommons_url_not_open_sounding_text(self):
        r = judge(altered(date="1987", licenseurl="Public Domain"))
        self.assertNotEqual(r["rights_basis"], "explicit_licence")
        self.assertNotIn(r["verdict"], ("public_domain", "creative_commons"))
        r = judge(altered(date="1987", licenseurl="https://example.org/licenses/by/4.0/"))
        self.assertEqual(r["verdict"], "rejected")
        r = judge(altered(date="1987", licenseurl="https://creativecommons.org/publicdomain/mark/1.0/"))
        self.assertEqual((r["verdict"], r["rights_basis"]), ("public_domain", "explicit_licence"))

    def test_the_original_authors_dates_never_clear_a_modern_edition(self):
        # The reviewer's probe: Gibb's 1929 translation with the author dated.
        r = judge(altered("pli.kerala.rare.27987", creator="Ibn Battuta, 1304-1377"))
        self.assertEqual(r["verdict"], "needs_human_review", r["reason"])
        self.assertFalse(r["evidence"]["life_plus_70"]["edition_contributor_dated"])
        # Even with the free text gone, 1377 is not a contributor of a 1929 book.
        r = judge(altered("pli.kerala.rare.27987", creator="Ibn Battuta, 1304-1377", description=None))
        self.assertEqual(r["verdict"], "needs_human_review", r["reason"])
        self.assertIn("1929 edition", r["reason"])

    def test_every_contributor_must_be_dated_including_free_text_ones(self):
        base = dict(date="1924", creator=["Cartier, Jacques, 1491-1557", "Biggar, H. P. (Henry Percival), 1872-1938"],
                    **{"associated-names": None})
        self.assertEqual(judge(altered(description="xiv, 330 p.", **base))["verdict"], "public_domain")
        r = judge(altered(description="Translated by Someone Else", **base))
        self.assertEqual(r["verdict"], "needs_human_review")
        self.assertIn("Someone Else translated by [free text]", r["evidence"]["life_plus_70"]["unchecked"])
        self.assertEqual(judge(altered(description="Translated by Someone Else (1850-1920)", **base))["verdict"],
                         "public_domain")

    def test_gibb_hold_names_every_contributor_to_check(self):
        r = V.evaluate("pli.kerala.rare.27987", fixture("pli.kerala.rare.27987"), today=TODAY)
        unchecked = r["evidence"]["life_plus_70"]["unchecked"]
        for who in ("Gibb, H R A (Com.)", "Denison Ross (Ed.)", "Eileen Power (Tr.)", "Ibn Battuta"):
            self.assertTrue(any(who in u for u in unchecked), (who, unchecked))
            self.assertIn(who, r["reason"])


class Identifiers(unittest.TestCase):
    def test_shared_cases_with_the_sql_twin(self):
        cases = json.loads((HERE.parent / "test" / "fixtures" / "archive-identifier-cases.json").read_text())["cases"]
        for url, expected in cases:
            with self.subTest(url):
                self.assertEqual(V.identifier_of(url), expected)

    def test_bare_identifier(self):
        self.assertEqual(V.identifier_of("worldencompassed16drak"), "worldencompassed16drak")
        self.assertIsNone(V.identifier_of("../etc/passwd"))


class Cli(unittest.TestCase):
    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = V.main(list(args))
        return code, out.getvalue(), err.getvalue()

    def test_dry_run_writes_nothing_and_never_connects(self):
        V_connect = V._connect
        V._connect = lambda: self.fail("a dry run must not open a database connection")
        try:
            code, out, err = self.run_cli("--fixtures", str(FIXTURES), "--today", "2026-11-28", "--json",
                                          "https://archive.org/details/worldencompassed16drak",
                                          "https://archive.org/download/pli.kerala.rare.27987/pli.kerala.rare.27987_djvu.txt",
                                          "https://archive.org/details/pli.kerala.rare.27987")
        finally:
            V._connect = V_connect
        self.assertEqual(code, 0)
        rows = [json.loads(l) for l in out.splitlines()]
        self.assertEqual([r["identifier"] for r in rows], ["worldencompassed16drak", "pli.kerala.rare.27987"])
        self.assertIn("nothing written", err)

    def test_missing_fixture_is_a_refusal_not_a_skip(self):
        code, out, _ = self.run_cli("--fixtures", str(FIXTURES), "--json", "no-such-item-anywhere")
        self.assertEqual(json.loads(out)["verdict"], "rejected")

    def test_clearance_is_one_item_at_a_time(self):
        for args in (("a1", "a2"), ("--from-db",), ("--from-db", "a1"), ()):
            with self.assertRaises(SystemExit):
                self.run_cli("--clear", "--write", "--reason", "r", "--actor", "editor", *args)

    def test_revocation_and_clearance_need_write_reason_and_actor(self):
        for flag in ("--revoke", "--clear"):
            with self.assertRaises(SystemExit):
                self.run_cli(flag, "pli.kerala.rare.27987")
            with self.assertRaises(SystemExit):
                self.run_cli(flag, "--write", "--actor", "editor", "pli.kerala.rare.27987")

    def test_write_records_through_one_connection(self):
        executed = []
        latest = {"reportsondiscove00markrich": {"id": 41, "verdict": "needs_human_review"},
                  "worldencompassed16drak": {"id": 42, "verdict": "public_domain"}}

        class Cur:
            def __enter__(s): return s
            def __exit__(s, *a): return False
            def execute(s, sql, params=None): executed.append((sql, params))
            def fetchone(s):
                if executed[-1][0].lstrip().startswith("select"):
                    return latest.get(executed[-1][1][1])
                return {"id": len(executed), "evidence_sha256": "0" * 64}

        class Conn:
            def __enter__(s): return s
            def __exit__(s, *a): return False
            def cursor(s): return Cur()

        saved = V._connect
        V._connect = lambda: Conn()
        try:
            code, out, _ = self.run_cli("--fixtures", str(FIXTURES), "--today", "2026-11-28", "--write", "worldencompassed16drak")
            self.assertEqual(code, 0)
            sql, params = executed[0]
            self.assertIn("insert into public.source_item_verifications", sql)
            self.assertEqual(params[:3], ("archive_org_metadata", "worldencompassed16drak", "public_domain"))
            self.assertEqual(params[7], "system")
            executed.clear()
            self.run_cli("--revoke", "--write", "--reason", "Gibb d. 1971; EU life+70 runs to 2041", "--actor", "editor",
                         "pli.kerala.rare.27987")
            _, params = executed[0]
            self.assertEqual((params[2], params[3], params[7], params[8]), ("rejected", "human_revoked", "human", "editor"))
            executed.clear()
            self.run_cli("--clear", "--write", "--reason", "Estete and Sancho wrote in the 1530s", "--actor", "editor",
                         "reportsondiscove00markrich")
            _, params = executed[1]
            self.assertEqual((params[2], params[3], params[5], params[7]), ("public_domain", "human_cleared", "human_clearance", "human"))
            self.assertEqual(json.loads(params[10])["clears_verification_id"], 41)
            executed.clear()
            with self.assertRaises(SystemExit):   # only a hold can be cleared
                self.run_cli("--clear", "--write", "--reason", "r", "--actor", "editor", "worldencompassed16drak")
            self.assertEqual(len(executed), 1, "nothing inserted")
        finally:
            V._connect = saved


if __name__ == "__main__":
    unittest.main()
