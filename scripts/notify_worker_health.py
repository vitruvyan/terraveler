#!/usr/bin/env python3
"""Telegram alert when an editorial worker role stops beating, and when it comes back.

    python3 scripts/notify_worker_health.py
    python3 scripts/notify_worker_health.py --notify-test

The editorial workers beat at most once a minute into editorial_worker_heartbeats
(orchestration/editorial.py), one row per (worker_id, role). The Desk shows that
signal, but nobody looks at the Desk at 3 a.m.: this script, run from cron every
five minutes, says it in Telegram.

One message per transition, never one per run: a role that goes silent is
reported once ("down"), and once more when it beats again ("back"). The state of
the last report lives in a small JSON file beside the other notifiers' state.

A role is silent when its last beat is older than STALE_MINUTES (default 10:
ten missed beats). No row at all is not an alert: the table may be new, or the
workers were never started on purpose.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
# notify/pg_params come from notify_curator_verdicts (one copy of the wiring), imported in main():
# that module imports psycopg2, which the pure transitions() and its tests (Jenkins) do not need.

STATE_FILE = Path(os.environ.get(
    "WORKER_HEALTH_STATE_FILE", Path.home() / "backups" / "terraveler" / "worker_health_state.json"))
STALE_MINUTES = int(os.environ.get("WORKER_HEALTH_STALE_MINUTES", "10"))


def transitions(rows: list[tuple[str, str, float, str | None]], previous: dict, stale_minutes: int) -> tuple[list[str], dict]:
    """Messages to send and the new state. Pure.

    rows: (worker_id, role, minutes since last beat, code_sha). previous: {"worker/role": "down"|"up"}.
    One message per worker per run: a dead process stops every role it serves at once.
    A role marked down whose row has disappeared keeps its "down" mark, so its return is still announced.
    """
    state = {k: v for k, v in previous.items() if v == "down"}
    went_down: dict = {}
    came_back: dict = {}
    for worker, role, age, sha in rows:
        key = f"{worker}/{role}"
        now = "down" if age > stale_minutes else "up"
        was = previous.get(key, "up")
        state[key] = now
        if now == "down" and was != "down":
            went_down.setdefault((worker, sha), []).append((role, int(age)))
        elif now == "up" and was == "down":
            came_back.setdefault((worker, sha), []).append(role)
    messages = []
    for (worker, sha), roles in went_down.items():
        names = ", ".join(f"'{r}'" for r, _ in roles)
        age = max(a for _, a in roles)
        messages.append(f"⚠️ Editorial worker silent: {worker} role(s) {names} have not beaten for "
                        f"{age} min (code {sha or 'unknown'}). The pipeline is not working them.")
    for (worker, sha), roles in came_back.items():
        names = ", ".join(f"'{r}'" for r in roles)
        messages.append(f"✅ Editorial worker back: {worker} role(s) {names} beating again (code {sha or 'unknown'}).")
    return messages, state


def load_state() -> dict:
    """The last report's state; unreadable or corrupt means none (every run must be able to rewrite it)."""
    try:
        data = json.loads(STATE_FILE.read_text())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_state(state: dict) -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2))
    os.replace(tmp, STATE_FILE)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--notify-test", action="store_true", help="send a test Telegram message and exit")
    args = ap.parse_args()
    from notify_curator_verdicts import notify, pg_params
    if args.notify_test:
        notify("Terraveler / notify_worker_health.py: test notification — the Telegram wiring works.")
        return 0

    import psycopg2  # only needed for the real run
    previous = load_state()
    conn = psycopg2.connect(**pg_params())
    try:
        with conn.cursor() as cur:
            cur.execute("select worker_id, role, extract(epoch from now() - last_seen_at) / 60.0, code_sha "
                        "from editorial_worker_heartbeats order by worker_id, role")
            rows = [(w, r, float(a), s) for w, r, a, s in cur.fetchall()]
    finally:
        conn.close()
    messages, state = transitions(rows, previous, STALE_MINUTES)
    for m in messages:
        notify(m)
        print(m)
    save_state(state)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
