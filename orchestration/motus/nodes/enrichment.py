#!/usr/bin/env python3
"""The enrichment bridge and gate, as a Motus graph (docs/AGENT_TASK_QUEUE.md).

External agents fill two narrow gaps in a PUBLISHED stage through typed tasks whose origin is
'published-gap': a `find_image` delivery brings one Wikimedia Commons file, a `find_source` or
`extract_passage` delivery brings one verbatim span. The crew reviewer reviews each delivery and an
`accepted` decision is recorded by crew-review. This module is what happens AFTER acceptance:

    bridge  ->  gate  ->  publish          (one run of `python3 orchestration/enrich.py`)

BRIDGE. Every accepted published-gap delivery with no editorial_stage_enrichments row becomes a
`waypoint-enrichment` submission the existing Publisher can publish: ONE stop (`target_seq`, the
published stop's own number, never a guess), ONE plate or ONE quoted claim, nothing else. The payload
is built only from server data (the delivery's evidence items, copied by the server from the
producer's own receipts, and the published stop's row). A quotation is first re-located in the
producer's receipt with ingest/verbatim.locate_in_source, the only code allowed to decide a
diary_excerpt (Carta 3.4), and the located span is written to verified_spans in the format
scripts/desk_graph.py writes. The submission itself is opened by the SQL function
editorial_open_stage_enrichment, which re-checks the acceptance atomically.

GATE. Each enrichment still in 'human-review' is checked by named, recorded rules (class, crew
acceptance, no injection flag, the stage still empty and still the same place, and per class the crew's
image checks plus a complete plate, or a verified span in a public-domain source). One audit_log row
`enrichment-gate` carries the outcome: `auto-publish` (live, every check passed), `would-publish`
(shadow, every check passed) or `would-block` (a check failed: a human decides with one click). LIVE
means AUTO_PUBLISH_ENRICHMENTS == '1' and the Carta in force is at least 0.10 (numeric compare);
otherwise the gate runs in SHADOW and authorizes nothing. In live mode only, an `auto-publish` calls
editorial_authorize_stage_enrichment, which re-checks the same facts in SQL, and only then records
the auto-publisher's verdict.

PUBLISH. An `approved` enrichment whose latest verdict is an approve by the editor-in-chief (the Desk
click) or by the auto-publisher is run through the existing Publisher graph, one at a time, and only
when ENRICHMENT_PUBLISH_ENABLED == '1' and TERRAVELER_PUBLISH_REPO is set. The Publisher keeps every
guard of its own: the pin, the target_seq match, the field-still-empty refusal, and its refusal of an
auto-publisher approve unless the same switch and Carta hold.

What this does NOT do. It judges no image and no quotation by itself: relevance is the crew
reviewer's model call (crew_review.py image mode), and a failed check never rejects anything, it
sends the enrichment to a human. It never overwrites a field, never touches prose, never adds a
stop, never writes git or the atlas outside the Publisher. A delivery that cannot be bridged (an
unbuildable plate, an unverifiable span, a stage already filled) is skipped with one audit_log row
(`enrichment-skipped`, no submission) so it is not retried forever. Replay: none; every node reads
or writes the database, so the graph declares that rather than claiming otherwise.

--dry-run writes nothing: no submission, no span, no audit row, no publication.
"""
from __future__ import annotations

import hashlib
import html
import json
import os
import re
import sys
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping

from vitruvyan_motus import (Decision, EffectDescriptor, Fact, GraphSpec, Policy,
                             Rejection, Runtime, State)
from vitruvyan_motus.context import ReplayStatus
from vitruvyan_motus.effects import EffectClass

from orchestration.motus.nodes import publisher as P
from orchestration.motus.nodes import publisher_assembly as A

RECORDED = EffectClass.RECORDED_EFFECT
ROOT = Path(__file__).resolve().parent.parent.parent.parent

BRIDGE_ACTOR = "enrichment-bridge"
GATE_ACTOR = P.AUTO_ACTOR                       # 'auto-publisher'
GATE_ACTION = "enrichment-gate"
SKIP_ACTION = "enrichment-skipped"
CREW_ACTOR_PREFIX = "crew-review:"
LIVE_ENV, PUBLISH_ENV = P.AUTO_ENV, "ENRICHMENT_PUBLISH_ENABLED"
REPO_ENV = P.REPO_ROOT_ENV
MIN_CARTA = P.AUTO_MIN_CARTA

# task_type -> class. Only published-gap tasks are bridged (the SQL re-checks).
CLASS_OF_TASK = {"find_image": "image", "find_source": "quotation", "extract_passage": "quotation"}
CLASSES = tuple(P.ENRICHMENT_FIELDS)            # ('image', 'quotation')
ITEM_KIND = {"image": "commons-image", "quotation": "span"}
IMAGE_CHECKS = ("file_exists", "licence_accepted", "same_file", "same_record", "credit_present",
                "licence_captured", "date_present", "not_used_on_stage")
MIN_FILE_AGE_DAYS = 30
WIKI_HOSTS = ("wikisource.org", "wikipedia.org")
# Skip reasons that can change over time: retried after RETRY_AFTER_DAYS. Every other reason is permanent.
RETRYABLE_RE = r"^(not_positioned|unknown_stage|stage_moved|open_refused:(unknown_stage|stage_moved))"
RETRY_AFTER_DAYS = 7
PUBLISH_LOCK_KEY = 7406013
MAX_CAPTION, MAX_CREDIT, MAX_DATE, MAX_SHORT = 200, 300, 40, 200
_CODE_RE = re.compile(r"[^a-z0-9_.+-]+")


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def code_of(value: Any) -> str:
    """A machine-readable fragment for a finding: lower-case, no ':' (the separator)."""
    return _CODE_RE.sub("-", str(value).lower()).strip("-")[:60] or "unknown"


