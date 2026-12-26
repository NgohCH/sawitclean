import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comparison, Group, Item } from './api.ts';
import { setSampleRoute } from './api.ts';
import { type Draft, basedOnText, carryDrafts, choiceOf, combinedForm, combinedOf, comparisonLine, firstChoice, foundNothing, holdGroups, keepText, mayLookForRepeats, refusalText, rowsOf, savedDue, settleBody, settledText, tallyText } from './proposalGroups.ts';

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id, position: 0, kind: 'decision', text: `Wording ${id}`, owner: null, due: null, dueEvent: null, alternatives: [],
  dueReading: { state: 'needs_date', earliest: null, latest: null, event: null, reason: null, note: null, usedMeetingDate: false },
  reviewerDue: null, quote: id, quoteStart: 0, quoteEnd: 1, quoteMatches: 1, chosenOccurrence: null, rejectReason: null, reviewStatus: 'pending', record: null,
  approvedWithoutRecord: false, editId: null, alsoSaid: [], ...over,
});
const group = (memberIds: string[], over: Partial<Group> = {}): Group => ({
  id: `g-${memberIds[0]}`, kind: 'decision', method: 'ai', mayDisagree: false, memberIds, anchorId: memberIds[memberIds.length - 1], combined: { text: 'All of it', owner: 'Mei', due: null }, ...over,
});
const items = ['a', 'b', 'c', 'd', 'e'].map((id) => item(id));

test('a group is one row at its first member, and its members are nowhere else in the list', () => {
  const g = group(['b', 'd']);
  assert.deepEqual(rowsOf(items, [g]), [{ item: items[0] }, { group: g, members: [items[1], items[3]] }, { item: items[2] }, { item: items[4] }]);
  assert.deepEqual(rowsOf(items, []), items.map((i) => ({ item: i })));
});

test('two groups lying through each other each stand at their own first member', () => {
  const [g, h] = [group(['a', 'd']), group(['b', 'c', 'e'])];
  assert.deepEqual(rowsOf(items, [h, g]), [{ group: g, members: [items[0], items[3]] }, { group: h, members: [items[1], items[2], items[4]] }]);
});

test('a group with fewer than two proposals on the page hides none of them', () => {
  assert.deepEqual(rowsOf(items.slice(0, 2), [group(['b', 'gone'])]), [{ item: items[0] }, { item: items[1] }]);
});

test('the counts add the groups only when there are any', () => {
  assert.equal(tallyText({ pending: 196, approved: 0, rejected: 0 }, 31), '196 to review, 0 approved, 0 rejected · 31 groups of repeats');
  assert.equal(tallyText({ pending: 3, approved: 1, rejected: 2 }, 1), '3 to review, 1 approved, 2 rejected · 1 group of repeats');
  assert.equal(tallyText({ pending: 3, approved: 1, rejected: 2 }, 0), '3 to review, 1 approved, 2 rejected');
});

test('the combined wording is chosen beforehand, but never when the mentions may disagree or when there is none', () => {
  assert.equal(firstChoice(group(['a', 'b'])), 'combined');
  assert.equal(firstChoice(group(['a', 'b'], { mayDisagree: true })), null);
  assert.equal(firstChoice(group(['a', 'b'], { combined: null })), null);
});

test('a group by wording offers no combined wording and chooses nothing: "will" and "will not" can stand together', () => {
  const g = group(['a', 'b'], { method: 'wording' });
  assert.equal(combinedOf(g), null);
  assert.equal(firstChoice(g), null);
  assert.equal(combinedOf(group(['a', 'b'], { mayDisagree: true })), null);
});

test('the button says how many are rejected', () => {
  assert.equal(keepText(4), 'Keep this one, reject the other 3');
  assert.equal(keepText(2), 'Keep this one, reject the other one');
});

test('what is said after keeping one: what was kept, what was rejected, and that it still waits', () => {
  assert.equal(settledText(5, 4), 'Kept proposal 5, which is still to review. The other 3 were rejected as repeats of it.');
  assert.equal(settledText(5, 2), 'Kept proposal 5, which is still to review. The other one was rejected as a repeat of it.');
});

test('the comparison in one line; when nothing was compared its note stands alone', () => {
  const line = (c: Partial<Comparison>) => comparisonLine({ state: 'done', method: 'ai', note: null, found: true, ...c });
  assert.equal(line({ state: 'none', method: null }), null);
  assert.equal(line({ state: 'looking', method: null }), 'Looking for repeats');
  assert.equal(line({}), null);
  assert.equal(line({ method: 'wording', note: 'the AI allowance is used up.' }), 'Compared by wording only: the AI allowance is used up.');
  assert.equal(line({ method: null, note: 'the request could not be queued.' }), 'The request could not be queued.');
});

