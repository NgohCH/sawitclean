import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type GuideItem, type GuidePhase, chosenGuide, countLine, earlierPhase, itemPlace, itemsLeft, nextPhase, phaseMark, sideNote } from './guide.ts';
import { afterSetupHref } from './projectSetup.ts';
import { parseProjectHash, projectTabs, splitTabs } from './ui/projectTabs.ts';

const item = (o: Partial<GuideItem> = {}): GuideItem => ({ key: 'tasks', text: 'Work', kind: 'auto', required: false, document: null, documentState: null, state: 'open', reason: null, ...o });
const phase = (items: GuideItem[]): GuidePhase => ({ key: 'planning', label: 'Planning', items });

test('the count leaves out what is not needed', () => {
  const p = phase([item({ state: 'done' }), item({ state: 'done' }), item(), item({ state: 'not_needed' })]);
  assert.equal(countLine(p), 'Planning: 2 of 3 done');
  assert.equal(itemsLeft(p), '1 item is still open. You can go on.');
  assert.equal(itemsLeft(phase([item(), item()])), '2 items are still open. You can go on.');
  assert.equal(itemsLeft(phase([item({ state: 'done' }), item({ state: 'not_needed' })])), null);
  assert.equal(countLine(phase([item({ state: 'not_needed' })])), 'Planning: nothing to do');
});

const four: GuidePhase[] = (['initiating', 'planning', 'executing', 'closing'] as const).map((key) => ({ key, label: key, items: [] }));
test('phases: which are behind, which is open, and where the project can go', () => {
  assert.deepEqual(four.map((p) => phaseMark(four, p.key, 'planning')), ['done', 'current', 'later', 'later']);
  assert.equal(nextPhase(four, 'planning')?.key, 'executing');
  assert.equal(nextPhase(four, 'closing'), null);
  // Back only as far as the project's own state allows: moving further would change nothing.
  assert.equal(earlierPhase(four, 'closing', 'executing')?.key, 'executing');
  assert.equal(earlierPhase(four, 'executing', 'executing'), null);
  assert.equal(earlierPhase(four, 'initiating', 'initiating'), null);
});

test('every automatic item leads to the place that settles it', () => {
  const at = (key: string) => itemPlace(item({ key }), 'p')?.href;
  assert.equal(itemPlace(item({ key: 'doc.charter', document: 'charter' }), 'p')?.href, '#/projects/p/documents/charter');
  assert.deepEqual(['roles', 'tasks', 'milestones', 'risks', 'budget', 'on_track', 'resources', 'estimates'].map(at), ['people', 'work', 'work', 'proposals', 'resources', 'work', 'resources', 'work'].map((t) => `#/projects/p/${t}`));
  assert.deepEqual(['open_items', 'lessons', 'closed'].map(at), Array(3).fill('#/projects/p/closing'));
  assert.equal(itemPlace(item({ key: 'handover', kind: 'manual' }), 'p'), null);
});

test('what stands beside an item says who ticks it', () => {
  assert.equal(sideNote(item()), 'Kainow ticks this');
  assert.equal(sideNote(item({ kind: 'monthly' })), 'Every month');
  assert.equal(sideNote(item({ kind: 'manual' })), null);
  assert.equal(sideNote(item({ document: 'charter', documentState: 'waiting' })), 'Waiting for approval');
  assert.equal(sideNote(item({ document: 'charter', documentState: 'approved', state: 'done' })), null);
  assert.equal(sideNote(item({ state: 'not_needed', reason: 'No suppliers' })), 'No suppliers');
});

test('the guide is suggested in the setup guide and to a first-time Project Manager', () => {
  assert.equal(chosenGuide(null, { guided: true, newToThis: false }), 'simplified');
  assert.equal(chosenGuide(null, { guided: false, newToThis: true }), 'simplified');
  assert.equal(chosenGuide(null, { guided: false, newToThis: false }), 'off');
  assert.equal(chosenGuide('off', { guided: true, newToThis: true }), 'off', 'a choice made stays');
});

test('Finish setup opens the PM guide of a guided project, else the Overview', () => {
  assert.equal(afterSetupHref({ id: 'p', guide: { mode: 'simplified' } }), '#/projects/p/guide');
  assert.equal(afterSetupHref({ id: 'p', guide: null }), '#/projects/p');
  assert.equal(afterSetupHref({ id: 'p' }), '#/projects/p');
});

test('PM guide is the second tab, in the main row, of a guided project for its PM and Deputies only', () => {
  const ctx = { roles: ['pm'], isAdmin: false, contentAllowed: true, inspectDeleted: false, status: 'active' as const, closingNeeded: false, deadlineReview: false, mayViewAi: false, waiting: 0, overdue: 0 };
  for (const role of ['pm', 'deputy_pm']) {
    const tabs = projectTabs({ ...ctx, roles: [role], guided: true });
    assert.deepEqual([tabs[1].key, tabs[1].text], ['guide', 'PM guide']);
    assert.equal(splitTabs(tabs, false).main[1].key, 'guide');
    assert.ok(!projectTabs({ ...ctx, roles: [role], guided: false }).some((t) => t.key === 'guide'));
  }
  for (const role of ['owner', 'sponsor', 'member']) assert.ok(!projectTabs({ ...ctx, roles: [role], guided: true }).some((t) => t.key === 'guide'), role);
  assert.ok(!projectTabs({ ...ctx, roles: [], isAdmin: true, guided: true }).some((t) => t.key === 'guide'));
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  assert.deepEqual(parseProjectHash(`#/projects/${id}/guide`), { projectId: id, tab: 'guide', itemId: undefined });
});