# ------------------------------------------------------------------ mode
def carta_ok(carta) -> bool:
    return P.carta_at_least(carta, MIN_CARTA)


def mode_of(env: Mapping[str, str], carta) -> str:
    """live iff the switch is on AND the Carta in force has the rule; otherwise shadow."""
    return "live" if env.get(LIVE_ENV) == "1" and carta_ok(carta) else "shadow"


# ------------------------------------------------------------------ the payload (pure)
def strip_markup(value: Any, limit: int):
    """Plain text from Commons metadata, which is often HTML: tags out, entities decoded,
    whitespace collapsed, control characters gone, capped. None when nothing is left."""
    if value is None:
        return None
    text = html.unescape(re.sub(r"<[^>]*>", " ", str(value)))
    return A.clean_text(re.sub(r"\s+", " ", text).strip(), limit)


def caption_of(item: dict):
    """The Commons object name, else the file title without its namespace and extension."""
    named = strip_markup(item.get("object_name"), MAX_CAPTION)
    if named:
        return named
    title = str(item.get("title") or "")
    title = re.sub(r"^\s*file:\s*", "", title, flags=re.I)
    title = re.sub(r"\.[A-Za-z0-9]{2,5}\s*$", "", title).replace("_", " ")
    return strip_markup(title, MAX_CAPTION)


# What every browser shows in an <img>. A TIFF or a DjVu original is not one of them.
WEB_MIMES = frozenset({"image/jpeg", "image/png", "image/gif", "image/webp", "image/svg+xml"})


def web_url_of(item: dict) -> str | None:
    """The image the site will show: Commons' thumbnail rendition (a JPEG or PNG the server already
    fetched with the receipt, sized for the page), else the original only when a browser can show
    it. A TIFF original with no thumbnail gives None, and the plate is refused as missing its url."""
    thumb = item.get("thumb_url")
    if isinstance(thumb, str) and thumb.strip():
        return thumb
    original = item.get("image_url")
    if isinstance(original, str) and original.strip() and str(item.get("mime") or "").lower() in WEB_MIMES:
        return original
    return None


def plate_from_item(item: dict) -> tuple[dict | None, list]:
    """(plate, problems). Every required field comes from the server-copied item; nothing is
    invented. problems lists missing fields and whatever the Publisher's own plate rules refuse, so a
    plate that comes back with no problem is one the Publisher will accept."""
    if not isinstance(item, dict):
        return None, ["item is not an object"]
    lic = item.get("licence") if isinstance(item.get("licence"), dict) else {}
    full_date = strip_markup(item.get("date_original"), 1000)
    date = full_date
    if full_date and len(full_date) > MAX_DATE:
        # Too long for the plate's date field: never cut mid-word, use the year the server parsed.
        year = item.get("date_year")
        date = str(year) if isinstance(year, int) and not isinstance(year, bool) else None
    cid = item.get("consultation_id")
    plate = {
        "url": web_url_of(item),
        "caption": caption_of(item),
        "credit": strip_markup(item.get("artist"), MAX_CREDIT) or strip_markup(item.get("credit"), MAX_CREDIT),
        "license": strip_markup(lic.get("short_name"), MAX_SHORT),
        "source_url": item.get("page_url"),
        "date": date,
        "receipt_id": cid.lower() if isinstance(cid, str) else None,
        "receipt_sha256": item.get("source_response_sha256"),
    }
    problems = [f"missing:{f}" for f in (*A.PLATE_REQUIRED, "receipt_id", "receipt_sha256")
                if not A._filled(plate.get(f))]
    problems += A.plate_problems({k: v for k, v in plate.items() if v is not None}, "plate")
    return plate, problems


def _published_position(stage: dict) -> str | None:
    """Why the published stop cannot anchor a payload (code 'not_positioned'), or None."""
    for f in ("latitude", "longitude"):
        v = stage.get(f)
        if not isinstance(v, (int, float)) or isinstance(v, bool):
            return "not_positioned"
    if not A._filled(stage.get("arrival_date")):
        return "not_positioned"
    if not (A._filled(stage.get("place_historical")) or A._filled(stage.get("place_modern"))):
        return "not_positioned"
    return None


def stage_moved(contract: dict, stage: dict) -> bool:
    """True when the published stop at the task's seq is no longer the stop the task named: tasks
    freeze the seq, and a later publication that inserts stops renumbers them. The contract's own
    place_historical, place_modern and arrival_date must equal the stop's current values."""
    contract = contract if isinstance(contract, dict) else {}
    return (_norm_place(contract.get("place_historical")) != _norm_place(stage.get("place_historical"))
            or _norm_place(contract.get("place_modern")) != _norm_place(stage.get("place_modern"))
            or str(contract.get("arrival_date") or "").strip() != str(stage.get("arrival_date") or "").strip()
            or not _norm_place(contract.get("place_historical")))


def is_retryable(reason: str) -> bool:
    import re as _re
    return bool(_re.match(RETRYABLE_RE, reason or ""))


def _parse_ts(value):
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        d = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def file_predates_task(item: dict, task_created_at) -> tuple[bool, str]:
    """An agent could upload its own file with self-written PD metadata: the current revision of the
    file must be at least MIN_FILE_AGE_DAYS older than the task."""
    up, created = _parse_ts(item.get("uploaded_at")), _parse_ts(task_created_at)
    if up is None:
        return False, "no_uploaded_at"
    if created is None:
        return False, "no_task_date"
    from datetime import timedelta
    return (up + timedelta(days=MIN_FILE_AGE_DAYS) <= created), "file_too_recent"


def fixed_edition(url) -> bool:
    """A wiki page can be edited by the agent and then fetched; only a fixed edition is auto-published."""
    from urllib.parse import urlsplit
    host = (urlsplit(str(url or "")).hostname or "").lower()
    return bool(host) and not any(host == h or host.endswith("." + h) for h in WIKI_HOSTS)


