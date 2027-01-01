"""The Publisher's assembly, as pure functions.

Phase 1 design, PR 3 (`phase1-publisher-design.md` section 2.6). This is what
`scripts/publish_submission.py` did between "read the submission" and "write the
file" — building a bundle from a payload, merging an enrichment into an existing
bundle, gating quotations on verified spans — lifted out of the script with its
I/O removed. Nothing here touches a database, a file, git or the clock: every
input is a fact handed in by the caller (the payload, the verified spans, the
existing bundle, the trusted ledger fields), and the output is a value. That is
what lets the Publisher graph declare its `assemble` and `validate` nodes
`pure`, so `verify()` can re-execute them — the part of publishing where the
content is actually decided.

Nothing calls this module yet. The graph that does is PR 4. The old script keeps
working until it is retired (PR 11), and `orchestration/test_publisher_assembly.py`
runs both on the same real-shaped fixtures so the port is measured, not asserted.

What is ported verbatim
-----------------------
`find_existing_match_index`, `merge_enrichment_waypoint`,
`new_enrichment_waypoint`, `apply_waypoint_enrichment` and their helpers
(`_normalize_place_tokens`, `_date_bounds`, `_dates_close`), `to_bundle`,
`visual_profile`, `citation_of`, `rights_of`, `normalize_provenance`,
`append_provenance`, `atlas_entry` and the lib/data.ts registration. The matching
rule is unchanged on purpose: a waypoint-enrichment numbers its own waypoints
from 1, so equal `seq` proves nothing and identity is decided by place plus date
(submission #97's Tahiti must not overwrite the bundle's Brest). Two later
changes, both owner-decided (2026-11-29): generic feature words ("islands",
"bay", ...) no longer count as a shared place name, and a new stop is no longer
appended at the end but inserted in chronological place, with the voyage
renumbered (`merge_waypoints`). The script now delegates its merge here rather
than keeping a copy, so #97's append-era output is pinned by a golden fixture
(`fixtures/submission_97_append_golden.json`), not by re-running the script.

What deliberately differs from the script
-----------------------------------------
1. Plates keep all six required fields (`url, caption, credit, license,
   source_url, date`) plus the optional `alt_text`, `rights_note`, `depiction`,
   `receipt_id`, `receipt_sha256`. The script's enrichment path dropped `date`
   (it printed a picture beside a stage with no word on when the picture was
   made). A plate missing any of the six, or off the whitelist, or not PD/CC,
   is refused — it does not enter. The script let it through.
2. "A verified span for a waypoint that already carries an excerpt" was a line
   of printed text. Here it is a `Decision("span_not_applied", ...)` the caller
   records in the trace, so the editor sees it.
3. No `--allow-missing-spans`. Quotations with no verified spans are refused;
   there is no flag on the automatic path.
4. Refusals are values (`Refusal`), not `sys.exit`, so the graph can route on
   them. The script's exits become refusals with the same reasons.
5. Provenance entries carry two groups of extra fields (section 1.1): trusted
   fields the caller read from the ledger, and declared fields the payload says
   about itself, cleaned. They occupy disjoint, fixed key sets (trusted:
   `verdict_audit_id, approving_actor, payload_sha256, publish_run_id,
   commit_parent`; declared: `dossier, agents, reviews, compiler`), and the
   declared side can never write a trusted key, so a reader can tell what the
   ledger proves from what the submission claims. An entry built without them equals the script's entry.
6. Voyage-level `plates`, `references`, `diary` and `editorial` are assembled,
   with the section rules below. A bundle that carries none of them is
   byte-for-byte what the script wrote.

Section rules (section 2.6)
---------------------------
* Every paragraph cites at least one `ref` that exists in `references`.
* `citations[].quote` is REFUSED. `verified_spans` covers waypoint `seq.1`
  keys only, so there is no verifier for a section quote; a section may cite,
  it may not quote, until the Desk verifies section quotes too. The unverified
  quotation in the contributor's own typing is exactly what Carta 3.4 forbids.
* A reference carries a governed snapshot receipt and NO source `text`
  (copyrighted text is linked, never ingested) and its `url` passes the same
  whitelist as `lib/gate.ts`.
* A voyage that already has a diary or editorial may be given a new one only if
  the submission declares `supersedes: <submission_id of the current one>`.
  The id of the current one is stored in the section itself (`submission_id`),
  stamped by this module, never taken from the payload.
* A diary entry's `seq` is in the SUBMISSION's own numbering (as every other
  waypoint reference in a payload is). It is translated to the resulting
  bundle's `seq` — through the match table for an enrichment, through the
  renumbering for a new voyage — so it can never silently anchor to the wrong
  stop.

Everything here is data in, data out: the module imports only the standard
library.
"""
from __future__ import annotations

import calendar
import copy
import math
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

SUBMISSION_TYPES = ("new-voyage", "waypoint-enrichment")
VISUAL_PROFILES = ("mesoamerica", "andes", "marine-chart", "mariner", "unillustrated")

# Leading letter: the slug becomes a JS identifier in lib/data.ts. Kept equal to
# publisher.py's SLUG_RE by a test (this module may not import that one: it
# pulls psycopg2 and the Motus kernel, and this one is pure on purpose).
SLUG_RE = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
# Kept equal to scripts/publish_submission.py::RIGHTS_NOTE by a test.
RIGHTS_NOTE = "rights not verified — brief quotation under Carta §3.2"

PLATE_REQUIRED = ("url", "caption", "credit", "license", "source_url", "date")
PLATE_OPTIONAL = ("alt_text", "rights_note", "depiction", "receipt_id", "receipt_sha256")
RECEIPT_FIELDS = ("source_receipt_id", "mcp_snapshot_sha256", "source_response_sha256")

# Caps. Provisional until PR 7 puts the same numbers in lib/gate.ts; a draft
# over them is refused here rather than truncated.
MAX_PLATES = 60
MAX_REFERENCES = 80
MAX_DIARY_ENTRIES = 400
MAX_PARAGRAPHS = 60
MAX_PARAGRAPH_CHARS = 4000
MAX_CITATIONS_PER_PARAGRAPH = 12

# lib/gate.ts DOMAINS. A drift test parses gate.ts and compares, so the two
# lists cannot quietly diverge (the exact shape of bug the gate's own comments
# warn about).
DOMAINS = (
    "wikisource.org", "wikipedia.org", "wikimedia.org", "wikidata.org",
    "gutenberg.org", "gutendex.com", "archive.org", "hathitrust.org", "loc.gov",
    "davidrumsey.com", "biodiversitylibrary.org", "europeana.eu",
    "gallica.bnf.fr", "persee.fr", "manioc.org",
    "bne.es", "cervantesvirtual.com", "pares.cultura.gob.es", "pares.mcu.es",
    "ntrs.nasa.gov", "www.nasa.gov", "science.nasa.gov",
    "memoriachilena.gob.cl",
    "purl.pt", "arquivos.pt", "bn.gov.br",
    "internetculturale.it", "liberliber.it",
    "digitale-sammlungen.de", "deutsche-digitale-bibliothek.de",
    "staatsbibliothek-berlin.de", "e-rara.ch", "onb.ac.at",
    "delpher.nl", "kb.nl", "rijksmuseum.nl", "runeberg.org", "nb.no", "polona.pl",
    "ctext.org", "nlc.cn", "ndl.go.jp", "nijl.ac.jp", "nich.go.jp", "history.go.kr",
    "qdl.qa",
    "metmuseum.org", "si.edu", "getty.edu", "nga.gov",
)
# lib/gate.ts LICENSE_OK / LICENSE_CLOSED (same drift test).
LICENSE_OK = re.compile(r"public domain|no known copyright restrictions|^cc(0|[ -])", re.I)
LICENSE_CLOSED = re.compile(r"\bnc\b|\bnd\b|non-?commercial|no-?deriv", re.I)


# Every Note name the assembly can emit. The Publisher graph declares each as
# a write of assemble_bundle (test_publisher checks this list against the
# source), plus "merge_note" as a catch-all.
MERGE_NOTE_NAMES = ("order_uncertain", "chronology_conflict", "seq_renumbered",
                    "span_not_applied", "waypoint_inserted", "existing_out_of_order",
                    "merge_note")


# --- results -----------------------------------------------------------------

@dataclass(frozen=True)
class Refusal:
    """One reason the assembly stops. `code` is machine-stable (the graph routes
    and the Herald words it); `reason` is for the editor."""
    code: str
    reason: str
    detail: dict = field(default_factory=dict)


@dataclass(frozen=True)
class Note:
    """A recorded observation that does not stop the run. The caller turns each
    into a Motus `Decision` so it lands in the trace, not on stdout."""
    name: str
    value: str
    reason: str


@dataclass
class AssemblyResult:
    ok: bool
    bundle: dict | None = None
    atlas_entry: dict | None = None        # create only
    visual_profile: str | None = None      # create only
    touched_seqs: list = field(default_factory=list)
    seq_map: dict = field(default_factory=dict)   # submission seq -> bundle seq
    matches: list = field(default_factory=list)   # enrich: [(sub_wp, bundle_wp, is_new)]
    old_to_new: dict = field(default_factory=dict)  # enrich: published seq -> resulting seq
    inserted: list = field(default_factory=list)    # enrich: resulting seqs of new stops
    notes: list = field(default_factory=list)     # printable lines, as the script printed
    decisions: list = field(default_factory=list)  # [Note]
    refusals: list = field(default_factory=list)   # [Refusal]


def _refuse(*refusals: Refusal) -> AssemblyResult:
    return AssemblyResult(ok=False, refusals=list(refusals))


# --- small helpers -----------------------------------------------------------

def slugify(name: str) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s).strip("-").lower()
    return s or "unknown"


def truncate(text: str, limit: int) -> str:
    text = " ".join(text.split())
    if len(text) <= limit:
        return text
    return text[:limit].rsplit(" ", 1)[0].rstrip(",;:—-") + "…"


def years_of(waypoints: list) -> tuple:
    ys = sorted({m.group(1) for w in waypoints
                 if (m := re.match(r"(\d{4})", str(w.get("arrival_date") or "")))})
    return (ys[0], ys[-1]) if ys else (None, None)


def clean_text(v, limit: int = 200):
    """Contributor-supplied free text headed for a public bundle: control
    characters go, length is capped (the script's fetch_provenance.clean)."""
    if v is None:
        return None
    return re.sub(r"[\x00-\x1f\x7f]", " ", str(v))[:limit].strip() or None


_HOST_RE = re.compile(r"^[a-z0-9.-]+$")


def _host_ok(url) -> bool:
    """lib/gate.ts domainOk, made stricter where Python's urlsplit and a
    browser's WHATWG parser disagree about where the host ends (a backslash is a
    slash to a browser; `;` and `%2f` can hide a different host). Anything that
    is not a plain `scheme://host[:default-port]/...` is refused: no control
    characters or whitespace, no backslash anywhere, and an authority with no
    userinfo, percent-escape or semicolon, and a hostname of [a-z0-9.-] only."""
    from urllib.parse import urlsplit
    if not isinstance(url, str) or not url or len(url) > 2048:
        return False
    if re.search(r"[\\\x00-\x20\x7f]", url):
        return False
    m = re.match(r"^(https?)://([^/?#]*)", url, re.I)
    if not m:
        return False
    authority = m.group(2)
    if re.search(r"[@%;\\]", authority):
        return False
    try:
        p = urlsplit(url)
        host = (p.hostname or "").lower()
        port = p.port
    except ValueError:
        return False
    if not host or not _HOST_RE.match(host) or ".." in host or host.startswith(".") or host.endswith("."):
        return False
    scheme = p.scheme.lower()
    if port is not None and not ((scheme == "https" and port == 443) or (scheme == "http" and port == 80)):
        return False
    return any(host == d or host.endswith("." + d) for d in DOMAINS)


