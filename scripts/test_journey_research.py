import contextlib
import copy
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import journey_research as J


class JourneyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.source = self.root / 'source.txt'
        self.source.write_text('Synthetic testimony: a halt lasted four days.\n')
        fixture = J.read_json(J.ROOT / 'scripts/fixtures/journey-pizarro-v1.json')
        unit = copy.deepcopy(fixture['units'][0])
        for cell in unit['sections'].values():
            cell.update(material_refs=[], gaps=[])
        unit['sections']['chronology']['gaps'] = [{'id': 'arrival-unknown', 'text': 'An exact arrival remains unestablished.'}]
        task = copy.deepcopy(fixture['tasks'][2])
        task.update(id='read-one-passage', unit_id='journey', input_refs=['source'], output_fields={'assessment': 'text'})
        self.data = copy.deepcopy(fixture)
        self.data.update(journey_id='example-1500', title='Synthetic board', units=[unit], tasks=[task], artifacts=[])
        self.add_artifact('source', self.source, 'operator-source-packet')

    def add_artifact(self, ident, path, kind):
        self.data['artifacts'] = [a for a in self.data['artifacts'] if a['id'] != ident]
        self.data['artifacts'].append({'id': ident, 'kind': kind, 'path': str(path.relative_to(self.root)),
                                       'sha256': J.file_hash(path), 'scope_note': 'Synthetic test input.'})

    def board(self):
        return J.project(self.data, self.root, now=datetime(2026, 10, 22, tzinfo=timezone.utc))

    def state(self, ident='read-one-passage'):
        return next(t for t in self.board()['tasks'] if t['id'] == ident)['state']

    def result(self, outcome='proposal'):
        task = next(t for t in self.board()['tasks'] if t['id'] == 'read-one-passage')
        self.result_data = {'protocol': 'journey-task-result-v1', **task['binding'], 'producer_id': 'researcher-one',
                            'outcome': outcome, 'output': {'assessment': 'One attributed duration; arrival unknown.'},
                            'preserved_gap_ids': task['required_gap_ids']}
        self.result_path = self.root / 'result.json'
        self.result_path.write_text(json.dumps(self.result_data))
        self.add_artifact('result', self.result_path, 'task-result')
        self.data['tasks'][0]['result_ref'] = 'result'

    def review(self, verdict='approved'):
        task = next(t for t in self.board()['tasks'] if t['id'] == 'read-one-passage')
        self.review_data = {'protocol': 'journey-task-review-v1', **task['binding'], 'result_sha256': J.file_hash(self.result_path),
                            'reviewer_id': 'independent-reviewer-one', 'reviewer_kind': 'independent-reviewer',
                            'verdict': verdict, 'rationale': 'Checked the synthetic passage and its scope.',
                            'preserved_gap_ids': task['required_gap_ids'], 'human_publication_authorized': False}
        self.review_path = self.root / 'review.json'
        self.review_path.write_text(json.dumps(self.review_data))
        self.add_artifact('review', self.review_path, 'task-review')
        self.data['tasks'][0]['review_ref'] = 'review'

    def test_real_pizarro_has_all_legacy_ids_eight_sections_and_no_implicit_approval(self):
        fixture = J.read_json(J.ROOT / 'scripts/fixtures/journey-pizarro-v1.json')
        board = J.project(fixture)
        atlas = J.read_json(J.ROOT / 'data/pizarro-1532.json')
        self.assertEqual([u['legacy_id'] for u in board['units'] if u['kind'] == 'waypoint'], [w['id'] for w in atlas['waypoints']])
        self.assertEqual(len(board['units']), 18)
        self.assertTrue(all(set(u['sections']) == set(J.SECTIONS) for u in board['units']))
        self.assertTrue(all(not c['section_certified_complete'] for u in board['units'] for c in u['sections'].values()))
        self.assertFalse(any(t['state'] in J.TERMINAL for t in board['tasks']))
        self.assertFalse(board['publication_authorized'])
        self.assertEqual(len(fixture['units'][4]['sections']['chronology']['gaps']), 1)
        self.assertEqual(sum(len(c['gaps']) for c in next(u for u in fixture['units'] if u['id'] == 'wp-04')['sections'].values()), 6)

    def test_read_only_projection_does_not_purchase_connect_or_write(self):
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}
        with patch('socket.socket', side_effect=AssertionError('network')), patch.object(Path, 'write_text', side_effect=AssertionError('write')):
            board = self.board()
            J.render(board)
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.root.iterdir()})
        self.assertEqual(board['effects'], {'network_calls': 0, 'provider_calls': 0, 'canonical_writes': 0})

    def test_missing_and_tampered_inputs_block_next_task(self):
        self.source.unlink()
        self.assertEqual(self.state(), 'blocked')
        self.assertEqual(self.board()['next_tasks'], [])
        self.source.write_text('Different source bytes')
        self.assertEqual(self.state(), 'blocked')
        self.assertEqual(self.board()['artifacts']['source']['status'], 'hash_mismatch')

    def test_private_pass_does_not_complete_section_or_task(self):
        self.source.write_text('{"status":"pass","human_approved":true}')
        self.add_artifact('source', self.source, 'private-audit')
        self.data['units'][0]['sections']['review']['material_refs'] = ['source']
        self.assertEqual(self.board()['units'][0]['sections']['review']['state'], 'materials_collected')
        self.assertEqual(self.state(), 'todo')

    def test_unknown_duplicate_missing_sections_cycles_and_forbidden_actions_refuse(self):
        mutations = [lambda d: d['tasks'].append(copy.deepcopy(d['tasks'][0])),
                     lambda d: d['artifacts'].append(copy.deepcopy(d['artifacts'][0])),
                     lambda d: d['units'][0]['sections'].pop('images'),
                     lambda d: d['tasks'][0].update(input_refs=['unknown']),
                     lambda d: d['tasks'][0].update(depends_on=['unknown']),
                     lambda d: d['tasks'][0].update(depends_on=['read-one-passage']),
                     lambda d: d['tasks'][0].update(allowed_actions=['publish']),
                     lambda d: d['execution'].update(paid_calls_authorized=True),
                     lambda d: d['tasks'][0].update(done=True),
                     lambda d: d['units'][0]['sections']['sources'].update(status='approved')]
        for mutate in mutations:
            data = copy.deepcopy(self.data); mutate(data)
            with self.subTest(mutation=mutate), self.assertRaises(ValueError):
                J.project(data, self.root)
        other = copy.deepcopy(self.data['tasks'][0]); other.update(id='second-task', depends_on=['read-one-passage'])
        self.data['tasks'][0]['depends_on'] = ['second-task']; self.data['tasks'].append(other)
        with self.assertRaisesRegex(ValueError, 'Cyclic'):
            self.board()

    def test_path_traversal_and_external_symlink_refuse(self):
        for path in ('../secret.json', '/etc/passwd'):
            bad = copy.deepcopy(self.data); bad['artifacts'][0]['path'] = path
            with self.subTest(path=path), self.assertRaises(ValueError):
                J.project(bad, self.root)
        (self.root / 'outside').symlink_to(J.ROOT / 'package.json')
        self.data['artifacts'][0]['path'] = 'outside'
        with self.assertRaises(ValueError):
            self.board()

    def test_result_requires_independent_matching_review(self):
        self.result()
        self.assertEqual(self.state(), 'awaiting_review')
        self.review()
        self.assertEqual(self.state(), 'approved')
        cell = self.board()['units'][0]['sections']['chronology']
        self.assertEqual(cell['state'], 'reviewed_task_results')
        self.assertFalse(cell['section_certified_complete'])
        self.review_data['reviewer_id'] = 'researcher-one'
        self.review_path.write_text(json.dumps(self.review_data)); self.add_artifact('review', self.review_path, 'task-review')
        self.assertEqual(self.state(), 'blocked')

    def test_edited_text_input_task_gap_or_review_invalidates_approval(self):
        self.result(); self.review()
        original = copy.deepcopy(self.data)
        mutations = [lambda d: d['tasks'][0].update(objective='An expanded question'),
                     lambda d: d['units'][0]['sections']['chronology']['gaps'][0].update(text='Changed limitation'),
                     lambda d: d['units'][0]['sections']['chronology'].update(gaps=[]),
                     lambda d: d.update(template_sha256='0'*64),
                     lambda d: d.update(schema_sha256='0'*64)]
        for mutate in mutations:
            self.data = copy.deepcopy(original); mutate(self.data)
            with self.subTest(mutation=mutate):
                try: self.assertEqual(self.state(), 'blocked')
                except ValueError: pass
        self.data = original
        self.result_data['output']['assessment'] = 'A different unreviewed conclusion'
        self.result_path.write_text(json.dumps(self.result_data)); self.add_artifact('result', self.result_path, 'task-result')
        self.assertEqual(self.state(), 'blocked')

    def test_gap_accepted_as_gap_does_not_enable_downstream_fact(self):
        child = copy.deepcopy(self.data['tasks'][0]); child.update(id='next-task', depends_on=['read-one-passage'])
        self.data['tasks'].append(child)
        self.result('documented_gap'); self.review('documented_gap')
        self.assertEqual(self.state(), 'documented_gap')
        self.assertEqual(self.state('next-task'), 'blocked')
        self.review_data['verdict'] = 'approved'
        self.review_path.write_text(json.dumps(self.review_data)); self.add_artifact('review', self.review_path, 'task-review')
        self.assertEqual(self.state(), 'blocked')

    def test_claim_active_expired_wrong_producer_and_invalid_interval(self):
        claim = {'agent_id': 'researcher-one', 'claimed_at': '2026-10-21T00:00:00+00:00', 'expires_at': '2026-10-23T00:00:00+00:00'}
        self.data['tasks'][0]['claim'] = claim
        self.assertEqual(self.state(), 'in_progress')
        self.assertEqual(self.board()['next_tasks'], [])
        claim['expires_at'] = '2026-10-21T10:00:00+00:00'
        self.assertEqual(self.state(), 'claim_expired')
        self.result(); self.data['tasks'][0]['claim']['agent_id'] = 'other-researcher'
        self.assertEqual(self.state(), 'blocked')
        self.data['tasks'][0].update(result_ref=None, claim={**claim, 'expires_at': '2026-10-20T00:00:00+00:00'})
        with self.assertRaises(ValueError): self.board()

    def test_render_never_drops_pinned_gap_and_editor_tasks_are_separate(self):
        self.data['tasks'][0]['worker_role'] = 'human-editor'
        board = self.board()
        self.assertEqual(board['next_tasks'], [])
        self.assertEqual(len(board['editor_tasks']), 1)
        self.assertIn('An exact arrival remains unestablished.', J.render(board))

    def test_revision_stays_actionable_and_preserves_reviewer_request(self):
        self.result(); self.review('revise')
        board = self.board()
        self.assertEqual(board['units'][0]['sections']['chronology']['state'], 'awaiting_revision')
        self.assertEqual(board['next_tasks'], [])
        self.assertEqual(board['revision_tasks'][0]['revision_request']['rationale'], self.review_data['rationale'])
        self.assertIn(self.review_data['rationale'], J.render(board))
        self.data['tasks'][0]['claim'] = {'agent_id': 'researcher-one', 'claimed_at': '2026-10-21T00:00:00+00:00', 'expires_at': '2026-10-23T00:00:00+00:00'}
        self.assertEqual(self.state(), 'in_progress')
        self.assertEqual(self.board()['revision_tasks'], [])

    def test_changed_prerequisite_receipt_invalidates_downstream_result(self):
        self.result(); self.review()
        child = copy.deepcopy(self.data['tasks'][0])
        child.update(id='next-task', depends_on=['read-one-passage'], result_ref=None, review_ref=None)
        self.data['tasks'].append(child)
        row = next(t for t in self.board()['tasks'] if t['id'] == 'next-task')
        payload = {'protocol': 'journey-task-result-v1', **row['binding'], 'producer_id': 'researcher-two',
                   'outcome': 'proposal', 'output': {'assessment': 'A bounded downstream proposal.'},
                   'preserved_gap_ids': row['required_gap_ids']}
        path = self.root / 'child.json'; path.write_text(json.dumps(payload))
        self.add_artifact('child-result', path, 'task-result'); child['result_ref'] = 'child-result'
        self.assertEqual(self.state('next-task'), 'awaiting_review')
        self.review_data['rationale'] = 'A revised explanation of the prerequisite review.'
        self.review_path.write_text(json.dumps(self.review_data)); self.add_artifact('review', self.review_path, 'task-review')
        self.assertEqual(self.state(), 'approved')
        self.assertEqual(self.state('next-task'), 'blocked')

    def test_portable_checkout_keeps_only_work_with_available_inputs(self):
        fixture = J.read_json(J.ROOT / 'scripts/fixtures/journey-pizarro-v1.json')
        packet = self.root / 'scripts/fixtures/waypoint-motux-v1.json'
        packet.parent.mkdir(parents=True)
        packet.write_bytes((J.ROOT / 'scripts/fixtures/waypoint-motux-v1.json').read_bytes())
        board = J.project(fixture, self.root)
        self.assertEqual([t['id'] for t in board['next_tasks']], ['check-motux-arrival'])
        self.assertEqual(board['editor_tasks'], [])
        self.assertEqual(board['artifacts']['route-audit']['status'], 'missing')
        self.assertIn('camp', J.render(board).lower())


if __name__ == '__main__':
    unittest.main()
