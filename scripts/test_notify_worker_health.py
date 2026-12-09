import unittest
from notify_worker_health import transitions


class Transitions(unittest.TestCase):
    def test_one_message_per_worker_per_transition(self):
        rows = [("w", "writer", 30.0, "abc1234"), ("w", "reviewer", 31.0, "abc1234"), ("w", "research", 1.0, "abc1234")]
        msgs, state = transitions(rows, {}, 10)
        self.assertEqual(len(msgs), 1)
        self.assertIn("'writer'", msgs[0]); self.assertIn("'reviewer'", msgs[0])
        self.assertEqual(state, {"w/writer": "down", "w/reviewer": "down", "w/research": "up"})
        again, _ = transitions(rows, state, 10)
        self.assertEqual(again, [])                    # still down: silent
        back, state2 = transitions([("w", "writer", 0.5, "abc1234"), ("w", "reviewer", 0.5, "abc1234")], state, 10)
        self.assertEqual(len(back), 1)
        self.assertIn("back", back[0])
        self.assertEqual(state2["w/writer"], "up")

    def test_no_rows_no_alert_and_a_down_mark_survives(self):
        msgs, state = transitions([], {"w/writer": "down", "w/research": "up"}, 10)
        self.assertEqual(msgs, [])
        self.assertEqual(state, {"w/writer": "down"})
        back, _ = transitions([("w", "writer", 0.2, None)], state, 10)
        self.assertEqual(len(back), 1)


if __name__ == "__main__":
    unittest.main()
