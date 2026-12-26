import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type DocumentSummary, closingReportNote, documentRows, emptySectionsLine, eventText, exportPath, exportVersion, rowActions, stateMeaning, stateWord, templateProblems, versionToRead } from './documents.ts';
import { parseProjectHash, projectTabs, splitTabs, tabForHash } from './ui/projectTabs.ts';

const NOTHING = { start: false, write: false, restrict: false, ask: false, skip: false, bringBack: false, export: false };
const doc = (o: Partial<DocumentSummary> = {}): DocumentSummary => ({
  key: 'charter', title: 'Charter', mode: 'simplified', state: 'not_started', restricted: false, latestVersionNo: null, approvedVersionNo: null, pendingVersionNo: null,
  lastEditedBy: null, lastEditedAt: null, skipped: null, may: NOTHING, ...o,
});

test('the state is always words, and names the versions it is about', () => {
  assert.equal(stateWord(doc()), 'Not started');
  assert.equal(stateWord(doc({ state: 'draft', latestVersionNo: 1 })), 'Draft, version 1');
  assert.equal(stateWord(doc({ state: 'waiting', latestVersionNo: 3, pendingVersionNo: 2 })), 'Waiting for approval, version 2');
  assert.equal(stateWord(doc({ state: 'approved', latestVersionNo: 2, approvedVersionNo: 2 })), 'Approved, version 2');
  assert.equal(stateWord(doc({ state: 'approved', latestVersionNo: 3, approvedVersionNo: 2 })), 'Approved, version 2. Version 3 is a draft');
  assert.equal(stateWord(doc({ state: 'approved', latestVersionNo: 3, approvedVersionNo: 2, pendingVersionNo: 3 })), 'Approved, version 2. Version 3 waits for approval');
  assert.equal(stateWord(doc({ state: 'skipped' })), 'Skipped');
  assert.deepEqual((['not_started', 'draft', 'waiting', 'approved', 'skipped'] as const).map(stateMeaning), ['off', 'draft', 'review', 'ok', 'off']);
});

const NINE = ['charter', 'scope', 'closing_report', 'stakeholders', 'communications', 'quality', 'changes', 'procurement', 'acceptance'];
const nine = (o: Record<string, Partial<DocumentSummary>> = {}) => NINE.map((key, i) => doc({ key, title: key, mode: i < 3 ? 'simplified' : 'complete', may: { ...NOTHING, start: true }, ...o[key] }));

test('Simplified and unguided projects list the three essentials and what was begun; Complete lists all nine', () => {
  for (const mode of ['simplified', undefined] as const) {
    const { shown, others } = documentRows(nine({ quality: { state: 'draft' }, changes: { state: 'skipped' }, acceptance: { restricted: true } }), mode);
    assert.deepEqual(shown.map((d) => d.key), ['charter', 'scope', 'closing_report', 'quality', 'changes', 'acceptance']);
    assert.deepEqual(others.map((d) => d.key), ['stakeholders', 'communications', 'procurement']);
  }
  const complete = documentRows(nine(), 'complete');
  assert.deepEqual([complete.shown.length, complete.others.length], [9, 0]);
  // Someone who may not start a document is not offered one.
  assert.deepEqual(documentRows(nine().map((d) => ({ ...d, may: NOTHING })), undefined).others, []);
});

test('each row offers only what the server allows this person', () => {
  const pm = { ...NOTHING, start: true, write: true, restrict: true, ask: true, skip: true, export: true };
  assert.deepEqual(rowActions(doc({ may: { ...NOTHING, start: true, skip: true } })), ['start', 'skip']);
  assert.deepEqual(rowActions(doc({ state: 'draft', latestVersionNo: 1, may: { ...pm, start: false } })), ['open', 'ask', 'export', 'skip']);
  assert.deepEqual(rowActions(doc({ state: 'approved', latestVersionNo: 1, approvedVersionNo: 1, may: { ...NOTHING, export: true } })), ['open', 'export']);
  assert.deepEqual(rowActions(doc({ state: 'draft', latestVersionNo: 1 })), ['open'], 'a Member reads');
  assert.deepEqual(rowActions(doc({ state: 'skipped', latestVersionNo: null, may: { ...NOTHING, bringBack: true } })), ['bringBack']);
  assert.deepEqual(rowActions(doc()), []);
});