def domain_ok(url) -> bool:
    return _host_ok(url)


# Approved for their text only: mirrors lib/gate.ts TEXT_ONLY_DOMAINS.
TEXT_ONLY_DOMAINS = ("www.nasa.gov", "science.nasa.gov")


def image_domain_ok(url) -> bool:
    from urllib.parse import urlsplit
    return domain_ok(url) and (urlsplit(url).hostname or "").lower() not in TEXT_ONLY_DOMAINS


def licence_usable(lic) -> bool:
    lic = lic if isinstance(lic, str) else ""
    return bool(LICENSE_OK.search(lic)) and not LICENSE_CLOSED.search(lic)


_SHA_RE = re.compile(r"^[0-9a-f]{64}$")
_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def _short_text(v, limit: int, where: str, problems: list, required: bool = False):
    """A short string from the payload bound for a public bundle: it must BE a
    string (a dict or list is a smuggling vehicle, not text) and is cleaned and
    capped. Returns the cleaned value or None; appends to `problems`."""
    if v is None or v == "":
        if required:
            problems.append(f"{where}: missing")
        return None
    if not isinstance(v, str):
        problems.append(f"{where}: must be a string")
        return None
    if len(v) > limit:
        problems.append(f"{where}: over {limit} chars")
    out = clean_text(v, limit)
    if required and out is None:
        problems.append(f"{where}: missing")
    return out


def _filled(v) -> bool:
    return v is not None and v != "" and not (isinstance(v, str) and not v.strip())


# --- visual profile / citation / rights (verbatim) ---------------------------

def visual_profile(voyage: dict, waypoints: list) -> str:
    """Conservative, reviewable default from structured geography and vessel.
    Required by AtlasEntry (design F3). Unknown contexts stay unillustrated."""
    if voyage.get("kind") in ("space", "surface") or voyage.get("body") not in (None, "earth"):
        return "unillustrated"

    positions = []
    for waypoint in waypoints:
        try:
            positions.append((float(waypoint["latitude"]), float(waypoint["longitude"])))
        except (KeyError, TypeError, ValueError):
            continue
    if len(positions) >= 2:
        mesoamerican = sum(10 <= lat <= 33 and -118 <= lon <= -86 for lat, lon in positions)
        andean = sum(-24 <= lat <= 6 and -82 <= lon <= -66 for lat, lon in positions)
        if mesoamerican >= 2 and mesoamerican / len(positions) >= 0.6:
            return "mesoamerica"
        if andean >= 2 and andean / len(positions) >= 0.6:
            return "andes"
    if voyage.get("ships"):
        return "marine-chart"
    return "unillustrated"


def citation_of(ev: dict, span: dict | None) -> str | None:
    title = ev.get("source_title")
    rights = (span or {}).get("rights") or {}
    if rights.get("profile") == "quote-only":
        return f"{title} ({RIGHTS_NOTE})" if title else RIGHTS_NOTE.capitalize()
    return title


def rights_of(span: dict | None) -> dict | None:
    rights = (span or {}).get("rights")
    return dict(rights) if rights else None


# --- provenance --------------------------------------------------------------

def normalize_provenance(existing) -> list:
    """absent / single object / list -> list. See the script for the history."""
    if existing is None:
        return []
    if isinstance(existing, list):
        return existing
    return [existing]


TRUSTED_PROVENANCE_FIELDS = ("verdict_audit_id", "approving_actor", "payload_sha256",
                             "publish_run_id", "commit_parent")


def build_provenance(submission_id: int, meta: dict, *, carta_version, approved_at,
                     trusted: dict | None = None, declared: dict | None = None) -> dict:
    """The facts a publication records about itself, before `type` and
    `waypoints` are added by `provenance_entry`.

    `carta_version` and `approved_at` come from the approving verdict row, never
    from the payload (a draft's self-declared version can be harmlessly older
    than the one it was judged under); the caller falls back to `meta` only when
    there is no verdict, which does not happen on the automatic path.

    `trusted` is what the ledger proves (`TRUSTED_PROVENANCE_FIELDS`); unknown
    keys in it are dropped, so a caller cannot widen the trusted set by accident.
    `declared` is `payload.provenance`: what the submission says about itself,
    cleaned and capped, kept under its own keys. The two never share a key — a
    payload-supplied `payload_sha256` cannot masquerade as the ledger's."""
    out = {
        "ideator": clean_text(meta.get("ideator")),
        "scribe_model": clean_text(meta.get("scribe_model")),
        "carta_version": carta_version or meta.get("carta_version"),
        "date": approved_at or None,
        "submission_id": submission_id,
    }
    for key in TRUSTED_PROVENANCE_FIELDS:
        if trusted and trusted.get(key) is not None:
            out[key] = trusted[key]
    out.update(_clean_declared_provenance(declared))
    return out


def _clean_declared_provenance(declared) -> dict:
    if not isinstance(declared, dict):
        return {}
    out: dict = {}
    d = declared.get("dossier")
    if isinstance(d, dict):
        rids = d.get("result_ids")
        out["dossier"] = {
            "topic_id": clean_text(d.get("topic_id")),
            "pipeline_run_id": clean_text(d.get("pipeline_run_id")),
            "result_ids": [clean_text(r) for r in rids[:200]] if isinstance(rids, list) else [],
            "content_sha256": clean_text(d.get("content_sha256"), 64),
        }
    agents = declared.get("agents")
    if isinstance(agents, list):
        out["agents"] = [{k: clean_text(a.get(k)) for k in ("role", "agent_key", "version", "model")}
                         for a in agents[:30] if isinstance(a, dict)]
    reviews = declared.get("reviews")
    if isinstance(reviews, list):
        out["reviews"] = [{k: clean_text(r.get(k)) for k in ("task_id", "agent_key", "verdict")}
                          for r in reviews[:30] if isinstance(r, dict)]
    comp = declared.get("compiler")
    if isinstance(comp, dict):
        out["compiler"] = {k: clean_text(comp.get(k)) for k in ("name", "version")}
    return out


def provenance_entry(provenance: dict, submission_type: str, waypoints: list) -> dict:
    return {**provenance, "type": submission_type, "waypoints": waypoints}


def append_provenance(bundle: dict, entry: dict) -> list:
    """Additive always: a later publication is recorded beside the earlier ones,
    never in place of them (Carta 3.5, "recorded forever")."""
    return normalize_provenance(bundle.get("provenance")) + [entry]


# --- plates ------------------------------------------------------------------

def plate_problems(plate, where: str) -> list:
    """Why one submitted plate may not enter. Empty list = it may."""
    if not isinstance(plate, dict):
        return [f"{where}: plate is not an object"]
    out = []
    for f in PLATE_REQUIRED + PLATE_OPTIONAL:
        if plate.get(f) is not None and not isinstance(plate.get(f), str):
            out.append(f"{where}: field '{f}' must be a string")
    if out:
        return out
    for f, lim in (("caption", 1000), ("credit", 300), ("license", 200), ("date", 40),
                   ("alt_text", 1000), ("rights_note", 500), ("depiction", 60)):
        if isinstance(plate.get(f), str) and len(plate[f]) > lim:
            out.append(f"{where}: field '{f}' over {lim} chars")
    for f, rx in (("receipt_sha256", _SHA_RE), ("receipt_id", _UUID_RE)):
        if _filled(plate.get(f)) and not rx.match(plate[f]):
            out.append(f"{where}: field '{f}' is not {'a sha256 hex digest' if f == 'receipt_sha256' else 'uuid-shaped'}")
    for f in PLATE_REQUIRED:
        if not _filled(plate.get(f)):
            out.append(f"{where}: field '{f}' missing — a plate carries its provenance or it does not enter (Carta 3.1)"
                       + (" — say when the image was MADE, which is not always when the stage happened"
                          if f == "date" else ""))
    if _filled(plate.get("license")) and not licence_usable(plate.get("license")):
        out.append(f"{where}: licence {plate.get('license')!r} is not PD/CC, or is NC/ND (Carta 3.2, 8)")
    for f in ("url", "source_url"):
        if _filled(plate.get(f)) and not image_domain_ok(plate.get(f)):
            out.append(f"{where}: {'image' if f == 'url' else 'source'} domain not whitelisted")
    return out


def media_item(plate: dict) -> dict:
    """The stored shape: the six required fields, then whichever optional
    ones the plate carries (never a key with no value)."""
    item = {f: (plate.get(f) if f in ("url", "source_url") else clean_text(plate.get(f), 1000))
            for f in PLATE_REQUIRED}
    for f in PLATE_OPTIONAL:
        if _filled(plate.get(f)):
            item[f] = plate[f] if f in ("receipt_id", "receipt_sha256") else clean_text(plate[f], 1000)
    return item


def _plates_to_media(plates) -> list:
    return [media_item(p) for p in (plates or []) if isinstance(p, dict) and isinstance(p.get("url"), str) and p.get("url")]


# --- waypoint matching (verbatim port; see the script for the #97 story) -----

_PLACE_STOPWORDS = {"isle", "isles", "new", "the", "of", "and", "via", "des",
                    "de", "la", "du", "le", "les", "port",
                    # Generic feature words. Sharing one proves no identity:
                    # "Friendly Islands" (Tonga) and "Navigator Islands"
                    # (Samoa) share only "islands", sit a fortnight apart, and
                    # matched — the La Pérouse dossier's Tonga stop silently
                    # enriched Maouna instead of being added. A real match
                    # always shares a proper name as well.
                    "island", "islands", "isla", "islas", "iles", "ilha", "ilhas",
                    "archipel", "archipelago", "baie", "bahia", "cape", "cabo",
                    "point", "pointe", "harbour", "harbor", "river", "strait",
                    "straits", "gulf", "golfe", "sound", "coast", "bight", "lake",
                    "mount", "saint", "sainte", "santa", "santo", "near"}
_DATE_BUFFER = timedelta(days=5)


def _normalize_place_tokens(text, strip_trailing_region=False) -> set:
    if not text:
        return set()
    text = str(text)
    if strip_trailing_region and "," in text:
        text = text.rsplit(",", 1)[0]
    s = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return {t for t in re.findall(r"[a-z0-9]+", s)
            if len(t) >= 4 and t not in _PLACE_STOPWORDS}


def _modern_tokens(text) -> set:
    return _normalize_place_tokens(text, strip_trailing_region=True)


def _historical_tokens(text) -> set:
    return _normalize_place_tokens(text, strip_trailing_region=False)


_CIRCA = re.compile(r"^(?:c\.|ca\.|circa)\s*(\d{1,4})$", re.I)
_YEAR_RANGE = re.compile(r"^(\d{1,4})\s*[-–]\s*(\d{1,4})$")
_YMD = re.compile(r"^(\d{1,4})(?:-(\d{2}))?(?:-(\d{2}))?$")
# "c. 1512" is read as 1511-1513: the year the source gives, give or take one.
# Wide enough to say "not this exact year", narrow enough to still order stops
# a few years apart; anything it overlaps is reported order_uncertain.
CIRCA_YEARS = 1


VOYAGE_DATE_MARGIN_YEARS = 10


