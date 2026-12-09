#!/usr/bin/env python3
"""The enrichment bridge, gate and publish step: one run per invocation (cron).

    python3 orchestration/enrich.py [--dry-run] [--limit N] [--trace-dir DIR] [--json]

    bridge  accepted published-gap deliveries  -> waypoint-enrichment submissions (+ verified spans)
    gate    enrichments in human-review        -> one `enrichment-gate` audit row each
                                                  (auto-publish only when AUTO_PUBLISH_ENRICHMENTS=1
                                                   and the Carta in force is >= 0.10)
    publish approved enrichments               -> the existing Publisher, one at a time, only when
                                                  ENRICHMENT_PUBLISH_ENABLED=1 and
                                                  TERRAVELER_PUBLISH_REPO is set

--limit applies to each of the three steps. --dry-run writes nothing at all. See
orchestration/motus/nodes/enrichment.py for what this does and does not do, and
ops/editorial/enrichment-bridge.sh for the cron wrapper.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from vitruvyan_motus import JsonlTraceSink                    # noqa: E402

from orchestration import publish as CLI                      # noqa: E402  (carta_version, pg_params)
from orchestration.motus.nodes import enrichment as E         # noqa: E402


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true",
                    help="write nothing: no submission, span, audit row or publication")
    ap.add_argument("--limit", type=int, default=10, help="at most N items in each step (default 10)")
    ap.add_argument("--trace-dir", default=None)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)
    if args.limit < 1:
        ap.error("--limit must be at least 1")

    carta, pg = CLI.carta_version(), CLI.pg_params()
    repo = os.environ.get(E.REPO_ENV)
    publisher = (E.default_publisher(pg, carta, repo, args.trace_dir)
                 if E.publishing_configured(os.environ) and not args.dry_run else None)
    cfg = E.EnrichConfig(store=E.PgStore(pg), carta=carta, dry_run=args.dry_run, limit=args.limit,
                         publisher=publisher)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    result = E.run_enrichment(cfg, run_id=f"enrich-{stamp}",
                              sink=JsonlTraceSink(args.trace_dir) if args.trace_dir else None)
    state = result.state
    out = {"mode": state.fact("mode"), "dry_run": args.dry_run, "carta": carta,
           "bridge": state.fact("bridge_summary"), "gate": state.fact("gate_summary"),
           "publish": state.fact("publish_summary"),
           "rejections": [{"what": r.what, "why": r.reason} for r in (state.rejections or [])]}
    if args.json:
        print(json.dumps(out, indent=2, ensure_ascii=False))
    else:
        b, g, p = out["bridge"], out["gate"], out["publish"]
        print(f"enrich [{out['mode']}{', dry run' if args.dry_run else ''}] carta {carta}")
        print(f"  bridge: {b['seen']} delivery(ies), opened {len(b['opened'])}, "
              f"would open {len(b['would_open'])}, skipped {len(b['skipped'])}")
        print(f"  gate: {g['seen']} submission(s), auto-publish {len(g['auto_publish'])}, "
              f"would-publish {len(g['would_publish'])}, would-block {len(g['would_block'])}")
        if not p["configured"]:
            print(f"  publishing is not configured ({E.PUBLISH_ENV} != 1 or {E.REPO_ENV} unset); "
                  f"approved enrichments wait")
        print(f"  publish: {'configured' if p['configured'] else 'not configured'}, "
              f"published {len(p['published'])}, refused {len(p['refused'])}, failed {len(p['failed'])}")
        for r in out["rejections"]:
            print(f"  - {r['what']}: {r['why']}")
    # A store that could not be read is an outage cron should hear about, not a quiet empty run.
    broken = [x for x in (out["bridge"], out["gate"], out["publish"]) if x.get("error")]
    return 1 if broken else 0


if __name__ == "__main__":
    raise SystemExit(main())