test('nothing found is said only when the latest search was made, found nothing, and no group is shown', () => {
  const done: Comparison = { state: 'done', method: 'ai', note: null, found: false };
  assert.equal(foundNothing(done, []), true);
  assert.equal(foundNothing({ ...done, method: 'wording', note: 'x' }, []), true);
  assert.equal(foundNothing({ ...done, found: true }, []), false, 'its groups were settled or ended');
  assert.equal(foundNothing({ ...done, method: null, note: 'x' }, []), false);
  assert.equal(foundNothing({ ...done, state: 'looking', method: null }, []), false);
  assert.equal(foundNothing({ ...done, state: 'none', method: null }, []), false);
  assert.equal(foundNothing(done, [group(['a', 'b'])]), false);
});

test('while a form is open, groups that arrive wait and those on the page stay as they are now', () => {
  const [old, arrived] = [group(['a', 'b']), group(['c', 'd'])];
  const done: Comparison = { state: 'done', method: 'ai', note: null, found: true };
  const looking: Comparison = { state: 'looking', method: null, note: null, found: false };
  const was = { items, groups: [old], comparison: looking };
  assert.deepEqual(holdGroups(was, { items, groups: [arrived], comparison: done }, null), { items, groups: [old], comparison: looking });
  // What was decided or changed is shown at once.
  const smaller = { ...old, combined: null };
  assert.deepEqual(holdGroups(was, { items, groups: [smaller, arrived], comparison: done }, null).groups, [smaller]);
  const rejected = items.map((i) => (i.id === 'b' ? item('b', { reviewStatus: 'rejected' }) : i));
  assert.deepEqual(holdGroups(was, { items: rejected, groups: [], comparison: done }, null).groups, []);
  assert.deepEqual(holdGroups(was, { items, groups: [], comparison: done }, old.id).groups, [], 'the group this answer is about');
  const again = group(['b', 'a'], { id: 'again' });
  assert.deepEqual(holdGroups(was, { items, groups: [again, arrived], comparison: done }, old.id).groups, [again], 'a search made it anew, of the same proposals');
  assert.deepEqual(holdGroups(was, { items, groups: [again], comparison: done }, null).groups, [old], 'another group waits, as someone may be writing in it');
  assert.deepEqual(holdGroups({ ...was, comparison: done }, { items, groups: [old], comparison: looking }, null).comparison, looking, 'a search just asked for');
});

test('an open edit of a combined wording moves to the new group of the same proposals, or is told as lost', () => {
  const fields = { ...combinedForm({ text: 'Typed', owner: null, due: null }, items[0]) };
  const draft = (memberIds: string[]): Draft => ({ memberIds, base: memberIds[0], choice: 'combined', fields });
  const mine = draft(['a', 'b']);
  const old = group(['a', 'b']);
  assert.equal(carryDrafts({}, [old], true), null);
  assert.equal(carryDrafts({ [old.id]: mine }, [old], true), null, 'nothing moved');
  assert.equal(carryDrafts({ [old.id]: mine }, [{ ...old, combined: null }], true), null, 'the group itself says that its wording went');
  const again = group(['b', 'a'], { id: 'again' });
  assert.deepEqual(carryDrafts({ [old.id]: mine }, [again], true), { drafts: { again: { ...mine, carried: true } }, carried: [mine], lost: [] });
  const none = { drafts: {}, carried: [], lost: [mine] };
  assert.deepEqual(carryDrafts({ [old.id]: mine }, [], true), none);
  assert.deepEqual(carryDrafts({ [old.id]: mine }, [group(['a', 'b', 'c'], { id: 'more' })], true), none, 'other proposals');
  assert.deepEqual(carryDrafts({ [old.id]: mine }, [{ ...again, combined: null }], true), none);
  assert.deepEqual(carryDrafts({ [old.id]: mine }, [{ ...again, method: 'wording' }], true), none);
  const other = draft(['c', 'd']);
  assert.deepEqual(carryDrafts({ [old.id]: mine, 'g-c': other }, [group(['c', 'd'])], true), { ...none, drafts: { 'g-c': other } }, 'an edit in another group stays');
  // Nobody can finish an edit without the right to review, so none is left open.
  assert.deepEqual(carryDrafts({ [old.id]: mine, 'g-c': other }, [old], false), { drafts: {}, carried: [], lost: [mine, other] });
  assert.equal(carryDrafts({}, [old], false), null);
});