def _date_bounds(value):
    """(first day, last day) of what a date string asserts, or None.

    Accepted: YYYY-MM-DD, YYYY-MM, YYYY with a 1-4 digit year (Faxian's 399,
    Xuanzang's 629); a year range "1345-1346" / "399-400"; "c. YYYY" /
    "c.YYYY" / "ca. YYYY" / "circa YYYY" as YYYY±CIRCA_YEARS. "400-12" is a
    month (December 400), not a range: a second part of two digits that is a
    valid month is a month."""
    if not value:
        return None
    text = str(value).strip()
    try:
        m = _CIRCA.match(text)
        if m:
            y = int(m.group(1))
            lo_y, hi_y = max(1, y - CIRCA_YEARS), min(9999, y + CIRCA_YEARS)
            return (date(lo_y, 1, 1), date(hi_y, 12, 31)) if y >= 1 else None
        m = _YMD.match(text)
        if m:
            year = int(m.group(1))
            if m.group(2):
                month = int(m.group(2))
                if m.group(3):
                    d = date(year, month, int(m.group(3)))
                    return (d, d)
                last = calendar.monthrange(year, month)[1]
                return (date(year, month, 1), date(year, month, last))
            return (date(year, 1, 1), date(year, 12, 31))
    except ValueError:
        pass
    m = _YEAR_RANGE.match(text)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        if 1 <= a < b:
            return (date(a, 1, 1), date(b, 12, 31))
    return None


def _dates_close(sub_date, existing_arrival, existing_departure) -> bool:
    sub = _date_bounds(sub_date)
    arrival = _date_bounds(existing_arrival)
    if sub is None or arrival is None:
        return False
    departure = _date_bounds(existing_departure)
    lo = arrival[0] - _DATE_BUFFER
    hi = (departure[1] if departure else arrival[1]) + _DATE_BUFFER
    return sub[0] <= hi and sub[1] >= lo


NEAR_KM = 25.0


def _full_names(w: dict) -> set:
    """Whole normalized names, stopwords kept: "Bay of Islands" -> "bayofislands"."""
    out = set()
    for f in ("place_historical", "place_modern"):
        v = w.get(f)
        if v:
            s_ = unicodedata.normalize("NFKD", str(v)).encode("ascii", "ignore").decode().lower()
            s_ = re.sub(r"[^a-z0-9]", "", s_)
            if s_:
                out.add(s_)
    return out


def _km_apart(a: dict, b: dict):
    try:
        la1, lo1, la2, lo2 = (float(a["latitude"]), float(a["longitude"]),
                              float(b["latitude"]), float(b["longitude"]))
    except (KeyError, TypeError, ValueError):
        return None
    p1, p2 = math.radians(la1), math.radians(la2)
    h = (math.sin((p2 - p1) / 2) ** 2
         + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lo2 - lo1) / 2) ** 2)
    return 2 * 6371.0 * math.asin(min(1.0, math.sqrt(h)))


def _places_match(sub_wp: dict, ex: dict) -> bool:
    sub_modern, sub_hist = _modern_tokens(sub_wp.get("place_modern")), _historical_tokens(sub_wp.get("place_historical"))
    ex_modern, ex_hist = _modern_tokens(ex.get("place_modern")), _historical_tokens(ex.get("place_historical"))
    if (sub_modern & ex_modern) or (sub_hist & ex_hist) or (sub_modern & ex_hist) or (sub_hist & ex_modern):
        return True
    # A name made only of feature words ("Bay of Islands", "Cape May") has no
    # distinctive token at all, so token overlap can never match it — not even
    # against itself, which would insert a duplicate beside its twin. For
    # those names only: the whole name, or the position (within NEAR_KM).
    if not (sub_modern | sub_hist) or not (ex_modern | ex_hist):
        if _full_names(sub_wp) & _full_names(ex):
            return True
        km = _km_apart(sub_wp, ex)
        return km is not None and km <= NEAR_KM
    return False


def find_existing_match_index(sub_wp: dict, existing_waypoints: list) -> "int | None":
    for i, ex in enumerate(existing_waypoints):
        if _places_match(sub_wp, ex) and _dates_close(sub_wp.get("arrival_date"),
                                                      ex.get("arrival_date"), ex.get("departure_date")):
            return i
    return None


def merge_enrichment_waypoint(existing: dict, sub_wp: dict, spans: dict, notes: list,
                              decisions: list | None = None) -> dict:
    """Enrich an already-published waypoint without deleting anything it
    already carries. See the script's docstring: append prose, fill empties,
    add imagery deduped by url, populate diary_excerpt only from empty.

    A verified span for a waypoint that already carries an excerpt has nowhere
    to go (one quotation per waypoint in this schema). The script printed that;
    here it is also a `span_not_applied` Note the caller records."""
    out = dict(existing)
    seq = sub_wp.get("seq")
    place = out.get("place_historical") or out.get("place_modern") or f"seq {out.get('seq')}"

    for fld, value in (
        ("latitude", sub_wp.get("latitude")), ("longitude", sub_wp.get("longitude")),
        ("place_historical", sub_wp.get("place_historical")),
        ("place_modern", sub_wp.get("place_modern")),
        ("arrival_date", sub_wp.get("arrival_date")),
        ("date_note", sub_wp.get("date_note")),
    ):
        if out.get(fld) in (None, "") and value not in (None, ""):
            out[fld] = value

    claim_texts = [c.get("text") for c in (sub_wp.get("claims") or []) if c and c.get("text")]
    addition = " ".join(t for t in claim_texts if t and t not in (out.get("event") or ""))
    if addition:
        out["event"] = f"{out['event']} {addition}".strip() if out.get("event") else addition

    span = spans.get(f"{seq}.1") or {}
    if span.get("reading_span") and not out.get("diary_excerpt"):
        claims = sub_wp.get("claims") or []
        ev = (claims[0].get("evidence") if claims else None) or {}
        out["diary_excerpt"] = span.get("reading_span")
        out["diary_excerpt_raw"] = span.get("raw_span")
        out["diary_excerpt_transformations"] = span.get("transformations")
        out["diary_source_citation"] = citation_of(ev, span)
        out["diary_source_url"] = span.get("source_url") or ev.get("source_url")
        if rights_of(span):
            out["diary_source_rights"] = rights_of(span)
        notes.append(f"  waypoint {out['seq']} ({place}): added a verified excerpt")
    elif span.get("reading_span"):
        msg = (f"  waypoint {out['seq']} ({place}): has a newly verified span but already "
               f"carries a diary_excerpt — one quotation per waypoint in this schema, so this "
               f"one is noted, not applied; an editor can swap it in by hand")
        notes.append(msg)
        if decisions is not None:
            decisions.append(Note("span_not_applied", f"{out['seq']}", msg.strip()))

    media = list(out.get("media") or [])
    have = {m.get("url") for m in media}
    added_media = 0
    for plate in sub_wp.get("plates") or []:
        if not isinstance(plate, dict) or not isinstance(plate.get("url"), str) or not plate["url"] \
                or plate["url"] in have:
            continue
        media.append(media_item(plate))
        have.add(plate["url"])
        added_media += 1
    if added_media:
        out["media"] = media

    if addition or added_media:
        bits = []
        if addition:
            bits.append(f"+{len(claim_texts)} claim(s) merged into event")
        if added_media:
            bits.append(f"+{added_media} image(s)")
        notes.append(f"  waypoint {out['seq']} ({place}): enriched, {', '.join(bits)}")
    return out


def new_enrichment_waypoint(sub_wp: dict, spans: dict, seq: int, wp_id: int) -> dict:
    claims = sub_wp.get("claims") or []
    ev = (claims[0].get("evidence") if claims else None) or {}
    span = spans.get(f"{sub_wp.get('seq')}.1") or {}
    media = _plates_to_media(sub_wp.get("plates")) or None
    return {
        "id": wp_id, "voyage_id": 1, "seq": seq,
        "place_historical": sub_wp.get("place_historical"),
        "place_modern": sub_wp.get("place_modern"),
        "latitude": sub_wp.get("latitude"), "longitude": sub_wp.get("longitude"),
        "arrival_date": sub_wp.get("arrival_date"), "departure_date": None,
        "date_note": sub_wp.get("date_note"),
        "event": (claims[0].get("text") if claims else None) or None,
        "diary_excerpt": span.get("reading_span"),
        "diary_excerpt_raw": span.get("raw_span"),
        "diary_excerpt_transformations": span.get("transformations"),
        "diary_source_citation": citation_of(ev, span),
        "diary_source_url": span.get("source_url") or ev.get("source_url"),
        "diary_source_rights": rights_of(span),
        "confidence": sub_wp.get("confidence") or "certain",
        "media_url": None,
        "media": media,
    }


# --- chronological merge -----------------------------------------------------
#
# The owner's rule (2026-11-29): a contribution that adds stops to a published
# voyage is merged INTO it, in chronological place. Ten stops plus two new ones
# that fall between stops 2 and 3 become a voyage of twelve, the old 3 and 4
# now being 5 and 6. Formally:
#
#   1. Published waypoints keep their relative order; they are never reordered
#      among themselves, whatever the submission says about their dates.
#   2. A submission waypoint that matches a published one (place + date,
#      `find_existing_match_index`) enriches it. No new row.
#   3. Every other submission waypoint is NEW and goes into the slot that
#      contradicts the fewest published dates. Equally good slots differ only
#      by undated published stops; among them it goes directly after the last
#      DATED stop it follows, or — if it follows none — directly before the
#      first dated stop it precedes. A voyage with no dated stop at all gives
#      nothing to place by: refused (`unplaceable_waypoint`).
#      "Follows" compares arrival-date INTERVALS (`_date_bounds`: a day, a
#      month, a year): entirely later, or the same day, follows (ties go after
#      the published stop); entirely earlier precedes; overlapping intervals
#      are ordered by their midpoints — the best estimate partial dates allow —
#      and that ordering is recorded as uncertain.
#   4. A new waypoint without a parseable arrival date cannot be placed and the
#      publication is REFUSED (`undated_waypoint`). Never appended silently.
#   5. New waypoints sharing a slot are ordered by midpoint, then start, then
#      end, then submission order. Any pair whose dates cannot decide their
#      order — new against published, or new against new — is an
#      `order_uncertain` Note, also written into the provenance entry, so the
#      editor sees it in the dry run and in the commit's diff. It does not
#      block: in Phase 1 a human approves every publication, partial dates are
#      the norm in this corpus (blocking would refuse most contributions), the
#      rule that decided is deterministic and stated, and a commit reverts.
#   6. If a new waypoint contradicts a published date wherever it goes (the
#      published voyage is itself out of order), it takes the least-bad slot
#      and the contradiction is a `chronology_conflict` Note; a voyage already
#      out of order before this publication gets `existing_out_of_order`.
#      Published order is never "repaired" — rule 1.
#   7. When anything is inserted, the voyage is renumbered 1..n. `old_to_new`
#      maps every published seq to its new one, `sub_to_bundle` maps every
#      submission seq to the resulting bundle seq, and every seq-keyed
#      structure the bundle carries (provenance `waypoints` lists, diary
#      entries) is remapped in the same publication (`remap_bundle_seqs`).
#      Structures outside the bundle take the same map: `remap_gazetteer`
#      (data/gazetteer.json, written with the bundle) and `seq_pointer_updates`
#      (the DB pointers) — the latter NOT at publish time but when the
#      voyage's rows are rewritten (waypoint_store.py), the moment the site's
#      numbering actually changes; `pending_renumbering` decides from the DB's
#      own rows which renumberings it has not taken yet.
#      Nothing inserted -> nothing renumbered, so a pure enrichment leaves
#      every public #stage-N anchor where it was.


@dataclass
class WaypointMerge:
    bundle: dict | None = None
    notes: list = field(default_factory=list)
    matches: list = field(default_factory=list)      # [(sub_wp, bundle_wp, is_new)], submission order
    decisions: list = field(default_factory=list)    # [Note]
    refusals: list = field(default_factory=list)     # [Refusal]
    old_to_new: dict = field(default_factory=dict)   # published seq -> resulting seq (all of them)
    sub_to_bundle: dict = field(default_factory=dict)  # submission seq -> resulting seq
    inserted: list = field(default_factory=list)     # resulting seqs of the new waypoints
    order_uncertain: list = field(default_factory=list)  # [{"seq": n, "with": [m, ...]}]

    @property
    def renumbered(self) -> dict:
        """Only the published seqs that moved, as the provenance entry records them."""
        return {o: n for o, n in self.old_to_new.items() if o != n}


