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
(submission #97's Tahiti must not overwrite the bundle's Brest).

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
        if _filled(plate.get(f)) and not domain_ok(plate.get(f)):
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
                    "de", "la", "du", "le", "les", "port"}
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


def _date_bounds(value):
    if not value:
        return None
    m = re.match(r"^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$", str(value).strip())
    if not m:
        return None
    year = int(m.group(1))
    try:
        if m.group(2):
            month = int(m.group(2))
            if m.group(3):
                day = int(m.group(3))
                d = date(year, month, day)
                return (d, d)
            last = calendar.monthrange(year, month)[1]
            return (date(year, month, 1), date(year, month, last))
        return (date(year, 1, 1), date(year, 12, 31))
    except ValueError:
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


def find_existing_match_index(sub_wp: dict, existing_waypoints: list) -> "int | None":
    for i, ex in enumerate(existing_waypoints):
        sub_modern, sub_hist = _modern_tokens(sub_wp.get("place_modern")), _historical_tokens(sub_wp.get("place_historical"))
        ex_modern, ex_hist = _modern_tokens(ex.get("place_modern")), _historical_tokens(ex.get("place_historical"))
        places_match = bool(
            (sub_modern & ex_modern) or (sub_hist & ex_hist)
            or (sub_modern & ex_hist) or (sub_hist & ex_modern)
        )
        if places_match and _dates_close(sub_wp.get("arrival_date"),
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


def apply_waypoint_enrichment(bundle: dict, payload: dict, spans: dict, decisions: list | None = None):
    """Merge a waypoint-enrichment payload's waypoints into an existing bundle.
    Returns (new_bundle, notes, matches); `matches` is
    [(submission_waypoint, resulting_waypoint, is_new), ...] in submission order.
    New waypoints are appended after the existing ones, never inserted mid-sequence
    (an editorial call for a human, not an inference made silently)."""
    existing = [dict(w) for w in bundle.get("waypoints") or []]
    original = list(existing)
    notes: list = []
    matches: list = []

    next_id = (max((w.get("id") or 0) for w in existing) + 1) if existing else 1
    next_seq = (max((w.get("seq") or 0) for w in existing) + 1) if existing else 1

    for sub_wp in payload.get("waypoints") or []:
        idx = find_existing_match_index(sub_wp, original)
        if idx is not None:
            merged = merge_enrichment_waypoint(existing[idx], sub_wp, spans, notes, decisions)
            existing[idx] = merged
            matches.append((sub_wp, merged, False))
        else:
            wp = new_enrichment_waypoint(sub_wp, spans, next_seq, next_id)
            place = wp.get("place_historical") or wp.get("place_modern") or f"seq {next_seq}"
            notes.append(f"  waypoint {next_seq} ({place}, {wp.get('arrival_date')}): new — appended")
            existing.append(wp)
            matches.append((sub_wp, wp, True))
            next_id += 1
            next_seq += 1

    new_bundle = dict(bundle)
    new_bundle["waypoints"] = existing
    return new_bundle, notes, matches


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

    decisions: list = []
    new_bundle, notes, matches = apply_waypoint_enrichment(existing_bundle, payload, spans, decisions)

    if spans:
        dropped = [sub_wp["seq"] for sub_wp, out_wp, _ in matches
                   if not out_wp.get("diary_excerpt")
                   and any((cl.get("evidence") or {}).get("quote")
                           for cl in (sub_wp.get("claims") or []))]
        if dropped:
            return _refuse(_dropped_refusal(submission_id, dropped))

    seq_map = {sub_wp.get("seq"): out_wp["seq"] for sub_wp, out_wp, _ in matches}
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
    new_bundle["provenance"] = append_provenance(
        existing_bundle, provenance_entry(provenance, "waypoint-enrichment", touched))
    return AssemblyResult(ok=True, bundle=new_bundle, touched_seqs=touched, seq_map=seq_map,
                          matches=matches, notes=notes, decisions=decisions)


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
