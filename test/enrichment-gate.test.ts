import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { gateRecord, gateTally } from '../lib/enrichmentGate';
import EnrichmentGate from '../components/desk/EnrichmentGate';
import { submissionNextStep, type DeskSubmission } from '../lib/deskPresentation';
import { ApprovalOutcomes } from '../components/desk/SourceGovernance';

const row = (verdict: string, findings: unknown, created_at = '2026-12-09T10:00:00Z') =>
  ({ actor: 'auto-publisher', action: 'enrichment-gate', verdict, findings, created_at });
const pass = row('would-publish', [['CHECK', 0, 'class_allowed:pass'], ['CHECK', 0, 'span_verified:pass'], ['MODE', 0, 'shadow'], ['DELIVERY', 0, '7']]);
const block = row('would-block', [['CHECK', 0, 'accepted_by_crew:pass'], ['CHECK', 0, 'stage_still_empty:fail:stage_filled'], ['CHECK', 0, 'brand_new_check:fail:failed-a+b'], ['MODE', 0, 'shadow']]);

test('a shadow pass says nothing was published', () => {
  const g = gateRecord([pass])!;
  assert.equal(g.outcome, 'would-publish'); assert.equal(g.mode, 'shadow'); assert.equal(g.failed, 0);
  assert.match(g.headline, /would have published/); assert.match(g.explanation, /Nothing was published/);
});

test('a block names each failed check and keeps one it does not know', () => {
  const g = gateRecord([pass, block])!;
  assert.equal(g.outcome, 'would-block'); assert.equal(g.failed, 2);
  assert.match(g.explanation, /2 of 3 checks failed/);
  const html = renderToStaticMarkup(React.createElement(EnrichmentGate, { gate: g }));
  assert.match(html, /The field on the stage is still empty/); assert.match(html, /stage_filled/);
  assert.match(html, /brand_new_check/); assert.match(html, /failed-a\+b/);
});

test('no gate row, or a verdict the gate does not write, shows nothing', () => {
  assert.equal(gateRecord([]), null); assert.equal(gateRecord(null), null);
  assert.equal(gateRecord([row('approve', [])]), null);
  assert.equal(gateRecord([{ actor: 'x', action: 'verdict', verdict: 'would-publish', findings: [], created_at: '' }]), null);
  assert.equal(renderToStaticMarkup(React.createElement(EnrichmentGate, { gate: null })), '');
});

test('malformed findings never read as passed checks', () => {
  const g = gateRecord([row('would-block', [['CHECK', 0, 'x'], ['CHECK', 0, 7], 'nonsense', ['CHECK', 0, ':pass']])])!;
  assert.equal(g.checks.length, 0); assert.equal(g.mode, null);
  assert.match(g.explanation, /did not record which check failed/);
});

test('the tally counts what the gate ruled across a queue', () => {
  assert.equal(gateTally([{ audit: [] }]), null);
  const t = gateTally([{ audit: [pass] }, { audit: [block] }, { audit: [pass] }, { audit: [] }])!;
  assert.equal(t.total, 3); assert.match(t.line, /would have published 2, would have held back 1/);
});

test('an approved idea is said to have created and published nothing', () => {
  const idea = { id: 115, type: 'content-suggestion', target_voyage: 'cortes', status: 'approved', carta_version: '0.9', created_at: '', payload: {}, contributor: null, audit: [], reviews: [], escalated: false } as DeskSubmission;
  assert.match(submissionNextStep(idea), /nothing was created or published/);
});

test('an approval that is not in force is announced as an alert with the backend note', () => {
  const html = renderToStaticMarkup(React.createElement(ApprovalOutcomes, { outcomes: [
    { id: 1, target: 'https://archive.org/details/x', inForce: false, note: 'Recorded as link_only.' },
    { id: 2, target: '', inForce: true, note: 'In force as item_verified.' },
  ] }));
  assert.match(html, /role="alert"[^>]*>.*archive\.org.*Approved, but nothing will be read.*Recorded as link_only\./s);
  assert.match(html, /role="status"[^>]*>.*Proposal #2.*Approved and in force/s);
  assert.equal(renderToStaticMarkup(React.createElement(ApprovalOutcomes, { outcomes: [] })), '');
});

test('a stage enrichment is not asked for a second review it does not need', () => {
  const e = { id: 421, type: 'waypoint-enrichment', target_voyage: 'cortes', status: 'human-review', carta_version: '0.9', created_at: '', payload: { meta: { enrichment: { class: 'image' } } }, contributor: null, audit: [], reviews: [], escalated: false } as DeskSubmission;
  assert.match(submissionNextStep(e), /your approval is the only step left/);
  assert.match(submissionNextStep({ ...e, payload: {} }), /dossier needs attention/);
});