def _ordinal_mid(iv) -> float:
    return (iv[0].toordinal() + iv[1].toordinal()) / 2


def _relation(a, b) -> str:
    """Interval `a` against interval `b`: 'before', 'after' (which includes the
    same day — ties go after) or 'overlap' (the dates cannot decide)."""
    if a[1] < b[0]:
        return "before"
    if a[0] >= b[1]:
        return "after"
    return "overlap"


def _follows(a, b) -> tuple:
    """(a goes after b, decided by the dates alone)."""
    r = _relation(a, b)
    if r != "overlap":
        return r == "after", True
    return _ordinal_mid(a) >= _ordinal_mid(b), False


def _best_slot(new_iv, existing_ivs: list) -> tuple:
    """(slot, cost, tied_slots). Slot k = after the first k published waypoints.
    Cost = (hard, soft): published dates contradicted outright / by midpoint.
    Undated published waypoints cost nothing either side, which is exactly why
    a slot next to one is uncertain."""
    rels = [None if iv is None else _follows(new_iv, iv) for iv in existing_ivs]
    costs = []
    for k in range(len(existing_ivs) + 1):
        hard = soft = 0
        for i, r in enumerate(rels):
            if r is None:
                continue
            after, decided = r
            if (not after) if i < k else after:
                if decided:
                    hard += 1
                else:
                    soft += 1
        costs.append((hard, soft))
    best = min(costs)
    tied = [k for k, c in enumerate(costs) if c == best]
    # Among equally good slots (they differ only by undated published stops,
    # which no date can be compared with): directly after the last DATED stop
    # it follows. If it follows no dated stop, directly before the first dated
    # stop it precedes — never pushed to the very start (or end) of a voyage by
    # undated stops alone, which is where `tied[0]` used to send it.
    k = tied[0]
    if not any(existing_ivs[i] is not None for i in range(k)):
        while k + 1 in tied:
            k += 1
    return k, best, tied


def _place_name(w: dict) -> str:
    return w.get("place_historical") or w.get("place_modern") or f"seq {w.get('seq')}"


def merge_waypoints(bundle: dict, payload: dict, spans: dict) -> WaypointMerge:
    """Merge a waypoint-enrichment payload's waypoints into `bundle`
    chronologically (rules above). Pure: `bundle` is not mutated. The returned
    bundle has its waypoints merged and renumbered and its own seq-keyed
    structures remapped; the caller still appends this publication's
    provenance entry and assembles sections."""
    spans = spans or {}
    out = WaypointMerge()
    voyage = bundle.get("voyage") or {}
    if (payload.get("waypoints") or []) and (
            voyage.get("kind") in ("space", "surface") or voyage.get("body") not in (None, "earth")):
        # Space and off-Earth voyages place stops by r_au/theta or by lunar
        # coordinates, not latitude/longitude on Earth, and carry their own
        # stop shapes; this merge (and its place/position matching) is for
        # terrestrial voyages. Same test as visual_profile.
        out.refusals.append(Refusal(
            "non_earth_voyage",
            f"{voyage.get('slug')!r} is a {voyage.get('kind') or voyage.get('body')} voyage; a "
            f"waypoint-enrichment merges terrestrial stops only. Its stops are edited by hand",
            {"kind": voyage.get("kind"), "body": voyage.get("body")}))
        return out
    existing = [dict(w) for w in bundle.get("waypoints") or []]
    if all(isinstance(w.get("seq"), int) for w in existing):
        existing.sort(key=lambda w: w["seq"])      # stable; seq IS the published order
    original = [dict(w) for w in existing]          # matching sees only what was published

    # 1-2. Identity first, against the published stops only.
    plan = []                                       # (sub_wp, published index | None)
    for sub_wp in payload.get("waypoints") or []:
        target = sub_wp.get("target_seq")
        if isinstance(target, int) and not isinstance(target, bool):
            # An explicit target names ONE published stop and nothing else: it
            # never falls back to first-match (Cortés's stops 11 and 12 are both
            # "Mexico") and never becomes a new stop. Place and date must still
            # hold there, so a stale or wrong target is refused, not applied.
            idx = next((i for i, ex in enumerate(original) if ex.get("seq") == target), None)
            if idx is None or not (_places_match(sub_wp, original[idx]) and _dates_close(
                    sub_wp.get("arrival_date"), original[idx].get("arrival_date"),
                    original[idx].get("departure_date"))):
                out.refusals.append(Refusal(
                    "target_seq_mismatch",
                    f"submission waypoint {sub_wp.get('seq')} targets published stop {target}, but "
                    + ("the voyage has no such stop" if idx is None else
                       f"stop {target} ({_place_name(original[idx])}, "
                       f"{original[idx].get('arrival_date')}) does not match its place and date")
                    + "; a targeted enrichment never lands on another stop and never becomes a new one",
                    {"submission_seq": sub_wp.get("seq"), "target_seq": target}))
                return out
            plan.append((sub_wp, idx))
            continue
        plan.append((sub_wp, find_existing_match_index(sub_wp, original)))

    enrichment = (payload.get("meta") or {}).get("enrichment")
    if isinstance(enrichment, dict):
        # A stage enrichment fills ONE empty field. Publishing it onto a stop that
        # already carries the field would be a no-op or a second image: refused.
        field_name = enrichment.get("field")
        for sub_wp, idx in plan:
            ex = original[idx] if idx is not None else {}
            filled = ((field_name == "diary_excerpt" and _filled(ex.get("diary_excerpt")))
                      or (field_name == "media" and (_filled(ex.get("media_url")) or bool(ex.get("media")))))
            if filled:
                out.refusals.append(Refusal(
                    "stage_already_filled",
                    f"published stop {ex.get('seq')} ({_place_name(ex)}) already carries {field_name}; "
                    f"a stage enrichment fills an empty field and never overwrites or adds beside one",
                    {"target_seq": ex.get("seq"), "field": field_name}))
                return out

    new_items = [(j, sub_wp) for j, (sub_wp, idx) in enumerate(plan) if idx is None]
    undated = [sub_wp for _, sub_wp in new_items if _date_bounds(sub_wp.get("arrival_date")) is None]
    if undated:
        names = ", ".join(f"submission seq {w.get('seq')} ({_place_name(w)}, "
                          f"arrival_date {w.get('arrival_date')!r})" for w in undated)
        out.refusals.append(Refusal(
            "undated_waypoint",
            f"{len(undated)} new waypoint(s) carry no usable arrival date (YYYY, YYYY-MM or "
            f"YYYY-MM-DD) and match no published stop: {names}. A new stop is placed in the "
            f"voyage by its date; without one it cannot be placed, and it is never appended "
            f"at the end by default. Resubmit with a date (as precise as the source allows).",
            {"submission_seqs": [w.get("seq") for w in undated]}))
        return out

    if new_items:
        seqs = [w.get("seq") for w in existing]
        if any(not isinstance(s, int) or isinstance(s, bool) for s in seqs) or len(set(seqs)) != len(seqs):
            out.refusals.append(Refusal(
                "seq_not_unique",
                "the published voyage's waypoint seq values are not unique integers, so it "
                "cannot be renumbered safely; fix the bundle by hand first", {}))
            return out

    # 3. A slot for each new waypoint, against the published ones.
    ex_ivs = [_date_bounds(w.get("arrival_date")) for w in existing]
    if new_items and existing and all(iv is None for iv in ex_ivs):
        out.refusals.append(Refusal(
            "unplaceable_waypoint",
            "no published stop of this voyage carries a parseable arrival date, so there is no "
            "chronology to place a new stop in; date the published stops first",
            {"submission_seqs": [w.get("seq") for _, w in new_items]}))
        return out
    missing_pos = [w.get("seq") for _, w in new_items
                   if not isinstance(w.get("latitude"), (int, float)) or isinstance(w.get("latitude"), bool)
                   or not isinstance(w.get("longitude"), (int, float)) or isinstance(w.get("longitude"), bool)]
    if missing_pos:
        out.refusals.append(Refusal(
            "waypoint_without_position",
            f"new stop(s) {missing_pos} carry no latitude/longitude; the database refuses a "
            f"waypoint without a position (waypoints_has_a_position)",
            {"submission_seqs": missing_pos}))
        return out
    # A new stop dated far outside the published voyage is a wrong date, not an
    # extension: "6451-01-07" for Xuanzang's return in 645 parsed as a valid
    # year and would have been placed after every stop. Refused, never placed.
    known = [iv for iv in ex_ivs if iv is not None]
    if known:
        first, last = min(iv[0] for iv in known), max(iv[1] for iv in known)
        lo, hi = first.year - VOYAGE_DATE_MARGIN_YEARS, last.year + VOYAGE_DATE_MARGIN_YEARS
        outside = [(w.get("seq"), _place_name(w), w.get("arrival_date")) for _, w in new_items
                   if not (lo <= _date_bounds(w.get("arrival_date"))[0].year
                           and _date_bounds(w.get("arrival_date"))[1].year <= hi)]
        if outside:
            names = ", ".join(f"submission seq {q} ({n}, arrival_date {d!r})" for q, n, d in outside)
            out.refusals.append(Refusal(
                "date_outside_voyage",
                f"{len(outside)} new waypoint(s) are dated outside the published voyage "
                f"({first.year}-{last.year}, margin {VOYAGE_DATE_MARGIN_YEARS} years): {names}. "
                f"That is almost always a wrong date; correct it from the source and resubmit",
                {"submission_seqs": [q for q, _, _ in outside], "voyage_years": [first.year, last.year]}))
            return out

    slots: dict = {}                                 # slot -> [(sort key, j, sub_wp)]
    pending_notes = []                               # resolved to resulting seqs after numbering
    for j, sub_wp in new_items:
        iv = _date_bounds(sub_wp.get("arrival_date"))
        k, (hard, _soft), tied = _best_slot(iv, ex_ivs)
        overlap = [i for i, eiv in enumerate(ex_ivs) if eiv is not None and _relation(iv, eiv) == "overlap"]
        undated_neighbours = [i for i in range(tied[0], tied[-1]) if ex_ivs[i] is None]
        slots.setdefault(k, []).append(((_ordinal_mid(iv), iv[0], iv[1], j), j, sub_wp))
        pending_notes.append((j, sorted(set(overlap) | set(undated_neighbours)), hard))

    # 5. Order inside each slot; the new-vs-new pairs the dates cannot decide.
    new_new_uncertain: dict = {}
    for k, items in slots.items():
        items.sort(key=lambda t: t[0])
        for a in range(len(items)):
            for b in range(a + 1, len(items)):
                ia, ib = items[a][0], items[b][0]
                if _relation((ia[1], ia[2]), (ib[1], ib[2])) == "overlap" or (ia[1] == ib[1] == ia[2] == ib[2]):
                    new_new_uncertain.setdefault(items[a][1], set()).add(items[b][1])
                    new_new_uncertain.setdefault(items[b][1], set()).add(items[a][1])

    # 7. The resulting sequence: published order kept, new ones in their slots.
    order = []                                       # ("old", index) | ("new", j)
    for k in range(len(existing) + 1):
        order += [("new", j) for _, j, _ in slots.get(k, [])]
        if k < len(existing):
            order.append(("old", k))

    renumber = bool(new_items)
    next_id = (max((w.get("id") or 0) for w in existing) + 1) if existing else 1
    voyage_id = existing[0].get("voyage_id", 1) if existing else 1
    result: list = []
    new_seq_of: dict = {}                            # j -> resulting seq
    old_seq_of: dict = {}                            # published index -> resulting seq
    pos_of_old: dict = {}                            # published index -> index in `result`
    for pos, (kind, ref) in enumerate(order):
        if kind == "old":
            w = existing[ref]
            new_seq = pos + 1 if renumber else w.get("seq")
            out.old_to_new[w.get("seq")] = new_seq
            old_seq_of[ref] = new_seq
            pos_of_old[ref] = pos
            w["seq"] = new_seq
            result.append(w)
        else:
            new_seq_of[ref] = pos + 1                 # renumber is True whenever there is a new one
            result.append(None)                       # filled below, once seqs are known

    # 2 (content). Enrich matched stops / build new ones, with final numbers.
    by_j_new: dict = {}
    for j, (sub_wp, idx) in enumerate(plan):
        if idx is not None:
            pos = pos_of_old[idx]
            merged = merge_enrichment_waypoint(result[pos], sub_wp, spans, out.notes, out.decisions)
            result[pos] = merged
            out.matches.append((sub_wp, merged, False))
        else:
            seq = new_seq_of[j]
            wp = new_enrichment_waypoint(sub_wp, spans, seq, next_id)
            wp["voyage_id"] = voyage_id
            next_id += 1
            result[seq - 1] = wp
            by_j_new[j] = wp
            out.matches.append((sub_wp, wp, True))
    for sub_wp, w, _ in out.matches:
        out.sub_to_bundle[sub_wp.get("seq")] = w["seq"]
    out.inserted = sorted(new_seq_of.values())

    # Notes and Decisions, all in resulting numbering.
    for j, wp in sorted(by_j_new.items(), key=lambda t: t[1]["seq"]):
        seq = wp["seq"]
        prev = result[seq - 2] if seq > 1 else None
        nxt = result[seq] if seq < len(result) else None
        where = (f"after {prev['seq']} {_place_name(prev)} ({prev.get('arrival_date')})" if prev else "at the start")
        where += (f", before {nxt['seq']} {_place_name(nxt)} ({nxt.get('arrival_date')})" if nxt else ", at the end")
        out.notes.append(f"  waypoint {seq} ({_place_name(wp)}, {wp.get('arrival_date')}): new — inserted {where}")
        out.decisions.append(Note("waypoint_inserted", str(seq),
                                  f"{_place_name(wp)} ({wp.get('arrival_date')}) inserted {where}"))
    for j, ex_idx, hard in sorted(pending_notes, key=lambda t: new_seq_of[t[0]]):
        wp = by_j_new[j]
        # A new-vs-new pair is reported once, on the later of the two.
        partners = {new_seq_of[x] for x in new_new_uncertain.get(j, ()) if new_seq_of[x] < wp["seq"]}
        with_seqs = sorted({old_seq_of[i] for i in ex_idx} | partners)
        if with_seqs:
            names = "; ".join(f"{s} {_place_name(result[s - 1])} ({result[s - 1].get('arrival_date')})"
                              for s in with_seqs)
            reason = (f"{wp['seq']} {_place_name(wp)} ({wp.get('arrival_date')}) cannot be ordered "
                      f"against [{names}] from the dates alone: the intervals overlap (or a neighbour "
                      f"is undated). Placed by interval midpoint, ties after the published stop — "
                      f"check the order before publishing")
            out.decisions.append(Note("order_uncertain", str(wp["seq"]), reason))
            out.notes.append(f"  ⚠ order uncertain: {reason}")
            out.order_uncertain.append({"seq": wp["seq"], "with": with_seqs})
        if hard:
            reason = (f"{wp['seq']} {_place_name(wp)} ({wp.get('arrival_date')}) contradicts {hard} "
                      f"published date(s) wherever it goes: the published voyage is itself out of "
                      f"chronological order here. Least-contradicting slot taken; published order "
                      f"untouched")
            out.decisions.append(Note("chronology_conflict", str(wp["seq"]), reason))
            out.notes.append(f"  ⚠ {reason}")

    # 6. Was the published voyage already out of order? (Never repaired here.)
    if renumber:
        dated = [(i, iv) for i, iv in enumerate(ex_ivs) if iv is not None]
        inversions = [(existing[a]["seq"], existing[b]["seq"]) for x, (a, ia) in enumerate(dated)
                      for (b, ib) in dated[x + 1:] if _relation(ib, ia) == "before"]
        if inversions:
            shown = ", ".join(f"{p}>{q}" for p, q in inversions[:8])
            out.decisions.append(Note(
                "existing_out_of_order", str(len(inversions)),
                f"the published voyage already had {len(inversions)} pair(s) of stops out of date "
                f"order ({shown}{', …' if len(inversions) > 8 else ''}); this publication kept that "
                f"order (published waypoints are never reordered) and did not add to it"))
        moved = {o: n for o, n in out.old_to_new.items() if o != n}
        if moved:
            out.notes.append("  renumbered: " + ", ".join(f"{o}→{n}" for o, n in sorted(moved.items())))
            out.decisions.append(Note("seq_renumbered", str(len(moved)),
                                      ", ".join(f"{o}->{n}" for o, n in sorted(moved.items()))))

    new_bundle = dict(bundle)
    new_bundle["waypoints"] = result
    remapped, unmapped = remap_bundle_seqs(new_bundle, out.old_to_new)
    if unmapped:
        out.refusals.append(Refusal(
            "unmapped_seq_reference",
            f"the bundle refers to stage(s) {sorted(unmapped)} that are not waypoints of it; "
            f"renumbering would leave those references pointing at whichever stop now carries "
            f"that number. Fix the bundle by hand first",
            {"seqs": sorted(unmapped)}))
        return out
    out.bundle = remapped
    return out


