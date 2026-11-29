"""The one place a voyage's waypoint ROWS are rewritten in Postgres.

Both writers call this: scripts/load_bundles.py (the canonical loader, run by
hand after a publication's commit) and the Publisher graph's `update_atlas`.
It exists so that the only moment the site's numbering changes — the site
reads waypoints from Postgres first (lib/data.ts) — is also the only moment the
database's (voyage, seq) pointers move, in the same transaction:

  * the waypoint rows (delete + insert, every column load_bundles loads);
  * editorial_gaps.context_waypoint_seq and source_proposal_intents.waypoint
    (publisher_assembly.seq_pointer_updates);
  * one row in waypoint_renumberings, the append-only ledger of applied
    renumberings, which is what translates a seq written into an immutable
    record (a content-suggestion's payload.waypoint, pinned by its approving
    verdict's subject_sha256) to today's numbering (lib/waypointRenumbering.ts).

Moving pointers at publish time instead was wrong three ways: a publication
whose diff the editor discards leaves them shifted; the site keeps showing the
old numbering until the reload, so the pointers are wrong in between; and a
rerun shifts them twice. Here the decision is made from the database's own
state (publisher_assembly.pending_renumbering): it applies exactly the
renumberings the rows have not taken yet, so a rerun applies nothing, and a
database in no numbering the bundle's history explains is refused.

Nothing durable keys on waypoints.id (load_bundles has always re-inserted), and
the one foreign key into it, sources.waypoint_id, cascades: a voyage whose rows
it references is refused rather than having those sources deleted.
"""
from __future__ import annotations

import psycopg2.extras

from orchestration.motus.nodes import publisher_assembly as A

# Every column scripts/load_bundles.py loads (kept equal by a test).
WAYPOINT_COLUMNS = (
    "seq", "place_historical", "place_modern", "latitude", "longitude",
    "arrival_date", "departure_date", "date_note", "event",
    "diary_excerpt", "diary_source_citation", "diary_source_url",
    "confidence", "media_url", "r_au", "theta_deg", "body", "is_flyby", "media",
)
LEDGER = "waypoint_renumberings"
# A submission in one of these no longer points anywhere. The live schema has
# no 'published'/'retracted' status (publication is an audit_log row), so those
# are also excluded through CLOSED_ACTIONS; the two names are kept here so a
# later status column cannot silently reopen them.
CLOSED_STATUSES = ("rejected", "curator-rejected", "published", "retracted")
CLOSED_ACTIONS = ("publish", "publish-forced", "publish-recorded", "retract", "retracted")


class WaypointRewriteRefused(RuntimeError):
    """Raised before any write; the caller's transaction keeps nothing."""


def _rowcount(cur) -> int:
    n = getattr(cur, "rowcount", None)
    return n if isinstance(n, int) and n >= 0 else 0


