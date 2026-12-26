import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OVERVIEW_LABELS, waitingCount } from './overviewCounts.ts';

test('proposals this person may decide are theirs to review, and only those are counted', () => {
  assert.deepEqual(waitingCount({ waiting: 40, mayDecide: 40 }), { label: 'Waiting for your authorisation', value: '40', meaning: 'review', word: 'Needs review' });
  assert.deepEqual(waitingCount({ waiting: 40, mayDecide: 25 }), { label: 'Waiting for your authorisation', value: '25', meaning: 'review', word: 'Needs review' });
});

test('with none to decide, all that wait are plain text, waiting for someone else (U15)', () => {
  assert.deepEqual(waitingCount({ waiting: 40, mayDecide: 0 }), { label: 'Proposals waiting for authorisation', value: '40' });
  assert.deepEqual(waitingCount({ waiting: 0, mayDecide: 0 }), { label: 'Proposals waiting for authorisation', value: '0' });
});

test('every Overview count states its scope (U03)', () => {
  assert.match(OVERVIEW_LABELS.overdue, /in this project/);
  assert.match(OVERVIEW_LABELS.dueTiles, /14 days/);
  assert.match(OVERVIEW_LABELS.needsYou, /you/);
  assert.match(OVERVIEW_LABELS.dueSoon, /7 days/);
});