def remap_bundle_seqs(bundle: dict, old_to_new: dict) -> tuple:
    """Apply a published-seq map to every seq-keyed structure INSIDE a bundle:
    each provenance entry's `waypoints` list and each diary entry's `seq`.
    Returns (new bundle, set of referenced seqs the map does not know). An
    identity map is a no-op (and reports nothing)."""
    b = dict(bundle)
    if all(o == n for o, n in old_to_new.items()):
        return b, set()
    unmapped: set = set()

    def m(s):
        if s in old_to_new:
            return old_to_new[s]
        unmapped.add(s)
        return s

    prov = bundle.get("provenance")
    if prov is not None:
        entries = normalize_provenance(prov)
        new_entries = []
        for e in entries:
            e = dict(e) if isinstance(e, dict) else e
            if isinstance(e, dict) and isinstance(e.get("waypoints"), list):
                e["waypoints"] = sorted(m(s) for s in e["waypoints"])
            # An earlier entry's order_uncertain names stops too. (Its
            # `renumbered` is a map between two past numberings and is history:
            # never rewritten.)
            if isinstance(e, dict) and isinstance(e.get("order_uncertain"), list):
                e["order_uncertain"] = [
                    {**u, "seq": m(u.get("seq")), "with": sorted(m(x) for x in (u.get("with") or []))}
                    if isinstance(u, dict) else u for u in e["order_uncertain"]]
            new_entries.append(e)
        b["provenance"] = new_entries if isinstance(prov, list) else new_entries[0]
    diary = bundle.get("diary")
    if isinstance(diary, dict) and isinstance(diary.get("entries"), list):
        d = dict(diary)
        d["entries"] = []
        for e in diary["entries"]:
            if isinstance(e, dict) and e.get("seq") is not None:
                e = {**e, "seq": m(e["seq"])}
            d["entries"].append(e)
        b["diary"] = d
    return b, unmapped


def remap_gazetteer(gazetteer: dict, voyage_slug: str, old_to_new: dict) -> tuple:
    """data/gazetteer.json joins places to stops by "<voyage>:<seq>"
    (lib/gazetteer.ts). Renumbering a voyage without this would attach Wikidata
    places to the wrong stops — Petropavlovsk's entry naming Castries. Returns
    (new gazetteer, number of visits moved). A visit whose seq the map does not
    know is left as is (a stale visit is build_gazetteer.py's to drop); new
    stops get their places at the next build_gazetteer.py run."""
    moved = 0
    out = copy.deepcopy(gazetteer)
    for place in out.get("places") or []:
        visits = place.get("visits") or []
        for v in visits:
            if v.get("voyage") == voyage_slug and v.get("seq") in old_to_new \
                    and old_to_new[v["seq"]] != v["seq"]:
                v["seq"] = old_to_new[v["seq"]]
                moved += 1
        visits.sort(key=lambda v: (v.get("voyage") or "", v.get("seq") or 0))
    return out, moved


# Database columns that point at a stop by (voyage slug, seq). Each is a live
# pointer a renumbering must follow; submissions.payload is deliberately NOT
# here — a submission's payload is pinned by its approving verdict
# (audit_log.subject_sha256), so a pointer inside one is translated through the
# waypoint_renumberings ledger instead (lib/waypointRenumbering.ts).
SEQ_POINTER_COLUMNS = (
    ("editorial_gaps", "context_voyage", "context_waypoint_seq"),
    ("source_proposal_intents", "voyage", "waypoint"),
)


def seq_pointer_updates(voyage_slug: str, old_to_new: dict) -> list:
    """[(sql, params)] that move every DB pointer at this voyage's renumbered
    stops, for psycopg2, inside the same transaction as the waypoint rewrite.
    One UPDATE ... FROM unnest per table: each row is matched on its OLD value
    exactly once, so a permutation (3->5 while 5->7) cannot chain."""
    moved = sorted((o, n) for o, n in old_to_new.items() if o != n)
    if not moved:
        return []
    olds, news = [o for o, _ in moved], [n for _, n in moved]
    out = []
    for table, voyage_col, seq_col in SEQ_POINTER_COLUMNS:
        out.append((
            f"update {table} t set {seq_col} = m.new_seq "
            f"from unnest(%s::int[], %s::int[]) as m(old_seq, new_seq) "
            f"where t.{voyage_col} = %s and t.{seq_col} = m.old_seq",
            (olds, news, voyage_slug)))
    return out


def renumberings_of(bundle: dict) -> list:
    """[(submission_id, {old: new})] for every provenance entry that
    renumbered the voyage, oldest first."""
    out = []
    for e in normalize_provenance(bundle.get("provenance")):
        if isinstance(e, dict) and isinstance(e.get("renumbered"), dict) and e["renumbered"]:
            out.append((e.get("submission_id"), {int(o): int(n) for o, n in e["renumbered"].items()}))
    return out


def compose_renumberings(maps: list, domain) -> dict:
    """Seq maps applied in order, composed into one (moved stops only), over
    `domain` — the seqs of the first numbering (the DB's rows). A seq absent
    from a map is unmoved by it."""
    out = {}
    for s0 in sorted(domain):
        s_ = s0
        for m in maps:
            s_ = m.get(s_, s_)
        if s_ != s0:
            out[s0] = s_
    return out


def _same_stop(row: dict, w: dict) -> bool:
    if row.get("latitude") is not None and row.get("latitude") == w.get("latitude") \
            and row.get("longitude") == w.get("longitude"):
        return True
    for f in ("place_historical", "place_modern", "body"):     # body: a space voyage's stops
        if row.get(f) and row.get(f) == w.get(f):
            return True
    return False


AMBIGUOUS = "ambiguous"


