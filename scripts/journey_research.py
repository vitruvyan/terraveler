#!/usr/bin/env python3
"""Read-only journey research board. No research execution, purchases or writes."""
from __future__ import annotations

import argparse
from collections import Counter
import copy
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sys

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parent.parent
SECTIONS = ('scope', 'itinerary', 'chronology', 'sources', 'populations', 'images', 'narrative', 'review')
CONTRACT = ROOT / 'contracts/journey-research-v1.schema.json'
TEMPLATE = ROOT / 'contracts/journey-research-v1.template.json'
CONTRACT_V2 = ROOT / 'contracts/journey-research-v2.schema.json'
TEMPLATE_V2 = ROOT / 'contracts/journey-research-v2.template.json'
MAX_BYTES = 2_000_000
TERMINAL = ('approved', 'documented_gap')


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def read_json(path):
    size = path.stat().st_size
    if not path.is_file() or size > MAX_BYTES:
        raise ValueError('JSON exceeds byte limit')
    return json.loads(path.read_text())


def file_hash(path):
    size = path.stat().st_size
    if not path.is_file() or size > MAX_BYTES:
        raise ValueError('Artifact exceeds byte limit')
    return hashlib.sha256(path.read_bytes()).hexdigest()


def local_path(root, relative):
    raw = Path(relative)
    if raw.is_absolute() or '..' in raw.parts or not raw.parts:
        raise ValueError('Artifact must be a repository-relative path without traversal')
    path = (root / raw).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError('Artifact escapes the declared root')
    return path


def validate_structure(data, schema):
    errors = sorted(Draft202012Validator(schema).iter_errors(data), key=lambda e: str(list(e.path)))
    if errors:
        error = errors[0]
        raise ValueError('Invalid journey contract at ' + '/'.join(map(str, error.path)) + ': ' + error.validator)


def definition_schema(schema, name):
    return {'$ref': '#/$defs/' + name, '$defs': schema['$defs']}


def contract_paths(data):
    if not isinstance(data, dict):
        raise ValueError('Journey dossier must be an object')
    protocol = data.get('protocol')
    if protocol == 'journey-research-board-v1':
        return CONTRACT, TEMPLATE
    if protocol == 'journey-research-board-v2':
        return CONTRACT_V2, TEMPLATE_V2
    raise ValueError('Unsupported journey board protocol')


def context_refs(task, units, journey_id):
    """Compute mandatory contexts before adding optional declared sections."""
    unit_id = task['unit_id']
    refs = {(unit_id, task['section']), (unit_id, 'scope'), (unit_id, 'sources'),
            (journey_id, 'scope'), (journey_id, 'sources')}
    if task['section'] in ('narrative', 'review'):
        refs.update((unit_id, section) for section in SECTIONS)
    for ref in task['context_refs']:
        if ref['unit_id'] not in units:
            raise ValueError('Unknown task context unit')
        refs.add((ref['unit_id'], ref['section']))
    return sorted(refs)


def context_digest(unit, section, artifacts):
    cell = unit['sections'][section]
    # These are pinned planning pointers. Actual source reads must be declared
    # as task input_refs; context alone never asserts their availability/truth.
    return digest({'unit_identity': {k: unit[k] for k in ('id', 'kind', 'label', 'legacy_id')},
                   'cell': cell, 'material_pins': {ref: artifacts[ref] for ref in cell['material_refs']}})


def prepare_v2(data, root=ROOT):
    """Prepare a separate v2 plan, never translate an existing approval."""
    if not isinstance(data, dict) or data.get('protocol') != 'journey-research-board-v1':
        raise ValueError('Preparing v2 requires a v1 dossier')
    project(data, root)
    prepared = copy.deepcopy(data)
    prepared.update(protocol='journey-research-board-v2', template_id='journey-research-v2',
                    template_sha256=file_hash(TEMPLATE_V2), schema_sha256=file_hash(CONTRACT_V2))
    for task in prepared['tasks']:
        task.update(context_refs=[], result_ref=None, review_ref=None, claim=None)
    prepared['limits'].append('Prepared from v1 dossier digest ' + digest(data) +
        '. All receipt artifact records remain as history, but no approval or claim was migrated. '
        'Additional context_refs need operator selection before assigning work; mandatory contexts are computed by the planner.')
    project(prepared, root)
    return prepared


