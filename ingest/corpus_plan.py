"""Dry-run plan for a curated voyage corpus — what `run.py --voyage X` would do.

    python3 corpus_plan.py --voyage tasman-1642                    # offline: declared plan only
    python3 corpus_plan.py --voyage tasman-1642 --network          # + licence gates, EU life+70, fetch, chunk counts
    python3 corpus_plan.py --voyage tasman-1642 --fixtures DIR     # same, from recorded responses (tests)
    python3 corpus_plan.py --voyage tasman-1642 --network --write  # a HUMAN, inside terraveler_ingest

Nothing here writes, embeds or calls a model unless --write is given. The plan
reuses the exact code the Motus ingestion graph runs — the licence gate
(whitelist.verify_source), the fetchers (fetch.py), the Codex quality gate
(codex.py) and the chunker (fetch.chunk) — so its counts are the counts the
run will produce, minus whatever the open web refuses on the day.

On top of the ingestion gate it applies the one the editorial research read
applies later: an archive.org item reaches research only if
archive_item_verification.evaluate() accepts it under EU life+70 (or a human
clears its hold). Ingesting a text research can never read is wasted work and
a standing temptation, so --write refuses while any archive.org item of the
voyage is rejected, unrecorded, held without a human clearance, or recorded as
a machine acceptance that today's verdict no longer agrees with. A voyage that
sets `eu_clearance` in sources.py also gets this check inside load_sources, so
`run.py --voyage X` cannot ingest such an item either, and EU life+70 on the
declared contributors of every Gutenberg and Wikisource text.

--write performs no write of its own: it re-checks those gates and then hands
over to run.py's Motus graph (curated sources, policy strict), whose trace is
the audit. It refuses when the slug already has rag_docs rows unless the human
passes --wipe on purpose; it never wipes by default. Recording the archive.org verdicts stays a separate,
explicit act (archive_item_verification.py ID ... --write), as does the
attachment of an editorial dossier — this script prints both, it does neither.

Tiers. A curated entry may carry `tier`: "original" (the traveller's own
language and the sponsor's archives), "translation", or "encountered" (sources
for the peoples met). The plan prints them in that order and warns when
sources.py lists them otherwise; the ingestion graph ignores the key.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
import time
from pathlib import Path

import archive_item_verification as V
import codex as CX
import fetch as F
import whitelist as W
from sources import VOYAGE_SOURCES

TIERS = ("original", "translation", "encountered")
EMBED_BATCH = 32          # pipeline_native.BATCH — pinned by test_corpus_plan
EMBED_DIMS = 768          # nomic-embed-text-v1.5 on terraveler_embedding


def fixture_key(item: dict) -> str:
    """The file name a recorded body is stored under, stable across runs."""
    return re.sub(r"[^A-Za-z0-9]+", "_", f"{item['kind']}_{item.get('lang') or ''}_{item['ref']}").strip("_")[:150]


def plan_items(voyage: str) -> list[dict]:
    """The curated entries of one voyage, expanded exactly as load_sources
    expands them (one item per Wikipedia title)."""
    conf = VOYAGE_SOURCES.get(voyage)
    if not conf:
        raise SystemExit(f"unknown voyage: {voyage} (add it to sources.py first)")
    items = []
    eu = bool(conf.get("eu_clearance"))
    for s in conf["texts"]:
        kind = s["kind"]
        base = {"kind": kind, "tier": s.get("tier"), "lang": s.get("lang"), "eu": eu,
                "declared_license": s.get("license"), "work": s.get("work"),
                "contributors": s.get("contributors", [])}
        if kind in ("gutenberg", "archive"):
            items.append({**base, "title": s["title"], "ref": s["url"], "fetch_url": s["url"],
                          "source_url": s.get("source_url", s["url"])})
        elif kind == "wikisource":
            url = f"https://{s['lang']}.wikisource.org/wiki/" + s["title"].replace(" ", "_")
            items.append({**base, "title": s.get("label", s["title"]), "ref": s["title"],
                          "fetch_url": url, "source_url": url, "page_title": s["title"]})
        elif kind == "wikipedia":
            for t in s["titles"]:
                url = f"https://{s['lang']}.wikipedia.org/wiki/" + t.replace(" ", "_")
                items.append({**base, "tier": s.get("tier", "orientation"), "title": f"Wikipedia — {t}",
                              "ref": t, "fetch_url": url, "source_url": url, "page_title": t})
        else:
            items.append({**base, "title": s.get("title", "?"), "ref": "?", "fetch_url": None,
                          "source_url": None, "unloadable": True})
    return items


def tier_warnings(items: list[dict]) -> list[str]:
    order = {t: n for n, t in enumerate(TIERS)}
    out, last = [], -1
    for it in items:
        if it["kind"] == "wikipedia":
            continue
        rank = order.get(it["tier"])
        if rank is None:
            out.append(f"no tier on {it['title'][:60]!r} (expected one of {', '.join(TIERS)})")
            continue
        if rank < last:
            out.append(f"{it['title'][:60]!r} is {it['tier']} but listed after a later tier")
        last = max(last, rank)
    return out


class Recorded:
    """Responses read from a fixture directory: archive_metadata/<id>.json and
    texts/<fixture_key>.txt. A missing file is a failure, as on the network."""
    def __init__(self, root: Path):
        self.root = root

    def metadata(self, ident: str):
        return json.loads((self.root / "archive_metadata" / f"{ident}.json").read_text(encoding="utf-8"))

    def body(self, item: dict) -> str:
        return (self.root / "texts" / f"{fixture_key(item)}.txt").read_text(encoding="utf-8")


class Network:
    """The live web, politely: archive.org metadata at most once a second with
    the verifier's User-Agent; bodies through the ingestion fetchers."""
    def __init__(self):
        self._last = 0.0

    def metadata(self, ident: str):
        wait = 1.1 - (time.monotonic() - self._last)
        if wait > 0:
            time.sleep(wait)
        try:
            return V.fetch_metadata(ident)
        finally:
            self._last = time.monotonic()

    def body(self, item: dict) -> str:
        if item["kind"] == "gutenberg":
            return F.fetch_gutenberg(item["fetch_url"])
        if item["kind"] == "archive":
            return F.fetch_archive_text(item["fetch_url"])
        if item["kind"] == "wikisource":
            return F.fetch_wikisource(item["lang"], item["page_title"])
        if item["kind"] == "wikipedia":
            return F.fetch_wikipedia(item["lang"] or "en", item["page_title"])
        raise ValueError(f"no fetcher for kind={item['kind']!r}")


