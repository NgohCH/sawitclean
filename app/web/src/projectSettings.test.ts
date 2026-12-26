import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type GlanceRow, approvalRows, digestSource, projectGlanceRows } from './projectSettings.ts';

const existing: GlanceRow[] = [{ key: 'dayCounting', setting: 'Day counting', value: 'Working Days', source: 'The organisation', who: 'You may change this.' }];

test('projectGlanceRows adds Approvals needed, the Project Manager switch, Owning department and Record deletion after the existing rows, in that order', () => {
  const rows = projectGlanceRows({
    existing,
    approvals: { effective: 2, own: false, mayEdit: false, pmReviewsAi: true, mayEditPmReview: false },
    department: { name: 'Facilities', mayEdit: true },
    recordDeletion: { delegated: false, mayEdit: false },
  });
  assert.deepEqual(rows.map((r) => r.setting), ['Day counting', 'Approvals needed', 'The Project Manager may accept and reject AI proposals', 'Owning department', 'Record deletion']);
  assert.equal(rows[1].value, '2 approvals');
  assert.equal(rows[1].source, 'The organisation');
  assert.deepEqual([rows[2].value, rows[2].source, rows[2].who], ['On', 'Set for this project', 'An Owner or Sponsor changes it.']);
  assert.equal(rows[3].value, 'Facilities');
  assert.equal(rows[4].value, 'Owners and Sponsors only');
});

test('the Approvals box: each of its two values may be changed only by those who may change that one', () => {
  const policy = { effective: 2, own: false, pmReviewsAi: true };
  const readOnly = (mayEdit: boolean, mayEditPmReview: boolean) => approvalRows({ ...policy, mayEdit, mayEditPmReview }).map((r) => [r.key, r.readOnly]);
  assert.deepEqual(readOnly(true, true), [['approvals', false], ['pmReview', false]], 'the Owner or a Sponsor');
  assert.deepEqual(readOnly(true, false), [['approvals', false], ['pmReview', true]], 'the count only');
  assert.deepEqual(readOnly(false, true), [['approvals', true], ['pmReview', false]], 'projects may not set their own count');
  assert.deepEqual(readOnly(false, false), [['approvals', true], ['pmReview', true]], 'the Project Manager');
  const values = (over: object) => approvalRows({ ...policy, mayEdit: true, mayEditPmReview: true, ...over }).map((r) => r.value);
  assert.deepEqual([values({}), values({ own: true, pmReviewsAi: false })], [['2, from the organisation', 'On'], ['2', 'Off']]);
});

test('a row is left out when the person would not have seen that setting', () => {
  const rows = projectGlanceRows({ existing: [], approvals: null, department: null, recordDeletion: null });
  assert.deepEqual(rows, []);
});

test('who may change it follows the permission, and the project own count and delegation read as such', () => {
  const rows = projectGlanceRows({
    existing: [],
    approvals: { effective: 1, own: true, mayEdit: true, pmReviewsAi: false, mayEditPmReview: true },
    department: { name: 'Facilities', mayEdit: true },
    recordDeletion: { delegated: true, mayEdit: true },
  });
  assert.equal(rows[0].value, '1 approval');
  assert.equal(rows[0].source, 'Set for this project');
  assert.equal(rows[0].who, 'You may change this.');
  assert.deepEqual([rows[1].value, rows[1].who], ['Off', 'You may change this.']);
  assert.equal(rows[3].value, 'Project Manager allowed');
});

test('the action-item email schedule never says "Set for this project" when none is set (audit L34)', () => {
  assert.equal(digestSource(false, false), 'Not set');
  assert.equal(digestSource(false, true), 'Not set');
  assert.equal(digestSource(true, true), 'Set for this project');
  assert.match(digestSource(true, false), /before the Administrator stopped/);
});
