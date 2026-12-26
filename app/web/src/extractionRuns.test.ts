import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Run } from './api.ts';
import { incompleteText, longNoteHint, partsRead, runWord, stoppedText } from './extractionRuns.ts';

const run = (over: Partial<Run> = {}): Run => ({
  id: 'r', sourceVersionId: 'v', status: 'queued', failureCode: null, failureDetail: null, attempts: 0, itemCount: null, unlocatedCount: null,
  createdAt: '2026-11-09T02:00:00Z', finishedAt: null, parts: null, resumable: false, meetingDate: null, meetingDateSource: 'none', ...over,
});

test('before the first run: only a long note says how it is read and that each part costs', () => {
  assert.equal(longNoteHint(1), null);
  assert.equal(longNoteHint(6), 'This note is long. Kainow will read it in about 6 parts. Each part, and looking for repeats, uses some of the AI allowance.');
});

test('the state of a run: a note read whole says what it always said', () => {
  assert.deepEqual((['queued', 'running', 'succeeded', 'failed', 'blocked'] as const).map((status) => runWord(run({ status }))), ['Waiting to start', 'Reading the notes', 'Ready to review', 'Failed', 'Not sent']);
});

test('the state of a run read in parts: which part is next, also between two parts, and Stopped when it can go on', () => {
  const parts = { done: 2, total: 6 };
  assert.equal(runWord(run({ status: 'running', parts })), 'Reading the notes · part 3 of 6');
  assert.equal(runWord(run({ status: 'queued', parts })), 'Reading the notes · part 3 of 6');
  assert.equal(runWord(run({ status: 'running', parts: { done: 6, total: 6 } })), 'Reading the notes · part 6 of 6');
  assert.equal(runWord(run({ status: 'blocked', parts, resumable: true })), 'Stopped');
  assert.equal(runWord(run({ status: 'blocked', parts })), 'Not sent');
});

test('why it stopped, in the words used elsewhere, and that nothing is lost', () => {
  const parts = { done: 4, total: 6 };
  assert.equal(
    stoppedText(run({ status: 'blocked', failureCode: 'spend_project_cap_would_be_exceeded', failureDetail: 'x', parts, resumable: true })),
    'Stopped after 4 of 6 parts. Not enough of the project AI allowance is left. What was found so far is kept.',
  );
  assert.equal(
    stoppedText(run({ status: 'failed', failureCode: 'model_unavailable', failureDetail: 'The AI request timed out', parts, resumable: true })),
    'Stopped after 4 of 6 parts. The AI request timed out. What was found so far is kept.',
  );
  assert.equal(stoppedText(run({ status: 'failed', failureCode: 'x', parts, resumable: true })), 'Stopped after 4 of 6 parts. What was found so far is kept.');
});

test('a run opened for review before its end is marked as incomplete', () => {
  const early = run({ status: 'succeeded', parts: { done: 4, total: 6 } });
  assert.equal(partsRead(early), 'read 4 of 6 parts');
  assert.equal(incompleteText(early.parts), 'Kainow read only 4 of the 6 parts of this note, so there may be more to find. To read all of it, run the whole note again from its page.');
  for (const parts of [null, { done: 6, total: 6 }]) {
    assert.equal(partsRead(run({ status: 'succeeded', parts })), null);
    assert.equal(incompleteText(parts), null);
  }
  assert.equal(partsRead(run({ status: 'failed', parts: { done: 4, total: 6 } })), null);
});