def _numbering_states(bundle: dict) -> list:
    """Every numbering the voyage has had since it was published, newest
    first: [(renumberings still to apply [(sid, map)], (count, exact))].
    The count is the bundle's length minus the stops added by later
    enrichments (`inserted`). An older entry that predates `inserted` only
    bounds it: a state before an enrichment never had MORE stops than the
    state after it (and had fewer if that enrichment renumbered), so from
    there back `count` is a maximum, not an exact figure."""
    entries = normalize_provenance(bundle.get("provenance"))
    n = len(bundle.get("waypoints") or [])
    states = [([], (n, True))]
    pending: list = []
    count, exact = n, True
    for e in reversed(entries):
        if not isinstance(e, dict):
            continue
        if e.get("type") != "waypoint-enrichment":
            break                                   # before the voyage existed: no state
        ren = e.get("renumbered") if isinstance(e.get("renumbered"), dict) else {}
        ins = e.get("inserted")
        if isinstance(ins, list):
            count -= len(ins)
        else:
            exact = False
            count -= 1 if ren else 0
        if ren:
            pending = [(e.get("submission_id"), {int(o): int(v) for o, v in ren.items()})] + pending
        states.append((list(pending), (count, exact)))
    return states


def pending_renumbering(db_rows: list, bundle: dict):
    """Which of the bundle's renumberings the database has NOT yet taken.

    `db_rows` are the voyage's current waypoint rows ({seq, latitude,
    longitude, place_historical, place_modern}). The DB numbering is whatever
    the last load wrote, so it is one of the voyage's past numberings
    (`_numbering_states`). A state fits when every row lands on the same stop
    (same coordinates or same name — a coordinate fix by hand keeps the name)
    AND the row count equals that state's stop count (where known). The count
    is what tells "the voyage's last stop" from "a new stop of the same name
    inserted just before it" (a return to the home port).

    Returns {"old_to_new": {moved db seq: bundle seq}, "submission_ids": [...]}
    — an empty map when the DB is in the current numbering — or None when no
    state fits (drift), or {"ambiguous": [...]} when more than one distinct
    renumbering fits. Decided from state, so idempotent."""
    if not db_rows or not renumberings_of(bundle):
        return {"old_to_new": {}, "submission_ids": []}
    by_seq = {w.get("seq"): w for w in bundle.get("waypoints") or []}
    domain = {r["seq"] for r in db_rows}

    def consistent(m):
        return all((by_seq.get(m.get(r["seq"], r["seq"])) is not None
                    and _same_stop(r, by_seq[m.get(r["seq"], r["seq"])])) for r in db_rows)

    fits: dict = {}
    for chain, (count, exact) in _numbering_states(bundle):
        if (len(db_rows) != count) if exact else (len(db_rows) > count):
            continue
        m = compose_renumberings([mm for _, mm in chain], domain) if chain else {}
        key = tuple(sorted(m.items()))
        if key not in fits and consistent(m):
            fits[key] = {"old_to_new": m, "submission_ids": [sid for sid, _ in chain]}
    if not fits:
        return None
    if len(fits) > 1:
        return {AMBIGUOUS: list(fits.values())}
    return next(iter(fits.values()))


def translate_seq(seq, renumberings: list):
    """A seq written against an earlier numbering, carried through the
    renumberings applied since (oldest first)."""
    for m in renumberings:
        seq = m.get(seq, seq)
    return seq


def apply_waypoint_enrichment(bundle: dict, payload: dict, spans: dict, decisions: list | None = None):
    """Compatibility shape of `merge_waypoints`: (new_bundle, notes, matches).
    Raises ValueError on a refusal (an undated new stop) — callers that route
    refusals use `merge_waypoints` directly."""
    m = merge_waypoints(bundle, payload, spans)
    if m.refusals:
        raise ValueError("; ".join(r.reason for r in m.refusals))
    if decisions is not None:
        decisions.extend(m.decisions)
    return m.bundle, m.notes, m.matches


# --- create: to_bundle -------------------------------------------------------

def to_bundle(payload: dict, spans: dict, provenance: dict) -> dict:
    """Ported from the script. Differences: waypoint plates become `media`
    (all six fields; the script dropped them), and nothing else."""
    v = payload["voyage"]
    wps = payload.get("waypoints") or []
    nav_name = v.get("navigator") or "Unknown"
    first, last = years_of(wps)

    navigator = {
        "id": 1, "slug": slugify(nav_name), "name": nav_name,
        # Left empty on purpose: a biography the submission never contained is
        # not ours to write here.
        "nationality": None, "birth_year": None, "death_year": None,
        "portrait_url": None, "bio": None,
    }
    voyage = {
        "id": 1, "navigator_id": 1, "slug": v["slug"], "title": v["title"],
        "ships": v.get("ships"), "sponsor": v.get("sponsor"),
        "purpose": None,
        "start_date": first, "end_date": last,
        "summary": v.get("summary"),
        "evidence_basis": v.get("evidence_basis"),
        "what_was_lost": v.get("what_was_lost"),
    }

    out_wps = []
    for i, w in enumerate(wps, 1):
        claims = w.get("claims") or []
        ev = (claims[0].get("evidence") if claims else None) or {}
        # The verified span is the ONLY source of the excerpt — never
        # ev["quote"], which is whatever the contributor typed (Carta 3.4).
        span = spans.get(f"{w.get('seq')}.1") or {}
        wp = {
            "id": i, "voyage_id": 1, "seq": i,
            "place_historical": w.get("place_historical"),
            "place_modern": w.get("place_modern"),
            "latitude": w.get("latitude"), "longitude": w.get("longitude"),
            "arrival_date": w.get("arrival_date"), "departure_date": None,
            "date_note": None,
            "event": (claims[0].get("text") if claims else None) or None,
            "diary_excerpt": span.get("reading_span"),
            "diary_excerpt_raw": span.get("raw_span"),
            "diary_excerpt_transformations": span.get("transformations"),
            "diary_source_citation": citation_of(ev, span),
            "diary_source_url": span.get("source_url") or ev.get("source_url"),
            "diary_source_rights": rights_of(span),
            "confidence": w.get("confidence") or "certain",
            "media_url": None,
        }
        media = _plates_to_media(w.get("plates"))
        if media:
            wp["media"] = media
        out_wps.append(wp)
    return {"navigator": navigator, "voyage": voyage, "waypoints": out_wps,
            "provenance": [provenance_entry(provenance, "new-voyage",
                                            [w["seq"] for w in out_wps])]}


# --- atlas / registry text ---------------------------------------------------

def atlas_entry_data(bundle: dict, blurb: str, profile: str) -> dict:
    """The AtlasEntry as data. Every field `AtlasEntry` requires, including
    visualProfile (design F3)."""
    v, n = bundle["voyage"], bundle["navigator"]
    years = f'{v["start_date"]}–{v["end_date"]}' if v["start_date"] else ""
    return {"slug": v["slug"], "visualProfile": profile, "href": f"/voyage/{v['slug']}",
            "title": v["title"], "navigator": n["name"], "years": years, "blurb": blurb}


def render_atlas_entry(entry: dict) -> str:
    """The TypeScript text of one ATLAS entry; identical to the script's."""
    import json
    return (
        "  {\n"
        f'    slug: "{entry["slug"]}",\n'
        f'    visualProfile: "{entry["visualProfile"]}",\n'
        f'    href: "{entry["href"]}",\n'
        f'    title: {json.dumps(entry["title"])},\n'
        f'    navigator: {json.dumps(entry["navigator"])},\n'
        f'    years: "{entry["years"]}",\n'
        f'    blurb:\n      {json.dumps(entry["blurb"])},\n'
        "  },\n"
    )


ATLAS_END_MARKER = "] as const satisfies readonly AtlasEntry[];"


def lib_data_var_name(slug: str, taken: set) -> str:
    """Deterministic import identifier for a slug; raises ValueError (the
    script's sys.exit) when it is already taken."""
    name = slug.replace("-", "_")
    if name[0].isdigit():
        name = f"_{name}"
    if name not in taken:
        return name
    raise ValueError(f"lib/data.ts already imports something named {name!r} — "
                     f"cannot derive a unique identifier for slug {slug!r}.")


def register_new_voyage(atlas_text: str, lib_data_text: str, bundle: dict, stem: str,
                        blurb: str, profile: str):
    """Pure text transform of lib/voyages.ts and lib/data.ts for a new voyage.
    Returns (new_atlas_text, new_lib_data_text, refusals). A text that already
    has the slug is a refusal (a `create` onto a taken slug is the Publisher's
    'slug collision' refusal, section 2.4), not a silent no-op as in the script,
    whose idempotence belonged to a human re-running it."""
    slug = bundle["voyage"]["slug"]
    if not SLUG_RE.match(slug or ""):
        return atlas_text, lib_data_text, [Refusal("bad_slug", f"slug {slug!r} is not a clean slug")]
    if f'slug: "{slug}"' in atlas_text or f'"{slug}":' in lib_data_text:
        return atlas_text, lib_data_text, [Refusal(
            "slug_collision", f"{slug!r} is already registered in ATLAS or lib/data.ts")]
    if ATLAS_END_MARKER not in atlas_text:
        return atlas_text, lib_data_text, [Refusal(
            "registry_shape", "could not find the end of ATLAS_ENTRIES in lib/voyages.ts")]

    taken = set(re.findall(r'^import\s+(\w+)\s+from\s+"@/data/', lib_data_text, re.M))
    try:
        var = lib_data_var_name(slug, taken)
    except ValueError as exc:
        return atlas_text, lib_data_text, [Refusal("registry_identifier", str(exc))]
    imports = list(re.finditer(r'^import\s+\w+\s+from\s+"@/data/[\w.-]+\.json";[ \t]*$', lib_data_text, re.M))
    if not imports:
        return atlas_text, lib_data_text, [Refusal(
            "registry_shape", "no '@/data/*.json' import found in lib/data.ts to insert after")]
    text = lib_data_text[:imports[-1].end()] + f'\nimport {var} from "@/data/{stem}.json";' + lib_data_text[imports[-1].end():]
    local = re.search(r"const LOCAL:[^=]*=\s*\{", text)
    if not local:
        return atlas_text, lib_data_text, [Refusal(
            "registry_shape", "could not find 'const LOCAL: ... = {' in lib/data.ts")]
    close = text.index("\n};", local.end())
    text = text[:close] + f'\n  "{slug}": {var},' + text[close:]

    entry = render_atlas_entry(atlas_entry_data(bundle, blurb, profile))
    atlas = atlas_text.replace(ATLAS_END_MARKER, entry + ATLAS_END_MARKER)
    return atlas, text, []


# --- sections ----------------------------------------------------------------

def _validate_references(refs, where="references") -> tuple:
    """(clean references list, problems)."""
    problems: list = []
    if refs is None:
        return [], problems
    if not isinstance(refs, list):
        return [], [f"{where}: not a list"]
    if len(refs) > MAX_REFERENCES:
        problems.append(f"{where}: too many references (max {MAX_REFERENCES})")
    out, seen = [], set()
    for i, r in enumerate(refs[:MAX_REFERENCES], 1):
        tag = f"{where}[{i}]"
        if not isinstance(r, dict):
            problems.append(f"{tag}: not an object")
            continue
        if "text" in r:
            problems.append(f"{tag}: carries source 'text' — copyrighted text is linked, never ingested; "
                            f"a reference is a governed snapshot receipt plus a link")
        rid = _short_text(r.get("id"), 80, f"{tag}.id", problems, required=True)
        if rid is not None and not re.match(r"^[A-Za-z0-9_.:-]+$", rid):
            problems.append(f"{tag}.id: only letters, digits and _.:- allowed")
        title = _short_text(r.get("title"), 300, f"{tag}.title", problems, required=True)
        rights = _short_text(r.get("rights"), 200, f"{tag}.rights", problems)
        if not _filled(r.get("url")) or not isinstance(r.get("url"), str):
            problems.append(f"{tag}: field 'url' missing")
        elif not domain_ok(r["url"]):
            problems.append(f"{tag}: url not on the whitelist")
        if rid is not None:
            if rid in seen:
                problems.append(f"{tag}: duplicate reference id {rid!r}")
            seen.add(rid)
        rc = r.get("receipt")
        receipt = None
        if not isinstance(rc, dict) or not all(_filled(rc.get(f)) for f in RECEIPT_FIELDS):
            problems.append(f"{tag}: receipt must carry {', '.join(RECEIPT_FIELDS)} — "
                            f"a reference with no governed snapshot is a bare link")
        else:
            receipt = {f: rc.get(f) for f in RECEIPT_FIELDS}
            if not (isinstance(receipt["source_receipt_id"], str) and _UUID_RE.match(receipt["source_receipt_id"])):
                problems.append(f"{tag}.receipt.source_receipt_id: not uuid-shaped")
            for f in ("mcp_snapshot_sha256", "source_response_sha256"):
                if not (isinstance(receipt[f], str) and _SHA_RE.match(receipt[f])):
                    problems.append(f"{tag}.receipt.{f}: not a sha256 hex digest")
        out.append({"id": rid, "title": title, "url": r.get("url") if isinstance(r.get("url"), str) else None,
                    "rights": rights, "receipt": receipt})
    return out, problems