test('the choice: what the person picked while it is there, also after the group was made again, else the wording offered', () => {
  const g = group(['a', 'b']);
  const draft: Draft = { memberIds: ['a', 'b'], base: 'b', choice: 'a', fields: combinedForm({ text: 'Typed', owner: null, due: null }, items[1]) };
  assert.equal(choiceOf(g, ['a', 'b'], undefined, true), 'combined');
  assert.equal(choiceOf(g, ['a', 'b'], undefined, false), null, 'nothing is chosen for a viewer');
  assert.equal(choiceOf(g, ['a', 'b'], 'a', true), 'a');
  assert.equal(choiceOf(g, ['a', 'b'], 'gone', true), 'combined');
  assert.equal(choiceOf({ ...g, combined: null }, ['a', 'b'], 'combined', true), null, 'its wording went');
  const again = { ...g, id: 'again' };
  assert.equal(choiceOf(again, ['a', 'b'], carryDrafts({ [g.id]: draft }, [again], true)?.drafts.again.choice, true), 'a');
});

test('a refusal does not say the list is fresh when it could not be loaded', () => {
  const said = 'These proposals changed while you were looking. The list now shows them as they are.';
  assert.equal(refusalText(said, true), said);
  assert.equal(refusalText(said, false), 'These proposals changed while you were looking. The list could not be loaded again. Load the page to see it as it is.');
  assert.equal(refusalText('It changed.', false), 'It changed. The list could not be loaded again. Load the page to see it as it is.');
});

test('the passages to choose from: the number of the proposal, and which is last', () => {
  assert.equal(basedOnText(7, 'Use Supplier A', true), '7: last mention');
  assert.equal(basedOnText(3, 'Use Supplier A', false), '3: Use Supplier A');
  assert.equal(basedOnText(3, `${'word '.repeat(12)}end`, false), '3: word word word word word word word word…');
});

test('the correction fields start from the combined wording; the dates a reviewer set stay only when the due is the one they were set for', () => {
  const none = { dueEarliest: '', dueLatest: '', dueEvent: '', ignoreModelEvent: false };
  assert.deepEqual(combinedForm({ text: 'T', owner: null, due: 'in March' }, item('a')), { text: 'T', owner: '', due: 'in March', ...none });
  const dated = item('a', { due: 'soon', reviewerDue: { earliest: '2026-11-20', latest: '2026-11-24', event: null, ignoreModelEvent: true } });
  const kept = { text: 'T', owner: 'Mei', due: 'soon', dueEarliest: '2026-11-20', dueLatest: '2026-11-24', dueEvent: '', ignoreModelEvent: true };
  // The comparison writes a reviewer's dates as the due in force.
  assert.deepEqual(combinedForm({ text: 'T', owner: 'Mei', due: '2026-11-20 to 2026-11-24' }, dated), kept);
  assert.deepEqual(combinedForm({ text: 'T', owner: 'Mei', due: 'in March' }, dated), { ...kept, due: 'in March', dueEarliest: '', dueLatest: '' });
  assert.deepEqual(combinedForm({ text: 'T', owner: 'Mei', due: null }, dated), { ...kept, due: '', dueEarliest: '', dueLatest: '' });
  const oneDay = item('a', { due: null, reviewerDue: { earliest: '2026-11-20', latest: '2026-11-20', event: null, ignoreModelEvent: false } });
  assert.equal(combinedForm({ text: 'T', owner: null, due: '2026-11-20' }, oneDay).dueEarliest, '2026-11-20');
  const waits = item('a', { due: null, reviewerDue: { earliest: null, latest: null, event: 'the board', ignoreModelEvent: false } });
  assert.equal(combinedForm({ text: 'T', owner: null, due: null }, waits).dueEvent, 'the board');
  // Dates or an event had set the AI's event aside: cleared, they do not bring it back.
  assert.deepEqual(combinedForm({ text: 'T', owner: null, due: null }, oneDay), { text: 'T', owner: '', due: '', ...none, ignoreModelEvent: true });
  assert.deepEqual(combinedForm({ text: 'T', owner: null, due: 'TBC' }, waits), { text: 'T', owner: '', due: 'TBC', ...none, ignoreModelEvent: true });
});