def assess(item: dict, src, today: dt.date) -> dict:
    """Run one item through the gates the run and the research read apply."""
    r = {k: item.get(k) for k in ("tier", "kind", "lang", "title", "source_url", "work", "declared_license")}
    if item.get("unloadable"):
        return {**r, "status": "refused", "why": f"no curated loader for kind={item['kind']!r}"}
    if src is None:
        return {**r, "status": "declared", "why": "offline: pass --network or --fixtures to check"}

    if item.get("eu") and item["kind"] in ("gutenberg", "archive", "wikisource"):
        # Same rule load_sources applies to an opted-in voyage.
        ok, why = V.eu_contributors_clear(item.get("contributors"), today.year)
        if not ok:
            return {**r, "status": "refused", "why": f"EU life+70: {why}"}

    meta_cache = {}
    if item["kind"] == "archive":
        ident = W.archive_identifier(item["fetch_url"])
        try:
            meta_cache[ident] = src.metadata(ident)
        except Exception as e:
            meta_cache[ident] = None
            r["metadata_error"] = str(e)[:120]
        # The research read's gate: EU life+70, per item, deterministic.
        v = V.evaluate(ident, meta_cache[ident], today=today)
        r["item"] = {"identifier": ident, "verdict": v["verdict"], "reason_code": v["reason_code"],
                     "reason": v["reason"][:400],
                     "life_plus_70": v["evidence"].get("life_plus_70", {}).get("status")}

    def recorded_json(url):
        ident = W.archive_identifier(url)
        if meta_cache.get(ident) is None:
            raise RuntimeError("metadata unavailable")
        return meta_cache[ident]

    # The ingestion graph's gate, unchanged (legacy authority, as load_sources).
    if item["kind"] in ("gutenberg", "archive", "wikisource"):
        ok, lic = W.verify_source(item["fetch_url"], fetch_json=recorded_json)
        if not ok:
            return {**r, "status": "refused", "why": f"licence gate: {lic}"}
        label = W.canonical_license(lic)     # the gate's licence, never the declared one
    else:
        label = item["declared_license"] or "CC BY-SA 4.0"
    r["license"] = label

    try:
        body = src.body(item)
    except Exception as e:
        return {**r, "status": "refused", "why": f"FETCH FAILED: {type(e).__name__}: {str(e)[:120]}"}
    norm = CX.normalize_text(body)
    errors = CX.quality_errors(norm)
    score = CX.quality_score(errors)
    r.update(chars=len(norm), codex_quality=round(score, 2), codex_errors=errors)
    if score < CX.QUALITY_THRESHOLD_VALID:
        return {**r, "status": "refused", "why": f"codex: INVALID, quality={score:.1f}"}
    r["chunks"] = len(F.chunk(norm))
    r["work_id"] = item["work"] or CX.work_id_for(item["title"], item["source_url"])
    item_ok = r.get("item", {}).get("verdict", "public_domain") in ("public_domain", "creative_commons")
    r["status"] = "ingest" if item_ok else "ingest-but-research-blocked"
    return r


