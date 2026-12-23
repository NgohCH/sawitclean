import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, inSample, setSampleRoute } from './api.ts';
import { type OpenCopy, isSamplePage, keepCopy, isTrial, loosePage, nextSampleRole, readCopy, samplePath } from './sample.ts';
import { changeSentence, daysLabel } from './sampleText.ts';

const P = '01a29de8-c39c-70a3-9fb5-db316e1150d4';
const OTHER = '01a29de8-c39c-70a3-9fb5-db316e115000';
const X = '01a29de8-c39c-70a3-9fb5-db316e115111';
const copy: OpenCopy = {
  projectId: P, changesLeft: 200, marks: {},
  people: [{ role: 'pm', userId: 'u1', name: 'Priya Manager' }, { role: 'owner', userId: 'u2', name: 'Omar Owner' }, { role: 'member', userId: 'u3', name: 'Mei Member' }],
};

test('the sample is on for its own project, stays on for its notes and runs, and is off at once anywhere else', () => {
  const inside = (hash: string, was: boolean) => isSamplePage(was, copy, hash);
  assert.equal(inside(`#/projects/${P}`, false), true);
  assert.equal(inside(`#/projects/${P}/work/${X}`, false), true);
  assert.equal(inside(`#/projects/${P}/threads/${X}?m=2`, false), true);
  assert.equal(inside(`#/projects/${P}/duplicate`, false), true, 'its page says why it is not available');
  for (const h of [`#/notes/${X}/v/1`, `#/runs/${X}`, `#/summaries/${X}`]) {
    assert.equal(inside(h, true), true, h);
    assert.equal(inside(h, false), false, h);
  }
  for (const h of ['#/', '#/projects', `#/projects/${OTHER}`, `#/projects/${OTHER}/threads/${X}`, '#/my-tasks', '#/needs-you', '#/me', '#/sample', '#/search?q=a']) assert.equal(inside(h, true), false, h);
  assert.equal(isSamplePage(true, null, `#/projects/${P}`), false);
});

test('Back to a note, run or summary of the sample finds it again; another one stays Kainow’s own', () => {
  const seen = [loosePage(`#/notes/${X}/v/1`), loosePage(`#/runs/${X}/${P}`)].filter((x) => x !== null);
  assert.deepEqual(seen, [`#/notes/${X}`, `#/runs/${X}`]);
  assert.equal(isSamplePage(false, copy, `#/notes/${X}/v/2?at=1-5`, seen), true);
  assert.equal(isSamplePage(false, copy, `#/runs/${X}`, seen), true);
  assert.equal(isSamplePage(false, copy, `#/notes/${OTHER}`, seen), false);
  assert.equal(isSamplePage(false, null, `#/notes/${X}`, seen), false);
  assert.equal(loosePage(`#/projects/${P}`), null);
});

test('a preview or a check changes nothing, so it is not announced as a change', () => {
  for (const path of [`/projects/${P}/holidays/preview`, `/projects/${P}/notification-settings/preview`, `/audiences/${X}/preview`, `/projects/${P}/bulk-changes/check`]) assert.equal(isTrial(path, {}), true, path);
  assert.equal(isTrial(`/projects/${P}/outputs/${X}/audience`, { preview: true }), true);
  assert.equal(isTrial(`/projects/${P}/outputs/${X}/audience`, { mode: 'project' }), false);
  assert.equal(isTrial(`/projects/${P}/holidays`, { date: '2027-01-01' }), false);
  assert.equal(isTrial(`/records/tasks/${X}/start`, undefined), false);
});