def _items_of(delivery: dict, cls: str) -> list:
    items = (delivery.get("evidence") or {}).get("items")
    return [i for i in (items if isinstance(items, list) else [])
            if isinstance(i, dict) and i.get("kind") == ITEM_KIND[cls]]


def locate_span(item: dict, receipt: dict | None, owned) -> tuple[dict | None, str | None]:
    """(located, None) or (None, code). The item's text must be found, token-bounded, in the
    producer's OWN receipt by ingest/verbatim.locate_in_source, and the located raw span must equal
    the stored text character for character. The receipt must be one the delivery cites."""
    cid = str(item.get("consultation_id") or "").lower()
    if not cid or cid not in {str(o).lower() for o in (owned or [])}:
        return None, "receipt_not_cited"
    if not receipt or receipt.get("tool") != "fetch_source_text":
        return None, "receipt_missing"
    if receipt.get("response_sha256") != item.get("source_response_sha256"):
        return None, "receipt_sha_mismatch"
    try:
        body = json.loads(receipt.get("response_text") or "")
    except ValueError:
        return None, "receipt_unreadable"
    text = body.get("text") if isinstance(body, dict) else None
    if not isinstance(text, str) or not text:
        return None, "receipt_unreadable"
    if body.get("url") != item.get("url"):
        return None, "url_mismatch"
    quote = item.get("text")
    if not isinstance(quote, str) or not quote.strip():
        return None, "no_text"
    if str(ROOT / "ingest") not in sys.path:
        sys.path.insert(0, str(ROOT / "ingest"))
    from verbatim import locate_in_source          # noqa: E402 (ingest/ is not a package)
    raw, reading, transformations = locate_in_source(quote, text)
    if raw is None:
        return None, "not_found"
    if raw != quote:
        return None, "raw_mismatch"
    return {"raw_span": raw, "reading_span": reading, "transformations": transformations,
            "source_url": item.get("url"), "source_sha256": sha256(text),
            "start_offset": text.find(raw), "length": len(raw)}, None


def span_record(located: dict, *, verified_at: str, carta: str) -> dict:
    """The verified_spans entry, in the format scripts/desk_graph.py writes (key '<seq>.<claim>')."""
    return {**located, "verified_at": verified_at, "carta_version": carta}


def build_payload(*, cls: str, delivery: dict, decision: dict, stage: dict, item: dict,
                  carta: str, plate: dict | None = None, located: dict | None = None):
    """The waypoint-enrichment payload for one accepted delivery, or (None, why).
    Pure. `plate` (image) and `located` (quotation) come from plate_from_item / locate_span."""
    contract = delivery.get("contract") if isinstance(delivery.get("contract"), dict) else {}
    voyage, seq = contract.get("voyage"), stage.get("seq")
    if not isinstance(voyage, str) or not isinstance(seq, int) or isinstance(seq, bool):
        return None, "no_target"
    why = _published_position(stage)
    if why:
        return None, why
    if stage_moved(contract, stage):
        return None, "stage_moved"
    cid = str(item.get("consultation_id") or "").lower()
    wp = {"seq": 1, "target_seq": seq,
          "place_historical": stage.get("place_historical"), "place_modern": stage.get("place_modern"),
          "arrival_date": stage.get("arrival_date"),
          "latitude": stage.get("latitude"), "longitude": stage.get("longitude")}
    if cls == "image":
        if not plate:
            return None, "no_plate"
        wp["plates"] = [plate]
        before = {"media": [], "media_url": None}
        after = {"url": plate["url"], "thumb_url": item.get("thumb_url"), "caption": plate["caption"],
                 "credit": plate["credit"], "license": plate["license"],
                 "source_url": plate["source_url"], "date": plate["date"]}
    else:
        if not located:
            return None, "no_span"
        # No claim `text`: the Publisher appends claim text to the stop's event, and an enrichment
        # must not touch prose. The quote is the contributor-side copy; the printed text is the span.
        wp["claims"] = [{"evidence": {"source_url": item.get("url"), "quote": item.get("text")}}]
        before = {"diary_excerpt": None}
        after = {"reading_span": located["reading_span"], "source_url": located["source_url"],
                 "title": strip_markup(item.get("title"), 200)}
    return {
        "meta": {
            "type": "waypoint-enrichment", "target_voyage": voyage, "carta_version": carta,
            # Never the agent's typed model name: it is printed on the attribution page.
            "scribe_model": None,
            "ideator": None,
            "enrichment": {
                "version": 1, "class": cls, "voyage": voyage, "target_seq": seq,
                "field": P.ENRICHMENT_FIELDS[cls], "task_id": delivery.get("gap_id"),
                "delivery_id": delivery.get("id"),
                "review_delivery_id": decision.get("review_delivery_id"),
                "decision_actor": decision.get("actor"),
                "receipts": {"producer": cid},
                "before": before, "after": after,
            },
        },
        "waypoints": [wp],
    }, None


def prepare(*, delivery: dict, decision: dict, stage: dict | None, receipt: dict | None,
            carta: str) -> tuple[dict | None, dict | None, str | None]:
    """(payload, located, None) or (None, None, code): everything the bridge decides before it
    writes. The code is why the delivery cannot become an enrichment."""
    cls = CLASS_OF_TASK.get(delivery.get("task_type"))
    if cls is None:
        return None, None, "class_not_allowed"
    if delivery.get("origin") != "published-gap":
        return None, None, "not_published_gap"
    if not stage:
        return None, None, "unknown_stage"
    items = _items_of(delivery, cls)
    if len(items) != 1:
        return None, None, "not_a_single_item"
    item, plate, located = items[0], None, None
    if cls == "image":
        plate, problems = plate_from_item(item)
        if problems:
            return None, None, "plate_incomplete:" + ",".join(code_of(p) for p in problems[:4])
        if not receipt or receipt.get("response_sha256") != item.get("source_response_sha256"):
            return None, None, "receipt_sha_mismatch"
    else:
        located, why = locate_span(item, receipt, delivery.get("mcp_consultation_ids"))
        if why:
            return None, None, "span_" + why
    payload, why = build_payload(cls=cls, delivery=delivery, decision=decision, stage=stage,
                                 item=item, carta=carta, plate=plate, located=located)
    if why:
        return None, None, code_of(why)
    return payload, located, None