def project(data, root=ROOT, *, now=None):
    """Derive progress/readiness, never accept caller-authored completion flags.

    Reviewer identities are declared procedural evidence, not authenticated
    principals. This local board grants no review or publication authority.
    """
    root = Path(root)
    contract, template = contract_paths(data)
    version2 = data['protocol'] == 'journey-research-board-v2'
    schema = read_json(contract)
    validate_structure(data, schema)
    if data['template_sha256'] != file_hash(template) or data['schema_sha256'] != file_hash(contract):
        raise ValueError('Template version/digest mismatch')
    now = now or datetime.now(timezone.utc)
    units = {u['id']: u for u in data['units']}
    tasks = {t['id']: t for t in data['tasks']}
    artifacts = {a['id']: a for a in data['artifacts']}
    for label, rows, index in [('unit', data['units'], units), ('task', data['tasks'], tasks), ('artifact', data['artifacts'], artifacts)]:
        if len(rows) != len(index):
            raise ValueError('Duplicate ' + label + ' ID')
    if sum(u['kind'] == 'journey' for u in units.values()) != 1:
        raise ValueError('Exactly one journey unit is required')
    journey_unit_id = next(u['id'] for u in units.values() if u['kind'] == 'journey')
    if len({u['legacy_id'] for u in units.values() if u['kind'] == 'waypoint'}) != sum(u['kind'] == 'waypoint' for u in units.values()):
        raise ValueError('Duplicate legacy waypoint identity')
    for unit in units.values():
        for cell in unit['sections'].values():
            if any(ref not in artifacts for ref in cell['material_refs']):
                raise ValueError('Unknown section artifact')
            if len(set(g['id'] for g in cell['gaps'])) != len(cell['gaps']):
                raise ValueError('Duplicate section gap ID')
    for task in tasks.values():
        if task['unit_id'] not in units or any(ref not in artifacts for ref in task['input_refs']):
            raise ValueError('Unknown task unit/input')
        if any(ref not in tasks or ref == task['id'] for ref in task['depends_on']):
            raise ValueError('Unknown/self task dependency')
        for field, kind in [('result_ref', 'task-result'), ('review_ref', 'task-review')]:
            if task[field] is not None and (task[field] not in artifacts or artifacts[task[field]]['kind'] != kind):
                raise ValueError('Unknown or mistyped task receipt')
        if task['review_ref'] and not task['result_ref']:
            raise ValueError('Review without a result')
        if version2:
            context_refs(task, units, journey_unit_id)
    seen, visiting = set(), set()
    def visit(ident):
        if ident in visiting:
            raise ValueError('Cyclic task dependency')
        if ident in seen:
            return
        visiting.add(ident)
        for dep in tasks[ident]['depends_on']:
            visit(dep)
        visiting.remove(ident)
        seen.add(ident)
    for ident in tasks:
        visit(ident)
    availability = {}
    for ident, artifact in artifacts.items():
        path = local_path(root, artifact['path'])
        try:
            status = 'available' if file_hash(path) == artifact['sha256'] else 'hash_mismatch'
        except FileNotFoundError:
            status = 'missing'
        except (OSError, ValueError):
            status = 'unreadable'
        availability[ident] = {'status': status, 'kind': artifact['kind'], 'path': artifact['path']}
    states = {}
    def task_state(ident):
        if ident in states:
            return states[ident]
        task = tasks[ident]
        claim = task['claim']
        expires_at = None
        if claim:
            claimed_at = datetime.fromisoformat(claim['claimed_at'])
            expires_at = datetime.fromisoformat(claim['expires_at'])
            if claimed_at.tzinfo is None or expires_at.tzinfo is None or expires_at <= claimed_at or claimed_at > now:
                raise ValueError('Invalid task claim interval')
        reasons = []
        for dep in task['depends_on']:
            # An accepted unknown does not establish the prerequisite fact.
            if task_state(dep)['state'] != 'approved':
                reasons.append('dependency_not_approved:' + dep)
        for ref in task['input_refs']:
            if availability[ref]['status'] != 'available':
                reasons.append('input_' + availability[ref]['status'] + ':' + ref)
        state = 'blocked' if reasons else 'todo'
        result, revision_request = None, None
        task_sha = digest({k: v for k, v in task.items() if k not in ('result_ref', 'review_ref', 'claim')})
        dependency_digests = {dep: digest({'binding': states[dep]['binding'],
            'result_sha256': artifacts[tasks[dep]['result_ref']]['sha256'] if tasks[dep]['result_ref'] else None,
            'review_sha256': artifacts[tasks[dep]['review_ref']]['sha256'] if tasks[dep]['review_ref'] else None}) for dep in task['depends_on']}
        binding = {'journey_id': data['journey_id'], 'template_sha256': data['template_sha256'], 'schema_sha256': data['schema_sha256'], 'task_id': ident,
                   'task_sha256': task_sha, 'dependency_sha256': dependency_digests,
                   'input_sha256': {ref: artifacts[ref]['sha256'] for ref in task['input_refs']}}
        if version2:
            binding['context_sha256'] = {unit_id + '/' + section: context_digest(units[unit_id], section, artifacts)
                                         for unit_id, section in context_refs(task, units, journey_unit_id)}
        else:
            binding['unit_sha256'] = digest(units[task['unit_id']])
        gap_ids = sorted(g['id'] for g in units[task['unit_id']]['sections'][task['section']]['gaps'])
        if not reasons and task['result_ref']:
            ref = task['result_ref']
            if availability[ref]['status'] != 'available':
                reasons.append('result_' + availability[ref]['status'])
            else:
                try:
                    result = read_json(local_path(root, artifacts[ref]['path']))
                    validate_structure(result, definition_schema(schema, 'result'))
                    if any(result[k] != v for k, v in binding.items()) or sorted(result['preserved_gap_ids']) != gap_ids:
                        raise ValueError('Result bindings/gaps mismatch')
                    if task['claim'] and result['producer_id'] != task['claim']['agent_id']:
                        raise ValueError('Result producer differs from the claimant')
                    fields = task['output_fields']
                    if set(result['output']) != set(fields):
                        raise ValueError('Result fields mismatch')
                    for key, kind in fields.items():
                        value = result['output'][key]
                        if kind == 'text' and (not isinstance(value, str) or not value.strip() or len(value) > 4000):
                            raise ValueError('Invalid result text')
                        if kind == 'text-list' and (not isinstance(value, list) or len(value) > 12 or any(not isinstance(x, str) or not x.strip() or len(x) > 2000 for x in value)):
                            raise ValueError('Invalid result list')
                        if kind == 'boolean' and type(value) is not bool:
                            raise ValueError('Invalid result boolean')
                    if result['outcome'] == 'blocked':
                        state = 'blocked'; reasons.append('producer_reports_blocked')
                    else:
                        state = 'awaiting_review'
                except (ValueError, KeyError, TypeError):
                    reasons.append('invalid_result_binding_or_shape')
        if not reasons and task['review_ref']:
            ref = task['review_ref']
            if availability[ref]['status'] != 'available':
                reasons.append('review_' + availability[ref]['status'])
            else:
                try:
                    review = read_json(local_path(root, artifacts[ref]['path']))
                    validate_structure(review, definition_schema(schema, 'review'))
                    if (any(review[k] != v for k, v in binding.items()) or review['result_sha256'] != artifacts[task['result_ref']]['sha256']
                            or review['reviewer_id'] == result['producer_id'] or sorted(review['preserved_gap_ids']) != gap_ids):
                        raise ValueError('Review binding/independence mismatch')
                    if review['verdict'] == 'approved' and result['outcome'] != 'proposal':
                        raise ValueError('Gap cannot become an established fact')
                    if review['verdict'] == 'documented_gap' and result['outcome'] != 'documented_gap':
                        raise ValueError('Gap review needs a documented gap result')
                    state = 'awaiting_revision' if review['verdict'] == 'revise' else review['verdict']
                    if state == 'awaiting_revision':
                        revision_request = {'review_ref': ref, 'result_ref': task['result_ref'], 'rationale': review['rationale']}
                except (ValueError, KeyError, TypeError):
                    reasons.append('invalid_review_binding_or_independence')
        if reasons:
            state = 'blocked'
        elif state in ('todo', 'awaiting_revision') and claim:
            if now < expires_at:
                state = 'in_progress'
            elif state == 'todo':
                state = 'claim_expired'
        states[ident] = {'id': ident, 'unit_id': task['unit_id'], 'section': task['section'], 'state': state, 'reasons': reasons,
                         'worker_role': task['worker_role'], 'priority': task['priority'], 'objective': task['objective'],
                         'binding': binding, 'required_gap_ids': gap_ids, 'claim': claim, 'revision_request': revision_request}
        return states[ident]
    for ident in tasks:
        task_state(ident)
    rows = []
    for unit in units.values():
        cells = {}
        for section in SECTIONS:
            cell = unit['sections'][section]
            work = [states[t['id']] for t in tasks.values() if t['unit_id'] == unit['id'] and t['section'] == section]
            material = [availability[ref] for ref in cell['material_refs']]
            if not work:
                state = 'materials_collected' if any(m['status'] == 'available' and m['kind'] != 'legacy-atlas' for m in material) else 'not_started'
            elif all(t['state'] == 'approved' for t in work):
                state = 'reviewed_task_results'
            elif all(t['state'] in TERMINAL for t in work):
                state = 'reviewed_with_gaps'
            elif any(t['state'] == 'awaiting_review' for t in work):
                state = 'awaiting_review'
            elif any(t['state'] == 'in_progress' for t in work):
                state = 'in_progress'
            elif any(t['state'] == 'awaiting_revision' for t in work):
                state = 'awaiting_revision'
            elif any(t['state'] == 'blocked' for t in work):
                state = 'blocked'
            else:
                state = 'to_do'
            cells[section] = {'state': state, 'summary': cell['summary'], 'gaps': cell['gaps'], 'materials': cell['material_refs'],
                              'tasks': [t['id'] for t in work], 'section_certified_complete': False}
        rows.append({'id': unit['id'], 'kind': unit['kind'], 'label': unit['label'], 'legacy_id': unit['legacy_id'], 'sections': cells})
    eligible = sorted((s for s in states.values() if s['state'] in ('todo', 'claim_expired', 'awaiting_revision')), key=lambda s: (s['priority'], s['id']))
    return {'protocol': data['protocol'], 'journey_id': data['journey_id'], 'title': data['title'], 'as_of': data['as_of'],
            'template_id': data['template_id'], 'template_sha256': data['template_sha256'], 'dossier_sha256': digest(data),
            'execution': 'plan-only', 'publication_authorized': False, 'semantic_certification': False,
            'progress': {'tasks': dict(Counter(s['state'] for s in states.values())), 'sections': dict(Counter(c['state'] for row in rows for c in row['sections'].values())),
                         'meaning': 'Counts of bounded tasks/materials; no historical completeness percentage.'},
            'next_tasks': [s | {'contract': tasks[s['id']]} for s in eligible if s['worker_role'] == 'researcher' and s['state'] != 'awaiting_revision'][:5],
            'revision_tasks': [s | {'contract': tasks[s['id']]} for s in eligible if s['worker_role'] == 'researcher' and s['state'] == 'awaiting_revision'][:5],
            'editor_tasks': [s | {'contract': tasks[s['id']]} for s in eligible if s['worker_role'] == 'human-editor'],
            'tasks': list(states.values()), 'units': rows, 'artifacts': availability,
            'limits': data['limits'], 'effects': {'network_calls': 0, 'provider_calls': 0, 'canonical_writes': 0}}


