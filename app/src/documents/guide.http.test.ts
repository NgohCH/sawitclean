import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain, markParent } from '../testing/sub-projects';

const FAMILY = 'Documents and the PM guide are not available for parent projects or sub-projects yet.';
const READ_ONLY = 'Documents and the PM guide are read-only while the project is Deferred, Closed or archived.';

describe('the PM guide (guided mode)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let project: string;

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, ids.admin);
    for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'ann', 'auditor']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    ids.out = await seedUser(t.pool, 'jane@partnerco.example');
    project = await seedProject(t.pool, {
      status: 'active',
      name: 'Harbour survey',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.deputy, role: 'deputy_pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.sponsor, role: 'sponsor' },
        { userId: ids.ann, role: 'member' },
        { userId: ids.out, role: 'member' },
      ],
    });
    await t.pool.query(
      `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision, decided_by, decided_at)
       VALUES ($1, $2, $3, 'audit', 'p', 's', '2026-11-01', '2026-11-30', $4, now(), 'approved', $4, now())`,
      [uuidv7(), project, ids.auditor, ids.owner],
    );
    for (const p of ['admin', 'pm', 'deputy', 'owner', 'sponsor', 'ann', 'auditor']) c[p] = await t.signIn(`${p}@example.org`);
    c.out = await t.signIn('jane@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.out]);
  });
  afterEach(async () => {
    await t?.close();
  });

  const url = (p = '') => `/projects/${project}/guide${p}`;
  const guide = async (who = c.pm) => {
    const r = await who.request('GET', url());
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.guide;
  };
  const items = async (who = c.pm): Promise<Record<string, any>> => Object.fromEntries((await guide(who)).phases.flatMap((p: any) => p.items).map((i: any) => [i.key, i]));
  const mode = async (m: string) => assert.equal((await c.pm.request('POST', url('/mode'), { mode: m })).status, 200);
  const mark = (key: string, state: string, reason?: string, who = c.pm) => who.request('POST', url(`/items/${key}`), { state, ...(reason === undefined ? {} : { reason }) });
  const status = (s: string) => t.pool.query(`UPDATE projects SET status = $2, closure_outcome = $3 WHERE id = $1`, [project, s, s === 'closed' ? 'abandoned' : null]);
  const task = async (o: { due?: string; status?: string; milestone?: boolean; hours?: number | null; deleted?: boolean } = {}) => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, is_milestone, effort_hours, completed_at, authorised_by, authorised_at, deleted_at, deleted_by, delete_reason)
       VALUES ($1, $2, NULL, 0, 'Dive', $3, $4, $5, $6, $7, CASE WHEN $5 = 'completed' THEN now() END, $3, now(), CASE WHEN $8 THEN now() END, CASE WHEN $8 THEN $3::uuid END, CASE WHEN $8 THEN 'x' END)`,
      [id, project, ids.pm, o.due ?? '2027-06-01', o.status ?? 'not_started', o.milestone ?? false, o.hours ?? null, o.deleted ?? false],
    );
    return id;
  };
  const risk = async () => {
    const proposal = uuidv7();
    await t.pool.query(`INSERT INTO human_proposals (id, project_id, kind, text, proposed_by, proposed_at) VALUES ($1, $2, 'risk', 'R', $3, now())`, [proposal, project, ids.owner]);
    await t.pool.query(
      `INSERT INTO risks (id, project_id, description, severity, status, responsible_id, origin_proposal_id, authorised_by, authorised_at) VALUES ($1, $2, 'Delay', 'high', 'open', $3, $4, $3, now())`,
      [uuidv7(), project, ids.owner, proposal],
    );
  };
  const approveDocument = async (key: string) => {
    const d = (await c.pm.request('POST', `/projects/${project}/documents/${key}/start`, {})).body.document;
    const r = await c.pm.request('POST', `/projects/${project}/changes`, { kind: 'approve_document', targetKind: 'document_version', targetId: d.latest.id, terms: {} });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await c.owner.request('POST', `/changes/${r.body.request.id}/approve`, { version: 1 })).status, 200);
  };
  const is = async (key: string, state: string, why?: string) => assert.equal((await items())[key].state, state, why ?? key);

  test('off at first; the PM turns it on, and the phase and items follow', async () => {
    assert.deepEqual([(await guide()).mode, (await guide()).phases], [null, []]);
    await mode('simplified');
    const g = await guide();
    assert.deepEqual([g.mode, g.phase, g.suggestedPhase, g.may.change], ['simplified', 'executing', 'executing', true]);
    assert.deepEqual(g.phases.map((p: any) => [p.key, p.label, p.items.length]), [['initiating', 'Initiating', 2], ['planning', 'Planning', 5], ['executing', 'Executing', 4], ['closing', 'Closing', 5]]);
    assert.deepEqual(
      (({ key, text, kind, required, document, state }) => ({ key, text, kind, required, document, state }))((await items()).roles),
      { key: 'roles', text: 'Required roles accepted', kind: 'auto', required: true, document: null, state: 'done' },
    );
    assert.ok((await t.pool.query(`SELECT guide_set_at FROM projects WHERE id = $1`, [project])).rows[0].guide_set_at);
    assert.equal((await c.pm.request('POST', url('/phase'), { phase: 'closing' })).status, 200);
    assert.equal((await guide()).phase, 'closing');
    for (const body of [{ mode: 'x' }, {}]) assert.equal((await c.pm.request('POST', url('/mode'), body)).status, 400);
    assert.equal((await c.pm.request('POST', url('/phase'), { phase: 'x' })).status, 400);
  });

  test('a document item is done when the document is approved, and not needed when it is skipped', async () => {
    await mode('simplified');
    await is('doc.charter', 'open');
    await approveDocument('charter');
    await is('doc.charter', 'done');
    assert.equal((await c.pm.request('POST', `/projects/${project}/documents/scope/skip`, { reason: 'x' })).status, 200);
    await is('doc.scope', 'not_needed');
  });

  test('required roles: open while one is missing', async () => {
    await mode('simplified');
    await is('roles', 'done');
    await t.pool.query(`UPDATE memberships SET revoked_at = now(), revoked_by = $2, revoke_reason = 'x' WHERE project_id = $1 AND role IN ('owner', 'sponsor')`, [project, ids.pm]);
    await is('roles', 'open');
  });

  test('tasks, milestones, effort, and nothing overdue or blocked', async () => {
    await mode('complete');
    await task({ deleted: true, milestone: true, hours: 2 });
    for (const key of ['tasks', 'milestones', 'estimates', 'on_track']) await is(key, 'open', `${key}: a deleted task does not count`);
    const one = await task();
    await is('tasks', 'done');
    await is('on_track', 'done');
    await is('milestones', 'open');
    await is('estimates', 'open');
    await t.pool.query(`UPDATE tasks SET is_milestone = true, effort_hours = 3 WHERE id = $1`, [one]);
    await is('milestones', 'done');
    await is('estimates', 'done');
    await task({ status: 'completed', due: '2026-10-01' });
    await is('estimates', 'done', 'a finished task needs no estimate');
    await is('on_track', 'done', 'a finished task is not overdue');
    await t.pool.query(`UPDATE tasks SET status = 'blocked' WHERE id = $1`, [one]);
    await is('on_track', 'open');
    await t.pool.query(`UPDATE tasks SET status = 'in_progress', due_on = '2026-11-08' WHERE id = $1`, [one]);
    await is('on_track', 'open');
    await t.pool.query(`UPDATE tasks SET status = 'completed', completed_at = now(), effort_hours = NULL WHERE id = $1`, [one]);
    await is('estimates', 'done', 'with every task finished it stays ticked');
  });

  test('risks, budget, resources, lessons', async () => {
    await mode('complete');
    for (const key of ['risks', 'budget', 'resources', 'lessons']) await is(key, 'open');
    await risk();
    await is('risks', 'done');
    const cr = uuidv7();
    await t.pool.query(
      `INSERT INTO change_requests (id, project_id, kind, target_kind, target_id, version, required_approvals, status, submitted_by, submitted_at)
       VALUES ($1, $2, 'set_budget', 'project_budget', $2, 1, 1, 'authorised', $3, now())`,
      [cr, project, ids.pm],
    );
    await t.pool.query(`INSERT INTO budget_versions (id, project_id, amount, currency, change_request_id, approved_at) VALUES ($1, $2, 1000, 'MYR', $3, now())`, [uuidv7(), project, cr]);
    await is('budget', 'done');
    const line = uuidv7();
    await t.pool.query(
      `INSERT INTO resource_lines (id, project_id, one_off_kind, description, status, created_by, created_at, updated_at) VALUES ($1, $2, 'other', 'Boat', 'cancelled', $3, now(), now())`,
      [line, project, ids.pm],
    );
    await is('resources', 'open', 'a cancelled line does not count');
    await t.pool.query(`UPDATE resource_lines SET status = 'needed' WHERE id = $1`, [line]);
    await is('resources', 'done');
    await t.pool.query(`INSERT INTO lessons (id, project_id, kind, text, added_by, added_at) VALUES ($1, $2, 'repeat', 'Book early', $3, now())`, [uuidv7(), project, ids.pm]);
    await is('lessons', 'done');
    await t.pool.query(`UPDATE lessons SET deleted_at = now(), deleted_by = $2 WHERE project_id = $1`, [project, ids.pm]);
    await is('lessons', 'open');
  });

  test('open items settled, and the project closed', async () => {
    await mode('simplified');
    await is('open_items', 'done');
    const one = await task();
    await is('open_items', 'open');
    await is('closed', 'open');
    await t.pool.query(`UPDATE tasks SET status = 'completed', completed_at = now() WHERE id = $1`, [one]);
    await is('open_items', 'done');
    await task();
    await status('closed');
    await is('closed', 'done');
    await is('open_items', 'done', 'a closed project passed that gate');
    assert.equal((await guide()).phase, 'closing');
  });

  test('ticks, monthly ticks that open again, and Not needed', async () => {
    await mode('simplified');
    assert.equal((await mark('accepted', 'ticked')).status, 200);
    assert.equal((await mark('status_report', 'ticked')).status, 200);
    await is('accepted', 'done');
    await is('status_report', 'done');
    // The test clock starts on 9 November 2026.
    await t.pool.query(`UPDATE guide_items SET month = '2026-10' WHERE key = 'status_report'`);
    await is('status_report', 'open');
    await is('accepted', 'done');
    assert.equal((await mark('accepted', 'open')).status, 200);
    await is('accepted', 'open');
    assert.equal((await mark('budget', 'not_needed', 'Paid by the department')).status, 200);
    assert.deepEqual([(await items()).budget.state, (await items()).budget.reason], ['not_needed', 'Paid by the department']);
    assert.equal((await items(c.deputy)).budget.reason, 'Paid by the department');
    assert.equal((await mark('budget', 'open')).status, 200);
    await is('budget', 'open');
  });

  test('what is refused, in plain words', async () => {
    const off = await mark('accepted', 'ticked');
    assert.deepEqual([off.status, off.body.message], [409, 'Turn the PM guide on first.']);
    await mode('simplified');
    for (const [key, state, text] of [
      ['tasks', 'ticked', 'Kainow ticks this item by itself.'],
      ['doc.charter', 'ticked', 'Kainow ticks this item by itself.'],
      ['roles', 'not_needed', 'Kainow requires this, so it cannot be marked Not needed.'],
      ['doc.charter', 'not_needed', 'Skip the document on the Documents page instead.'],
    ]) {
      const r = await mark(key, state, 'x');
      assert.deepEqual([r.status, r.body.message], [409, text], key);
    }
    assert.equal((await mark('accepted', 'done')).status, 400);
    assert.equal((await mark('nonsense', 'ticked')).status, 404);
    assert.equal((await mark('kick_off', 'ticked')).status, 404, 'not in Simplified');
    assert.equal((await mark('budget', 'not_needed', 'password: Tr0ub4dor&3xyz')).status, 400);
    for (const s of ['deferred', 'closed']) {
      await status(s);
      for (const r of [await mark('accepted', 'ticked'), await c.pm.request('POST', url('/mode'), { mode: 'complete' }), await c.pm.request('POST', url('/phase'), { phase: 'closing' })]) {
        assert.deepEqual([r.status, r.body.message], [409, READ_ONLY], s);
      }
      assert.equal((await guide()).may.change, false);
    }
  });

  test('changing the mode, or turning the guide off and on, keeps every tick', async () => {
    await mode('complete');
    await mark('kick_off', 'ticked');
    await mark('accepted', 'ticked');
    await mode('simplified');
    assert.equal((await items()).kick_off, undefined);
    await mode('complete');
    await is('kick_off', 'done');
    await mode('off');
    assert.equal((await guide()).mode, null);
    await mode('complete');
    await is('accepted', 'done');
  });

  test('nobody but the PM and Deputies can tell the guide exists', async () => {
    await mode('simplified');
    const routes: Array<[string, string, object?]> = [['GET', url()], ['POST', url('/mode'), { mode: 'off' }], ['POST', url('/phase'), { phase: 'closing' }], ['POST', url('/items/accepted'), { state: 'ticked' }]];
    for (const p of ['owner', 'sponsor', 'ann', 'auditor', 'out', 'admin']) {
      for (const [method, path, body] of routes) assert.equal((await c[p].request(method as 'GET', path, body)).status, 404, `${p} ${path}`);
      const detail = (await c[p].request('GET', `/projects/${project}`)).body.project;
      assert.ok(detail && !('guide' in detail), p);
    }
    for (const p of ['pm', 'deputy']) assert.deepEqual((await c[p].request('GET', `/projects/${project}`)).body.project.guide, { mode: 'simplified' }, p);
    assert.equal((await guide(c.deputy)).may.change, false);
    for (const [method, path, body] of routes.slice(1)) assert.equal((await c.deputy.request(method as 'POST', path, body)).status, 403, path);
  });

  test('nothing about the guide is written to the History, the audit or search', async () => {
    const count = async (table: string) => Number((await t.pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
    const history = async (who: Client) => (await who.request('GET', `/projects/${project}/history/events`)).body;
    const before = [await count('audit_events'), JSON.stringify(await history(c.owner)), JSON.stringify(await history(c.pm))];
    await mode('complete');
    await c.pm.request('POST', url('/phase'), { phase: 'closing' });
    await mark('accepted', 'ticked');
    await mark('kick_off', 'not_needed', 'Nightjar team already met');
    await mode('simplified');
    assert.deepEqual([await count('audit_events'), JSON.stringify(await history(c.owner)), JSON.stringify(await history(c.pm))], before);
    for (const who of [c.pm, c.owner]) assert.ok(!JSON.stringify((await who.request('GET', '/search?q=nightjar')).body.projects ?? []).includes('Nightjar'));
  });

  test('after a handover the new PM has the same ticks and the old PM gets nothing', async () => {
    await mode('simplified');
    await mark('accepted', 'ticked');
    await t.pool.query(`UPDATE memberships SET revoked_at = now(), revoked_by = $2, revoke_reason = 'Handover' WHERE project_id = $1 AND role = 'pm'`, [project, ids.owner]);
    const next = await seedUser(t.pool, 'next@example.org');
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'pm', '2026-11-01')`, [uuidv7(), project, next]);
    c.next = await t.signIn('next@example.org');
    assert.equal((await items(c.next)).accepted.state, 'done');
    assert.equal((await guide(c.next)).may.change, true);
    assert.equal((await c.pm.request('GET', url())).status, 404);
  });

  test('a new project can start with the guide; a parent project has none', async () => {
    const dept = await seedDepartment(t.pool, 'Surveys');
    const create = (extra: object) => c.pm.request('POST', '/projects', { name: `P ${uuidv7()}`, purpose: 'x', owningDepartmentId: dept, ...extra });
    const on = await create({ guideMode: 'complete' });
    assert.equal(on.status, 201, JSON.stringify(on.body));
    assert.deepEqual(on.body.project.guide, { mode: 'complete' });
    assert.ok((await t.pool.query(`SELECT guide_set_at FROM projects WHERE id = $1`, [on.body.project.id])).rows[0].guide_set_at);
    assert.ok(!JSON.stringify((await t.pool.query(`SELECT detail FROM audit_events WHERE subject_id = $1`, [on.body.project.id])).rows).includes('complete'));
    assert.equal((await create({})).body.project.guide, null);
    assert.equal((await create({ guideMode: 'x' })).status, 400);
    assert.equal((await create({ guideMode: 'simplified', isParent: true })).status, 400);
    await markParent(t.pool, project);
    const r = await c.pm.request('POST', url('/mode'), { mode: 'simplified' });
    assert.deepEqual([r.status, r.body.message], [409, FAMILY]);
    assert.equal((await c.pm.request('GET', `/projects/${project}`)).body.project.guide, null);
  });
});