# ------------------------------------------------------------------ the gate (pure)
def _norm_place(value) -> str:
    s = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", s)


def stage_field_empty(cls: str, stage: dict) -> bool:
    if cls == "image":
        return not A._filled(stage.get("media_url")) and not stage.get("media")
    return not A._filled(stage.get("diary_excerpt"))


def gate_checks(g: dict) -> list:
    """[(name, passed, code)] for one enrichment. `g` carries what the store loaded: payload, delivery,
    decision, review_check_result, stage, receipt, task_place. A check that cannot be decided fails
    with a code: the gate never passes on absence."""
    payload = g.get("payload") if isinstance(g.get("payload"), dict) else {}
    enr = (payload.get("meta") or {}).get("enrichment") or {}
    cls = enr.get("class")
    delivery, decision, stage = g.get("delivery") or {}, g.get("decision") or {}, g.get("stage")
    out = []

    def check(name, ok, code=""):
        out.append((name, bool(ok), "" if ok else (code or "failed")))

    check("class_allowed", cls in CLASSES and enr.get("field") == P.ENRICHMENT_FIELDS.get(cls)
          and CLASS_OF_TASK.get(delivery.get("task_type")) == cls, "class_not_allowed")
    check("accepted_by_crew", decision.get("decision") == "accepted"
          and str(decision.get("actor") or "").startswith(CREW_ACTOR_PREFIX),
          "not_accepted" if decision.get("decision") != "accepted" else "not_crew")
    items = _items_of(delivery, cls) if cls in CLASSES else []
    item = items[0] if len(items) == 1 else None
    check("no_injection_flag", item is not None and not item.get("injection_flag"),
          "no_item" if item is None else "flagged")
    if not stage:
        check("stage_still_empty", False, "stage_missing")
        check("stage_identity", False, "stage_missing")
    else:
        check("stage_still_empty", cls in CLASSES and stage_field_empty(cls, stage), "stage_filled")
        check("stage_identity", not stage_moved(delivery.get("contract"), stage), "stage_moved")
    if item is None or cls not in CLASSES:
        return out
    if cls == "image":
        ic = (g.get("review_check_result") or {}).get("image_checks")
        if not isinstance(ic, dict):
            check("review_image_checks", False, "no_image_checks")
        else:
            bad = [k for k in IMAGE_CHECKS if ic.get(k) is not True]
            check("review_image_checks", not bad, "failed-" + "+".join(bad))
        ok_age, why_age = file_predates_task(item, delivery.get("task_created_at"))
        check("file_predates_task", ok_age, why_age)
        plate, problems = plate_from_item(item)
        wp = (payload.get("waypoints") or [{}])[0]
        receipt = g.get("receipt")
        if problems:
            check("plate_complete", False, "plate_incomplete")
        elif wp.get("plates") != [plate]:
            check("plate_complete", False, "payload_differs")
        elif not receipt or receipt.get("response_sha256") != item.get("source_response_sha256") \
                or str(item.get("consultation_id") or "").lower() not in \
                {str(o).lower() for o in delivery.get("mcp_consultation_ids") or []}:
            check("plate_complete", False, "receipt_mismatch")
        else:
            check("plate_complete", True)
    else:
        located, why = locate_span(item, g.get("receipt"), delivery.get("mcp_consultation_ids"))
        wp = (payload.get("waypoints") or [{}])[0]
        quote = (((wp.get("claims") or [{}])[0]).get("evidence") or {}).get("quote")
        if why:
            check("span_verified", False, why)
        elif quote != item.get("text"):
            check("span_verified", False, "payload_differs")
        else:
            check("span_verified", True)
        check("fixed_edition", fixed_edition(item.get("url")), "editable_source")
        check("rights_public_domain", item.get("rights_class") == "public_domain",
              f"rights-{code_of(item.get('rights_class'))}")
    return out


def decide_gate(checks: list, mode: str) -> str:
    if any(not ok for _, ok, _ in checks):
        return "would-block"
    return "auto-publish" if mode == "live" else "would-publish"


def gate_findings(checks, *, mode, delivery_id, receipt_id, review_id, carta, run_id=None) -> list:
    rows = [["CHECK", 0, f"{n}:pass" if ok else f"{n}:fail:{code_of(c)}"] for n, ok, c in checks]
    rows += [["MODE", 0, mode], ["DELIVERY", 0, str(delivery_id)]]
    if receipt_id:
        rows.append(["RECEIPT", 0, str(receipt_id)])
    if review_id is not None:
        rows.append(["REVIEW", 0, str(review_id)])
    rows.append(["CARTA", 0, str(carta)])
    if run_id:
        rows.append(["TRACE", 0, str(run_id)])
    return rows


