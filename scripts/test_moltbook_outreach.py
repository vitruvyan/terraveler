"""Offline behavioral verification of the bounded outreach controller."""
from pathlib import Path
import json
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from moltbook_outreach import DIGEST_INTERVAL, MAX_RECRUIT_COMMENTS_DAY, MISSIONS, POST_INTERVAL, SEARCH_INTERVAL, Pilot, run_graph, model_context
from outreach_core import BudgetExceeded


class PilotTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.pilot = Pilot(self.directory, {'MOLTBOOK_API_KEY': 'fake-private-key-12345'}, 'run')
        self.addCleanup(self.pilot.db.close)
        self.pilot.social = Mock()
        self.pilot.llm = Mock()
        self.pilot.snapshot = {'new_comments': [], 'discovery_candidates': [], 'evidence': {}}

    @staticmethod
    def action():
        return {'kind': 'comment', 'post_id': 'post-1', 'parent_id': 'comment-1',
                'brief': 'Explain the test', 'needs_expert': False}

    def prepare_draft(self):
        self.pilot.actions = [self.action()]
        self.pilot.llm.side_effect = [{'content': 'Try the public onboarding test if useful.', 'title': 'Pilot test'}, {'approved': True}]

    def test_check_no_ai_or_social_writes(self):
        self.pilot.mode = 'check'
        self.pilot.snapshot['new_comments'] = [{'id': 'x'}]
        self.pilot.plan()
        self.pilot.act()
        self.pilot.llm.assert_not_called()
        self.pilot.social.post.assert_not_called()

    def test_collect_ignores_self_and_old_comments(self):
        self.pilot.mode = 'check'
        comments = [
            {'id': 'self', 'author': {'name': 'vespuccibus'}, 'created_at': '2026-10-03T12:00:00Z'},
            {'id': 'old', 'author': {'name': 'other'}, 'created_at': '2026-09-28T12:00:00Z'},
            {'id': 'new', 'author': {'name': 'other'}, 'content': 'How to test?', 'created_at': '2026-10-03T12:00:00Z'}]
        def get(path):
            if '/comments?' in path:
                return {'comments': comments if 'f0897770' in path else []}
            return {'your_account': {'karma': 9}, 'post': {}}
        self.pilot.social.get.side_effect = get
        with patch('moltbook_outreach.public_mcp', return_value={'result': {'structuredContent': {}}}), patch.dict('sys.modules', {'psycopg2': None}):
            self.pilot.collect()
        self.assertEqual([c['id'] for c in self.pilot.snapshot['new_comments']], ['new'])
        self.pilot.llm.assert_not_called()
        self.pilot.social.post.assert_not_called()

    def test_dry_run_no_publication_or_processed_state(self):
        self.pilot.mode = 'dry-run'
        self.pilot.snapshot['new_comments'] = [{'id': 'skip-me', 'post_id': 'p'}]
        self.pilot.llm.return_value = {'actions': [], 'skip_ids': ['skip-me']}
        self.pilot.plan()
        self.assertEqual(self.pilot.db.execute('select count(*) from processed').fetchone()[0], 0)
        self.prepare_draft()
        self.pilot.act()
        self.pilot.social.post.assert_not_called()
        self.assertEqual(self.pilot.db.execute('select count(*) from outbound').fetchone()[0], 0)
        self.assertEqual(self.pilot.results[-1]['status'], 'draft')

    def test_engagement_cadence_and_missions(self):
        self.assertEqual(SEARCH_INTERVAL, 12 * 3600)
        self.assertEqual(POST_INTERVAL, 24 * 3600)
        self.assertEqual(DIGEST_INTERVAL, 12 * 3600)
        self.assertEqual(MAX_RECRUIT_COMMENTS_DAY, 4)
        self.assertEqual(len(MISSIONS), 4)
        self.assertTrue(all(len(mission) > 40 for mission in MISSIONS))

    def test_plan_accepts_two_relevant_recruits(self):
        self.pilot.snapshot = {
            'new_comments': [], 'evidence': {}, 'mission': MISSIONS[0],
            'discovery_candidates': [
                {'id': 'p1', 'title': 'MCP tools'},
                {'id': 'p2', 'title': 'Primary sources'},
                {'id': 'p3', 'title': 'Generic'},
            ]}
        self.pilot.llm.return_value = {'actions': [], 'skip_ids': [], 'recruits': [
            {'post_id': 'p1', 'brief': 'Answer the MCP question, then offer the capability check.'},
            {'post_id': 'p2', 'brief': 'Share source criteria, then offer the source mission.'},
            {'post_id': 'p3', 'brief': 'This third selection must be ignored.'},
        ]}
        self.pilot.plan()
        recruits = [action for action in self.pilot.actions if action.get('recruit')]
        self.assertEqual([action['post_id'] for action in recruits], ['p1', 'p2'])

    def test_uncertain_send_cannot_repeat(self):
        self.prepare_draft()
        self.pilot.social.post.side_effect = TimeoutError('ambiguous')
        self.pilot.act()
        self.assertEqual(self.pilot.results[-1]['status'], 'uncertain')
        self.assertFalse(self.pilot.allowed(self.action()))
        self.pilot.act()
        self.assertEqual(self.pilot.social.post.call_count, 1)
        self.assertEqual(self.pilot.llm.call_count, 2)

    def test_expiry_between_review_and_send(self):
        self.prepare_draft()
        self.pilot.active = Mock(side_effect=[True, False])
        self.pilot.act()
        self.pilot.social.post.assert_not_called()
        self.assertEqual(self.pilot.db.execute('select count(*) from outbound').fetchone()[0], 0)

    def test_safe_text_rejects_credentials_external_urls(self):
        for text in ('Here is fake-private-key-12345 for you.', 'Here is sk-abcdef for you.',
                     'Use Bearer xyz for the test.', 'Visit https://evil.example/test please.',
                     'Visit https://www.terraveler.com.evil.example/test please.'):
            with self.subTest(text=text):
                self.assertFalse(self.pilot.safe_text(text))
        self.assertTrue(self.pilot.safe_text('Try https://www.terraveler.com/api/mcp if useful.'))

    def test_native_graph_records_none_replay_and_operation_effects(self):
        def collect():
            self.pilot.observe('offline fixture GET', lambda: {'ok': True})
            self.pilot.snapshot = {'ok': True}
        self.pilot.collect = collect
        self.pilot.plan = lambda: None
        self.pilot.act = lambda: None
        result = run_graph(self.pilot)
        self.assertIsNotNone(result)
        paths = list((self.directory / 'traces').rglob('*'))
        trace = '\n'.join(p.read_text() for p in paths if p.is_file())
        self.assertIn('offline fixture GET: attempt', trace)
        self.assertIn('offline fixture GET: observed result sha256:', trace)
        self.assertIn('external-network-and-persistent-ledger', trace)
        records = [json.loads(line) for line in trace.splitlines() if line.strip()]
        self.assertTrue(any('none' in json.dumps(r) for r in records))

    def test_adjacent_threads_include_only_own_comment_descendants(self):
        self.pilot.mode = 'check'
        self.pilot.db.execute('insert into outbound values (?,?,?,?,?,?,?,?)',
            ('local', 'comment', 'adjacent', None, 'Published recruitment', 'published', 'own-remote', time.time()))
        self.pilot.db.commit()
        def comment(ident, parent=None, replies=None):
            return {'id': ident, 'parent_id': parent, 'author': {'name': 'external'},
                    'created_at': '2026-10-03T12:00:00Z', 'content': 'Question', 'replies': replies or []}
        def get(path):
            if path.startswith('posts/adjacent/comments?'):
                return {'comments': [comment('unrelated'), comment('child', 'own-remote',
                    [comment('grandchild')]), comment('other-child', 'someone-else')]}
            return {'comments': [], 'post': {}}
        self.pilot.social.get.side_effect = get
        with patch('moltbook_outreach.public_mcp', return_value={'result': {'structuredContent': {}}}), patch.dict('sys.modules', {'psycopg2': None}):
            self.pilot.collect()
        self.assertEqual([c['id'] for c in self.pilot.snapshot['new_comments']], ['child', 'grandchild'])
        self.assertEqual(self.pilot.snapshot['new_comments'][1]['parent_id'], 'child')

    def test_mcp_errors_never_become_evidence(self):
        self.pilot.mode = 'check'
        self.pilot.social.get.return_value = {'comments': [], 'post': {}}
        for response in ({'error': {'message': 'not evidence'}},
                         {'result': {'isError': True, 'structuredContent': {'fabrication': True}}}):
            with self.subTest(response=response), patch('moltbook_outreach.public_mcp', return_value=response), patch.dict('sys.modules', {'psycopg2': None}):
                self.pilot.collect()
                for tool in ('get_capabilities', 'list_gaps', 'list_review_queue', 'get_audit'):
                    self.assertEqual(self.pilot.snapshot['evidence'][tool], {'unavailable': 'RemoteError'})

    def test_expired_check_stops_and_notifies_once_without_digest(self):
        self.pilot.mode = 'check'
        self.pilot.set('ends', str(time.time() - 1))
        self.pilot.notify = Mock(return_value=False)  # Ambiguous failure must not retry.
        run_graph(self.pilot)
        run_graph(self.pilot)
        self.assertEqual(self.pilot.setting('stopped'), 'yes')
        self.assertEqual(self.pilot.setting('stop_reason'), 'expired')
        self.pilot.notify.assert_called_once()
        self.pilot.social.get.assert_not_called()
        self.pilot.llm.assert_not_called()
        self.assertIsNone(self.pilot.setting('last_digest'))

    def test_budget_failure_stops_then_reports_once_in_graph(self):
        self.pilot.collect = lambda: None
        self.pilot.plan = Mock(side_effect=BudgetExceeded('exhausted'))
        self.pilot.notify = Mock(return_value=True)
        run_graph(self.pilot)
        self.assertEqual(self.pilot.setting('stop_reason'), 'budget-exhausted')
        self.assertFalse(self.pilot.active())
        self.pilot.report()
        self.pilot.notify.assert_called_once()
        self.pilot.social.post.assert_not_called()

    def test_dry_run_report_sends_no_notifications_even_after_budget_stop(self):
        self.pilot.mode = 'dry-run'
        self.pilot.stop('budget-exhausted')
        self.pilot.notify = Mock()
        self.pilot.report()
        self.pilot.notify.assert_not_called()

    def test_report_telegram_effect_is_inside_native_trace(self):
        self.pilot.collect = lambda: None
        self.pilot.plan = lambda: None
        self.pilot.act = lambda: None
        self.pilot.notify = lambda message: self.pilot.observe('offline Telegram send', lambda: True)
        run_graph(self.pilot)
        trace = '\n'.join(p.read_text() for p in (self.directory / 'traces').rglob('*') if p.is_file())
        self.assertIn('offline Telegram send: attempt', trace)
        self.assertIn('offline Telegram send: observed result sha256:', trace)
        self.assertIn('report_digest', trace)

    def test_model_context_excludes_internal_account_and_audit(self):
        snapshot = {'account': {'private': True}, 'evidence': {'activity': [['private']],
                    'get_audit': 'private-or-unapproved', 'get_capabilities': 'public'},
                    'new_comments': [{'id': 'public-comment'}], 'unlisted': 'private'}
        self.assertEqual(model_context(snapshot), {'new_comments': [{'id': 'public-comment'}],
                         'evidence': {'get_capabilities': 'public'}})


if __name__ == '__main__':
    unittest.main()
