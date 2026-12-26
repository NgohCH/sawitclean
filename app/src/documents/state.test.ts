import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCUMENTS, PHASES, definition } from './catalogue';
import { documentState, emptySections, isSettled, startingBody } from './state';

test('nine documents, three of them simplified', () => {
  assert.equal(DOCUMENTS.length, 9);
  assert.deepEqual(DOCUMENTS.filter((d) => d.mode === 'simplified').map((d) => d.key), ['charter', 'scope', 'closing_report']);
  assert.equal(definition('acceptance')?.phase, 'executing');
  assert.equal(definition('acceptance')?.dueFrom, 'closing');
  assert.equal(definition('nothing'), undefined);
  assert.deepEqual(PHASES, ['initiating', 'planning', 'executing', 'closing']);
});

test('the templates have the headings of the spec, each with a hint and none twice', () => {
  const headings = (key: string) => definition(key)!.sections.map((s) => s.heading);
  assert.deepEqual(headings('charter'), ['Purpose', 'Objectives', 'In scope', 'Not in scope', 'Key people', 'Main milestones', 'Budget', 'Biggest risks', 'How we will know it succeeded']);
  assert.deepEqual(headings('scope'), ['Deliverables', 'Included', 'Not included', 'Acceptance criteria', 'Assumptions', 'Constraints']);
  assert.deepEqual(headings('closing_report'), ['Results against objectives', 'Acceptance', 'Final cost and dates', 'Unfinished work', 'Handover', 'Lessons']);
  for (const key of ['stakeholders', 'communications', 'quality', 'changes', 'procurement', 'acceptance']) assert.equal(headings(key).length, 4);
  for (const d of DOCUMENTS) {
    assert.equal(new Set(d.sections.map((s) => s.heading.toLowerCase())).size, d.sections.length);
    assert.ok(d.sections.every((s) => s.hint.length > 0));
  }
});

test('a starting body holds headings and filled text, never a hint or example', () => {
  const charter = definition('charter')!;
  const body = startingBody(charter.sections, { Purpose: 'Replace the portal.' });
  assert.match(body, /^## Purpose\n\nReplace the portal\.\n/);
  for (const s of charter.sections) {
    assert.ok(body.includes(`## ${s.heading}`));
    assert.ok(!body.includes(s.hint));
    if (s.example) assert.ok(!body.includes(s.example));
  }
});

test('filled text for a heading the template no longer has is left out', () => {
  assert.equal(startingBody([{ heading: 'Why', hint: 'x' }], { Purpose: 'Replace the portal.' }), '## Why\n');
});

test('empty sections: blank or removed headings count, case is ignored', () => {
  const s = [{ heading: 'Purpose', hint: 'x' }, { heading: 'Budget', hint: 'x' }, { heading: 'Risks', hint: 'x' }];
  assert.deepEqual(emptySections('## purpose\n\nText\n\n## Budget\n\n  \n', s), ['Budget', 'Risks']);
});

test('a section with only a sub-heading is empty; windows line ends and other headings do not confuse it', () => {
  const s = [{ heading: 'Purpose', hint: 'x' }, { heading: 'Budget', hint: 'x' }];
  assert.deepEqual(emptySections('## Purpose\r\n\r\n### Why\r\n\r\n## Extra\r\n\r\nText\r\n\r\n## Budget\r\n\r\n### Amount\r\n\r\n500\r\n', s), ['Purpose']);
});

test('state', () => {
  const base = { versions: 0, hasApproved: false, pending: false, skipped: false };
  assert.equal(documentState(base), 'not_started');
  assert.equal(documentState({ ...base, versions: 2 }), 'draft');
  assert.equal(documentState({ ...base, versions: 2, pending: true }), 'waiting');
  assert.equal(documentState({ ...base, versions: 3, hasApproved: true, pending: true }), 'approved');
  assert.equal(documentState({ ...base, versions: 1, skipped: true }), 'skipped');
});

test('settled means approved at least once, or skipped', () => {
  assert.equal(isSettled({ hasApproved: false, skipped: false }), false);
  assert.equal(isSettled({ hasApproved: true, skipped: false }), true);
  assert.equal(isSettled({ hasApproved: false, skipped: true }), true);
});

test('a heading that ends in # is found again in the text', () => {
  const sections = [{ heading: 'Order #', hint: '' }];
  assert.deepEqual(emptySections(startingBody(sections, { 'Order #': '12' }), sections), []);
});