# ------------------------------------------------------------------ the store
class PgStore:
    """Every database read and write this run makes, behind one seam so the graph is the same under
    test (a fake) as in production. A connection per call: nothing is held across a model-free run."""

    def __init__(self, pg: dict):
        self.pg = pg

    def _q(self, sql: str, params=(), *, one=False, write=False):
        import psycopg2
        import psycopg2.extras
        conn = psycopg2.connect(**self.pg)
        try:
            with conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                cur.execute(sql, params)
                if write and cur.description is None:
                    return None
                return (cur.fetchone() if one else cur.fetchall())
        finally:
            conn.close()

    # -- bridge
    def candidate_ids(self, limit: int) -> list:
        rows = self._q("""
            select d.id from editorial_task_deliveries d
            join editorial_gaps g on g.id = d.gap_id
            join lateral (select decision, actor from editorial_task_decisions
                           where delivery_id = d.id order by id desc limit 1) dec on true
            where g.origin = 'published-gap' and g.task_type = any(%s) and d.check_passed
              and dec.decision = 'accepted'
              and not exists (select 1 from editorial_stage_enrichments e where e.delivery_id = d.id)
              and not exists (
                    select 1 from audit_log a where a.action = %s
                       and a.findings @> jsonb_build_array(jsonb_build_array('DELIVERY', 0, d.id::text))
                       and (a.created_at > now() - make_interval(days => %s)
                            or not exists (select 1 from jsonb_array_elements(a.findings) f
                                            where f->>0 = 'REASON' and f->>2 ~ %s)))
            order by d.id limit %s""", (list(CLASS_OF_TASK), SKIP_ACTION, RETRY_AFTER_DAYS, RETRYABLE_RE, limit))
        return [r["id"] for r in rows]

    def delivery(self, delivery_id: int) -> dict | None:
        return self._q("""
            select d.id, d.gap_id, d.declared_model, d.evidence, d.mcp_consultation_ids::text[] as mcp_consultation_ids,
                   d.check_passed, g.task_type, g.origin, g.contract, g.created_at as task_created_at
            from editorial_task_deliveries d join editorial_gaps g on g.id = d.gap_id
            where d.id = %s""", (delivery_id,), one=True)

    def decision(self, delivery_id: int) -> dict | None:
        return self._q("select decision, actor, review_delivery_id from editorial_task_decisions "
                       "where delivery_id = %s order by id desc limit 1", (delivery_id,), one=True)

    def review_check_result(self, review_delivery_id) -> dict | None:
        if review_delivery_id is None:
            return None
        row = self._q("select check_result from editorial_task_deliveries where id = %s",
                      (review_delivery_id,), one=True)
        return row["check_result"] if row else None

    def consultation(self, consultation_id) -> dict | None:
        import uuid
        try:
            cid = str(uuid.UUID(str(consultation_id)))
        except ValueError:                              # a malformed id is no receipt
            return None
        # Any database error propagates: a transient failure is a step error, retried next run.
        return self._q("select id::text as id, tool, response_text, response_sha256 "
                       "from editorial_mcp_consultations where id = %s::uuid", (cid,), one=True)

    def published_stage(self, voyage: str, seq: int) -> dict | None:
        return self._q("""
            select w.seq, w.place_historical, w.place_modern, w.latitude, w.longitude, w.arrival_date,
                   w.departure_date, w.diary_excerpt, w.media_url, w.media
            from waypoints w join voyages v on v.id = w.voyage_id
            where v.slug = %s and w.seq = %s""", (voyage, seq), one=True)

    def open_enrichment(self, delivery_id: int, payload: dict, carta: str) -> dict:
        import psycopg2.extras
        row = self._q("select editorial_open_stage_enrichment(%s, %s::jsonb, %s) as r",
                      (delivery_id, psycopg2.extras.Json(payload), carta), one=True)
        return row["r"]

    def write_spans(self, submission_id: int, spans: dict, carta: str) -> None:
        import psycopg2.extras
        self._q("insert into verified_spans (submission_id, spans, carta_version) values (%s,%s,%s) "
                "on conflict (submission_id) do update set spans = excluded.spans, "
                "carta_version = excluded.carta_version, verified_at = now()",
                (submission_id, psycopg2.extras.Json(spans), carta), write=True)

    def spans(self, submission_id: int) -> dict | None:
        row = self._q("select spans from verified_spans where submission_id = %s", (submission_id,), one=True)
        return row["spans"] if row else None

    def audit(self, submission_id, actor, action, verdict, findings, carta) -> None:
        import psycopg2.extras
        self._q("insert into audit_log (submission_id, actor, action, verdict, findings, carta_version) "
                "values (%s,%s,%s,%s,%s,%s)",
                (submission_id, actor, action, verdict, psycopg2.extras.Json(findings), carta), write=True)

    # -- gate
    def gate_pending(self, limit: int, live: bool) -> list:
        return self._q("""
            select s.id as submission_id, s.payload, e.delivery_id, e.class
            from editorial_stage_enrichments e join submissions s on s.id = e.submission_id
            left join lateral (select findings from audit_log a where a.submission_id = s.id
                                and a.action = %s order by a.id desc limit 1) g on true
            where s.status = 'human-review'
              and (g.findings is null or (%s and not g.findings @> '[["MODE",0,"live"]]'::jsonb))
            order by s.id limit %s""", (GATE_ACTION, live, limit))

    def authorize(self, submission_id: int, findings: list, carta: str) -> dict:
        import psycopg2.extras
        row = self._q("select editorial_authorize_stage_enrichment(%s, %s::jsonb, %s) as r",
                      (submission_id, psycopg2.extras.Json(findings), carta), one=True)
        return row["r"]

    # -- publish
    def lock_publish(self) -> bool:
        """A session advisory lock held until unlock_publish: two runs must not both publish."""
        import psycopg2
        conn = psycopg2.connect(**self.pg)
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute("select pg_try_advisory_lock(%s)", (PUBLISH_LOCK_KEY,))
            got = cur.fetchone()[0]
        if got:
            self._lock_conn = conn
        else:
            conn.close()
        return bool(got)

    def unlock_publish(self) -> None:
        conn, self._lock_conn = getattr(self, "_lock_conn", None), None
        if conn is not None:
            conn.close()                                 # closing the session releases the lock

    def publishable(self, limit: int) -> list:
        return [r["id"] for r in self._q("""
            select s.id from editorial_stage_enrichments e join submissions s on s.id = e.submission_id
            where s.status = 'approved'
              and exists (select 1 from audit_log v where v.submission_id = s.id and v.action = 'verdict'
                           and v.id = (select max(id) from audit_log where submission_id = s.id and action = 'verdict')
                           and v.verdict = 'approve' and v.actor = any(%s))
              and not exists (select 1 from audit_log p where p.submission_id = s.id
                               and p.action in ('publish', 'publish-refused'))
            order by s.id limit %s""", (["editor-in-chief", GATE_ACTOR], limit))]