def _validate_paragraphs(paras, ref_ids: set, where: str) -> tuple:
    problems: list = []
    if not isinstance(paras, list) or not paras:
        return [], [f"{where}: needs at least one paragraph"]
    if len(paras) > MAX_PARAGRAPHS:
        problems.append(f"{where}: too many paragraphs (max {MAX_PARAGRAPHS})")
    out = []
    for i, p in enumerate(paras[:MAX_PARAGRAPHS], 1):
        tag = f"{where}.p{i}"
        if not isinstance(p, dict) or not _filled(p.get("text")) or not isinstance(p.get("text"), str):
            problems.append(f"{tag}: text missing")
            continue
        if len(p["text"]) > MAX_PARAGRAPH_CHARS:
            problems.append(f"{tag}: over {MAX_PARAGRAPH_CHARS} chars")
        cites = p.get("citations")
        if not isinstance(cites, list) or not cites:
            problems.append(f"{tag}: cites no reference — every paragraph is sourced (Carta 3.1)")
            cites = []
        if len(cites) > MAX_CITATIONS_PER_PARAGRAPH:
            problems.append(f"{tag}: too many citations (max {MAX_CITATIONS_PER_PARAGRAPH})")
        clean_cites = []
        for j, c in enumerate(cites[:MAX_CITATIONS_PER_PARAGRAPH], 1):
            ctag = f"{tag}.c{j}"
            if not isinstance(c, dict):
                problems.append(f"{ctag}: not an object")
                continue
            if "quote" in c and c.get("quote") not in (None, ""):
                problems.append(f"{ctag}: carries a quote — section quotations are refused: nothing verifies "
                                f"them (verified_spans covers waypoint spans only), and Carta 3.4 prints "
                                f"verbatim text only when a verifier located it. Cite, do not quote")
            if c.get("ref") not in ref_ids:
                problems.append(f"{ctag}: ref {c.get('ref')!r} is not in references")
            clean_cites.append({"ref": c.get("ref")})
        out.append({"text": p["text"], "citations": clean_cites})
    return out, problems


def assemble_sections(payload: dict, seq_map: dict, existing_bundle: dict | None,
                      submission_id: int) -> tuple:
    """Build the voyage-level sections the payload carries.
    Returns (sections: dict[str, Any], problems: list[str], refusals: list[Refusal]).
    `sections` holds only keys the payload supplied (plus merged plates); the
    caller sets them on the bundle."""
    problems: list = []
    refusals: list = []
    sections: dict = {}

    refs, p = _validate_references(payload.get("references"))
    problems += p
    existing_bundle = existing_bundle or {}
    # References MERGE by id: replacing the list would orphan every citation an
    # earlier diary/editorial already makes. An id that is already present may
    # be re-declared only identically (same url, same receipt); anything else
    # would silently re-point existing citations at a different source.
    merged_refs = [dict(r) for r in (existing_bundle.get("references") or []) if isinstance(r, dict)]
    by_id = {r.get("id"): r for r in merged_refs}
    for r in refs:
        cur = by_id.get(r.get("id"))
        if cur is None:
            merged_refs.append(r)
            by_id[r["id"]] = r
        elif cur.get("url") != r.get("url") or cur.get("receipt") != r.get("receipt"):
            refusals.append(Refusal(
                "reference_conflict",
                f"reference {r.get('id')!r} already exists with a different url or receipt; "
                f"re-pointing it would change what earlier citations cite",
                {"id": r.get("id")}))
    ref_ids = {r.get("id") for r in merged_refs}
    if payload.get("references") is not None:
        sections["references"] = merged_refs

    def supersedes_ok(kind: str, declared) -> bool:
        if declared is not None and (not isinstance(declared, int) or isinstance(declared, bool)):
            problems.append(f"{kind}.supersedes: must be an integer submission id")
            return False
        cur = existing_bundle.get(kind)
        if not cur:
            return True
        cur_id = cur.get("submission_id") if isinstance(cur, dict) else None
        if cur_id is not None and declared == cur_id:
            return True
        refusals.append(Refusal(
            "would_overwrite",
            f"{kind} already exists on this voyage"
            + (f" (written by submission #{cur_id})" if cur_id is not None else
               " (its writing submission is not recorded)")
            + f"; a replacement must declare supersedes: <that submission id>, got {declared!r}. "
              f"This would overwrite previously verified content",
            {"kind": kind, "current": cur_id, "declared": declared}))
        return False

    ed = payload.get("editorial")
    if ed is not None:
        if not isinstance(ed, dict):
            problems.append("editorial: not an object")
        else:
            paras, pp = _validate_paragraphs(ed.get("paragraphs"), ref_ids, "editorial")
            problems += pp
            ed_title = _short_text(ed.get("title"), 300, "editorial.title", problems, required=True)
            if supersedes_ok("editorial", ed.get("supersedes")):
                sec = {"title": ed_title, "paragraphs": paras, "submission_id": submission_id}
                if ed.get("supersedes") is not None:
                    sec["supersedes"] = ed["supersedes"]
                sections["editorial"] = sec

    dy = payload.get("diary")
    if dy is not None:
        entries = dy.get("entries") if isinstance(dy, dict) else None
        if not isinstance(entries, list) or not entries:
            problems.append("diary: needs at least one entry")
        else:
            if len(entries) > MAX_DIARY_ENTRIES:
                problems.append(f"diary: too many entries (max {MAX_DIARY_ENTRIES})")
            out_entries = []
            for i, e in enumerate(entries[:MAX_DIARY_ENTRIES], 1):
                tag = f"diary.e{i}"
                if not isinstance(e, dict):
                    problems.append(f"{tag}: not an object")
                    continue
                e_date = _short_text(e.get("date"), 40, f"{tag}.date", problems, required=True)
                paras, pp = _validate_paragraphs(e.get("paragraphs"), ref_ids, tag)
                problems += pp
                entry = {"date": e_date, "paragraphs": paras}
                e_place = _short_text(e.get("place"), 200, f"{tag}.place", problems)
                if e_place:
                    entry["place"] = e_place
                if e.get("seq") is not None:
                    if not isinstance(e["seq"], int) or e["seq"] not in seq_map:
                        problems.append(f"{tag}: seq {e['seq']!r} is not a waypoint of this submission "
                                        f"— a diary entry anchors to one of the submission's own stages")
                    else:
                        entry["seq"] = seq_map[e["seq"]]
                out_entries.append(entry)
            if supersedes_ok("diary", dy.get("supersedes")):
                sec = {"entries": out_entries, "submission_id": submission_id}
                if dy.get("supersedes") is not None:
                    sec["supersedes"] = dy["supersedes"]
                sections["diary"] = sec

    plates = payload.get("plates")
    if plates is not None:
        if not isinstance(plates, list):
            problems.append("plates: not a list")
        else:
            if len(plates) > MAX_PLATES:
                problems.append(f"plates: too many plates (max {MAX_PLATES})")
            merged = list((existing_bundle.get("plates") or []))
            have = {m.get("url") for m in merged}
            for i, pl in enumerate(plates[:MAX_PLATES], 1):
                problems += plate_problems(pl, f"plates[{i}]")
                if isinstance(pl, dict) and isinstance(pl.get("url"), str) and pl["url"] and pl["url"] not in have:
                    merged.append(media_item(pl))
                    have.add(pl["url"])
            sections["plates"] = merged
    return sections, problems, refusals


# --- shared gates ------------------------------------------------------------

def _shape_refusal(payload, provenance, submission_id) -> Refusal | None:
    """Things that would otherwise crash an assembly instead of refusing it."""
    if not isinstance(payload, dict) or not isinstance(payload.get("meta"), dict):
        return Refusal("payload_shape", "payload is not an object with a meta block")
    wps = payload.get("waypoints")
    if wps is not None and (not isinstance(wps, list) or not all(isinstance(w, dict) for w in wps)):
        return Refusal("payload_shape", "payload.waypoints must be a list of objects")
    for w in wps or []:
        if not isinstance(w.get("claims") or [], list) or not all(isinstance(c, dict) and (
                c.get("evidence") is None or isinstance(c.get("evidence"), dict)) for c in (w.get("claims") or [])):
            return Refusal("payload_shape", f"waypoint seq {w.get('seq')}: claims must be objects with object evidence")
        if not isinstance(w.get("plates") or [], list):
            return Refusal("payload_shape", f"waypoint seq {w.get('seq')}: plates must be a list")
    if not isinstance(provenance, dict) or provenance.get("submission_id") != submission_id:
        return Refusal("provenance_mismatch",
                       f"provenance names submission {provenance.get('submission_id') if isinstance(provenance, dict) else None!r}, "
                       f"not {submission_id!r}")
    return None


def _quoted_claims(waypoints) -> int:
    return sum(1 for w in (waypoints or []) for c in (w.get("claims") or [])
               if (c.get("evidence") or {}).get("quote"))


def _waypoint_plate_problems(waypoints) -> list:
    out = []
    for w in waypoints or []:
        plates = w.get("plates") or []
        if len(plates) > 12:
            out.append(f"waypoint seq {w.get('seq')}: too many plates (max 12)")
        for i, pl in enumerate(plates, 1):
            out += plate_problems(pl, f"waypoint seq {w.get('seq')} plate {i}")
    return out


def _spans_gate(sid, quoted: int, spans: dict) -> Refusal | None:
    if quoted and not spans:
        return Refusal(
            "quotations_without_spans",
            f"submission {sid} carries {quoted} quotation(s) and has no verified spans. Carta 3.4: what "
            f"the atlas prints is the span located in the source, not the text the contributor typed — "
            f"and there is deliberately no fallback to the latter. Run scripts/desk_review.py {sid}.",
            {"submission_id": sid, "quoted_claims": quoted})
    return None


def _dropped_refusal(sid, dropped: list) -> Refusal:
    return Refusal(
        "span_missing_for_quoted_stage",
        f"submission {sid} has verified spans but is missing one for stage(s) {dropped}, each of which "
        f"offered a quotation. Carta 3.4 promises the raw span beside the readable one for every "
        f"quotation published — publishing without it would drop that promise silently. "
        f"Run scripts/desk_review.py {sid}.",
        {"submission_id": sid, "stages": dropped})


def _type_refusal(payload: dict, expected: str, sid) -> Refusal | None:
    t = (payload.get("meta") or {}).get("type")
    if t != expected:
        return Refusal("type_mismatch",
                       f"submission {sid}: payload.meta.type is {t!r} but this assembly is {expected!r}",
                       {"meta_type": t, "expected": expected})
    return None


# --- assemble: create --------------------------------------------------------