test('the empty sections are named, and asking is still possible', () => {
  assert.equal(emptySectionsLine(['Budget', 'Biggest risks']), 'These sections are still empty: Budget, Biggest risks. You can ask for approval anyway.');
  assert.equal(emptySectionsLine(['Budget']), 'This section is still empty: Budget. You can ask for approval anyway.');
  assert.equal(emptySectionsLine([]), null);
});

test('a writer opens the newest version, an approver the one that waits, a reader the approved one', () => {
  const d = { latestVersionNo: 4, approvedVersionNo: 2, pendingVersionNo: 3 };
  assert.equal(versionToRead({ ...d, may: { ...NOTHING, write: true } }, false), 4);
  assert.equal(versionToRead({ ...d, may: NOTHING }, true), 3);
  assert.equal(versionToRead({ ...d, may: NOTHING }, false), 2);
  assert.equal(versionToRead({ latestVersionNo: 1, approvedVersionNo: null, pendingVersionNo: null, may: NOTHING }, true), 1);
  assert.equal(versionToRead({ latestVersionNo: null, approvedVersionNo: null, pendingVersionNo: null, may: NOTHING }, false), null);
});

test('an export is of the approved version, else the newest', () => {
  assert.equal(exportVersion({ latestVersionNo: 3, approvedVersionNo: 2 }), 2);
  assert.equal(exportVersion({ latestVersionNo: 3, approvedVersionNo: null }), 3);
  assert.equal(exportPath('p', 'charter', 2, 'pdf'), '/projects/p/documents/charter/versions/2/export?format=pdf');
});

test('a document’s history reads as sentences', () => {
  assert.equal(eventText({ kind: 'started', versionNo: 1 }), 'Started, version 1');
  assert.equal(eventText({ kind: 'approval_requested', versionNo: 2 }), 'Approval asked for, version 2');
  assert.equal(eventText({ kind: 'unrestricted', versionNo: null }), 'No longer Restricted');
  assert.equal(eventText({ kind: 'something_new', versionNo: null }), 'something new');
});

test('the closing page says an unfinished closing report does not stop it', () => {
  assert.equal(closingReportNote('not_started'), 'The closing report has not been started. You can close the project without it.');
  assert.equal(closingReportNote('draft'), 'The closing report is still a draft. You can close the project without it.');
  assert.equal(closingReportNote('waiting'), 'The closing report is waiting for approval. You can close the project without it.');
  assert.equal(closingReportNote(null), null);
});

test('a starter template is checked before it is sent', () => {
  assert.deepEqual(templateProblems([{ heading: 'Purpose', hint: '', example: '' }]), []);
  assert.deepEqual(templateProblems([]), ['Give 1 to 20 sections.']);
  assert.deepEqual(templateProblems([{ heading: ' ', hint: '', example: '' }]), ['Section 1 needs a heading.']);
  assert.deepEqual(templateProblems([{ heading: 'A', hint: '', example: '' }, { heading: 'a ', hint: '', example: '' }]), ['Two sections have the same heading.']);
});

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
test('the Documents page and each document have an address', () => {
  assert.deepEqual(parseProjectHash(`#/projects/${id}/documents`), { projectId: id, tab: 'documents', itemId: undefined });
  assert.deepEqual(parseProjectHash(`#/projects/${id}/documents/closing_report`), { projectId: id, tab: 'documents', itemId: 'closing_report' });
  assert.equal(parseProjectHash(`#/projects/${id}/documents/Closing-Report!`), null);
  assert.equal(parseProjectHash(`#/projects/${id}/work/closing_report`), null);
  assert.equal(tabForHash('documents', 'charter'), 'documents');
});

test('the Documents tab follows Outputs, for those who read content, on ordinary projects only', () => {
  const ctx = { roles: ['member'], isAdmin: false, contentAllowed: true, inspectDeleted: false, status: 'active' as const, closingNeeded: false, deadlineReview: false, mayViewAi: false, waiting: 0, overdue: 0 };
  const keys = (o: object) => projectTabs({ ...ctx, ...o }).map((t) => t.key);
  assert.equal(keys({})[keys({}).indexOf('outputs') + 1], 'documents');
  assert.ok(keys({ roles: [] }).includes('documents'), 'an audit or oversight reader');
  for (const o of [{ contentAllowed: false }, { isParent: true }, { isSubProject: true }]) assert.ok(!keys(o).includes('documents'), JSON.stringify(o));
  assert.ok(splitTabs(projectTabs(ctx), false).more.some((t) => t.key === 'documents'));
});