def rewrite_voyage_waypoints(cur, voyage_id: int, slug: str, bundle: dict, *,
                             applied_by: str) -> dict:
    """Replace `voyage_id`'s waypoint rows with the bundle's and move every
    (voyage, seq) pointer the rows' renumbering moves. Every check runs before
    the first write."""
    wps = bundle.get("waypoints") or []
    seqs = [w.get("seq") for w in wps]
    if any(not isinstance(s, int) or isinstance(s, bool) or s < 1 for s in seqs) \
            or len(set(seqs)) != len(seqs):
        raise WaypointRewriteRefused(f"bundle for {slug} has non-unique or non-positive seq values")

    cols = ("seq", "latitude", "longitude", "place_historical", "place_modern", "body")
    cur.execute(f"select {', '.join(cols)} from waypoints where voyage_id = %s", (voyage_id,))
    rows = [dict(zip(cols, r)) for r in (cur.fetchall() or [])]

    # The ledger is what was APPLIED. If it names a renumbering the bundle no
    # longer carries (loaded before the commit, then the diff discarded), the
    # rows here are in a numbering the bundle cannot explain any more, and a
    # plain reload would put the rows back while every pointer stays moved.
    cur.execute("select to_regclass(%s)", (f"public.{LEDGER}",))
    r = cur.fetchone()
    ledger_exists = bool(r and r[0] is not None)
    if ledger_exists:
        cur.execute(f"select submission_ids from {LEDGER} where voyage_slug = %s order by id", (slug,))
        applied = {int(x) for (ids,) in (cur.fetchall() or []) for x in (ids or [])}
        carried = {sid for sid, _ in A.renumberings_of(bundle) if isinstance(sid, int)}
        lost = sorted(applied - carried)
        if lost:
            raise WaypointRewriteRefused(
                f"{LEDGER} records renumbering(s) by submission(s) {lost} applied to {slug}, but the "
                f"bundle no longer carries them (a publication loaded, then its diff discarded?). "
                f"Reloading would revert the rows and leave the moved pointers behind. Restore the "
                f"publication's bundle, or resolve the pointers by hand")

    plan = A.pending_renumbering(rows, bundle)
    if isinstance(plan, dict) and A.AMBIGUOUS in plan:
        raise WaypointRewriteRefused(
            f"the database's waypoints for {slug} fit more than one past numbering "
            f"({[p['submission_ids'] for p in plan[A.AMBIGUOUS]]}); which pointers to move "
            f"cannot be told. Resolve by hand")
    if plan is None:
        raise WaypointRewriteRefused(
            f"the database's waypoints for {slug} are in no numbering this bundle's renumbering "
            f"history explains (a stop changed both name and position, or was removed, by hand?); "
            f"moving (voyage, seq) pointers would be a guess. Resolve by hand")
    moved = plan["old_to_new"]

    if not rows and A.renumberings_of(bundle):
        # Never loaded: the site served the bundle file, whose numbering
        # changed when the commit deployed — a moment this cannot date. Safe
        # only if nothing points at the voyage's stops.
        cur.execute(
            "select (select count(*) from editorial_gaps where context_voyage = %s "
            "         and context_waypoint_seq is not null)"
            " + (select count(*) from source_proposal_intents where voyage = %s and waypoint is not null)"
            " + (select count(*) from submissions s where s.target_voyage = %s"
            "    and s.payload->>'waypoint' is not null and s.status <> all(%s)"
            "    and not exists (select 1 from audit_log a where a.submission_id = s.id"
            "                    and a.action = any(%s)))",
            (slug, slug, slug, list(CLOSED_STATUSES), list(CLOSED_ACTIONS)))
        r = cur.fetchone()
        if r and r[0]:
            raise WaypointRewriteRefused(
                f"{slug} was renumbered before it was ever loaded into Postgres, and {r[0]} "
                f"pointer(s) name its stops by seq; which numbering they were written against "
                f"cannot be told. Resolve them by hand, then load")

    cur.execute("select count(*) from sources s join waypoints w on w.id = s.waypoint_id "
                "where w.voyage_id = %s", (voyage_id,))
    r = cur.fetchone()
    if r and r[0]:
        raise WaypointRewriteRefused(
            f"{r[0]} sources row(s) reference {slug}'s waypoints by id and would be deleted by "
            f"the cascade; re-anchor them first")

    if moved:
        if not ledger_exists:
            raise WaypointRewriteRefused(
                f"{slug} needs renumbering {moved} but the {LEDGER} ledger does not exist; apply "
                f"supabase/{LEDGER}.sql first (without it, content-suggestions written against the "
                f"old numbering could not be translated)")

    cur.execute("delete from waypoints where voyage_id = %s", (voyage_id,))
    deleted = _rowcount(cur)
    names = ", ".join(WAYPOINT_COLUMNS)
    marks = ", ".join(["%s"] * (len(WAYPOINT_COLUMNS) + 1))
    for w in sorted(wps, key=lambda w: w["seq"]):
        vals = [voyage_id]
        for c in WAYPOINT_COLUMNS:
            v = w.get(c)
            if c == "media" and v is not None:      # same as load_bundles: [] stays []
                v = psycopg2.extras.Json(v)
            vals.append(v)
        cur.execute(f"insert into waypoints (voyage_id, {names}) values ({marks})", tuple(vals))

    pointers = 0
    if moved:
        for sql, params in A.seq_pointer_updates(slug, moved):
            cur.execute(sql, params)
            pointers += _rowcount(cur)
        cur.execute(
            f"insert into {LEDGER} (voyage_slug, submission_ids, old_to_new, applied_by) "
            f"values (%s, %s, %s, %s)",
            (slug, [int(x) for x in plan["submission_ids"] if isinstance(x, int)],
             psycopg2.extras.Json({str(o): n for o, n in sorted(moved.items())}), applied_by))
    return {"deleted": deleted, "inserted": len(wps), "pointers": pointers,
            "renumbered": dict(moved), "submission_ids": list(plan["submission_ids"])}
