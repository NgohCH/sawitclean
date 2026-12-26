import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCUMENT_KEYS, PHASES } from './catalogue';
import { GUIDE_ITEMS, type GuideItem, currentPhase, itemState, itemsFor, suggestedPhase } from './guide-items';

const item = (key: string): GuideItem => GUIDE_ITEMS.find((i) => i.key === key) as GuideItem;

test('16 items in Simplified and 36 in Complete, by phase', () => {
  const counts = (mode: 'simplified' | 'complete') => PHASES.map((p) => itemsFor(mode).filter((i) => i.phase === p).length);
  assert.deepEqual(counts('simplified'), [2, 5, 4, 5]);
  assert.deepEqual(counts('complete'), [5, 12, 11, 8]);
  assert.equal(new Set(GUIDE_ITEMS.map((i) => i.key)).size, 36);
});

test('every document has its item, and what Kainow requires is what its own gates require', () => {
  assert.deepEqual(GUIDE_ITEMS.flatMap((i) => (i.document ? [i.document] : [])).sort(), [...DOCUMENT_KEYS].sort());
  for (const i of GUIDE_ITEMS) if (i.document) assert.deepEqual([i.key, i.kind], [`doc.${i.document}`, 'auto']);
  assert.deepEqual(GUIDE_ITEMS.filter((i) => i.required).map((i) => i.key), ['roles', 'open_items', 'closed']);
  assert.deepEqual(GUIDE_ITEMS.filter((i) => i.kind === 'monthly').map((i) => i.key).sort(), ['forecast', 'quality_checks', 'risk_review', 'scope_changes', 'spending', 'stakeholders_informed', 'status_report', 'team']);
});

test('the suggested phase follows the project', () => {
  assert.equal(suggestedPhase('draft', false), 'initiating');
  assert.equal(suggestedPhase('draft', true), 'planning');
  assert.equal(suggestedPhase('planned', false), 'planning');
  assert.equal(suggestedPhase('active', false), 'executing');
  assert.equal(suggestedPhase('closed', false), 'closing');
  assert.equal(suggestedPhase('deferred', true), null);
});

test('the current phase is the later of the suggested one and the one the PM chose', () => {
  assert.equal(currentPhase('planned', true, 'executing'), 'executing');
  assert.equal(currentPhase('active', true, 'planning'), 'executing');
  assert.equal(currentPhase('draft', false, null), 'initiating');
  assert.equal(currentPhase('deferred', true, 'executing'), 'executing');
  assert.equal(currentPhase('deferred', true, null), 'initiating');
});

test('where one item stands', () => {
  const none = { auto: false, stored: null, skipped: false, month: '2027-01' };
  const ticked = (month: string | null) => ({ state: 'ticked' as const, month });
  assert.equal(itemState(item('status_report'), { ...none, stored: ticked('2026-12') }), 'open');
  assert.equal(itemState(item('status_report'), { ...none, stored: ticked('2027-01') }), 'done');
  assert.equal(itemState(item('accepted'), none), 'open');
  assert.equal(itemState(item('accepted'), { ...none, stored: ticked(null) }), 'done');
  assert.equal(itemState(item('doc.charter'), { ...none, skipped: true }), 'not_needed');
  assert.equal(itemState(item('doc.charter'), { ...none, auto: true }), 'done');
  assert.equal(itemState(item('budget'), { ...none, stored: { state: 'not_needed', month: null } }), 'not_needed');
  assert.equal(itemState(item('budget'), { ...none, auto: true, stored: { state: 'not_needed', month: null } }), 'done');
});
