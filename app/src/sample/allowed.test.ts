import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { allowed } from './allowed';

const A = '01a29de8-c39c-70a3-9fb5-db316e1150d4';
const refusal = (method: string, path: string): string => {
  const r = allowed(method, path);
  assert.equal(r.ok, false, `${method} ${path} should be refused`);
  return r.ok ? '' : r.message;
};

describe('what the sample project lets through', () => {
  test('the pages of a project and everything the tour does', () => {
    for (const path of [
      '/projects', `/projects/${A}`, `/projects/${A}/resources/report`, `/projects/${A}/records`, `/projects/${A}/schedule?view=week`, `/projects/${A}/reschedule`, `/projects/${A}/outputs/${A}`, `/projects/${A}/documents`, `/projects/${A}/documents/charter/versions/1`, `/projects/${A}/guide`, `/notes/${A}/versions/1`, `/extractions/${A}`,
      `/threads/${A}/minutes`, `/records/tasks/${A}`, `/questions/${A}`, '/departments?all=1', '/report-types', '/stage-templates', '/resources/catalogue/me', '/approval-policy', '/dashboard/me?includeArchived=1',
    ]) assert.deepEqual(allowed('GET', path), { ok: true }, path);
    for (const path of [
      `/extractions/${A}/items/${A}/authorise`, `/extractions/${A}/groups/${A}/settle`, `/extractions/${A}/groups/${A}/separate`, `/records/tasks/${A}/start`, `/projects/${A}/reschedule`, `/changes/${A}/approve`, `/threads/${A}/messages`, `/records/questions/${A}/answer`,
      `/projects/${A}/proposals`, `/projects/${A}/notes`, `/projects/${A}/approval-policy/pm-review`, `/projects/${A}/finance/spending`, `/projects/${A}/changes`, `/projects/${A}/outputs/${A}/versions/1/approval`,
      `/projects/${A}/documents/closing_report/start`, `/projects/${A}/documents/charter/versions`, `/projects/${A}/documents/quality/restricted`, `/projects/${A}/documents/scope/skip`, `/projects/${A}/documents/scope/bring-back`,
      `/projects/${A}/guide/mode`, `/projects/${A}/guide/phase`, `/projects/${A}/guide/items/status_report`,
    ]) assert.deepEqual(allowed('POST', path), { ok: true }, path);
    assert.deepEqual(allowed('PUT', `/projects/${A}/settings/finance`), { ok: true });
  });

  test('AI, invitations, files, exports and duplicating are refused with what they do in a real project', () => {
    const start = /^Not available in the sample project\. In a real project, /;
    const cases: Array<[string, string, RegExp]> = [
      ['POST', `/projects/${A}/questions`, /AI/], ['POST', `/projects/${A}/reports`, /AI/], ['POST', `/sources/${A}/summaries`, /AI/], ['POST', `/threads/${A}/analyse`, /AI/],
      ['POST', `/threads/${A}/minutes/draft`, /AI/], ['POST', `/notes/${A}/versions/1/extractions`, /AI/], ['POST', `/extractions/${A}/continue`, /AI/], ['POST', `/extractions/${A}/compare`, /AI/], ['POST', `/extractions/${A}/review-found`, /AI/], ['POST', `/questions/${A}/reanswer`, /AI/], ['POST', `/reports/${A}/regenerate`, /AI/],
      ['POST', `/projects/${A}/invitations`, /invite/], ['POST', `/projects/${A}/handover`, /invite/], ['POST', `/projects/${A}/members`, /invite/],
      ['POST', `/projects/${A}/notes/upload`, /file/], ['POST', `/projects/${A}/imports/preview`, /file/], ['POST', `/projects/${A}/outputs`, /file/], ['POST', `/records/tasks/${A}/evidence/upload`, /file/],
      ['GET', `/projects/${A}/export`, /download/], ['GET', `/projects/${A}/export?format=csv`, /download/], ['GET', `/projects/${A}/resources/report?format=csv`, /download/], ['GET', `/notes/${A}/versions/1/original`, /download/], ['GET', `/projects/${A}/outputs/${A}/versions/1/open`, /download/], ['GET', `/projects/${A}/documents/charter/versions/1/export?format=docx`, /download/],
      ['GET', `/projects/${A}/duplicate`, /copy/], ['POST', `/projects/${A}/duplicate`, /copy/],
    ];
    for (const [method, path, about] of cases) {
      const message = refusal(method, path);
      assert.match(message, start, path);
      assert.match(message, about, path);
    }
  });

  test('anything not on the list is refused, however it is written', () => {
    for (const [method, path] of [
      ['GET', '/users'], ['GET', `/lessons/passed-on?type=${A}&all=1`], ['POST', '/projects'], ['GET', '/admin/operations'], ['PUT', '/admin/sample-project'], ['GET', '/auth/me'], ['POST', '/auth/logout'], ['PUT', '/me/preferences'],
      ['GET', '/search?q=x'], ['GET', '/'], ['GET', '/index.html'], ['POST', '/departments'], ['GET', '/document-templates'], ['POST', '/document-templates/charter'], ['POST', `/projects/${A}/documents/charter/anything-else`], ['POST', '/email/test'], ['GET', `/projects/${A}/../../users`], ['GET', `/projects/${A}/%2e%2e/users`],
      ['GET', `//users`], ['DELETE', `/projects/${A}`], ['POST', `/projects/${A}/digest`], ['GET', `/sample`], ['POST', `/projects/${A}/ai/connections`],
      ['PUT', `/projects/${A}/ai/limits`], ['GET', `/projects/${A}/EXPORT`], ['GET', `/projects/${A}/export/`],
    ]) refusal(method, path);
    assert.equal(refusal('GET', '/users'), 'Not available in the sample project.');
  });
});