def summarise(voyage: str, rows: list[dict]) -> dict:
    ingest = [x for x in rows if x["status"].startswith("ingest")]
    chunks = sum(x.get("chunks", 0) for x in ingest)
    pd_text = sum(x.get("chunks", 0) for x in ingest
                  if str(x.get("license", "")).strip().lower() == "public domain")
    by_tier, by_lang, by_licence = {}, {}, {}
    for x in ingest:
        for d, k in ((by_tier, x["tier"] or "-"), (by_lang, x["lang"] or "-"), (by_licence, x.get("license") or "-")):
            d[k] = d.get(k, 0) + x.get("chunks", 0)
    return {"voyage_slug": voyage, "sources": len(rows), "would_ingest": len(ingest),
            "refused": sum(x["status"] == "refused" for x in rows),
            "research_blocked": [x["item"]["identifier"] for x in rows
                                 if x["status"] == "ingest-but-research-blocked"],
            "chunks": chunks, "public_domain_chunks": pd_text,
            "embed_calls": -(-chunks // EMBED_BATCH), "embed_dims": EMBED_DIMS,
            "rag_docs_rows": chunks, "chunks_by_tier": by_tier, "chunks_by_lang": by_lang,
            "chunks_by_licence": by_licence,
            "works": sorted({x["work_id"] for x in ingest if x.get("work_id")})}


def human_steps(voyage: str, rows: list[dict]) -> list[str]:
    idents = [x["item"]["identifier"] for x in rows if x.get("item")]
    held = [x["item"]["identifier"] for x in rows if x.get("item", {}).get("verdict") == "needs_human_review"]
    steps = []
    if idents:
        steps.append("python3 archive_item_verification.py " + " ".join(idents) + "          # dry run, read it")
        steps.append("python3 archive_item_verification.py " + " ".join(idents) + " --write  # record verdicts")
    for i in held:
        steps.append(f"python3 archive_item_verification.py {i} --clear --write --actor '<editor>' "
                     f"--reason '<death year + source for every unchecked name>'")
    steps.append(f"python3 corpus_plan.py --voyage {voyage} --network --write   # gates again, then run.py (strict)")
    return steps


def admitted_in_db(idents: list[str]) -> dict:
    """The admitting verification per item, as the research read sees it (SELECT)."""
    with V._connect() as conn, conn.cursor() as cur:
        return {i: V.recorded_admission(cur, i) for i in idents}


def existing_rows(voyage: str) -> int:
    """rag_docs rows already filed under this slug (SELECT)."""
    with V._connect() as conn, conn.cursor() as cur:
        cur.execute("select count(*) as n from public.rag_docs where voyage_slug=%s", (voyage,))
        row = cur.fetchone()
        return int(row["n"] if isinstance(row, dict) else row[0])


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--voyage", required=True)
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--network", action="store_true", help="check gates and fetch bodies from the web")
    g.add_argument("--fixtures", type=Path, help="read recorded responses from this directory")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--today", help="evaluate life+70 as of YYYY-MM-DD (default: today, UTC)")
    ap.add_argument("--write", action="store_true",
                    help="HUMAN ONLY: after the gates pass, run the Motus ingestion graph (needs --network)")
    ap.add_argument("--wipe", action="store_true",
                    help="with --write: replace the voyage's existing rag_docs rows (run.py --wipe)")
    a = ap.parse_args(argv)
    if a.write and not a.network:
        ap.error("--write needs --network: the gates are re-checked live, never from fixtures")
    if a.wipe and not a.write:
        ap.error("--wipe only means something with --write")
    today = dt.date.fromisoformat(a.today) if a.today else dt.datetime.now(dt.timezone.utc).date()
    src = Network() if a.network else Recorded(a.fixtures) if a.fixtures else None

    items = plan_items(a.voyage)
    rank = {t: n for n, t in enumerate(TIERS + ("orientation",))}
    items.sort(key=lambda it: rank.get(it["tier"], len(rank)))   # stable: sources.py order within a tier
    rows = [assess(it, src, today) for it in items]
    summary = summarise(a.voyage, rows) if src else None
    warns = tier_warnings(plan_items(a.voyage))

    if a.json:
        print(json.dumps({"rows": rows, "summary": summary, "warnings": warns,
                          "human_steps": human_steps(a.voyage, rows)}, ensure_ascii=False, indent=1))
    else:
        for x in rows:
            extra = (f" chunks={x['chunks']}" if "chunks" in x else "") + \
                    (f" item={x['item']['verdict']}({x['item']['reason_code']})" if x.get("item") else "")
            print(f"{x['status']:<28} {x['tier'] or '-':<12} {x['lang'] or '-':<3} {x['kind']:<10} "
                  f"{x['title'][:70]}{extra}" + (f"\n{'':<29}↳ {x['why']}" if x.get("why") else ""))
            if x.get("item") and x["item"]["verdict"] != "public_domain":
                print(f"{'':<29}↳ {x['item']['reason'][:300]}")
        for w in warns:
            print(f"warning: {w}")
        if summary:
            print("─" * 60)
            print(json.dumps(summary, ensure_ascii=False, indent=1))
        print("─" * 60 + "\nwhat a human runs, in order (inside terraveler_ingest, from /app):")
        for s in human_steps(a.voyage, rows):
            print("  " + s)

    if not a.write:
        print("\ndry run: nothing fetched into the corpus, embedded or written", file=sys.stderr)
        return 0

    # ---- HUMAN ONLY from here.
    if any(x["status"] == "refused" for x in rows):
        raise SystemExit("refusing --write: a curated source was refused; fix sources.py first")
    idents = [x["item"]["identifier"] for x in rows if x.get("item")]
    if any(x["item"]["verdict"] == "rejected" for x in rows if x.get("item")):
        raise SystemExit("refusing --write: an archive.org item is rejected under EU life+70; remove it")
    if idents:
        recorded = admitted_in_db(idents)
        live = {x["item"]["identifier"]: x["item"]["verdict"] for x in rows if x.get("item")}
        blocked = []
        for i in idents:
            ok, why = V.admits(live[i], recorded.get(i))
            if not ok:
                blocked.append(f"{i}: {why}")
        if blocked:
            raise SystemExit("refusing --write:\n  " + "\n  ".join(blocked))
    n = existing_rows(a.voyage)
    if n and not a.wipe:
        raise SystemExit(f"refusing --write: rag_docs already holds {n} row(s) for {a.voyage}. "
                         f"A second run would duplicate them; pass --wipe to replace them, deliberately.")
    import run    # the Motus graph; imported only here (psycopg2, /app/traces)
    sys.argv = ["run.py", "--voyage", a.voyage, "--policy", "strict"] + (["--wipe"] if a.wipe else [])
    run.main()
    return 0


if __name__ == "__main__":
    sys.exit(main())
