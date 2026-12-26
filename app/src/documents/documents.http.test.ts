import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain, markParent } from '../testing/sub-projects';

const STALE = 'Someone saved a newer version while you were writing. Copy your text, open the newest version and add your changes.';
const FAMILY = 'Documents and the PM guide are not available for parent projects or sub-projects yet.';
const READ_ONLY = 'Documents and the PM guide are read-only while the project is Deferred, Closed or archived.';

describe('project documents (guided mode)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let project: string;

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, ids.admin);
    for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'ann', 'auditor', 'stranger']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    ids.out = await seedUser(t.pool, 'jane@partnerco.example');
    project = await seedProject(t.pool, {
      status: 'draft',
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
    await t.pool.query(`UPDATE projects SET purpose = 'Map the harbour floor.', planned_end = '2027-03-01' WHERE id = $1`, [project]);
    await t.pool.query(
      `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision, decided_by, decided_at)
       VALUES ($1, $2, $3, 'audit', 'p', 's', '2026-11-01', '2026-11-30', $4, now(), 'approved', $4, now())`,
      [uuidv7(), project, ids.auditor, ids.owner],
    );
    for (const p of ['admin', 'pm', 'deputy', 'owner', 'sponsor', 'ann', 'auditor', 'stranger']) c[p] = await t.signIn(`${p}@example.org`);
    c.out = await t.signIn('jane@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.out]);
  });
  afterEach(async () => {
    await t?.close();
  });

  const list = (who: Client) => who.request('GET', `/projects/${project}/documents`);
  const get = (who: Client, key = 'charter') => who.request('GET', `/projects/${project}/documents/${key}`);
  const act = (who: Client, what: string, body: object = {}, key = 'charter') => who.request('POST', `/projects/${project}/documents/${key}/${what}`, body);
  const save = (who: Client, body: string, basedOn: number, key = 'charter') => act(who, 'versions', { body, basedOn }, key);
  const row = async (who: Client, key = 'charter') => (await list(who)).body.documents.find((d: any) => d.key === key);
  const count = async (table: string) => Number((await t.pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

  test("starting the charter fills in the project's purpose, its people and the planned end", async () => {
    const r = await act(c.pm, 'start');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const d = (await get(c.pm)).body.document;
    assert.equal(d.state, 'draft');
    assert.equal(d.latest.versionNo, 1);
    assert.match(d.latest.body, /^## Purpose\n\nMap the harbour floor\.\n/);
    assert.ok(d.latest.body.includes('## Key people\n\n- Project Manager: pm\n- Deputy Project Manager: deputy\n- Owner: owner\n- Sponsor: sponsor\n'));
    assert.ok(d.latest.body.includes('## Main milestones\n\n- Planned end: 1 March 2027\n'));
    assert.deepEqual(d.emptySections, ['Objectives', 'In scope', 'Not in scope', 'Budget', 'Biggest risks', 'How we will know it succeeded']);
    assert.deepEqual(d.events.map((e: any) => e.kind), ['started']);
    // Hints are for the people who write; a reader gets the text alone.
    assert.equal(d.sections[0].hint, 'Why this project exists and what problem it solves.');
    assert.equal((await get(c.ann)).body.document.sections, undefined);
    const again = await act(c.pm, 'start');
    assert.deepEqual([again.status, again.body.message], [409, 'This document has already been started.']);
  });

  test('a closing report starts with the planned end; without one nothing is filled in', async () => {
    await act(c.pm, 'start', {}, 'closing_report');
    assert.ok((await get(c.pm, 'closing_report')).body.document.latest.body.includes('## Final cost and dates\n\n- Planned end: 1 March 2027\n'));
    await t.pool.query(`UPDATE projects SET planned_end = NULL WHERE id = $1`, [project]);
    await act(c.pm, 'start');
    assert.ok(!(await get(c.pm)).body.document.latest.body.includes('Planned end'));
  });

  test('the list holds all nine in order, with their state and what the reader may do', async () => {
    const all = (await list(c.ann)).body.documents;
    assert.deepEqual(all.map((d: any) => d.key), ['charter', 'scope', 'closing_report', 'stakeholders', 'communications', 'quality', 'changes', 'procurement', 'acceptance']);
    assert.deepEqual([...new Set(all.map((d: any) => d.state))], ['not_started']);
    assert.ok(all.every((d: any) => Object.values(d.may).every((x) => x === false)));
    assert.equal((await row(c.pm)).may.start, true);
    assert.equal((await row(c.deputy)).may.skip, false);
    await act(c.deputy, 'start');
    const mine = await row(c.pm);
    assert.deepEqual([mine.state, mine.latestVersionNo, mine.approvedVersionNo, mine.lastEditedBy.displayName], ['draft', 1, null, 'deputy']);
    assert.deepEqual([mine.may.start, mine.may.write, mine.may.skip, mine.may.restrict], [false, true, true, true]);
  });

  test('the Project Manager and Deputy write; others in the project read; outsiders see nothing', async () => {
    assert.equal((await act(c.deputy, 'start')).status, 201);
    assert.equal((await save(c.deputy, '## Purpose\n\nMap it.', 1)).status, 201);
    for (const who of ['owner', 'sponsor', 'ann', 'out', 'auditor']) {
      assert.equal((await save(c[who], 'Mine', 2)).status, 403, who);
      assert.equal((await act(c[who], 'start', {}, 'scope')).status, 403, who);
      assert.equal((await get(c[who])).body.document.latest.versionNo, 2, who);
    }
    for (const who of ['stranger', 'admin']) {
      for (const r of [await list(c[who]), await get(c[who]), await save(c[who], 'Mine', 2), await act(c[who], 'start', {}, 'scope'), await c[who].request('GET', `/projects/${project}/documents/charter/versions/1`)]) assert.equal(r.status, 404, who);
    }
    assert.equal((await get(c.pm, 'memo')).status, 404);
    assert.equal((await act(c.pm, 'start', {}, 'memo')).status, 404);
  });

  test('one version can be read, by its number', async () => {
    await act(c.pm, 'start');
    await save(c.pm, 'Second text', 1);
    const read = (n: string) => c.ann.request('GET', `/projects/${project}/documents/charter/versions/${n}`);
    const one = (await read('1')).body.version;
    assert.match(one.body, /Map the harbour floor/);
    assert.deepEqual([(await read('2')).body.version.body, (await read('2')).body.version.createdBy.displayName], ['Second text', 'pm']);
    for (const n of ['3', '0', 'x', '99999999999']) assert.equal((await read(n)).status, 404, n);
  });

  test('two people editing one version: the second is refused and nothing is overwritten', async () => {
    await act(c.pm, 'start');
    assert.equal((await save(c.pm, 'From the Project Manager', 1)).status, 201);
    const late = await save(c.deputy, 'From the Deputy', 1);
    assert.deepEqual([late.status, late.body.message], [409, STALE]);
    const d = (await get(c.pm)).body.document;
    assert.deepEqual(d.versions.map((v: any) => v.versionNo), [2, 1]);
    assert.equal(d.latest.body, 'From the Project Manager');
    // At the same moment, exactly one of them wins.
    const both = await Promise.all([save(c.pm, 'A', 2), save(c.deputy, 'B', 2)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  });

  test('saving without a change makes no version; empty, too long or missing text is refused', async () => {
    await act(c.pm, 'start');
    await save(c.pm, 'Text', 1);
    assert.equal((await save(c.pm, 'Text', 2)).status, 201);
    assert.equal((await get(c.pm)).body.document.latest.versionNo, 2);
    for (const body of ['  ', 'x'.repeat(100_001), 'a\u0000b']) assert.equal((await save(c.pm, body, 2)).status, 400);
    assert.equal((await act(c.pm, 'versions', { basedOn: 2 })).status, 400);
    assert.equal((await act(c.pm, 'versions', { body: 'Text' })).status, 400);
    assert.equal((await save(c.pm, 'x'.repeat(100_000), 2)).status, 201);
    const notStarted = await save(c.pm, 'Text', 0, 'scope');
    assert.deepEqual([notStarted.status, notStarted.body.message], [409, 'Start this document first.']);
  });

  test('a Restricted document exists only for its managers', async () => {
    await act(c.pm, 'start');
    assert.equal((await act(c.deputy, 'restricted', { restricted: true })).status, 403);
    assert.equal((await act(c.pm, 'restricted', { restricted: 'yes' })).status, 400);
    assert.equal((await act(c.pm, 'restricted', { restricted: true })).status, 200);
    for (const who of ['ann', 'out', 'auditor']) {
      assert.equal((await get(c[who])).status, 404, who);
      assert.equal((await c[who].request('GET', `/projects/${project}/documents/charter/versions/1`)).status, 404, who);
      assert.equal(await row(c[who]), undefined, who);
      assert.ok(!JSON.stringify((await list(c[who])).body).toLowerCase().includes('charter'), who);
    }
    for (const who of ['pm', 'deputy', 'owner', 'sponsor']) assert.equal((await get(c[who])).body.document.restricted, true, who);
    await act(c.pm, 'restricted', { restricted: false });
    assert.equal((await get(c.ann)).status, 200);
    assert.deepEqual((await get(c.ann)).body.document.events.map((e: any) => e.kind), ['started', 'restricted', 'unrestricted']);
  });

  test('a document can be Restricted before anything is written', async () => {
    await act(c.pm, 'restricted', { restricted: true });
    assert.equal(await row(c.ann), undefined);
    await act(c.pm, 'start');
    assert.equal((await get(c.ann)).status, 404);
    assert.equal((await get(c.owner)).status, 200);
  });

  test('skipping needs a reason, which only the Project Manager and Deputies read; it can be brought back', async () => {
    await act(c.pm, 'start');
    assert.equal((await act(c.pm, 'skip')).status, 400);
    assert.equal((await act(c.deputy, 'skip', { reason: 'Not needed' })).status, 403);
    assert.equal((await act(c.pm, 'skip', { reason: 'Covered by the contract' })).status, 200);
    for (const who of ['ann', 'owner', 'sponsor', 'auditor']) {
      const [one, all] = [await get(c[who]), await list(c[who])];
      assert.equal(one.body.document.state, 'skipped', who);
      assert.ok(!JSON.stringify([one.body, all.body]).includes('Covered by'), who);
    }
    for (const who of ['pm', 'deputy']) assert.equal((await get(c[who])).body.document.skipped.reason, 'Covered by the contract', who);
    const write = await save(c.pm, 'More', 1);
    assert.deepEqual([write.status, write.body.message], [409, 'This document is skipped. Bring it back first.']);
    assert.equal((await act(c.pm, 'skip', { reason: 'Again' })).status, 409);
    assert.equal((await act(c.deputy, 'bring-back')).status, 403);
    assert.equal((await act(c.pm, 'bring-back')).status, 200);
    assert.equal((await row(c.pm)).state, 'draft');
    assert.equal((await act(c.pm, 'bring-back')).status, 409);
    // One never started: skipped, then not started again.
    await act(c.pm, 'skip', { reason: 'No suppliers' }, 'procurement');
    assert.equal((await act(c.pm, 'start', {}, 'procurement')).status, 409);
    await act(c.pm, 'bring-back', {}, 'procurement');
    assert.equal((await row(c.pm, 'procurement')).state, 'not_started');
    assert.equal((await act(c.pm, 'start', {}, 'procurement')).status, 201);
  });

  test('an approved document cannot be skipped', async () => {
    await act(c.pm, 'start');
    await t.pool.query(`UPDATE project_document_versions SET status = 'approved'`);
    const r = await act(c.pm, 'skip', { reason: 'Not needed' });
    assert.deepEqual([r.status, r.body.message], [409, 'An approved document cannot be skipped.']);
    assert.equal((await row(c.pm)).state, 'approved');
  });

  test('a credential in the text or a reason is refused and nothing is saved', async () => {
    await act(c.pm, 'start');
    const before = [await count('project_document_versions'), await count('project_document_events')];
    assert.equal((await save(c.pm, 'password: hunter2hunter2', 1)).status, 400);
    assert.equal((await act(c.pm, 'skip', { reason: 'password: hunter2hunter2' })).status, 400);
    assert.deepEqual([await count('project_document_versions'), await count('project_document_events')], before);
  });

  test('parent projects and sub-projects have no documents', async () => {
    await markParent(t.pool, project);
    for (const r of [await list(c.pm), await get(c.pm), await act(c.pm, 'start')]) assert.deepEqual([r.status, r.body.message], [409, FAMILY]);
    const parent = await seedProject(t.pool, { status: 'active', name: 'Whole coast', members: [{ userId: ids.stranger, role: 'pm' }] });
    await markParent(t.pool, parent);
    await t.pool.query(`UPDATE projects SET is_parent = false, parent_id = $2 WHERE id = $1`, [project, parent]);
    for (const r of [await list(c.ann), await get(c.pm), await act(c.pm, 'start')]) assert.deepEqual([r.status, r.body.message], [409, FAMILY]);
    assert.equal((await list(c.admin)).status, 404);
  });

  test('a Deferred, Closed or archived project is read-only', async () => {
    await act(c.pm, 'start');
    await act(c.pm, 'skip', { reason: 'Later' }, 'scope');
    for (const status of ['deferred', 'closed']) {
      await t.pool.query(`UPDATE projects SET status = $2, closure_outcome = $3 WHERE id = $1`, [project, status, status === 'closed' ? 'abandoned' : null]);
      if (status === 'closed') await t.pool.query(`INSERT INTO project_archive_events (id, project_id, kind, actor_id, at, reason) VALUES ($1, $2, 'archived', $3, now(), 'Filed')`, [uuidv7(), project, ids.owner]);
      assert.equal((await get(c.ann)).status, 200, status);
      assert.ok(Object.values((await row(c.pm)).may).every((x) => x === false), status);
      for (const r of [
        await act(c.pm, 'start', {}, 'quality'), await save(c.pm, 'More', 1), await act(c.pm, 'restricted', { restricted: true }),
        await act(c.pm, 'skip', { reason: 'x' }), await act(c.pm, 'bring-back', {}, 'scope'),
      ]) assert.deepEqual([r.status, r.body.message], [409, READ_ONLY], status);
      assert.equal((await save(c.ann, 'More', 1)).status, 403, status);
    }
  });

  test('the audit trail names the document and version, never the text or a reason', async () => {
    await act(c.pm, 'start');
    await save(c.pm, 'A very secret plan', 1);
    await act(c.pm, 'restricted', { restricted: true });
    await act(c.pm, 'skip', { reason: 'Covered by the contract' });
    await act(c.pm, 'bring-back');
    const rows = (await t.pool.query(`SELECT action, detail FROM audit_events WHERE action LIKE 'document.%' ORDER BY occurred_at, id`)).rows;
    assert.deepEqual(rows.map((r) => r.action).sort(), ['document.brought_back', 'document.restricted', 'document.saved', 'document.skipped', 'document.started']);
    assert.deepEqual(rows.find((r) => r.action === 'document.saved').detail, { projectId: project, key: 'charter', versionNo: 2 });
    assert.ok(!/secret plan|contract/.test(JSON.stringify(rows)));
  });
});