def assemble_create(payload: dict, spans: dict, provenance: dict, *, submission_id: int,
                    blurb: str = "", visual_profile_override: str | None = None) -> AssemblyResult:
    """A new-voyage submission -> a bundle plus its ATLAS entry. Pure.
    `provenance` is the dict `build_provenance` returned."""
    spans = spans or {}
    r = _shape_refusal(payload, provenance, submission_id) or _type_refusal(payload, "new-voyage", submission_id)
    if r:
        return _refuse(r)
    voyage_in = payload.get("voyage")
    if not isinstance(voyage_in, dict) or not voyage_in.get("slug") or not voyage_in.get("title"):
        return _refuse(Refusal("no_voyage", f"submission {submission_id} has no voyage with a slug and title"))
    slug = voyage_in["slug"]
    if not SLUG_RE.match(slug) or slug != slugify(slug):
        return _refuse(Refusal(
            "bad_slug",
            f"submission {submission_id} declares voyage.slug {slug!r}, which is not a clean slug "
            f"(expected {slugify(slug or 'unknown')!r}). A slug names a file in data/, an entry in "
            f"lib/voyages.ts and an audit row — it gets no characters beyond [a-z0-9-], starting with a letter.",
            {"slug": slug}))
    if visual_profile_override and visual_profile_override not in VISUAL_PROFILES:
        return _refuse(Refusal("bad_profile", f"unknown visual profile {visual_profile_override!r}"))

    gate = _spans_gate(submission_id, _quoted_claims(payload.get("waypoints")), spans)
    if gate:
        return _refuse(gate)
    plate_issues = _waypoint_plate_problems(payload.get("waypoints"))

    bundle = to_bundle(payload, spans, provenance)

    if spans:
        dropped = [w["seq"] for w in bundle["waypoints"]
                   if w["diary_excerpt"] is None and any(
                       (cl.get("evidence") or {}).get("quote")
                       for src in (payload.get("waypoints") or [])
                       if src.get("seq") == w["seq"]
                       for cl in (src.get("claims") or []))]
        if dropped:
            return _refuse(_dropped_refusal(submission_id, dropped))

    # to_bundle renumbers waypoints 1..n; a submission seq maps to its position.
    seq_map = {src.get("seq"): i for i, src in enumerate(payload.get("waypoints") or [], 1)}
    sections, problems, refusals = assemble_sections(
        payload, seq_map, None, submission_id)
    problems = plate_issues + problems
    if problems:
        refusals.insert(0, Refusal("invalid_content", "; ".join(problems[:12])
                                   + (f" (+{len(problems) - 12} more)" if len(problems) > 12 else ""),
                                   {"problems": problems}))
    if refusals:
        return _refuse(*refusals)
    bundle.update(sections)

    profile = visual_profile_override or visual_profile(bundle["voyage"], bundle["waypoints"])
    blurb = blurb or truncate(bundle["voyage"]["summary"] or "", 180)
    return AssemblyResult(
        ok=True, bundle=bundle,
        atlas_entry=atlas_entry_data(bundle, blurb, profile), visual_profile=profile,
        touched_seqs=[w["seq"] for w in bundle["waypoints"]], seq_map=seq_map)


# --- assemble: enrich --------------------------------------------------------

def assemble_enrich(existing_bundle: dict, payload: dict, spans: dict, provenance: dict, *,
                    submission_id: int) -> AssemblyResult:
    """A waypoint-enrichment payload merged into `existing_bundle` (read by the
    caller; this function never reads a file). Pure: the input bundle is not
    mutated."""
    spans = spans or {}
    r = _shape_refusal(payload, provenance, submission_id) or _type_refusal(payload, "waypoint-enrichment", submission_id)
    if r:
        return _refuse(r)
    if not isinstance(existing_bundle, dict) or not isinstance(existing_bundle.get("waypoints"), list):
        return _refuse(Refusal("no_target_bundle", "the target bundle is missing or has no waypoints"))
    existing_bundle = copy.deepcopy(existing_bundle)

    gate = _spans_gate(submission_id, _quoted_claims(payload.get("waypoints")), spans)
    if gate:
        return _refuse(gate)
    plate_issues = _waypoint_plate_problems(payload.get("waypoints"))
    if plate_issues:       # before merging: a bad plate must never reach the merge code
        return _refuse(Refusal("invalid_content", "; ".join(plate_issues[:12]), {"problems": plate_issues}))

    merge = merge_waypoints(existing_bundle, payload, spans)
    if merge.refusals:
        return _refuse(*merge.refusals)
    new_bundle, notes, matches, decisions = merge.bundle, merge.notes, merge.matches, merge.decisions

    if spans:
        dropped = [sub_wp["seq"] for sub_wp, out_wp, _ in matches
                   if not out_wp.get("diary_excerpt")
                   and any((cl.get("evidence") or {}).get("quote")
                           for cl in (sub_wp.get("claims") or []))]
        if dropped:
            return _refuse(_dropped_refusal(submission_id, dropped))

    seq_map = dict(merge.sub_to_bundle)
    sections, problems, refusals = assemble_sections(
        payload, seq_map, existing_bundle, submission_id)
    problems = plate_issues + problems
    if problems:
        refusals.insert(0, Refusal("invalid_content", "; ".join(problems[:12])
                                   + (f" (+{len(problems) - 12} more)" if len(problems) > 12 else ""),
                                   {"problems": problems}))
    if refusals:
        return _refuse(*refusals)
    new_bundle.update(sections)

    touched = sorted({out_wp["seq"] for _, out_wp, _ in matches})
    # Earlier entries' `waypoints` were remapped by merge_waypoints, so every
    # list in the chain speaks the resulting numbering; this entry records the
    # map itself, so the numbering any earlier record (a submission payload, a
    # shared #stage-N link) was written against stays recoverable.
    new_bundle["provenance"] = append_provenance(
        new_bundle, merge_provenance_entry(provenance, touched, merge))
    return AssemblyResult(ok=True, bundle=new_bundle, touched_seqs=touched, seq_map=seq_map,
                          matches=matches, notes=notes, decisions=decisions,
                          old_to_new=dict(merge.old_to_new), inserted=list(merge.inserted))


def merge_provenance_entry(provenance: dict, touched: list, merge: WaypointMerge) -> dict:
    """The enrichment's provenance entry. Identical to the pre-merge shape
    unless the merge renumbered (`renumbered`: {old seq (str): new seq}, only
    the stops that moved) or could not order something from its dates
    (`order_uncertain`)."""
    entry = provenance_entry(provenance, "waypoint-enrichment", touched)
    if merge.inserted:
        # the stops this publication added, by resulting seq: how many rows
        # the voyage had before it, which is how a load tells the numberings
        # apart (pending_renumbering)
        entry["inserted"] = list(merge.inserted)
    if merge.renumbered:
        entry["renumbered"] = {str(o): n for o, n in sorted(merge.renumbered.items())}
    if merge.order_uncertain:
        entry["order_uncertain"] = [dict(u) for u in merge.order_uncertain]
    return entry


# --- validate ----------------------------------------------------------------

def validate_bundle(bundle: dict, *, mode: str, atlas_entry: dict | None = None,
                    touched_seqs: list | None = None) -> list:
    """Structural invariants of an assembled bundle. Returns Refusals (empty =
    ok). Pure, takes only the bundle. This is the registry/structure half of
    the design's `validate`; the JSON Schema file is PR 4.

    `create` checks every waypoint. `enrich` checks only the waypoints this run
    touched (`touched_seqs`): an existing bundle's untouched waypoints are
    legacy data this publication did not write (lib/types.ts allows null
    place/date there), and refusing a publication for them would block every
    enrichment of an older voyage."""
    out: list = []

    def bad(code, msg, **detail):
        out.append(Refusal(code, msg, detail))

    if not isinstance(bundle, dict):
        return [Refusal("bundle_shape", "bundle is not an object")]
    for k in ("navigator", "voyage", "waypoints"):
        if k not in bundle:
            bad("bundle_shape", f"bundle has no '{k}'")
    if out:
        return out
    slug = (bundle["voyage"] or {}).get("slug")
    if not isinstance(slug, str) or not SLUG_RE.match(slug):
        bad("bad_slug", f"voyage.slug {slug!r} is not a clean slug")
    wps = bundle["waypoints"]
    if not isinstance(wps, list) or (mode == "create" and not wps):
        bad("no_waypoints", "bundle has no waypoints")
        return out
    seqs = [w.get("seq") for w in wps]
    ids = [w.get("id") for w in wps]
    if any(not isinstance(s, int) for s in seqs) or len(set(seqs)) != len(seqs):
        bad("seq_not_unique", "waypoint seq values must be unique integers")
    if len(set(ids)) != len(ids):
        bad("id_not_unique", "waypoint ids must be unique")
    checked = wps if mode == "create" else [w for w in wps if w.get("seq") in set(touched_seqs or [])]
    for w in checked:
        if mode == "create":
            for f in ("place_historical", "latitude", "longitude", "arrival_date"):
                if not _filled(w.get(f)) and w.get(f) != 0:
                    bad("waypoint_field", f"waypoint seq {w.get('seq')}: '{f}' missing")
        else:
            if w.get("latitude") is None or w.get("longitude") is None or not (
                    _filled(w.get("place_historical")) or _filled(w.get("place_modern"))):
                bad("waypoint_field", f"waypoint seq {w.get('seq')}: needs coordinates and a place name")
        for m in w.get("media") or []:
            if not isinstance(m, dict) or not _filled(m.get("url")):
                bad("media_shape", f"waypoint seq {w.get('seq')}: a media item has no url")
    prov = bundle.get("provenance")
    if not isinstance(prov, list) or not prov or not all(isinstance(p, dict) for p in prov):
        bad("provenance_shape", "provenance must be a non-empty list of entries")
    elif not isinstance(prov[-1].get("submission_id"), int):
        bad("provenance_shape", "the newest provenance entry names no submission")
    else:
        # A renumbering that missed a provenance list would credit a
        # contributor with the wrong stops on the attribution page.
        seq_set_ = set(seqs)
        for p in prov:
            stray = [s for s in (p.get("waypoints") or []) if s not in seq_set_]
            if stray:
                bad("provenance_anchor", f"provenance entry of submission {p.get('submission_id')} "
                                         f"names stage(s) {stray}, which are not waypoints")

    refs = bundle.get("references") or []
    ref_ids = {r.get("id") for r in refs}
    seq_set = set(seqs)
    for kind in ("editorial", "diary"):
        sec = bundle.get(kind)
        if sec is None:
            continue
        paras = sec.get("paragraphs", []) if kind == "editorial" else [
            p for e in sec.get("entries", []) for p in e.get("paragraphs", [])]
        for p in paras:
            if not p.get("citations"):
                bad("uncited_paragraph", f"{kind}: a paragraph cites nothing")
            for c in p.get("citations") or []:
                if "quote" in c:
                    bad("section_quote", f"{kind}: a citation carries a quote")
                if c.get("ref") not in ref_ids:
                    bad("unknown_ref", f"{kind}: ref {c.get('ref')!r} is not in references")
        if kind == "diary":
            for e in sec.get("entries", []):
                if e.get("seq") is not None and e["seq"] not in seq_set:
                    bad("diary_anchor", f"diary entry anchors to seq {e['seq']}, which is not a waypoint")
    if atlas_entry is not None:
        for f in ("slug", "visualProfile", "href", "title", "navigator", "years", "blurb"):
            if f not in atlas_entry:
                bad("atlas_field", f"ATLAS entry has no '{f}'")
        if atlas_entry.get("visualProfile") not in VISUAL_PROFILES:
            bad("atlas_field", f"visualProfile {atlas_entry.get('visualProfile')!r} is not a known profile")
        if atlas_entry.get("slug") != slug:
            bad("atlas_field", "ATLAS slug differs from the bundle's")
    return out
