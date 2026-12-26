import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { OperationsState } from '../ops/state';
import { releaseWithNudge, requeueRefused } from '../shared-items/fan-out';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser } from '../testing/projects';
import { SAMPLE_SCHEMA } from './area';
import { SampleRunner } from './runner';
import type { SampleRole } from './story';

const START = Date.UTC(2026, 11, 22, 2); // a Tuesday, 10:00 UTC+8

describe('trying things out in the sample project (D193)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let runner: SampleRunner;
  let mei: Client;
  /** How often the real application's shared-item queue was woken. */
  let nudged = 0;

  before(async () => {
    t = await startTestApp(START, { sample: true, idleMinutes: 30, fanOutNudge: { nudge: async () => void nudged++ } });
    runner = t.app.get(SampleRunner);
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await seedUser(t.pool, 'mei@example.org');
    await seedUser(t.pool, 'tom@example.org');
  });
  beforeEach(async () => {
    await runner.stop();
    t.clock.ms = START;
    for (const table of ['login_codes', 'sessions', 'sample_project_views']) await t.pool.query(`DELETE FROM ${table}`);
    await t.pool.query('UPDATE sample_project_settings SET enabled = true');
    mei = await t.signIn('mei@example.org');
  });
  after(async () => {
    await t?.close();
  });

  const open = async (c: Client, path = '/sample/open') => {
    const r = await c.request('POST', path);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as { projectId: string; marks: Record<string, string>; people: { role: SampleRole; userId: string; name: string }[]; changesLeft: number };
  };
  const inside = (c: Client, projectId: string) => (role: SampleRole, method: string, path: string, body?: unknown) => c.request(method, `/sample/in/${projectId}/${role}${path}`, body);
  const inArea = async (table: string): Promise<number> => (await t.pool.query(`SELECT count(*)::int AS n FROM ${SAMPLE_SCHEMA}.${table}`)).rows[0].n;

  test('the PM guide and the documents work, except the download', async () => {
    const { projectId: p } = await open(mei);
    const at = inside(mei, p);
    const docs = (await at('member', 'GET', `/projects/${p}/documents`)).body.documents as Array<{ key: string; state: string }>;
    assert.deepEqual(docs.filter((d) => d.state !== 'not_started').map((d) => [d.key, d.state]), [['charter', 'approved'], ['scope', 'approved']]);
    const guide = (await at('pm', 'GET', `/projects/${p}/guide`)).body.guide;
    assert.deepEqual([guide.mode, guide.phase], ['simplified', 'executing']);
    assert.equal((await at('member', 'GET', `/projects/${p}/guide`)).status, 404);
    const started = await at('pm', 'POST', `/projects/${p}/documents/closing_report/start`, {});
    assert.equal(started.status, 201, JSON.stringify(started.body));
    const asked = await at('pm', 'POST', `/projects/${p}/changes`, { kind: 'approve_document', targetKind: 'document_version', targetId: started.body.document.latest.id, terms: {} });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    assert.equal((await at('owner', 'POST', `/changes/${asked.body.request.id}/approve`, { version: 1 })).status, 200);
    assert.equal((await at('pm', 'POST', `/projects/${p}/guide/phase`, { phase: 'closing' })).status, 200);
    const refused = await at('pm', 'GET', `/projects/${p}/documents/charter/versions/1/export?format=docx`);
    assert.match(refused.body.message, /^Not available in the sample project\. In a real project, you can open or download this\.$/);
  });

  test('every step of the tour works for real, and nothing real changes', async () => {
    await mei.request('GET', '/sample');
    const real = async () => {
      const names = (await t.pool.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows.map((r) => r.t);
      const { rows } = await t.pool.query(names.map((n) => `SELECT '${n}' AS t, count(*)::int AS n, max(xmin::text::bigint)::text AS last FROM public."${n}"`).join(' UNION ALL '));
      return rows;
    };
    const before = await real();
    const copy = await open(mei);
    const go = inside(mei, copy.projectId);
    const p = `/projects/${copy.projectId}`;
    const m = copy.marks;
    const person = (role: SampleRole) => copy.people.find((x) => x.role === role)?.userId;
    const ok = async (role: SampleRole, method: string, path: string, body?: unknown) => {
      const r = await go(role, method, path, body);
      assert.ok(r.status >= 200 && r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };

    // 3. The Owner authorises what AI proposed; it becomes Mei's task.
    const { sourceVersionId } = (await ok('owner', 'GET', `/extractions/${m.runId}`)).run;
    const made = await ok('owner', 'POST', `/extractions/${m.runId}/items/${m.carpetItemId}/authorise`, { sourceVersionId, assigneeId: person('member'), dueOn: '2027-01-04' });
    const taskId = made.record.id;
    assert.ok(JSON.stringify(await ok('pm', 'GET', `${p}/records`)).includes(taskId));
    // 4. The Member starts it.
    await ok('member', 'POST', `/records/tasks/${taskId}/start`);
    assert.equal((await t.pool.query(`SELECT status FROM ${SAMPLE_SCHEMA}.tasks WHERE id = $1`, [taskId])).rows[0].status, 'in_progress');
    await ok('owner', 'GET', `/records/tasks/${taskId}`);
    // 5. The delay: Reschedule, approved by the Owner, moves the dates.
    const due = async () => (await t.pool.query(`SELECT due_on::text AS d FROM ${SAMPLE_SCHEMA}.tasks WHERE id = $1`, [m.lateTaskId])).rows[0].d;
    const was = await due();
    await ok('pm', 'GET', `${p}/reschedule`);
    await ok('pm', 'POST', `${p}/reschedule`, { taskIds: [m.lateTaskId] });
    const list = (await ok('owner', 'GET', `${p}/changes?status=pending`)).requests as { id: string; kind: string; version: number }[];
    const move = list.find((r) => r.kind === 'reschedule_task');
    assert.ok(move);
    await ok('owner', 'POST', `/changes/${move.id}/approve`, { version: move.version });
    assert.ok((await due()) > was);
    // 6 and 7. A message, and an answer.
    await ok('member', 'POST', `/threads/${m.threadId}/messages`, { body: 'I will label the shelf at the help desk.' });
    await ok('pm', 'POST', `/records/questions/${m.questionId}/answer`, { text: 'Yes, except on the two painting days.' });
    // 8. The Owner approves the floor plan.
    const plan = list.find((r) => r.kind === 'approve_output');
    assert.ok(plan);
    await ok('owner', 'POST', `/changes/${plan.id}/approve`, { version: plan.version });
    const output = await ok('member', 'GET', `${p}/outputs/${m.outputId}`);
    assert.ok(!JSON.stringify(output).includes('"state":"updating"'), 'it does not wait for SharePoint');

    assert.equal((await open(mei)).projectId, copy.projectId, 'opening it again gives the same copy');
    assert.equal((await open(mei)).changesLeft, 200 - 7);
    assert.deepEqual(await real(), before);
  });

  test('opening it leaves the real shared-item queue awake: a real change still goes out at once', async () => {
    await open(mei);
    const before = nudged;
    const c = { query: async () => ({ rowCount: 1 }), release: () => undefined } as unknown as PoolClient;
    await requeueRefused(c, 'a-sub-project', new Date());
    releaseWithNudge(c);
    await new Promise((r) => setImmediate(r));
    assert.equal(nudged, before + 1);
  });

  test('the list of projects in a copy holds that copy only', async () => {
    const { projectId } = await open(mei);
    await open(await t.signIn('tom@example.org'));
    const r = await inside(mei, projectId)('owner', 'GET', '/projects');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.projects.map((p: { id: string }) => p.id), [projectId]);
  });

  test('every page of the project opens for all three people', async () => {
    const { projectId, marks: m } = await open(mei);
    const p = `/projects/${projectId}`;
    const paths = [
      p, ...['records', 'task-summary', 'dashboard', 'timeline', 'schedule', 'series', 'proposals', 'proposal-runs', 'changes?status=pending', 'closure', 'discussion', 'notes', 'questions', 'reports',
        'outputs', 'finance', 'resources', 'resources/report', 'lessons', 'history/events', 'history/deletions', 'settings/finance', 'settings/analysis', 'output-settings', 'notification-settings', 'holidays',
        'approval-policy', 'escalation-flags'].map((x) => `${p}/${x}`),
      `/notes/${m.noteId}`, `/notes/${m.noteId}/versions/1`, `/notes/${m.noteId}/versions/1/extractions`, `/extractions/${m.runId}`, `/threads/${m.threadId}`, `/threads/${m.threadId}/mentionable`, `/threads/${m.meetingId}/minutes`,
      `/records/tasks/${m.blockedTaskId}`, `/questions/${m.answerId}`, `${p}/outputs/${m.outputId}`, '/departments', '/report-types', '/stage-templates', '/resources/catalogue', '/resources/catalogue/me',
    ];
    const refused: string[] = [];
    for (const role of ['pm', 'owner', 'member'] as const) {
      const answers = await Promise.all([...paths, ...(role === 'pm' ? [`${p}/deadline-review`, `${p}/summaries-to-review`] : [])].map(async (path) => ({ path, r: await inside(mei, projectId)(role, 'GET', path) })));
      for (const { path, r } of answers) if (r.status !== 200) refused.push(`${role} ${path.replace(projectId, ':id')} ${r.status} ${r.body?.message}`);
    }
    assert.deepEqual(refused, []);
  });

  test('it resets when the session ends: signed out, idle, or 12 hours old', async () => {
    const first = await open(mei);
    await inside(mei, first.projectId)('member', 'POST', `/threads/${first.marks.threadId}/messages`, { body: 'Mine alone' });
    assert.equal((await mei.request('POST', '/auth/logout')).status, 204);
    assert.equal((await inside(mei, first.projectId)('pm', 'GET', `/projects/${first.projectId}`)).status, 401);
    await runner.tidy();
    assert.equal(await inArea('projects'), 0, 'the last copy ended, so the area is empty');

    mei = await t.signIn('mei@example.org');
    const second = await open(mei);
    assert.notEqual(second.projectId, first.projectId);
    assert.equal((await inside(mei, first.projectId)('pm', 'GET', `/projects/${first.projectId}`)).status, 410);
    t.clock.advanceMinutes(31);
    await runner.tidy();
    assert.equal(await inArea('projects'), 0);
    assert.equal(await inArea('users'), 0);
  });

  test('Start again gives a fresh copy, and a tab on the old one is told it was reset', async () => {
    const old = await open(mei);
    await inside(mei, old.projectId)('pm', 'POST', `/records/questions/${old.marks.questionId}/answer`, { text: 'Yes' });
    const fresh = await open(mei, '/sample/start-again');
    assert.notEqual(fresh.projectId, old.projectId);
    assert.equal(fresh.changesLeft, 200);
    const r = await inside(mei, old.projectId)('pm', 'GET', `/projects/${old.projectId}`);
    assert.equal(r.status, 410);
    assert.equal(r.body.code, 'sample_reset');
    assert.equal(r.body.message, 'The sample was reset. Open it again to carry on.');
  });

  test('two people, and one person on two devices, never reach each other’s copy', async () => {
    const tom = await t.signIn('tom@example.org');
    const phone = await t.signIn('mei@example.org');
    const [a, b, c] = await Promise.all([open(mei), open(tom), open(phone)]);
    assert.equal(new Set([a.projectId, b.projectId, c.projectId]).size, 3);
    assert.equal((await inside(tom, a.projectId)('pm', 'GET', `/projects/${a.projectId}`)).status, 410);
    assert.equal((await inside(tom, b.projectId)('pm', 'GET', `/projects/${a.projectId}`)).status, 404);
    assert.equal((await inside(tom, b.projectId)('pm', 'GET', `/threads/${a.marks.threadId}`)).status, 404);
  });

  test('two requests to open at once make one copy', async () => {
    const [a, b] = await Promise.all([open(mei), open(mei)]);
    assert.equal(a.projectId, b.projectId);
    assert.equal(await inArea('projects'), 1);
  });

  test('the limits: 200 changes in a copy, 50 copies at once', async () => {
    const copy = await open(mei);
    const say = () => inside(mei, copy.projectId)('member', 'POST', `/threads/${copy.marks.threadId}/messages`, { body: 'Hello' });
    assert.equal((await inside(mei, copy.projectId)('member', 'POST', `/threads/${copy.marks.threadId}/messages`, { body: '' })).status, 400);
    assert.equal((await open(mei)).changesLeft, 200, 'a refused change does not count');
    for (let i = 0; i < 200; i++) assert.equal((await say()).status, 201);
    const full = await say();
    assert.equal(full.status, 409);
    assert.deepEqual([full.body.code, full.body.message], ['sample_full', 'You have made 200 changes in this sample. Start again for a fresh copy.']);
    assert.equal((await inside(mei, copy.projectId)('member', 'GET', `/threads/${copy.marks.threadId}`)).status, 200, 'reading goes on');

    await Promise.all(Array.from({ length: 49 }, (_, i) => runner.open(`other-session-${i}`)));
    const tom = await t.signIn('tom@example.org');
    const busy = await tom.request('POST', '/sample/open');
    assert.deepEqual([busy.status, busy.body.code, busy.body.message], [503, 'sample_busy', 'Many people are trying the sample right now. Try again in a few minutes.']);
  });

  test('repeated proposals can be settled in it, but AI is not asked to look for them', async () => {
    const { projectId, marks } = await open(mei);
    const pm = (method: string, path: string, body?: unknown) => inside(mei, projectId)('pm', method, `/extractions/${marks.runId}${path}`, body);
    const { run, items } = (await pm('GET', '')).body;
    const [kept, other] = items.filter((i: { kind: string }) => i.kind === 'action');
    const [comparison, group] = [uuidv7(), uuidv7()];
    await t.pool.query(`INSERT INTO ${SAMPLE_SCHEMA}.proposal_comparisons (id, run_id, item_ids, status, method, created_at) VALUES ($1, $2, $3, 'succeeded', 'ai', now())`, [comparison, marks.runId, [kept.id, other.id]]);
    await t.pool.query(`INSERT INTO ${SAMPLE_SCHEMA}.proposal_groups (id, run_id, comparison_id, kind, status) VALUES ($1, $2, $3, 'action', 'open')`, [group, marks.runId, comparison]);
    for (const [n, i] of [kept, other].entries()) await t.pool.query(`INSERT INTO ${SAMPLE_SCHEMA}.proposal_group_items (group_id, item_id, position) VALUES ($1, $2, $3)`, [group, i.id, n]);

    const refused = await pm('POST', '/compare');
    assert.deepEqual([refused.status, refused.body.code, refused.body.message], [403, 'not_in_sample', 'Not available in the sample project. In a real project, AI works on this and shows its sources. The sample shows finished AI results.']);
    const settled = await pm('POST', `/groups/${group}/settle`, { sourceVersionId: run.sourceVersionId, members: [kept, other].map((i) => ({ id: i.id, editId: i.editId })), keep: kept.id });
    assert.equal(settled.status, 200, JSON.stringify(settled.body));
    assert.deepEqual(settled.body.items.find((i: { id: string }) => i.id === kept.id).alsoSaid.map((a: { itemId: string }) => a.itemId), [other.id]);
    assert.equal(await inArea('proposal_groups'), 1);
    assert.equal((await t.pool.query('SELECT 1 FROM proposal_groups')).rowCount, 0);
  });

  test('what the sample does not do is refused before it reaches the copy', async () => {
    const { projectId } = await open(mei);
    const r = await inside(mei, projectId)('pm', 'POST', `/projects/${projectId}/questions`, { question: 'Who?' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'not_in_sample');
    assert.match(r.body.message, /^Not available in the sample project\./);
    assert.equal((await mei.request('GET', `/sample/in/${projectId}/sponsor/projects/${projectId}`)).status, 404);
    // Without the page's anti-forgery token nothing changes, as everywhere in Kainow.
    const cookieOnly = await fetch(`${t.base}/sample/in/${projectId}/pm/projects/${projectId}/proposals`, { method: 'POST' });
    assert.equal(cookieOnly.status, 401);
  });

  test('only for someone who has the sample now: not removed, ended, Off, an external partner, or while read-only', async () => {
    const copy = await open(mei);
    const look = () => inside(mei, copy.projectId)('pm', 'GET', `/projects/${copy.projectId}`);
    assert.equal((await look()).status, 200);
    await mei.request('POST', '/sample/remove');
    assert.equal((await look()).status, 403);
    assert.equal((await mei.request('POST', '/sample/open')).status, 403);
    await mei.request('POST', '/sample/restore');
    assert.equal((await look()).status, 200);
    await t.pool.query('UPDATE sample_project_settings SET enabled = false');
    assert.equal((await look()).status, 403);
    await t.pool.query('UPDATE sample_project_settings SET enabled = true');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [mei.userId]);
    assert.equal((await look()).status, 403);
    await t.pool.query(`UPDATE users SET outside = false WHERE id = $1`, [mei.userId]);

    await t.pool.query(`UPDATE operations_state SET protective = true, reason = 'low_space', since = now() WHERE id`);
    t.app.get(OperationsState).invalidate();
    const closed = await look();
    await t.pool.query(`UPDATE operations_state SET protective = false, reason = NULL, since = NULL WHERE id`);
    t.app.get(OperationsState).invalidate();
    assert.deepEqual([closed.status, closed.body.code, closed.body.message], [503, 'sample_closed', 'The sample project is closed while Kainow is read-only.']);
  });

  test('after Kainow was killed the next person waits for no clearing: what is left cannot be reached and goes with the last copy', async () => {
    const old = await open(mei);
    const killed = runner as unknown as { inner: { close(): Promise<void> } | null; copies: Map<string, unknown>; written: number };
    await killed.inner?.close();
    Object.assign(killed, { inner: null, written: 0 });
    killed.copies.clear();
    const fresh = await open(mei);
    assert.equal(await inArea('projects'), 2, 'the old rows were not cleared while the person waited');
    assert.equal((await inside(mei, old.projectId)('pm', 'GET', `/projects/${old.projectId}`)).status, 410);
    assert.equal((await inside(mei, fresh.projectId)('pm', 'GET', '/projects/' + old.projectId)).status, 404);
    assert.equal((await inside(mei, fresh.projectId)('pm', 'GET', '/projects/' + fresh.projectId)).status, 200);
    await runner.stop();
    assert.equal(await inArea('projects'), 0);
  });

  test('without its area the sample says so, and Kainow carries on', async () => {
    await t.pool.query(`ALTER SCHEMA ${SAMPLE_SCHEMA} RENAME TO sample_elsewhere`);
    try {
      const r = await mei.request('POST', '/sample/open');
      assert.deepEqual([r.status, r.body.code, r.body.message], [503, 'sample_unavailable', 'The sample project is not available right now.']);
      assert.equal((await mei.request('GET', '/projects')).status, 200);
    } finally {
      await t.pool.query(`ALTER SCHEMA sample_elsewhere RENAME TO ${SAMPLE_SCHEMA}`);
    }
    await open(mei);
  });
});