def render(board):
    lines = ['# ' + board['title'] + ' — research board', '', 'Private planning snapshot as of ' + board['as_of'] + '.',
             'No publication authorization or certification of historical completeness. Legacy records retain their original identity.', '',
             'Template: ' + board['template_id'], '', '## Coverage', '', '| Unit | ' + ' | '.join(SECTIONS) + ' |', '|---|' + '---|' * len(SECTIONS)]
    for unit in board['units']:
        lines.append('| ' + unit['id'] + ' — ' + unit['label'].replace('|', '\\|') + ' | ' + ' | '.join(unit['sections'][s]['state'] for s in SECTIONS) + ' |')
    lines += ['', '## Next bounded researcher tasks', '']
    for task in board['next_tasks'] + board['revision_tasks']:
        contract = task['contract']
        lines += ['### ' + task['id'], '', contract['objective'], '', '- Scope: ' + task['unit_id'] + ' / ' + task['section'],
                  '- Input artifacts: ' + ', '.join(contract['input_refs']), '- Deliver exactly: ' + ', '.join(contract['output_fields']),
                  '- Acceptance: ' + '; '.join(contract['acceptance']), '- Stop: ' + '; '.join(contract['stop_conditions']),
                  '- Maximum source reads: ' + str(contract['max_source_reads']) + '; new paid calls authorized by this board: 0.', '']
        if 'context_sha256' in task['binding']:
            lines += ['Bound planning contexts: ' + ', '.join(task['binding']['context_sha256']) + '.', '']
        if task['revision_request']:
            request = task['revision_request']
            lines += ['Reviewer requests revision (' + request['review_ref'] + '): ' + request['rationale'], '']
    lines += ['## Human editorial decisions', '']
    lines.extend('- ' + t['id'] + ': ' + t['objective'] for t in board['editor_tasks'])
    lines += ['', '## Task status and blockers', '']
    lines.extend('- ' + t['id'] + ': ' + t['state'] + (' — ' + ', '.join(t['reasons']) if t['reasons'] else '') for t in board['tasks'])
    lines += ['', '## Pinned gaps and inherited limits', '']
    for unit in board['units']:
        for section, cell in unit['sections'].items():
            lines.extend('- ' + unit['id'] + '/' + section + '/' + gap['id'] + ': ' + gap['text'] for gap in cell['gaps'])
    lines.extend('- ' + limitation for limitation in board['limits'])
    lines += ['', '## Artifact availability', '']
    lines.extend('- ' + key + ': ' + value['status'] + ' (' + value['kind'] + ')' for key, value in board['artifacts'].items())
    return '\n'.join(lines) + '\n'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dossier', type=Path, required=True)
    parser.add_argument('--format', choices=('json', 'markdown'), default='json')
    parser.add_argument('--prepare-v2', action='store_true', help='Print a separate v2 plan without transferring approvals or claims')
    args = parser.parse_args(argv)
    try:
        if args.prepare_v2:
            if args.format != 'json':
                raise ValueError('Preparing a v2 dossier requires JSON format')
            print(json.dumps(prepare_v2(read_json(args.dossier)), ensure_ascii=False, indent=2))
            return 0
        board = project(read_json(args.dossier))
        print(render(board) if args.format == 'markdown' else json.dumps(board, ensure_ascii=False, indent=2), end='\n' if args.format == 'json' else '')
    except (OSError, ValueError, KeyError, TypeError) as error:
        print('Journey board refused: ' + type(error).__name__, file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