test('in the sample every request goes to the copy, but the person’s own and the organisation’s', () => {
  const to = (path: string) => samplePath({ projectId: P, role: 'owner' }, path);
  for (const path of [`/projects/${P}`, `/projects/${P}/records`, `/records/tasks/${X}/start`, '/departments?all=1', `/threads/${X}`, '/dashboard/me?includeArchived=1', '/something-new', '/projects']) assert.equal(to(path), `/sample/in/${P}/owner${path}`);
  for (const path of ['/sample', '/sample/open', '/auth/me', '/auth/session', '/me/preferences', '/notifications/unread-count', '/dashboard/home', '/organisation/branding', '/operations/banner', '/contracts/me', '/leadership/me', '/security/me', '/search?q=a', '/ai/spend', '/go-live/summary', '/resources/catalogue/me', '/health', '/about']) assert.equal(to(path), path);
  assert.equal(samplePath(null, `/projects/${P}`), `/projects/${P}`);
});

test('in the sample the menu around the page still reads the person’s own list, and the page the sample person’s', async () => {
  const asked: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    setSampleRoute({ projectId: P, role: 'pm' });
    await Promise.all([api.own('/dashboard/me?a=1'), api.get('/dashboard/me?a=1')]);
    await api.own('/projects');
    setSampleRoute(null);
    await Promise.all([api.own('/dashboard/me?a=1'), api.get('/dashboard/me?a=1')]);
  } finally {
    setSampleRoute(null);
    globalThis.fetch = real;
  }
  assert.deepEqual(asked, ['/dashboard/me?a=1', `/sample/in/${P}/pm/dashboard/me?a=1`, '/projects', '/dashboard/me?a=1']);
});

test('a page can tell that it is the sample\'s, so it does not ask for what the sample never has', () => {
  assert.equal(inSample(), false);
  setSampleRoute({ projectId: P, role: 'member' });
  assert.equal(inSample(), true);
  setSampleRoute(null);
  assert.equal(inSample(), false);
});

test('each change says what it did; anything else says it is only in the sample', () => {
  const say = (path: string, body: unknown = {}, data: unknown = {}) => changeSentence({ method: 'POST', path, body, data }, copy);
  assert.deepEqual(say(`/extractions/${X}/items/${X}/authorise`, { assigneeId: 'u3' }, { record: { kind: 'task', id: X, title: 'Get three quotes' } }), {
    text: 'You authorised “Get three quotes”. It is now a task for Mei on the Work board.', href: `#/projects/${P}/work/${X}`,
  });
  assert.equal(say(`/extractions/${X}/items/${X}/authorise`, {}, { record: { kind: 'decision', id: X } }).text, 'You authorised it. It is now one of the project’s records.');
  assert.match(say(`/records/tasks/${X}/start`).text, /^You started the task\./);
  assert.match(say(`/projects/${P}/reschedule`, { taskIds: [X] }).text, /^You asked for new dates\. .*Owner/);
  assert.match(say(`/changes/${X}/approve`).text, /^You approved the change\./);
  assert.match(say(`/threads/${X}/messages`).text, /^Your message is in the discussion\./);
  assert.match(say(`/records/questions/${X}/answer`).text, /^You answered the question\./);
  assert.deepEqual(say(`/projects/${P}/lessons`), { text: 'Done, in your sample only.', href: null });
});

test('the days left read as people say them', () => {
  assert.equal(daysLabel(30), '30 days left');
  assert.equal(daysLabel(2), '2 days left');
  assert.equal(daysLabel(1), 'Last day');
});

test('the role shown is one of the three, whatever was kept', () => {
  assert.equal(nextSampleRole('owner'), 'owner');
  assert.equal(nextSampleRole('sponsor'), 'pm');
  assert.equal(nextSampleRole(null), 'pm');
});

test('a reload or a new tab finds the copy again; a damaged or missing one is none', () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  keepCopy(store, copy);
  assert.deepEqual(readCopy(store), copy);
  kept.set('kainow-sample', '{"projectId":3}');
  assert.equal(readCopy(store), null);
  keepCopy(store, null);
  assert.equal(readCopy(store), null);
  assert.equal(readCopy({ getItem: () => { throw new Error('blocked'); } }), null);
});
