import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { OpenCopy } from './sample.ts';
import { STEP_TITLES, TOUR, type TourState, doneBy, noteChange, placeTooltip, readTour, stepAfter, tourButton } from './sampleTour.ts';

const marks = Object.fromEntries(['noteId', 'runId', 'carpetItemId', 'blockedTaskId', 'lateTaskId', 'startTaskId', 'questionId', 'threadId', 'meetingId', 'answerId', 'decisionId', 'riskId', 'outputId'].map((k) => [k, `id-${k}`]));
const copy: OpenCopy = { projectId: 'P', changesLeft: 200, marks, people: [{ role: 'pm', userId: 'u1', name: 'Priya Manager' }, { role: 'owner', userId: 'u2', name: 'Omar Owner' }, { role: 'member', userId: 'u3', name: 'Mei Member' }] };
const change = (path: string, body: unknown = {}, data: unknown = {}) => ({ method: 'POST', path, body, data });
const at = (n: number): TourState => ({ at: n, on: true, of: 'P' });

test('eight steps in the agreed order, each with a place, a person and something to read', () => {
  assert.deepEqual(STEP_TITLES, ['Start with the meeting', 'See what AI proposed', 'Authorise', 'Follow the work', 'See what a delay does', 'Talk it through', 'Keep the answers', 'Finish and hand over']);
  assert.deepEqual([...new Set(TOUR.map((s) => s.step))], [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const s of TOUR) {
    assert.ok(!/undefined/.test(s.href(copy, at(0))), s.text);
    for (const p of s.places(copy)) assert.ok(!/undefined/.test(p.css), p.css);
  }
  assert.deepEqual(TOUR.filter((s) => s.does).map((s) => [s.step, s.role]), [[3, 'owner'], [4, 'member'], [5, 'pm'], [5, 'owner'], [6, 'member'], [7, 'pm'], [8, 'owner']]);
});

test('only what the step asks for counts as done', () => {
  const authorise = TOUR.findIndex((s) => s.step === 3);
  assert.equal(doneBy(at(authorise), change('/extractions/id-runId/items/id-carpetItemId/authorise')), true);
  assert.equal(doneBy(at(authorise), change('/threads/x/messages')), false);
  assert.equal(doneBy(at(0), change('/extractions/id-runId/items/id-carpetItemId/authorise')), false, 'a step that only reads is never done by a change');
});

test('the next step starts the task just authorised when it is Mei’s, otherwise one she already has', () => {
  const start = TOUR.find((s) => s.step === 4 && s.does)!;
  const record = { record: { kind: 'task', id: 'new-task' } };
  const path = '/extractions/id-runId/items/id-carpetItemId/authorise';
  assert.equal(start.href(copy, noteChange(at(3), change(path, { assigneeId: 'u3' }, record), copy)), '#/projects/P/work/new-task');
  assert.equal(start.href(copy, noteChange(at(3), change(path, { assigneeId: 'u1' }, record), copy)), '#/projects/P/work/id-startTaskId');
});

test('skipping goes to the first place of the next step, and stays on the last', () => {
  const five = TOUR.findIndex((s) => s.step === 5);
  assert.equal(TOUR[stepAfter(five)].step, 6);
  assert.equal(TOUR[stepAfter(five) - 1].step, 5);
  assert.equal(stepAfter(TOUR.length - 1), TOUR.length - 1);
});

test('the tour is kept for the session; anything damaged starts over', () => {
  assert.deepEqual(readTour('{"at":3,"on":true,"taskId":"t","of":"P"}', 'P'), { at: 3, on: true, taskId: 't', of: 'P' });
  assert.deepEqual(readTour('{"at":3,"on":true,"taskId":"t","of":"old"}', 'P'), { at: 0, on: false, of: 'P' }, 'a fresh copy after signing in again');
  for (const bad of [null, 'x', '{"at":99}', '{"at":-1}', '{"at":1.5}', '[]']) assert.deepEqual(readTour(bad, 'P'), { at: 0, on: false, of: 'P' }, String(bad));
  assert.equal(tourButton({ at: 0, on: false, of: 'P' }), 'Start the tour');
  assert.equal(tourButton({ at: 4, on: false, of: 'P' }), 'Carry on with the tour');
});

test('the tooltip stays on the screen and off the place it points at', () => {
  const view = { width: 1440, height: 900 };
  const tip = { width: 360, height: 180 };
  const below = placeTooltip({ left: 100, top: 100, width: 80, height: 30 }, view, tip);
  assert.deepEqual([below.side, below.top >= 130], ['below', true]);
  const above = placeTooltip({ left: 1400, top: 850, width: 30, height: 30 }, view, tip);
  assert.equal(above.side, 'above');
  assert.ok(above.top + tip.height <= 850 && above.left + tip.width <= view.width);
  assert.ok(placeTooltip({ left: 0, top: 100, width: 10, height: 10 }, view, tip).left >= 0);
  assert.equal(placeTooltip(null, view, tip).side, 'centre');
  assert.equal(placeTooltip({ left: 0, top: 0, width: 900, height: 2000 }, view, tip).side, 'sheet', 'no room above or below');
  assert.equal(placeTooltip({ left: 0, top: 100, width: 80, height: 30 }, { width: 390, height: 844 }, tip).side, 'sheet', 'a phone');
});

test('every name the tour looks for is still in the pages, so a renamed one is noticed', () => {
  const pages = readdirSync(join(import.meta.dirname, 'views')).filter((f) => f.endsWith('.tsx')).map((f) => readFileSync(join(import.meta.dirname, 'views', f), 'utf8')).join('\n');
  for (const s of TOUR) {
    for (const p of s.places(copy)) {
      const names = [...p.css.matchAll(/(?<=[#.])[a-z][a-z-]+(?=-id-)|(?<=\.)[a-z-]+|(?<==")[^"]+/g)].map((m) => m[0]);
      assert.ok(names.length > 0, p.css);
      for (const n of names) assert.ok(pages.includes(n), `${n} (step ${s.step})`);
    }
  }
});