test('the due shown beside a combined wording is the one Kainow will read after saving', () => {
  const base = item('a');
  const waits = item('a', { dueEvent: 'the audit' });
  const form = combinedForm({ text: 'T', owner: null, due: null }, base);
  assert.equal(savedDue(form, base, []), null);
  assert.equal(savedDue({ ...form, due: 'in March' }, waits, []), 'Due: “in March”');
  assert.equal(savedDue({ ...form, due: 'in March', dueEarliest: '2026-11-20' }, base, []), 'Set by reviewer: 20 Nov 2026');
  assert.equal(savedDue({ ...form, due: 'in March', dueEvent: 'the board' }, base, []), 'Waits on: the board');
  assert.equal(savedDue(form, waits, []), 'Waits on: the audit');
  assert.equal(savedDue({ ...form, ignoreModelEvent: true }, waits, []), null);
});

test('a due that cannot be read gives way to the event the AI named on that proposal, as Kainow reads it', () => {
  const read = (over: Partial<Item['dueReading']>) => ({ ...item('x').dueReading, ...over });
  const waits = item('a', { dueEvent: 'the audit' });
  const form = { ...combinedForm({ text: 'T', owner: null, due: null }, waits), due: 'TBC' };
  const unread = item('b', { due: 'TBC', dueReading: read({ reason: 'wording not understood' }) });
  assert.equal(savedDue(form, waits, [waits, unread]), 'Waits on: the audit');
  assert.equal(savedDue(form, item('a'), [unread]), 'Due: “TBC”', 'no event to wait on');
  assert.equal(savedDue({ ...form, ignoreModelEvent: true }, waits, [unread]), 'Due: “TBC”');
  // Read already with the event of the proposal it stands on.
  const own = item('a', { due: 'TBC', dueEvent: 'the audit', dueReading: read({ state: 'event', event: 'the audit' }) });
  assert.equal(savedDue(form, own, [own]), 'Waits on: the audit');
  assert.equal(savedDue(form, item('b'), [own]), 'Due: “TBC”', 'the event belongs to the other proposal');
  const dated = item('b', { due: 'TBC', dueReading: read({ state: 'exact', earliest: '2026-11-20', latest: '2026-11-20' }) });
  assert.equal(savedDue(form, waits, [dated]), 'Due: “TBC”');
  const period = item('b', { due: 'TBC', dueReading: read({ reason: 'a period or repeat, not a deadline' }) });
  assert.equal(savedDue(form, waits, [period]), 'Due: “TBC”');
  // A reviewer's own dates say nothing about how the wording reads.
  const set = item('b', { due: 'TBC', reviewerDue: { earliest: '2026-11-20', latest: null, event: null, ignoreModelEvent: false }, dueReading: read({ state: 'exact' }) });
  assert.equal(savedDue(form, waits, [set, unread]), 'Waits on: the audit');
});

test('keeping one sends the proposals as they were seen; a combined wording goes with every due field', () => {
  const members = [item('a'), item('b', { editId: 'e1' })];
  const base = { sourceVersionId: 'v', members: [{ id: 'a', editId: null }, { id: 'b', editId: 'e1' }], keep: 'b' };
  assert.deepEqual(settleBody('v', members, 'b', null), base);
  const form = combinedForm({ text: 'T', owner: 'Mei', due: null }, members[1]);
  assert.deepEqual(settleBody('v', members, 'b', form), { ...base, combined: { text: 'T', owner: 'Mei', due: '', dueEarliest: '', dueLatest: '', dueEvent: '', ignoreModelEvent: false } });
});

test('looking for repeats needs the right to run an extraction, in an open project', () => {
  for (const r of ['pm', 'deputy_pm', 'owner', 'sponsor'] as const) assert.equal(mayLookForRepeats({ myRoles: [r], status: 'active' }), true, r);
  assert.equal(mayLookForRepeats({ myRoles: ['member'], status: 'active' }), false);
  assert.equal(mayLookForRepeats({ myRoles: [], status: 'active' }), false);
  assert.equal(mayLookForRepeats({ myRoles: ['pm'], status: 'closed' }), false);
});

test('the sample project never runs AI, so looking for repeats is not offered there', () => {
  setSampleRoute({ projectId: 'p', role: 'pm' });
  assert.equal(mayLookForRepeats({ myRoles: ['pm'], status: 'active' }), false);
  setSampleRoute(null);
  assert.equal(mayLookForRepeats({ myRoles: ['pm'], status: 'active' }), true);
});
