"""Per-item verification of archive.org sources — the record the corpus read trusts.

    python3 ingest/archive_item_verification.py --from-db            # dry run, prints
    python3 ingest/archive_item_verification.py ID_OR_URL ... --write # records

archive.org is approved in the source registry as `item_verified`: the host
mixes public-domain scans with in-copyright lending books under one URL shape,
so the host proves nothing and every item must prove itself. Ingestion already
checks an item at fetch time (whitelist.verify_archive_item), but that check
leaves no durable record, and the editorial research read — which must decide,
per chunk, whether a text may be handed to a model as research — had nothing to
consult. So it refused every archive.org chunk: 18,361 of them, whole dossiers.

This module is the missing record. It is deterministic (no LLM): one
archive.org metadata document in, one verdict out, and the verdict is appended
to `source_item_verifications` together with the evidence it was read from.
The corpus read admits an archive.org chunk only when its item's latest
machine verdict is an acceptance (or a hold a human has cleared) and no human
has revoked the item.

THE RULE (verifier_version below; every constant is recorded in the evidence)
-----------------------------------------------------------------------------
Refused, in this order, on the first that applies:

  1. metadata unavailable, item dark, or no file list to inspect;
  2. mediatype is not `texts`;
  3. lending: `access-restricted-item`, a lending collection (inlibrary,
     printdisabled, lendinglibrary, browserlending), or any text derivative
     (djvu.txt, pdf, epub, djvu.xml, hocr) marked private;
  4. an unvetted upload collection (community, opensource) — the licence
     field there is the uploader's own checkbox;
  5. `possible-copyright-status` present and anything but "not in copyright";
  6. a `licenseurl` or `rights` statement that is present but not a plain open
     licence (NC/ND, reserved rights, prose) — classified by ingest/licence.py,
     the same reader the Curator's quotation check uses;
  7. a death year within the last 70 years (life+70 not yet run — Terraveler
     is an EU company, and the EU and UK count from the death of the author,
     translator or editor), legible either in a dated contributor field or as
     a life-date range / "d. YYYY" in the free-text description.

Then accepted on one of two bases:

  A. explicit_licence — `licenseurl` is a URL on creativecommons.org naming
     CC0, the Public Domain Mark, CC BY or CC BY-SA. A licenseurl that is text
     ("Public Domain") is not basis A, whatever it says;
  B. us_publication_year — the latest four-digit year in `date` (else `year`)
     is between 1450 and PD_PUBLICATION_CUTOFF (1929) — public domain in the
     US, where the term runs 95 years from publication — AND life+70 is
     established: either "cleared_by_age" (printed by 1860 in 2026, so no one
     who worked on it can have died within 70 years) or "edition_cleared":
       (a) every contributor found ANYWHERE — the creator, associated-names,
           translator and editor fields, and names the free text (description,
           notes, title) marks with a role: "(Tr.)", "(Ed.)", "(Com.)",
           "(Comp.)", "translated / edited / compiled / introduction / notes
           by …" — is dated and dead more than 70 years; AND
       (b) at least one dated contributor plausibly belongs to THIS edition:
           died no earlier than EDITION_WINDOW (40) years before it was printed.
     (b) is what stops the original author's dates from clearing a modern
     edition: Ibn Battuta's 1377 says nothing about a 1929 translation.

A volume that passes the US rule but whose life+70 is "unverified" is HELD:
verdict needs_human_review, and the evidence and reason list every name a
human must check — undated catalogue names, role-marked free-text names with
their role, and "no dated contributor of this edition" when (b) fails. It is
not admitted until a human clears that exact verification (--clear, one item
at a time). Refused if no basis applies (no date, a date before printing — the
date of the work, not the volume — or a date after the cutoff).

WHAT THE METADATA CAN AND CANNOT PROVE
--------------------------------------
It can prove: that the item is not lending-only; who scanned it; what year the
catalogue gives for the volume; the life dates of the contributors the
catalogue chose to list with dates.

It cannot prove: that the catalogue date is the printing date of the scanned
volume rather than of the work; that every translator, editor and annotator is
listed (Gibb's 1929 Ibn Battuta names Gibb only in the free-text description);
or the death year of any undated name. Biggar, editor of the 1924 Cartier, is
not named anywhere in the metadata, so only Cartier (d. 1557) is dated and rule
(b) holds the item. Free-text names are found by role markers, deterministically;
a contributor the cataloguer mentions without one is still missed, which is why
(b) exists. A human who
knows better revokes the item (--revoke): revocation is permanent and outranks
any later machine acceptance or human clearance.

Nothing here publishes anything. The corpus read hands admitted text to the
research agents; publication still passes the Desk.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import whitelist  # noqa: E402
from licence import _classify as classify_statement  # noqa: E402

VERIFIER_VERSION = "archive-item-verify/1"
STRATEGY = "archive_org_metadata"
USER_AGENT = "Terraveler-SourceVerify/1.0 (+https://www.terraveler.com)"
METADATA_URL = "https://archive.org/metadata/{}"

PD_PUBLICATION_CUTOFF = whitelist.PD_PUBLICATION_CUTOFF
EARLIEST_PLAUSIBLE_PUBLICATION = whitelist.EARLIEST_PLAUSIBLE_PUBLICATION
UNVETTED_COLLECTIONS = frozenset(whitelist.UNVETTED_COLLECTIONS)
LENDING_COLLECTIONS = frozenset({"inlibrary", "printdisabled", "lendinglibrary", "browserlending"})
LIFE_PLUS = 70
# A contributor listed only with a birth year is taken as dead within this many
# years of it. Only used to CLEAR a name, never to condemn one.
MAX_LIFESPAN = 110
# Nobody contributes to a book before this age. With MAX_LIFESPAN it gives the
# one proof the catalogue can offer about names it does not list: a volume
# printed early enough that everyone who worked on it was dead 70 years ago.
MIN_CONTRIBUTOR_AGE = 15
CONTRIBUTOR_FIELDS = ("creator", "associated-names", "translator", "editor")
TEXT_DERIVATIVE = re.compile(r"(?:_djvu\.txt|\.pdf|\.epub|_djvu\.xml|_hocr\.html|_chocr\.html\.gz)$", re.I)
NOT_IN_COPYRIGHT = re.compile(r"^\s*(?:NOT_IN_COPYRIGHT|not in copyright\b.*|no known copyright\b.*)$", re.I | re.S)
# The SQL twin is public.source_item_identifier(); test fixtures pin them
# together. Deliberately the SAME pattern, not urlparse: no case folding, no
# default-port stripping, no ;params — a URL either has the one canonical shape
# both sides accept or neither admits it.
IDENTIFIER = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\Z")
ITEM_URL = re.compile(r"^https?://(?:www\.)?archive\.org/(?:details|download|stream|metadata|compress)/"
                      r"([A-Za-z0-9][A-Za-z0-9._-]{0,199})(?:[/?#]|\Z)")
ACCEPTED = ("public_domain", "creative_commons")


def identifier_of(value: str) -> str | None:
    """An item identifier from an archive.org item URL, or a bare identifier."""
    value = value or ""
    if "://" in value:
        m = ITEM_URL.match(value)
        return m.group(1) if m else None
    return value if IDENTIFIER.match(value) else None


def _as_list(v) -> list[str]:
    if v is None:
        return []
    return [str(x) for x in v] if isinstance(v, list) else [str(v)]


def _names(meta: dict) -> list[str]:
    out = []
    for field in CONTRIBUTOR_FIELDS:
        for value in _as_list(meta.get(field)):
            # associated-names packs several names into one string with "; ".
            out.extend(p.strip() for p in value.split(";") if p.strip())
    seen, uniq = set(), []
    for n in out:
        if n not in seen:
            seen.add(n)
            uniq.append(n)
    return uniq


_LIFE = re.compile(r"(?:ca\.\s*)?(\d{3,4})\??\s*-\s*(?:ca\.\s*)?(\d{3,4})\??")
_DIED = re.compile(r"\bd\.\s*(?:ca\.\s*)?(\d{3,4})")
_BORN = re.compile(r"\bb\.\s*(?:ca\.\s*)?(\d{3,4})|(?:^|[,\s])(\d{4})\s*-\s*$")
_CENTURY = re.compile(r"\b(\d{1,2})(?:st|nd|rd|th)\s+cent", re.I)


def _life_bound(name: str):
    """(kind, year): ('death', y) if a death year is legible, ('died_by', y) if
    only an upper bound can be inferred, or None when the name is undated."""
    m = _LIFE.search(name)
    if m:
        return ("death", int(m.group(2)))
    m = _DIED.search(name)
    if m:
        return ("death", int(m.group(1)))
    m = _BORN.search(name)
    if m:
        return ("died_by", int(m.group(1) or m.group(2)) + MAX_LIFESPAN)
    m = _CENTURY.search(name)
    if m:  # "16th cent" — active in the 1500s, dead by 1700 at the latest.
        return ("died_by", int(m.group(1)) * 100 + 100)
    return None


# Free text can only CONDEMN. A life-date range is two years 15-110 apart (so a
# voyage's "1785-1788" is not a life); "d. 1971" / "died 1971" is a death.
_DESC_RANGE = re.compile(r"(?<!\d)(1[5-9]\d\d|20\d\d)\s*[-\u2013]\s*(1[5-9]\d\d|20\d\d)(?!\d)")
_DESC_DIED = re.compile(r"\b(?:d\.|died)\s*(1[89]\d\d|20\d\d)(?!\d)", re.I)


def description_deaths(meta: dict) -> list[dict]:
    text = " ".join(_as_list(meta.get("description")))[:20000]
    out = []
    for m in _DESC_RANGE.finditer(text):
        born, died = int(m.group(1)), int(m.group(2))
        if 15 <= died - born <= MAX_LIFESPAN:
            out.append({"text": m.group(0), "death": died})
    out += [{"text": m.group(0), "death": int(m.group(1))} for m in _DESC_DIED.finditer(text)]
    return out


# Role-marked names in free text. A name is a run of capitalised tokens
# ("M. L. A. Milet-Mureau", "Gibb, H R A", "Edward Hagaman Hall"), optionally
# followed by life dates.
_TOKEN = r"[A-Z][A-Za-z\u00C0-\u024F'\u2019-]*(?:\.(?:[A-Z]\.)*)?,?"
_NAME = rf"({_TOKEN}(?:\s+{_TOKEN}){{0,5}})"
_DATES = r"(?:\s*,?\s*\(?\s*(?:ca\.\s*)?(\d{4})\??\s*[-\u2013]\s*(?:ca\.\s*)?(\d{4})\??\s*\)?)?"
_ROLE_AFTER = re.compile(_NAME + _DATES + r"\s*\((Tr|Trans|Ed|Eds|Edd|Com|Comp|Intro|Introd|Ann|Annot)\.?\)")
_ROLE_BEFORE = re.compile(r"(?i:\b(translated|translation|edited|compiled|annotated|introduction|introd\.|notes|"
                          r"commentary|preface)(?:\s+(?:and|with)\s+[a-z]+)*\s+by)\s+" + _NAME + _DATES)
FREE_TEXT_FIELDS = ("description", "notes", "title")
# A contributor whose death is this close to (or after) the printing year is
# plausibly one of the edition's own makers, not only the work's author.
EDITION_WINDOW = 40


def free_text_contributors(meta: dict) -> list[dict]:
    """Names the free text attributes a role to, with dates when given."""
    # Fields and list entries are joined with "; " so a name never runs on
    # into the next field; tags become "; " for the same reason.
    parts = [v for f in FREE_TEXT_FIELDS for v in _as_list(meta.get(f))]
    text = re.sub(r"<[^>]*>", " ; ", " ; ".join(parts))[:40000]
    out, seen = [], set()
    for m in _ROLE_AFTER.finditer(text):
        name, born, died, role = m.group(1).strip(" ,."), m.group(2), m.group(3), f"({m.group(4)}.)"
        out.append((name, role, born, died))
    for m in _ROLE_BEFORE.finditer(text):
        role, name, born, died = f"{m.group(1).lower()} by", m.group(2).strip(" ,."), m.group(3), m.group(4)
        out.append((name, role, born, died))
    result = []
    for name, role, born, died in out:
        if name in seen:
            continue
        seen.add(name)
        result.append({"name": name, "role": role, "label": f"{name} {role} [free text]",
                       "death": int(died) if died and born and 15 <= int(died) - int(born) <= MAX_LIFESPAN else None})
    return result


def life_plus_70(meta: dict, year: int, published=None) -> dict:
    """What the metadata says about life+70, and how much that is worth:

      cleared_by_age   the volume is old enough that every contributor, named
                       or not, died more than 70 years ago;
      edition_cleared  every contributor named anywhere is dated and expired,
                       AND one of them died within EDITION_WINDOW years of the
                       printing (so the edition's own makers are among them);
      unverified       otherwise — `unchecked` lists what a human must check;
      violated         a legible death year within the last 70 years."""
    limit = year - LIFE_PLUS - 1          # died in or before this year → expired
    age_limit = limit - (MAX_LIFESPAN - MIN_CONTRIBUTOR_AGE)
    cleared, undated, unexpired, unproven, deaths = [], [], [], [], []
    for name in _names(meta):
        bound = _life_bound(name)
        if bound is None:
            undated.append(name)
        elif bound[0] == "death" and bound[1] > limit:
            unexpired.append({"name": name, "death": bound[1]})
        elif bound[1] <= limit:
            cleared.append(name)
        else:
            unproven.append(name)         # born recently enough to be alive late
        if bound and bound[0] == "death":
            deaths.append(bound[1])
    free = free_text_contributors(meta)
    for c in free:
        if c["death"] is None:
            undated.append(c["label"])
        elif c["death"] > limit:
            unexpired.append({"name": c["label"], "death": c["death"]})
        else:
            cleared.append(c["label"])
            deaths.append(c["death"])
    for found in description_deaths(meta):
        if found["death"] > limit:
            unexpired.append({"name": f"description: {found['text']}", "death": found["death"]})
    edition = published is not None and any(d >= published - EDITION_WINDOW for d in deaths)
    unchecked = undated + unproven
    if published is not None and not edition:
        unchecked = unchecked + [f"a translator/editor of this {published} edition — no contributor named in the "
                                 f"metadata died after {published - EDITION_WINDOW - 1}"]
    status = ("violated" if unexpired else
              "cleared_by_age" if published is not None and published <= age_limit else
              "edition_cleared" if not undated and not unproven and edition else
              "unverified")
    return {"status": status, "expired_if_died_by": limit, "cleared_by_age_if_published_by": age_limit,
            "edition_window": EDITION_WINDOW, "edition_contributor_dated": edition,
            "cleared": cleared, "undated": undated, "unproven": unproven, "unexpired": unexpired,
            "free_text_contributors": free, "unchecked": unchecked}


def publication_year(meta: dict):
    """The latest plausible year in `date` (else `year`) — the latest, because a
    range like 1854-1856 is only as old as its last volume."""
    for field in ("date", "year"):
        years = [int(y) for y in re.findall(r"(?<!\d)(1[0-9]{3}|20[0-9]{2})(?!\d)", " ".join(_as_list(meta.get(field))))]
        if years:
            return max(years), field
    return None, None


def _snapshot_metadata(meta: dict) -> dict:
    """The item's metadata as fetched, minus the scanner's technical fields."""
    drop = re.compile(r"^(?:ocr_|page_number_|pdf_|contrast_|adaptive_ocr|scanfee|invoice|"
                      r"rcs_key|scribe3_|tts_version|backup_location|repub_state|camera|operator|"
                      r"foldout|republisher|scanner$|ppi$|imagecount$|filesxml$|betterpdf|derive_version)")
    return {k: v for k, v in sorted(meta.items()) if not drop.match(k)}


def _text_files(payload: dict) -> list[dict]:
    return [{"name": f.get("name"), "private": str(f.get("private", "")).lower() == "true"}
            for f in payload.get("files") or [] if TEXT_DERIVATIVE.search(str(f.get("name") or ""))]


def evaluate(identifier: str, payload, *, today: dt.date, fetched_at: str | None = None) -> dict:
    """The verdict for one item, from its metadata document. Pure: no network,
    no clock — `today` fixes the life+70 horizon, so a test is reproducible."""
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False) if payload is not None else ""
    meta = (payload or {}).get("metadata") or {} if isinstance(payload, dict) else {}
    year, year_field = publication_year(meta)
    life = life_plus_70(meta, today.year, year)
    texts = _text_files(payload) if isinstance(payload, dict) else []
    colls = {c.lower() for c in _as_list(meta.get("collection"))}
    evidence = {
        "verifier_version": VERIFIER_VERSION,
        "strategy": STRATEGY,
        "identifier": identifier,
        "metadata_url": METADATA_URL.format(identifier),
        "fetched_at": fetched_at,
        "evaluated_on": today.isoformat(),
        "raw_sha256": hashlib.sha256(raw.encode("utf-8")).hexdigest() if raw else None,
        "rule": {"pd_publication_cutoff": PD_PUBLICATION_CUTOFF,
                 "earliest_plausible_publication": EARLIEST_PLAUSIBLE_PUBLICATION,
                 "life_plus": LIFE_PLUS, "max_lifespan": MAX_LIFESPAN,
                 "min_contributor_age": MIN_CONTRIBUTOR_AGE,
                 "edition_window": EDITION_WINDOW,
                 "lending_collections": sorted(LENDING_COLLECTIONS),
                 "unvetted_collections": sorted(UNVETTED_COLLECTIONS)},
        "metadata": _snapshot_metadata(meta),
        "is_dark": bool((payload or {}).get("is_dark")) if isinstance(payload, dict) else None,
        "text_files": texts,
        "publication_year": year, "publication_year_field": year_field,
        "life_plus_70": life,
        "cannot_prove": [
            "that the catalogue date is the printing date of the scanned volume",
            "that every translator, editor and annotator is listed with dates",
            "copyright outside the US for undated contributors",
        ],
    }

    def out(verdict, code, reason, basis=None):
        return {"identifier": identifier, "verdict": verdict, "reason_code": code, "reason": reason,
                "rights_basis": basis, "verifier_version": VERIFIER_VERSION,
                "title": str(meta.get("title") or "").strip()[:300], "date": meta.get("date"),
                "evidence": evidence}

    def refuse(code, reason):
        return out("rejected", code, reason)

    if not meta:
        return refuse("metadata_unavailable", "no metadata — the item may not exist; refusing on the safe side")
    if evidence["is_dark"]:
        return refuse("item_dark", "the item is dark (withdrawn by archive.org)")
    if not (payload or {}).get("files"):
        return refuse("files_unavailable", "no file list — lending status cannot be checked")
    if str(meta.get("mediatype") or "").lower() != "texts":
        return refuse("not_texts", f"mediatype {meta.get('mediatype')!r}, not texts")
    if str(meta.get("access-restricted-item") or "").lower() == "true":
        return refuse("access_restricted", "access-restricted-item (lending only) — Carta §3.2 permits linking, never ingestion")
    if colls & LENDING_COLLECTIONS:
        return refuse("lending_collection", f"in a lending collection ({'/'.join(sorted(colls & LENDING_COLLECTIONS))})")
    private = [f["name"] for f in texts if f["private"]]
    if private:
        return refuse("lending_files_private", f"text derivatives are private ({private[0]}) — a lending item")
    if colls & UNVETTED_COLLECTIONS:
        return refuse("unvetted_collection", f"user upload ({'/'.join(sorted(colls & UNVETTED_COLLECTIONS))}); "
                                             f"the licence field there is self-declared")
    status = " ".join(_as_list(meta.get("possible-copyright-status"))).strip()
    if status and not NOT_IN_COPYRIGHT.match(status):
        return refuse("copyright_status_restrictive", f"possible-copyright-status is {status[:120]!r}")
    explicit = None
    for field in ("licenseurl", "rights"):
        for value in _as_list(meta.get(field)):
            if not value.strip():
                continue
            kind, key, label = classify_statement(value.strip())
            if kind == "veto":
                return refuse("rights_statement_restrictive", f"{field}: {label} ({value.strip()[:120]!r})")
            if kind == "open" and field == "licenseurl" and _cc_url(value.strip()):
                explicit = (key, value.strip())
    if life["status"] == "violated":
        who = life["unexpired"][0]
        return refuse("life_plus_70_unexpired", f"{who['name']} died {who['death']}; "
                                                f"life+{LIFE_PLUS} has not run")
    if explicit:
        key, url = explicit
        verdict = "public_domain" if key == "pd" else "creative_commons"
        return out(verdict, "accepted_open_licence", f"licenseurl {url}", "explicit_licence")
    if year is None:
        return refuse("no_publication_date", "no publication date in metadata — cannot establish public domain")
    if year < EARLIEST_PLAUSIBLE_PUBLICATION:
        return refuse("date_is_work_not_edition", f"date {year} predates printing — the date of the work, not this volume")
    if year > PD_PUBLICATION_CUTOFF:
        return refuse("published_after_cutoff", f"published {year}, after the {PD_PUBLICATION_CUTOFF} cutoff")
    if life["status"] in ("cleared_by_age", "edition_cleared"):
        return out("public_domain", "accepted_publication_year",
                   f"published {year} (US public domain; life+70 {life['status']})", "us_publication_year")
    return out("needs_human_review", "life_plus_70_unverified",
               f"published {year}: public domain in the US, but life+{LIFE_PLUS} cannot be established from the "
               f"metadata. A human must check: {' | '.join(life['unchecked'])[:1500]}")


def _cc_url(value: str) -> bool:
    try:
        u = urlsplit(value)
    except ValueError:
        return False
    return u.scheme in ("http", "https") and (u.hostname or "").lower() in ("creativecommons.org", "www.creativecommons.org")


def fetch_metadata(identifier: str, timeout: int = 40):
    req = urllib.request.Request(METADATA_URL.format(identifier), headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


# ------------------------------------------------------------------ database

ARCHIVE_URLS_SQL = ("select distinct source_url from public.rag_docs "
                    "where source_url ~* '^https?://(www[.])?archive[.]org/' order by 1")
INSERT_SQL = """insert into public.source_item_verifications
 (verification_strategy,item_identifier,verdict,reason_code,reason,rights_basis,verifier_version,
  decided_by_actor_type,decided_by,metadata_url,evidence_snapshot)
 values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb) returning id,evidence_sha256"""


def _connect():
    from source_governance_shadow import get_db_connection
    return get_db_connection()


def _row(result: dict, actor_type: str, actor: str) -> tuple:
    return (STRATEGY, result["identifier"], result["verdict"], result["reason_code"], result["reason"][:2000],
            result["rights_basis"], result["verifier_version"], actor_type, actor,
            METADATA_URL.format(result["identifier"]), json.dumps(result["evidence"], ensure_ascii=False))


def revocation(identifier: str, reason: str, actor: str, today: dt.date) -> dict:
    evidence = {"verifier_version": VERIFIER_VERSION, "strategy": STRATEGY, "identifier": identifier,
                "metadata_url": METADATA_URL.format(identifier), "evaluated_on": today.isoformat(),
                "revoked_by": actor, "revocation_reason": reason}
    return {"identifier": identifier, "verdict": "rejected", "reason_code": "human_revoked",
            "reason": reason, "rights_basis": None, "verifier_version": VERIFIER_VERSION,
            "title": "", "date": None, "evidence": evidence}


ADMISSION_SQL = """select v.id, v.verdict, v.reason_code
 from public.source_item_verification_for(%s,%s) v"""


def recorded_admission(cur, identifier: str):
    """What the research read would admit this item on today, or None."""
    cur.execute(ADMISSION_SQL, (STRATEGY, identifier))
    row = cur.fetchone()
    if row is None:
        return None
    if not isinstance(row, dict):
        row = dict(zip(("id", "verdict", "reason_code"), row))
    return row if row.get("id") is not None else None


def admits(live_verdict, recorded) -> tuple[bool, str]:
    """May a curated run ingest this item? Both the record and today's reading
    must agree. A machine acceptance recorded earlier does not survive a
    verdict that is now a hold: only a human clearance admits a hold."""
    if not recorded or recorded.get("verdict") not in ("public_domain", "creative_commons"):
        return False, "no admitting verification on record"
    if live_verdict in ("public_domain", "creative_commons"):
        return True, f"admitted by verification #{recorded['id']}"
    if live_verdict == "needs_human_review":
        if recorded.get("reason_code") == "human_cleared":
            return True, f"hold cleared by a human (#{recorded['id']})"
        return False, (f"stale: today's verdict is a hold, and #{recorded['id']} is a machine "
                       f"acceptance — record today's verdict and have a human clear it")
    return False, f"today's verdict is {live_verdict!r}"


def eu_contributors_clear(contributors, year: int) -> tuple[bool, str]:
    """EU life+70 for a curated entry whose host proves only US public domain
    (Gutenberg) or nothing per item (Wikisource): every contributor sources.py
    names must be dated and dead more than LIFE_PLUS full years. An empty or
    undated list is a refusal, never a pass."""
    if not contributors:
        return False, "no dated contributors declared — EU life+70 cannot be established"
    for entry in contributors:
        name, died = (list(entry) + [None, None])[:2]
        if not isinstance(died, int):
            return False, f"{name!r} has no death year"
        if died + LIFE_PLUS >= year:
            return False, f"{name} died {died}; life+{LIFE_PLUS} has not run"
    return True, "every declared contributor died more than 70 years ago"


LATEST_SYSTEM_SQL = """select id,verdict from public.source_item_verifications
 where verification_strategy=%s and item_identifier=%s and decided_by_actor_type='system'
 order by id desc limit 1"""


def clearance(identifier: str, held_id: int, reason: str, actor: str, today: dt.date) -> dict:
    """A human's clearance of one HELD machine verification (that row id, not
    the item in general: a re-verification needs a fresh clearance)."""
    evidence = {"verifier_version": VERIFIER_VERSION, "strategy": STRATEGY, "identifier": identifier,
                "metadata_url": METADATA_URL.format(identifier), "evaluated_on": today.isoformat(),
                "clears_verification_id": held_id, "cleared_by": actor, "clearance_reason": reason}
    return {"identifier": identifier, "verdict": "public_domain", "reason_code": "human_cleared",
            "reason": reason, "rights_basis": "human_clearance", "verifier_version": VERIFIER_VERSION,
            "title": "", "date": None, "evidence": evidence}


# ----------------------------------------------------------------------- CLI

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("items", nargs="*", help="archive.org item URLs or identifiers")
    ap.add_argument("--from-db", action="store_true", help="verify every archive.org item in rag_docs (SELECT only)")
    ap.add_argument("--fixtures", type=Path, help="read <identifier>.json from this directory instead of the network")
    ap.add_argument("--json", action="store_true", help="print one JSON object per item")
    ap.add_argument("--write", action="store_true", help="append the verdicts to source_item_verifications")
    ap.add_argument("--revoke", action="store_true", help="record a permanent HUMAN revocation of the items (needs --write)")
    ap.add_argument("--clear", action="store_true",
                    help="record a HUMAN clearance of ONE item's latest machine verification, which must be a "
                         "needs_human_review hold; exactly one identifier, no --from-db (needs --write)")
    ap.add_argument("--reason", help="why (with --revoke or --clear). For a clearance: the death year and source "
                                     "you checked for EVERY name the hold lists as unchecked (run a dry run of the "
                                     "item to see them), including the edition's translator/editor")
    ap.add_argument("--actor", help="who decides (with --revoke or --clear), e.g. a Desk editor's name")
    ap.add_argument("--today", help="evaluate as of this date (YYYY-MM-DD); default: today (UTC)")
    a = ap.parse_args(argv)
    today = dt.date.fromisoformat(a.today) if a.today else dt.datetime.now(dt.timezone.utc).date()

    if a.clear and (a.from_db or len(a.items) != 1):
        ap.error("--clear takes exactly one item identifier and no --from-db: each clearance is its own decision")
    sources = list(a.items)
    if a.from_db:
        with _connect() as conn, conn.cursor() as cur:
            cur.execute(ARCHIVE_URLS_SQL)
            sources += [r["source_url"] for r in cur.fetchall()]
    idents, bad = [], []
    for s in sources:
        i = identifier_of(s)
        (idents if i else bad).append(i or s)
    idents = list(dict.fromkeys(idents))
    for s in bad:
        print(f"skip: not an archive.org item: {s}", file=sys.stderr)
    if not idents:
        ap.error("no archive.org items given")

    if a.revoke and a.clear:
        ap.error("--revoke and --clear are exclusive")
    if a.clear:
        if not (a.write and a.reason and a.actor):
            ap.error("--clear needs --write, --reason and --actor")
        with _connect() as conn, conn.cursor() as cur:
            for ident in idents:
                cur.execute(LATEST_SYSTEM_SQL, (STRATEGY, ident))
                held = cur.fetchone()
                if not held or held["verdict"] != "needs_human_review":
                    raise SystemExit(f"{ident}: latest machine verdict is "
                                     f"{held['verdict'] if held else 'missing'}, not a hold — nothing to clear")
                r = clearance(ident, held["id"], a.reason, a.actor, today)
                cur.execute(INSERT_SQL, _row(r, "human", a.actor))
                row = cur.fetchone()
                print(f"recorded #{row['id']} {ident} cleared hold #{held['id']} sha256={row['evidence_sha256'][:12]}")
        return 0
    if a.revoke:
        if not (a.write and a.reason and a.actor):
            ap.error("--revoke needs --write, --reason and --actor")
        results = [revocation(i, a.reason, a.actor, today) for i in idents]
    else:
        results = []
        for n, ident in enumerate(idents):
            stamp = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
            try:
                if a.fixtures:
                    payload = json.loads((a.fixtures / f"{ident}.json").read_text(encoding="utf-8"))
                else:
                    if n:
                        time.sleep(1.1)       # archive.org asks for politeness; ≤1 req/s
                    payload = fetch_metadata(ident)
            except Exception as e:            # network, 404, bad JSON → refused, not skipped
                payload = None
                print(f"{ident}: metadata unavailable ({str(e)[:80]})", file=sys.stderr)
            results.append(evaluate(ident, payload, today=today, fetched_at=None if a.fixtures else stamp))

    for r in results:
        if a.json:
            print(json.dumps({k: v for k, v in r.items() if k != "evidence"} |
                             {"life_plus_70": r["evidence"].get("life_plus_70", {}).get("status")}, ensure_ascii=False))
        else:
            life = r["evidence"].get("life_plus_70", {}).get("status", "-")
            print(f"{r['verdict']:<18} {r['identifier']:<70} {str(r['date'] or '-'):<6} "
                  f"life70={life:<10} {r['reason_code']}: {r['reason']}")

    if not a.write:
        print(f"\ndry run: {len(results)} item(s), nothing written (pass --write to record)", file=sys.stderr)
        return 0
    actor_type, actor = ("human", a.actor) if a.revoke else ("system", f"{VERIFIER_VERSION} cli")
    with _connect() as conn, conn.cursor() as cur:
        for r in results:
            cur.execute(INSERT_SQL, _row(r, actor_type, actor))
            row = cur.fetchone()
            print(f"recorded #{row['id']} {r['identifier']} {r['verdict']} sha256={row['evidence_sha256'][:12]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