# ------------------------------------------------------------------ publishing (the existing graph)
def default_publisher(pg: dict, carta: str, repo: str, trace_dir: str | None = None) -> Callable[[int], dict]:
    """Runs the existing Publisher graph in-process and persists its trace exactly as
    orchestration/publish.py does."""
    def publish(sid: int) -> dict:
        from vitruvyan_motus import JsonlTraceSink, NodeFailed
        from orchestration import publish as CLI
        CLI.ensure_trace_table(pg)
        cfg = P.PublishConfig(pg=pg, carta=carta, dry_run=False, repo_root=Path(repo))
        run_id = f"publish-{sid}-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}"
        try:
            result = P.run_publish(cfg, sid, run_id=run_id, sink=JsonlTraceSink(trace_dir) if trace_dir else None)
            state, trace, status, evidence, failed = result.state, result.trace, result.status, result.evidence, None
        except NodeFailed as exc:
            state, trace, failed = exc.state, exc.trace, f"{type(exc).__name__}: {str(exc)[:300]}"
            status, evidence = "run_failed", getattr(exc, "evidence", "not-required")
        published = bool(state.fact("published"))
        CLI.persist_trace(pg, sid, run_id, state.fact("target_voyage"), state.fact("commit_sha"),
                          trace, evidence, status)
        return {"published": published, "commit_sha": state.fact("commit_sha"), "failed": failed,
                "reasons": [r.reason for r in (state.rejections or [])], "run_id": run_id}
    return publish


# ------------------------------------------------------------------ the graph
SPEC = GraphSpec.from_dict({
    "schema_version": "1.0.0",
    "name": "terraveler-enrichment",
    "version": "1.0.0",
    "entry": "bridge",
    "nodes": [
        {"name": "bridge", "effect_class": "recorded_effect",
         "reads_declared": ["mode", "carta", "dry_run", "limit"],
         "writes_declared": ["bridge_summary", "bridge", "check"]},
        {"name": "gate", "effect_class": "recorded_effect",
         "reads_declared": ["mode", "carta", "dry_run", "limit", "run_id"],
         "writes_declared": ["gate_summary", "gate", "check"]},
        {"name": "publish", "effect_class": "recorded_effect",
         "reads_declared": ["mode", "carta", "dry_run", "limit"],
         "writes_declared": ["publish_summary", "publish"]},
    ],
    "transitions": {
        "bridge": {"kind": "next", "to": "gate"},
        "gate": {"kind": "next", "to": "publish"},
        "publish": {"kind": "terminal"},
    },
})
DECLARED_REPLAY = ReplayStatus.declared("none", ("every-node-reads-or-writes-the-database",))


@dataclass
class EnrichConfig:
    store: Any
    carta: str
    dry_run: bool = False
    limit: int = 10
    env: Mapping[str, str] = field(default_factory=lambda: os.environ)
    publisher: Callable[[int], dict] | None = None     # None: publishing is not configured


def publishing_configured(env: Mapping[str, str]) -> bool:
    return env.get(PUBLISH_ENV) == "1" and bool(env.get(REPO_ENV))


