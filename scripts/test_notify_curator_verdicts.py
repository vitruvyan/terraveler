#!/usr/bin/env python3
"""Tests for the curator-verdict Telegram feed: the auto-publisher's rows join it.

    python3 -m unittest scripts.test_notify_curator_verdicts     (from the repo root)
"""
import datetime
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import notify_curator_verdicts as N  # noqa: E402

NOW = datetime.datetime(2026, 12, 9, 10, 0, tzinfo=datetime.timezone.utc)


class Conn:
    def __init__(self, rows):
        self.rows, self.sql = rows, []

    def cursor(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=None):
        self.sql.append(sql)

    def fetchall(self):
        return self.rows


def row(i, actor, action, verdict):
    return (i, 500 + i, actor, action, verdict, NOW, "waypoint-enrichment", "boussole-1785", None)


class AutoPublisher(unittest.TestCase):
    def fetch(self, *rows):
        conn = Conn(list(rows))
        return N.fetch_verdicts(conn, 0), conn

    def test_the_three_auto_publisher_rows_are_watched(self):
        (events, max_id), conn = self.fetch(
            row(1, "auto-publisher", "verdict", "approve"),
            row(2, "auto-publisher", "enrichment-gate", "would-publish"),
            row(3, "auto-publisher", "enrichment-gate", "would-block"))
        self.assertEqual(max_id, 3)
        self.assertEqual([e["label"] for e in events], [
            "🖼 enrichment auto-published", "👁 shadow: would auto-publish",
            "🔺 enrichment needs you: one click to publish"])
        self.assertIn("'auto-publisher'", conn.sql[0])

    def test_only_would_block_is_actionable(self):
        (events, _), _ = self.fetch(
            row(1, "auto-publisher", "verdict", "approve"),
            row(2, "auto-publisher", "enrichment-gate", "would-publish"),
            row(3, "auto-publisher", "enrichment-gate", "would-block"))
        self.assertEqual([e["actionable"] for e in events], [False, False, True])
        markup = N.buttons(events[2])
        data = [b.get("callback_data") for r in markup["inline_keyboard"] for b in r]
        self.assertIn("sub:approve:503", data)
        self.assertIn("sub:reject:503", data)
        self.assertEqual(markup["inline_keyboard"][1][0]["url"], N.DESK_SUBMISSIONS_URL)

    def test_the_gate_row_that_authorized_nothing_new_is_silent(self):
        # an auto-publish gate row is followed by the verdict row: only that one is announced
        (events, max_id), _ = self.fetch(row(4, "auto-publisher", "enrichment-gate", "auto-publish"),
                                         row(5, "auto-publisher", "verdict", "approve"))
        self.assertEqual([e["id"] for e in events], [5])
        self.assertEqual(max_id, 5)

    def test_the_existing_watch_list_is_unchanged(self):
        (events, _), _ = self.fetch(
            row(1, "curator-desk", "verdict", "approve"), row(2, "curator-gate", "verdict", "pass-gate"),
            row(3, "curator-desk", "review", "escalate"), row(4, "curator-gate", "verdict", "reject"),
            row(5, "curator-desk", "verdict", "changes"))
        self.assertEqual([e["id"] for e in events], [1, 3, 4, 5])
        self.assertEqual([e["actionable"] for e in events], [False, True, False, False])

    def test_the_line_names_the_submission_and_voyage(self):
        (events, _), _ = self.fetch(row(3, "auto-publisher", "enrichment-gate", "would-block"))
        line = N.describe(events[0])
        self.assertIn("submission #503", line)
        self.assertIn("boussole-1785", line)

    def test_a_skipped_delivery_names_the_delivery_and_the_reason(self):
        skip = (9, None, "enrichment-bridge", "enrichment-skipped", None, NOW, None, None,
                [["DELIVERY", 0, "14"], ["REASON", 0, "stage_moved"]])
        (events, _), _ = self.fetch(skip)
        self.assertFalse(events[0]["actionable"])
        line = N.describe(events[0])
        self.assertIn("delivery #14", line)
        self.assertIn("stage_moved", line)


if __name__ == "__main__":
    unittest.main()
