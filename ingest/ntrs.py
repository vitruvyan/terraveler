"""NTRS — NASA Technical Reports Server (ntrs.nasa.gov).

What it gives Terraveler: the full text of NASA technical reports, papers and
mission documents (space voyages: Pioneer, Voyager, ...). Text only — images
keep coming from Wikimedia Commons, which is already governed.

NTRS is a mixed-rights host: most records are US-government work, but a
record can carry a contractor's, a publisher's or an author's copyright, or
third-party material (a co-authored special publication, say). The editor
approved the host item_verified, rights `mixed`: rights are established per
record, from the record's own metadata, and that is what `verify_ntrs_item`
does. The rule — which distribution, dissemination and copyright values are
admitted, and the URL shapes — lives in vocab/ntrs.json, shared with
lib/sourceSearch.ts so the two cannot drift. Anything the metadata does not
positively state is refused, with the reason.

The metadata JSON is at https://ntrs.nasa.gov/api/citations/<id>; the text is
the record's own non-draft `.txt` download link, read only from that record.
"""
from __future__ import annotations

import json
import re
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

_SHAPE = json.loads((Path(__file__).resolve().parent.parent / "vocab" / "ntrs.json").read_text(encoding="utf-8"))
HOST = _SHAPE["host"]
_CITATION_RE = re.compile(_SHAPE["citation_path_pattern"])
UA = "terraveler-rag/2.0"
LICENCE = _SHAPE["licence"]
MAX_METADATA_BYTES = _SHAPE["max_metadata_bytes"]
MAX_FULLTEXT_BYTES = _SHAPE["max_fulltext_bytes"]


def is_citation_url(url: str) -> bool:
    """True only for https://ntrs.nasa.gov/citations/<8-12 digit id>."""
    try:
        p = urlparse(url)
        port = p.port
    except ValueError:
        return False
    return (p.scheme == "https" and p.hostname == HOST and port in (None, 443)
            and not p.username and not p.password and not p.query and not p.fragment
            and bool(_CITATION_RE.match(p.path or "")))


def citation_id(url: str) -> str | None:
    if not is_citation_url(url):
        return None
    return urlparse(url).path.rstrip("/").rsplit("/", 1)[-1]


def metadata_url(cid: str) -> str:
    return f"https://{HOST}" + _SHAPE["metadata_path_template"].replace("{id}", cid)


def _fulltext_re(cid: str) -> re.Pattern:
    return re.compile(_SHAPE["fulltext_path_template"].replace("{id}", re.escape(cid)))


def _path(rec: dict, dotted: str):
    cur = rec
    for part in dotted.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def fulltext_link(rec: dict, cid: str) -> str | None:
    """The record's own plain-text download path (non-draft), or None."""
    rx = _fulltext_re(cid)
    downloads = rec.get("downloads")
    if not isinstance(downloads, list):
        return None
    for d in downloads:
        if not isinstance(d, dict) or d.get("draft") is True:
            continue
        links = d.get("links")
        link = links.get("fulltext") if isinstance(links, dict) else None
        if isinstance(link, str) and rx.match(link):
            return link
    return None


def rights_failure(rec, cid: str, require_fulltext: bool = True) -> str | None:
    """Why this NTRS record is NOT admitted, or None when it is. The one rule."""
    if not isinstance(rec, dict):
        return "NTRS returned an unexpected response (not a record)"
    if str(rec.get("id")) != cid:
        return f"record id {rec.get('id')!r} does not match the citation {cid}"
    for key, want in _SHAPE["required"].items():
        got = _path(rec, key)
        # A required value is either one exact value or a list of the admitted ones.
        if isinstance(want, list):
            if not (isinstance(got, str) and got in want):
                return (f"{key} is {got!r}, not one of {', '.join(repr(w) for w in want)}"
                        " — Carta 3.2 admits only a record NTRS marks public-use")
        elif type(got) is not type(want) or got != want:
            return f"{key} is {got!r}, not {want!r} — Carta 3.2 admits only a record NTRS marks public-use"
    for key in _SHAPE["refused_if_true"]:
        if _path(rec, key) is True:
            return f"{key} is true — the record is not free of third-party or private rights"
    if require_fulltext and fulltext_link(rec, cid) is None:
        return "the record has no non-draft plain-text download of its own"
    return None


def _get(url: str, max_bytes: int, timeout: int = 60) -> bytes:
    """GET one URL on ntrs.nasa.gov: redirects refused, size capped."""
    try:
        p = urlparse(url)
        port = p.port
    except ValueError:
        raise ValueError(f"not an NTRS URL: {url!r}")
    if p.scheme != "https" or p.hostname != HOST or p.username or p.password or port not in (None, 443):
        raise ValueError(f"not an NTRS URL: {url!r}")

    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None

    opener = urllib.request.build_opener(_NoRedirect)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with opener.open(req, timeout=timeout) as r:
        raw = r.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise ValueError(f"NTRS response larger than {max_bytes} bytes")
    return raw


def fetch_record(url: str, fetch_json=None) -> dict:
    """The record's metadata. `fetch_json(metadata_url)` is the test seam."""
    cid = citation_id(url)
    if cid is None:
        raise ValueError(f"not an NTRS citation URL: {url!r}")
    if fetch_json is not None:
        return fetch_json(metadata_url(cid))
    return json.loads(_get(metadata_url(cid), MAX_METADATA_BYTES).decode("utf-8", "replace"))


def verify_ntrs_item(url: str, fetch_json=None) -> tuple[bool, str]:
    """Is this URL one specific NTRS citation whose own metadata admits it?
    The strategy signature is shared with the other item verifiers."""
    cid = citation_id(url)
    if cid is None:
        return False, f"not an NTRS citation URL (https://{HOST}/citations/<id>): {url!r}"
    try:
        rec = fetch_record(url, fetch_json)
    except Exception as exc:  # noqa: BLE001 — the reason goes to the trace
        return False, f"NTRS record unreachable: {type(exc).__name__}: {str(exc)[:120]}"
    why = rights_failure(rec, cid)
    if why:
        return False, f"NTRS {cid}: {why}"
    return True, LICENCE


def fetch_ntrs_text(url: str, fetch_json=None, fetch_bytes=None) -> str:
    """The record's own full text. Verifies first (ValueError with the reason
    when the record is not admitted), then reads only the `.txt` link that
    very record names. `fetch_json` / `fetch_bytes` are the test seams."""
    cid = citation_id(url)
    if cid is None:
        raise ValueError(f"not an NTRS citation URL: {url!r}")
    rec = fetch_record(url, fetch_json)
    why = rights_failure(rec, cid)
    if why:
        raise ValueError(f"NTRS {cid} refused: {why}")
    full = f"https://{HOST}{fulltext_link(rec, cid)}"
    raw = fetch_bytes(full) if fetch_bytes else _get(full, MAX_FULLTEXT_BYTES)
    if len(raw) > MAX_FULLTEXT_BYTES:
        raise ValueError(f"NTRS full text larger than {MAX_FULLTEXT_BYTES} bytes")
    return raw.decode("utf-8", "replace").strip()