def make_nodes(cfg: EnrichConfig) -> dict:
    store = cfg.store

    def mode(state) -> str:
        return state.fact("mode")

    def bridge(state: State, ctx) -> State:
        now = ctx.now()
        summary = {"seen": 0, "opened": [], "would_open": [], "skipped": []}
        try:
            ids = store.candidate_ids(cfg.limit)
        except Exception as e:  # noqa: BLE001 — a missing table is a deployment fact, not a crash
            return (state.with_fact(Fact("bridge_summary", {**summary, "error": type(e).__name__}, "bridge", now))
                    .with_rejection(Rejection("look for accepted deliveries", f"{type(e).__name__}: {str(e)[:200]}", now)))
        ctx.record_effect(EffectDescriptor(effect_class=RECORDED,
                                           description=f"read {len(ids)} accepted published-gap delivery(ies) without an enrichment"))
        for did in ids:
            summary["seen"] += 1
            try:
                state = _bridge_one(state, ctx, did, summary)
            except Exception as e:  # noqa: BLE001 — one delivery must not stop the rest
                state = state.with_rejection(Rejection(f"bridge delivery {did}", f"{type(e).__name__}: {str(e)[:200]}", now))
        return state.with_fact(Fact("bridge_summary", summary, "bridge", now))

    def _skip(state, ctx, did, summary, code, delivery_cls=None):
        now = ctx.now()
        summary["skipped"].append({"delivery": did, "code": code})
        state = (state.with_decision(Decision("bridge", "skipped", now, reason=f"delivery {did}: {code}"))
                 .with_rejection(Rejection(f"open an enrichment for delivery {did}", code, now)))
        if not cfg.dry_run:
            store.audit(None, BRIDGE_ACTOR, SKIP_ACTION, None,
                        [["DELIVERY", 0, str(did)], ["REASON", 0, code[:200]]], cfg.carta)
            ctx.record_effect(EffectDescriptor(effect_class=RECORDED,
                                               description=f"recorded enrichment-skipped for delivery {did}: {code}"))
        return state

    def _bridge_one(state, ctx, did, summary):
        now = ctx.now()
        delivery, decision = store.delivery(did), store.decision(did)
        if not delivery or not decision or decision.get("decision") != "accepted":
            return _skip(state, ctx, did, summary, "not_accepted")
        contract = delivery.get("contract") if isinstance(delivery.get("contract"), dict) else {}
        seq = contract.get("waypoint_seq")
        stage = (store.published_stage(contract["voyage"], seq)
                 if isinstance(contract.get("voyage"), str) and isinstance(seq, int) else None)
        cls = CLASS_OF_TASK.get(delivery.get("task_type"))
        items = _items_of(delivery, cls) if cls else []
        receipt = store.consultation(items[0].get("consultation_id")) if len(items) == 1 else None
        payload, located, code = prepare(delivery=delivery, decision=decision, stage=stage,
                                         receipt=receipt, carta=cfg.carta)
        if code:
            return _skip(state, ctx, did, summary, code)
        state = state.with_decision(Decision(
            "check", "pass", now, reason=f"delivery {did}: payload built ({cls}, stop {payload['waypoints'][0]['target_seq']}"
                                         f" of {payload['meta']['target_voyage']})"))
        if cls == "quotation":
            state = state.with_decision(Decision("check", "pass", now, reason=f"delivery {did}: span located in the producer's receipt"))
        if cfg.dry_run:
            summary["would_open"].append(did)
            return state.with_decision(Decision("bridge", "would-open", now, reason=f"delivery {did}: dry run, nothing written"))
        res = store.open_enrichment(did, payload, cfg.carta)
        ctx.record_effect(EffectDescriptor(effect_class=RECORDED,
                                           description=f"editorial_open_stage_enrichment({did}) -> {json.dumps(res, sort_keys=True)[:300]}"))
        if not isinstance(res, dict) or res.get("submission_id") is None:
            return _skip(state, ctx, did, summary, f"open_refused:{code_of((res or {}).get('reason') if isinstance(res, dict) else 'no_reply')}")
        sid = res["submission_id"]
        if located is not None:
            stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ") if hasattr(now, "strftime") else str(now)
            store.write_spans(sid, {"1.1": span_record(located, verified_at=stamp, carta=cfg.carta)}, cfg.carta)
            ctx.record_effect(EffectDescriptor(effect_class=RECORDED,
                                               description=f"wrote verified_spans for submission {sid}, span sha256 {sha256(located['raw_span'])}"))
        summary["opened"].append({"delivery": did, "submission": sid, "created": bool(res.get("created"))})
        return state.with_decision(Decision("bridge", "opened" if res.get("created") else "existing", now,
                                            reason=f"delivery {did} -> submission {sid}"))

    def gate(state: State, ctx) -> State:
        now = ctx.now()
        live = mode(state) == "live"
        summary = {"seen": 0, "auto_publish": [], "would_publish": [], "would_block": [], "errors": []}
        try:
            pending = store.gate_pending(cfg.limit, live)
        except Exception as e:  # noqa: BLE001
            return (state.with_fact(Fact("gate_summary", {**summary, "error": type(e).__name__}, "gate", now))
                    .with_rejection(Rejection("look for enrichments awaiting the gate", f"{type(e).__name__}: {str(e)[:200]}", now)))
        ctx.record_effect(EffectDescriptor(effect_class=RECORDED,
                                           description=f"read {len(pending)} enrichment(s) in human-review awaiting the gate"))
        for sub in pending:
            summary["seen"] += 1
            try:
                state = _gate_one(state, ctx, sub, live, summary)
            except Exception as e:  # noqa: BLE001
                summary["errors"].append(sub["submission_id"])
                state = state.with_rejection(Rejection(f"gate submission {sub['submission_id']}",
                                                       f"{type(e).__name__}: {str(e)[:200]}", now))
        return state.with_fact(Fact("gate_summary", summary, "gate", now))

    def _gate_one(state, ctx, sub, live, summary):
        now = ctx.now()
        sid, did = sub["submission_id"], sub["delivery_id"]
        delivery, decision = store.delivery(did) or {}, store.decision(did) or {}
        contract = delivery.get("contract") if isinstance(delivery.get("contract"), dict) else {}
        payload = sub.get("payload") or {}
        enr = (payload.get("meta") or {}).get("enrichment") or {}
        cls = enr.get("class")
        items = _items_of(delivery, cls) if cls in CLASSES else []
        item = items[0] if len(items) == 1 else {}
        receipt = store.consultation(item.get("consultation_id")) if item else None
        stage = (store.published_stage(enr.get("voyage"), enr.get("target_seq"))
                 if isinstance(enr.get("voyage"), str) and isinstance(enr.get("target_seq"), int) else None)
        checks = gate_checks({
            "payload": payload, "delivery": delivery, "decision": decision, "stage": stage,
            "task_place": contract.get("place_historical"), "receipt": receipt,
            "review_check_result": store.review_check_result(decision.get("review_delivery_id")) if cls == "image" else None})
        for name, ok, code in checks:
            state = state.with_decision(Decision("check", "pass" if ok else "fail", now,
                                                 reason=f"submission {sid} {name}" + ("" if ok else f": {code}")))
            if not ok:
                state = state.with_rejection(Rejection(f"pass {name} for submission {sid}", code, now))
        gate_mode = "live" if live else "shadow"
        verdict = decide_gate(checks, gate_mode)
        findings = gate_findings(checks, mode=gate_mode, delivery_id=did, receipt_id=item.get("consultation_id"),
                                 review_id=decision.get("review_delivery_id"), carta=cfg.carta,
                                 run_id=state.fact("run_id"))
        summary[{"auto-publish": "auto_publish", "would-publish": "would_publish", "would-block": "would_block"}[verdict]].append(sid)
        state = state.with_decision(Decision("gate", verdict, now, reason=f"submission {sid}: {gate_mode}"))
        if cfg.dry_run:
            return state
        if cls == "quotation" and all(ok for n, ok, _ in checks if n == "span_verified"):
            # The span row must exist before ANY verdict pins the subject (a human's too).
            if not (store.spans(sid) or {}).get("1.1"):
                located, _ = locate_span(item, receipt, delivery.get("mcp_consultation_ids"))
                if located:
                    stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ") if hasattr(now, "strftime") else str(now)
                    store.write_spans(sid, {"1.1": span_record(located, verified_at=stamp, carta=cfg.carta)}, cfg.carta)
                    ctx.record_effect(EffectDescriptor(effect_class=RECORDED,
                                                       description=f"wrote the missing verified_spans for submission {sid}"))
        store.audit(sid, GATE_ACTOR, GATE_ACTION, verdict, findings, cfg.carta)
        ctx.record_effect(EffectDescriptor(effect_class=RECORDED,
                                           description=f"recorded {GATE_ACTION} {verdict} for submission {sid}"))
        if verdict != "auto-publish":
            return state
        res = store.authorize(sid, findings, cfg.carta)
        ctx.record_effect(EffectDescriptor(effect_class=RECORDED,
                                           description=f"editorial_authorize_stage_enrichment({sid}) -> {json.dumps(res, sort_keys=True)[:300]}"))
        if isinstance(res, dict) and res.get("authorized"):
            return state.with_decision(Decision("gate", "authorized", now, reason=f"submission {sid}"))
        why = code_of((res or {}).get("reason") if isinstance(res, dict) else "no_reply")
        # The SQL refused what the gate allowed: a human is told, with the reason on the row.
        store.audit(sid, GATE_ACTOR, GATE_ACTION, "would-block",
                    [["CHECK", 0, f"authorize:fail:{why}"], *[f for f in findings if f[0] != "CHECK"]], cfg.carta)
        return (state.with_decision(Decision("gate", "authorize-refused", now, reason=f"submission {sid}: {why}"))
                .with_rejection(Rejection(f"authorize submission {sid}", why, now)))

    def publish(state: State, ctx) -> State:
        now = ctx.now()
        summary = {"seen": 0, "published": [], "refused": [], "failed": [], "configured": publishing_configured(cfg.env)}
        if not summary["configured"] or cfg.publisher is None:
            # Nothing is recorded: orchestration/enrich.py says so on stdout; approved enrichments wait.
            return state.with_fact(Fact("publish_summary", summary, "publish", now))
        if not store.lock_publish():
            summary["locked"] = True
            return state.with_fact(Fact("publish_summary", summary, "publish", now))
        try:
            return _publish_locked(state, ctx, summary)
        finally:
            store.unlock_publish()

    def _publish_locked(state, ctx, summary):
        now = ctx.now()
        try:
            ids = store.publishable(1)                   # at most one publication per run
        except Exception as e:  # noqa: BLE001
            return (state.with_fact(Fact("publish_summary", {**summary, "error": type(e).__name__}, "publish", now))
                    .with_rejection(Rejection("look for approved enrichments", f"{type(e).__name__}: {str(e)[:200]}", now)))
        ctx.record_effect(EffectDescriptor(effect_class=RECORDED, description=f"read {len(ids)} approved enrichment(s) to publish"))
        for sid in ids:
            summary["seen"] += 1
            if cfg.dry_run:
                state = state.with_decision(Decision("publish", "would-publish", now, reason=f"submission {sid}: dry run"))
                continue
            res = cfg.publisher(sid)
            if res.get("published"):
                summary["published"].append(sid)
                state = state.with_decision(Decision("publish", "published", now, reason=f"submission {sid} at {res.get('commit_sha')}"))
            elif res.get("failed"):
                # A crash is not a refusal: nothing is recorded, the next run looks again (the
                # Publisher itself refuses a second publication of the same submission).
                summary["failed"].append(sid)
                state = (state.with_decision(Decision("publish", "failed", now, reason=f"submission {sid}: {res['failed']}"))
                         .with_rejection(Rejection(f"publish submission {sid}", str(res["failed"]), now)))
            else:
                summary["refused"].append(sid)
                reasons = [str(r)[:300] for r in (res.get("reasons") or [])] or ["refused"]
                store.audit(sid, "publisher", "publish-refused", None, [["REFUSED", 0, r] for r in reasons[:6]], cfg.carta)
                state = (state.with_decision(Decision("publish", "refused", now, reason=f"submission {sid}: {reasons[0]}"))
                         .with_rejection(Rejection(f"publish submission {sid}", reasons[0], now)))
            ctx.record_effect(EffectDescriptor(effect_class=RECORDED,
                                               description=f"ran the Publisher on submission {sid}: {res.get('run_id')}"))
        return state.with_fact(Fact("publish_summary", summary, "publish", now))

    return {"bridge": bridge, "gate": gate, "publish": publish}


def run_enrichment(cfg: EnrichConfig, *, run_id: str, sink=None, ts=None):
    ts = ts or datetime.now(timezone.utc)
    runtime = Runtime(SPEC, make_nodes(cfg), policy=Policy.STRICT, sink=sink)
    state = State.new(
        f"enrichment:{run_id}",
        facts=[Fact("mode", mode_of(cfg.env, cfg.carta), "caller", ts), Fact("carta", cfg.carta, "caller", ts),
               Fact("dry_run", cfg.dry_run, "caller", ts), Fact("limit", cfg.limit, "caller", ts),
               Fact("run_id", run_id, "caller", ts)],
        metadata={"run_id": run_id, "actor": GATE_ACTOR})
    return runtime.run(state, run_id=run_id, replay=DECLARED_REPLAY)
