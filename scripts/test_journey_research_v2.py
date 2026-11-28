"""Offline regression tests for scoped journey contexts and receipt migration."""
import contextlib
import copy
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import journey_research as J


class JourneyV2Tests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.source = self.root / 'source.txt'
        self.source.write_text('Synthetic testimony records a four-day halt, not an arrival date.\n')
        self.pointer = self.root / 'context.txt'
        self.pointer.write_text('Synthetic planning pointer; not consulted testimony.\n')
        self.data = {
            'protocol': 'journey-research-board-v2',
            'template_id': 'journey-research-v2',
            'template_sha256': J.file_hash(J.TEMPLATE_V2),
            'schema_sha256': J.file_hash(J.CONTRACT_V2),
            'journey_id': 'synthetic-1500',
            'title': 'Synthetic scoped-context board',
            'as_of': '2026-10-23',
            'execution': {'mode': 'plan-only', 'paid_calls_authorized': False,
                          'canonical_writes_authorized': False, 'publication_authorized': False},
            'artifacts': [],
            'units': [self.unit('journey', 'journey', None), self.unit('wp-one', 'waypoint', 1)],
            'tasks': [self.new_task('check-date', 'chronology')],
            'limits': ['Synthetic planning fixture; no historical or publication certification.'],
        }
        self.add_artifact('source', self.source, 'operator-source-packet')
        self.add_artifact('context-pointer', self.pointer, 'private-audit')
        self.cell('wp-one', 'chronology').update(
            material_refs=['source'], gaps=[{'id': 'arrival-unknown', 'text': 'Arrival date remains unknown.'}])
        self.cell('wp-one', 'images')['gaps'] = [
            {'id': 'photo-location-unknown', 'text': 'A modern photograph cannot locate the historic camp.'}]
        self.cell('wp-one', 'populations')['gaps'] = [
            {'id': 'people-unknown', 'text': 'No ethnic identity established.'}]
        self.cell('wp-one', 'sources')['material_refs'] = ['context-pointer']
        self.cell('journey', 'sources')['material_refs'] = ['context-pointer']

    @staticmethod
    def unit(ident, kind, legacy_id):
        return {'id': ident, 'kind': kind, 'label': 'Synthetic ' + ident, 'legacy_id': legacy_id,
                'sections': {section: {'summary': 'Planning ' + ident + '/' + section,
                                       'material_refs': [], 'gaps': []} for section in J.SECTIONS}}

    @staticmethod
    def new_task(ident, section):
        return {'id': ident, 'unit_id': 'wp-one', 'section': section, 'worker_role': 'researcher',
                'priority': 0, 'objective': 'Assess one bounded synthetic question.',
                'input_refs': ['source'], 'context_refs': [], 'depends_on': [],
                'allowed_actions': ['read_pinned_material', 'propose_atomic_result', 'report_blocker'],
                'output_fields': {'assessment': 'text'},
                'acceptance': ['Attribute testimony and preserve unknowns.'],
                'stop_conditions': ['Stop rather than invent missing evidence.'],
                'max_source_reads': 1, 'max_new_facts': 1,
                'claim': None, 'result_ref': None, 'review_ref': None}

    def cell(self, unit_id, section):
        return next(u for u in self.data['units'] if u['id'] == unit_id)['sections'][section]

    def task(self, ident='check-date'):
        return next(t for t in self.data['tasks'] if t['id'] == ident)

    def artifact(self, ident):
        return next(a for a in self.data['artifacts'] if a['id'] == ident)

    def add_artifact(self, ident, path, kind):
        self.data['artifacts'] = [a for a in self.data['artifacts'] if a['id'] != ident]
        self.data['artifacts'].append({'id': ident, 'kind': kind,
                                       'path': str(path.relative_to(self.root)),
                                       'sha256': J.file_hash(path), 'scope_note': 'Synthetic test material.'})

    def board(self):
        return J.project(self.data, self.root, now=datetime(2026, 10, 23, tzinfo=timezone.utc))

    def row(self, ident='check-date'):
        return next(t for t in self.board()['tasks'] if t['id'] == ident)

    def save_receipt(self, kind, payload, ident='check-date'):
        ref = ident + '-' + kind
        path = self.root / (ref + '.json')
        path.write_text(json.dumps(payload))
        self.add_artifact(ref, path, 'task-' + kind)
        self.task(ident)[kind + '_ref'] = ref

    def read_receipt(self, kind, ident='check-date'):
        return json.loads((self.root / self.artifact(self.task(ident)[kind + '_ref'])['path']).read_text())

    def result(self, ident='check-date'):
        self.task(ident)['review_ref'] = None
        row = self.row(ident)
        version = 'v2' if self.data['protocol'].endswith('v2') else 'v1'
        payload = {'protocol': 'journey-task-result-' + version, **row['binding'],
                   'producer_id': 'synthetic-researcher', 'outcome': 'proposal',
                   'output': {'assessment': 'A four-day duration is reported; arrival remains unknown.'},
                   'preserved_gap_ids': row['required_gap_ids']}
        self.save_receipt('result', payload, ident)

    def review(self, ident='check-date'):
        row = self.row(ident)
        version = 'v2' if self.data['protocol'].endswith('v2') else 'v1'
        payload = {'protocol': 'journey-task-review-' + version, **row['binding'],
                   'result_sha256': self.artifact(self.task(ident)['result_ref'])['sha256'],
                   'reviewer_id': 'synthetic-independent-reviewer', 'reviewer_kind': 'independent-reviewer',
                   'verdict': 'approved', 'rationale': 'Checked duration attribution and retained unknowns.',
                   'preserved_gap_ids': row['required_gap_ids'], 'human_publication_authorized': False}
        self.save_receipt('review', payload, ident)

    def approve(self, ident='check-date'):
        self.result(ident)
        self.assertEqual(self.row(ident)['state'], 'awaiting_review')
        self.review(ident)
        self.assertEqual(self.row(ident)['state'], 'approved')

    def use_v1(self):
        self.data.update(protocol='journey-research-board-v1', template_id='journey-research-v1',
                         template_sha256=J.file_hash(J.TEMPLATE), schema_sha256=J.file_hash(J.CONTRACT))
        for task in self.data['tasks']:
            task.pop('context_refs', None)

    def test_empty_extras_cannot_remove_mandatory_contexts_or_authorize_publication(self):
        self.approve()
        row = self.row()
        self.assertEqual(set(row['binding']['context_sha256']), {
            'wp-one/chronology', 'wp-one/scope', 'wp-one/sources', 'journey/scope', 'journey/sources'})
        self.assertNotIn('unit_sha256', row['binding'])
        self.assertEqual(set(row['binding']['input_sha256']), {'source'})
        board = self.board()
        self.assertFalse(board['publication_authorized'])
        self.assertFalse(board['semantic_certification'])
        self.assertFalse(board['units'][1]['sections']['chronology']['section_certified_complete'])

    def test_photo_edit_invalidates_its_receipts_but_keeps_date_approval(self):
        self.data['tasks'].append(self.new_task('check-photo', 'images'))
        self.approve()
        self.approve('check-photo')
        date_binding = copy.deepcopy(self.row()['binding'])
        self.cell('wp-one', 'images')['summary'] = 'Changed modern-photo access assessment.'
        self.cell('wp-one', 'images')['gaps'][0]['text'] = 'New photo uncertainty; historic camp still unknown.'
        self.assertEqual(self.row()['state'], 'approved')
        self.assertEqual(self.row()['binding'], date_binding)
        self.assertEqual(self.row('check-photo')['state'], 'blocked')

    def test_changed_mandatory_section_blocks_old_approved_receipts(self):
        self.approve()
        original = copy.deepcopy(self.data)
        for unit_id, section in [('wp-one', 'chronology'), ('wp-one', 'scope'), ('wp-one', 'sources'),
                                 ('journey', 'scope'), ('journey', 'sources')]:
            with self.subTest(unit=unit_id, section=section):
                self.data = copy.deepcopy(original)
                self.cell(unit_id, section)['summary'] += ' Changed scope.'
                row = self.row()
                self.assertEqual(row['state'], 'blocked')
                self.assertIn('invalid_result_binding_or_shape', row['reasons'])

    def test_complete_mandatory_cell_is_bound_including_gap_text_and_material_refs(self):
        self.approve()
        original = copy.deepcopy(self.data)
        for field in ('summary', 'gaps', 'material_refs'):
            with self.subTest(field=field):
                self.data = copy.deepcopy(original)
                cell = self.cell('journey', 'scope')
                if field == 'summary':
                    cell['summary'] += ' A changed scope.'
                elif field == 'gaps':
                    cell['gaps'] = [{'id': 'journey-limit', 'text': 'Changed journey-wide limit.'}]
                else:
                    cell['material_refs'] = ['context-pointer']
                self.assertEqual(self.row()['state'], 'blocked')

    def test_own_and_journey_identity_changes_invalidate_section_receipts(self):
        self.approve()
        original = copy.deepcopy(self.data)
        for unit_id, field, value in [('wp-one', 'label', 'Reidentified waypoint'),
                                      ('wp-one', 'legacy_id', 2), ('journey', 'label', 'Changed journey')]:
            with self.subTest(unit=unit_id, field=field):
                self.data = copy.deepcopy(original)
                unit = next(u for u in self.data['units'] if u['id'] == unit_id)
                unit[field] = value
                self.assertEqual(self.row()['state'], 'blocked')

    def test_explicit_cross_unit_context_edit_invalidates_result(self):
        self.task()['context_refs'] = [{'unit_id': 'journey', 'section': 'images'}]
        self.approve()
        self.assertIn('journey/images', self.row()['binding']['context_sha256'])
        self.cell('journey', 'images')['summary'] = 'Changed cross-unit image context.'
        self.assertEqual(self.row()['state'], 'blocked')

    def test_context_refs_are_required_and_unknown_or_duplicate_refs_refuse(self):
        original = copy.deepcopy(self.data)
        variants = [None, [{'unit_id': 'absent', 'section': 'images'}],
                    [{'unit_id': 'journey', 'section': 'not-a-section'}],
                    [{'unit_id': 'journey', 'section': 'images'},
                     {'section': 'images', 'unit_id': 'journey'}]]
        for refs in variants:
            with self.subTest(refs=refs):
                self.data = copy.deepcopy(original)
                if refs is None:
                    self.task().pop('context_refs')
                else:
                    self.task()['context_refs'] = refs
                with self.assertRaises(ValueError):
                    self.board()

    def test_extra_order_normalizes_context_map_but_preserves_task_contract_order(self):
        self.task()['context_refs'] = [{'unit_id': 'journey', 'section': 'images'},
                                       {'unit_id': 'wp-one', 'section': 'populations'}]
        self.approve()
        before = copy.deepcopy(self.row()['binding'])
        self.task()['context_refs'].reverse()
        after = self.row()['binding']
        self.assertEqual(before['context_sha256'], after['context_sha256'])
        self.assertEqual(list(after['context_sha256']), sorted(after['context_sha256']))
        self.assertNotEqual(before['task_sha256'], after['task_sha256'])
        self.assertEqual(self.row()['state'], 'blocked')

    def test_redundant_explicit_mandatory_context_does_not_duplicate_effective_map(self):
        before = self.row()['binding']
        self.task()['context_refs'] = [{'unit_id': 'wp-one', 'section': 'scope'}]
        after = self.row()['binding']
        self.assertEqual(before['context_sha256'], after['context_sha256'])
        self.assertNotEqual(before['task_sha256'], after['task_sha256'])

    def test_result_context_omission_extra_key_and_forged_digest_fail_closed(self):
        self.approve()
        original = copy.deepcopy(self.data)
        result = self.read_receipt('result')
        for change in ('omit', 'forge', 'extra'):
            with self.subTest(change=change):
                self.data = copy.deepcopy(original)
                payload = copy.deepcopy(result)
                contexts = payload['context_sha256']
                if change == 'omit':
                    contexts.pop('journey/scope')
                elif change == 'forge':
                    contexts['journey/scope'] = '0' * 64
                else:
                    contexts['journey/images'] = '0' * 64
                self.save_receipt('result', payload)
                self.assertEqual(self.row()['state'], 'blocked')
                self.assertIn('invalid_result_binding_or_shape', self.row()['reasons'])

    def test_review_context_cannot_be_forged_even_with_matching_result_digest(self):
        self.approve()
        payload = self.read_receipt('review')
        payload['context_sha256'].pop('journey/sources')
        self.save_receipt('review', payload)
        self.assertEqual(self.row()['state'], 'blocked')
        self.assertIn('invalid_review_binding_or_independence', self.row()['reasons'])

    def test_repinning_same_context_artifact_id_invalidates_old_approval(self):
        self.approve()
        before = copy.deepcopy(self.row()['binding'])
        self.pointer.write_text('A newly pinned version of the same planning artifact.\n')
        self.add_artifact('context-pointer', self.pointer, 'private-audit')
        after = self.row()['binding']
        self.assertEqual(before['input_sha256'], after['input_sha256'])
        self.assertNotEqual(before['context_sha256'], after['context_sha256'])
        self.assertEqual(self.row()['state'], 'blocked')

    def test_context_binds_complete_artifact_record_not_only_id_or_content_hash(self):
        self.approve()
        original = copy.deepcopy(self.data)
        alias = self.root / 'context-alias.txt'
        alias.write_bytes(self.pointer.read_bytes())
        for field, value in [('scope_note', 'A changed provenance/role warning.'),
                              ('kind', 'operator-source-packet'), ('path', 'context-alias.txt')]:
            with self.subTest(field=field):
                self.data = copy.deepcopy(original)
                self.artifact('context-pointer')[field] = value
                self.assertEqual(self.board()['artifacts']['context-pointer']['status'], 'available')
                self.assertEqual(self.row()['state'], 'blocked')

    def test_missing_context_only_file_is_visible_but_does_not_block_or_change_binding(self):
        self.approve()
        binding = copy.deepcopy(self.row()['binding'])
        self.pointer.unlink()
        board = self.board()
        self.assertEqual(board['artifacts']['context-pointer']['status'], 'missing')
        self.assertEqual(self.row()['binding'], binding)
        self.assertEqual(self.row()['state'], 'approved')
        self.assertIn('context-pointer: missing', J.render(board))

    def test_mismatched_context_only_file_is_visible_without_becoming_source_evidence(self):
        self.approve()
        binding = copy.deepcopy(self.row()['binding'])
        self.pointer.write_text('Unpinned local change; not an input.\n')
        self.assertEqual(self.board()['artifacts']['context-pointer']['status'], 'hash_mismatch')
        self.assertEqual(self.row()['state'], 'approved')
        self.assertEqual(self.row()['binding'], binding)
        self.assertEqual(set(binding['input_sha256']), {'source'})

    def test_promoting_context_pointer_to_input_requires_available_bytes_and_new_receipts(self):
        pointer_bytes = self.pointer.read_bytes()
        self.approve()
        old_binding = copy.deepcopy(self.row()['binding'])
        self.pointer.unlink()
        self.assertEqual(self.row()['state'], 'approved')
        self.task()['input_refs'].append('context-pointer')
        self.assertEqual(self.row()['state'], 'blocked')
        self.assertIn('input_missing:context-pointer', self.row()['reasons'])
        self.pointer.write_bytes(pointer_bytes)
        self.assertEqual(self.row()['state'], 'blocked')
        self.assertIn('invalid_result_binding_or_shape', self.row()['reasons'])
        self.assertEqual(old_binding['context_sha256'], self.row()['binding']['context_sha256'])
        self.assertNotEqual(old_binding['input_sha256'], self.row()['binding']['input_sha256'])
        self.approve()
        self.pointer.write_text('Now an unpinned change to an actual source dependency.\n')
        self.assertEqual(self.row()['state'], 'blocked')
        self.assertIn('input_hash_mismatch:context-pointer', self.row()['reasons'])

    def test_missing_or_tampered_explicit_input_blocks_even_with_approved_receipts(self):
        self.approve()
        original_bytes = self.source.read_bytes()
        self.source.unlink()
        self.assertEqual(self.row()['state'], 'blocked')
        self.assertIn('input_missing:source', self.row()['reasons'])
        self.source.write_bytes(original_bytes + b'Unpinned added statement.\n')
        self.assertEqual(self.row()['state'], 'blocked')
        self.assertIn('input_hash_mismatch:source', self.row()['reasons'])

    def test_changed_prerequisite_review_invalidates_downstream_result(self):
        self.approve()
        child = self.new_task('compose-after-date', 'narrative')
        child['depends_on'] = ['check-date']
        self.data['tasks'].append(child)
        self.approve('compose-after-date')
        before = copy.deepcopy(self.row('compose-after-date')['binding'])
        review = self.read_receipt('review')
        review['rationale'] = 'Revised independent rationale for the same bounded finding.'
        self.save_receipt('review', review)
        self.assertEqual(self.row()['state'], 'approved')
        self.assertEqual(self.row('compose-after-date')['state'], 'blocked')
        after = self.row('compose-after-date')['binding']
        self.assertEqual(before['context_sha256'], after['context_sha256'])
        self.assertNotEqual(before['dependency_sha256'], after['dependency_sha256'])

    def test_narrative_and_review_bind_all_own_sections_and_their_gaps(self):
        for section in ('narrative', 'review'):
            with self.subTest(section=section):
                self.task()['section'] = section
                self.task().update(result_ref=None, review_ref=None)
                self.cell('wp-one', section)['gaps'] = [
                    {'id': 'composition-limit', 'text': 'Keep unsupported chronology and identities unknown.'}]
                self.approve()
                original = copy.deepcopy(self.data)
                contexts = self.row()['binding']['context_sha256']
                self.assertEqual(set(contexts), {'wp-one/' + s for s in J.SECTIONS} |
                                 {'journey/scope', 'journey/sources'})
                self.assertEqual(self.read_receipt('result')['preserved_gap_ids'], ['composition-limit'])
                for changed_section in J.SECTIONS:
                    self.data = copy.deepcopy(original)
                    self.cell('wp-one', changed_section)['gaps'].append(
                        {'id': 'new-limit', 'text': 'New uncertainty in ' + changed_section})
                    with self.subTest(changed_section=changed_section):
                        self.assertEqual(self.row()['state'], 'blocked')
                        self.assertIn('New uncertainty in ' + changed_section, J.render(self.board()))
                self.data = original

    def test_narrative_cannot_omit_its_own_required_gap_from_receipt(self):
        self.task()['section'] = 'narrative'
        self.cell('wp-one', 'narrative')['gaps'] = [
            {'id': 'composition-limit', 'text': 'Composition must retain the remaining limits.'}]
        self.approve()
        payload = self.read_receipt('result')
        payload['preserved_gap_ids'] = []
        self.save_receipt('result', payload)
        self.assertEqual(self.row()['state'], 'blocked')

    def test_v1_receipts_are_not_v2_results_or_reviews(self):
        self.approve()
        original = copy.deepcopy(self.data)
        result = self.read_receipt('result')
        review = self.read_receipt('review')
        for kind, payload in [('result', result), ('review', review)]:
            with self.subTest(kind=kind):
                self.data = copy.deepcopy(original)
                changed = copy.deepcopy(payload)
                changed['protocol'] = 'journey-task-' + kind + '-v1'
                self.save_receipt(kind, changed)
                self.assertEqual(self.row()['state'], 'blocked')
                self.save_receipt(kind, payload)

    def test_v1_dispatch_retains_full_unit_binding_and_approval_does_not_migrate(self):
        self.use_v1()
        self.approve()
        binding = self.row()['binding']
        self.assertIn('unit_sha256', binding)
        self.assertNotIn('context_sha256', binding)
        self.assertEqual(self.read_receipt('result')['protocol'], 'journey-task-result-v1')
        previous_summary = self.cell('wp-one', 'images')['summary']
        self.cell('wp-one', 'images')['summary'] = 'Unrelated photo change still invalidates a v1 unit receipt.'
        self.assertEqual(self.row()['state'], 'blocked')
        self.cell('wp-one', 'images')['summary'] = previous_summary
        self.assertEqual(self.row()['state'], 'approved')
        self.data.update(protocol='journey-research-board-v2', template_id='journey-research-v2',
                         template_sha256=J.file_hash(J.TEMPLATE_V2), schema_sha256=J.file_hash(J.CONTRACT_V2))
        self.task()['context_refs'] = []
        self.assertEqual(self.row()['state'], 'blocked')
        self.assertIn('invalid_result_binding_or_shape', self.row()['reasons'])

    def test_prepare_v2_keeps_v1_history_immutable_and_clears_approvals_and_claims(self):
        self.use_v1()
        self.task()['claim'] = {'agent_id': 'synthetic-researcher',
                                'claimed_at': '2026-10-21T00:00:00+00:00',
                                'expires_at': '2099-01-01T00:00:00+00:00'}
        self.approve()
        pending = self.new_task('pending-photo', 'images')
        pending.pop('context_refs')
        pending['claim'] = copy.deepcopy(self.task()['claim'])
        self.data['tasks'].append(pending)
        original = copy.deepcopy(self.data)
        before_files = {p.name: p.read_bytes() for p in self.root.iterdir()}
        with patch('socket.socket', side_effect=AssertionError('network')) as network, \
                patch.object(Path, 'write_text', side_effect=AssertionError('write')) as writes:
            prepared = J.prepare_v2(self.data, self.root)
            board = J.project(prepared, self.root)
        network.assert_not_called()
        writes.assert_not_called()
        self.assertEqual(self.data, original)
        self.assertEqual(before_files, {p.name: p.read_bytes() for p in self.root.iterdir()})
        self.assertEqual(prepared['protocol'], 'journey-research-board-v2')
        self.assertEqual(prepared['template_sha256'], J.file_hash(J.TEMPLATE_V2))
        self.assertEqual(prepared['schema_sha256'], J.file_hash(J.CONTRACT_V2))
        self.assertEqual(prepared['units'], original['units'])
        self.assertEqual(prepared['artifacts'], original['artifacts'])
        self.assertTrue(any(a['kind'] == 'task-review' for a in prepared['artifacts']))
        self.assertIn(J.digest(original), prepared['limits'][-1])
        for task in prepared['tasks']:
            self.assertIsNone(task['claim'])
            self.assertIsNone(task['result_ref'])
            self.assertIsNone(task['review_ref'])
            self.assertEqual(task['context_refs'], [])
        self.assertTrue(all(t['state'] == 'todo' for t in board['tasks']))
        date = next(t for t in board['tasks'] if t['id'] == 'check-date')
        self.assertEqual(set(date['binding']['context_sha256']), {
            'wp-one/chronology', 'wp-one/scope', 'wp-one/sources', 'journey/scope', 'journey/sources'})
        self.assertFalse(board['publication_authorized'])
        self.assertEqual(board['effects'], {'network_calls': 0, 'provider_calls': 0, 'canonical_writes': 0})
        self.assertEqual(self.row()['state'], 'approved')

    def test_prepare_v2_rejects_unknown_protocol_and_repeated_preparation_without_effects(self):
        original = copy.deepcopy(self.data)
        unknown = copy.deepcopy(self.data)
        unknown['protocol'] = 'journey-research-board-v900'
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}
        with patch('socket.socket', side_effect=AssertionError('network')) as network, \
                patch.object(Path, 'write_text', side_effect=AssertionError('write')) as writes:
            for data in (self.data, unknown):
                with self.subTest(protocol=data['protocol']), self.assertRaises(ValueError):
                    J.prepare_v2(data, self.root)
        network.assert_not_called()
        writes.assert_not_called()
        self.assertEqual(self.data, original)
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.root.iterdir()})

    def test_prepare_v2_cli_emits_a_raw_dossier_and_preserves_v1_file_and_receipts(self):
        self.use_v1()
        self.approve()
        path = self.root / 'v1-dossier.json'
        path.write_text(json.dumps(self.data))
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}
        output, errors = io.StringIO(), io.StringIO()
        with patch('socket.socket', side_effect=AssertionError('network')) as network, \
                patch.object(Path, 'write_text', side_effect=AssertionError('write')) as writes, \
                contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            status = J.main(['--dossier', str(path), '--prepare-v2'])
        self.assertEqual(status, 0)
        self.assertEqual(errors.getvalue(), '')
        prepared = json.loads(output.getvalue())
        self.assertEqual(prepared['protocol'], 'journey-research-board-v2')
        self.assertIsInstance(prepared['execution'], dict)
        self.assertIsInstance(prepared['artifacts'], list)
        self.assertIn('input_refs', prepared['tasks'][0])
        self.assertIsNone(prepared['tasks'][0]['result_ref'])
        self.assertNotIn('binding', prepared['tasks'][0])
        self.assertNotIn('progress', prepared)
        self.assertEqual(prepared['artifacts'], self.data['artifacts'])
        projected = J.project(prepared, self.root)
        self.assertEqual(projected['tasks'][0]['state'], 'todo')
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.root.iterdir()})
        network.assert_not_called()
        writes.assert_not_called()

    def test_prepare_v2_cli_rejects_markdown_unknown_protocol_and_double_prepare_without_effects(self):
        v2 = copy.deepcopy(self.data)
        self.use_v1()
        path = self.root / 'v1-dossier.json'
        path.write_text(json.dumps(self.data))
        v2_path = self.root / 'v2-dossier.json'
        v2_path.write_text(json.dumps(v2))
        unknown = copy.deepcopy(v2)
        unknown['protocol'] = 'journey-research-board-v900'
        unknown_path = self.root / 'unknown-dossier.json'
        unknown_path.write_text(json.dumps(unknown))
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}
        variants = [('--dossier', str(path), '--prepare-v2', '--format', 'markdown'),
                    ('--dossier', str(unknown_path), '--prepare-v2'),
                    ('--dossier', str(v2_path), '--prepare-v2'),
                    ('--dossier', str(unknown_path))]
        with patch('socket.socket', side_effect=AssertionError('network')) as network, \
                patch.object(Path, 'write_text', side_effect=AssertionError('write')) as writes:
            for args in variants:
                output, errors = io.StringIO(), io.StringIO()
                with self.subTest(args=args), contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
                    status = J.main(list(args))
                self.assertEqual(status, 2)
                self.assertEqual(output.getvalue(), '')
                self.assertIn('Journey board refused: ValueError', errors.getvalue())
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.root.iterdir()})
        network.assert_not_called()
        writes.assert_not_called()

    def test_read_only_v2_projection_and_render_have_no_external_effects(self):
        self.approve()
        self.data['tasks'].append(self.new_task('check-photo', 'images'))
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}
        with patch('socket.socket', side_effect=AssertionError('network')), \
                patch.object(Path, 'write_text', side_effect=AssertionError('write')):
            board = self.board()
            rendered = J.render(board)
        self.assertIn('Bound planning contexts:', rendered)
        self.assertIn('Arrival date remains unknown.', rendered)
        self.assertEqual(board['effects'], {'network_calls': 0, 'provider_calls': 0, 'canonical_writes': 0})
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.root.iterdir()})


if __name__ == '__main__':
    unittest.main()
