import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { DOES_NOT_APPROVE_COMMITMENTS } from '../outputs/approval-handler';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';

describe('approving a project document (guided mode)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let project: string;

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'ann']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    project = await seedProject(t.pool, {
      status: 'draft',
      name: 'Harbour survey',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.deputy, role: 'deputy_pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.sponsor, role: 'sponsor' },
        { userId: ids.ann, role: 'member' },
      ],
    });
    for (const p of Object.keys(ids)) c[p] = await t.signIn(`${p}@example.org`);
    await act('start');
  });
  afterEach(async () => {
    await t?.close();
  });

  const base = () => `/projects/${project}/documents/charter`;
  const act = (what: string, body: object = {}, who = c.pm) => who.request('POST', `${base()}/${what}`, body);
  const doc = async (who = c.pm) => (await who.request('GET', base())).body.document;
  const save = async (body: string) => {
    const r = await act('versions', { body, basedOn: (await doc()).latestVersionNo });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  };
  const versionId = async (n?: number) => {
    const d = await doc();
    return d.versions.find((v: any) => v.versionNo === (n ?? d.latestVersionNo)).id as string;
  };
  const ask = async (who = c.pm, n?: number, extra: object = {}) =>
    who.request('POST', `/projects/${project}/changes`, { kind: 'approve_document', targetKind: 'document_version', targetId: await versionId(n), terms: {}, ...extra });
  const asked = async (who = c.pm) => {
    const r = await ask(who);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.request as { id: string; version: number };
  };
  const approve = (who: Client, r: { id: string; version: number }) => who.request('POST', `/changes/${r.id}/approve`, { version: r.version });
  const versions = async () => Object.fromEntries((await doc()).versions.map((v: any) => [v.versionNo, v.status]));
  const requests = async (who: Client) => (await who.request('GET', `/projects/${project}/changes`)).body as any[];
  const listOf = (r: any): any[] => (Array.isArray(r) ? r : r.requests);
  const needs = async (who: Client) => ((await who.request('GET', '/dashboard/me')).body.needsYou as any[]).filter((x) => x.kind === 'approval');

  test('in a Draft project the Project Manager asks and the Owner approves', async () => {
    const r = await asked();
    assert.equal((await doc()).state, 'waiting');
    const shown = listOf(await requests(c.owner)).find((x) => x.id === r.id);
    assert.deepEqual([shown.document, shown.notice, shown.mayApprove], [{ key: 'charter', title: 'Charter', versionNo: 1 }, DOES_NOT_APPROVE_COMMITMENTS, true]);
    const [need] = await needs(c.owner);
    assert.deepEqual([need.label, need.link], ['Approve a document: Charter', `#/projects/${project}/documents/charter`]);

    const done = await approve(c.owner, r);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const d = await doc();
    assert.deepEqual([d.state, d.approvedVersionNo, d.approved.versionNo], ['approved', 1, 1]);
    assert.ok(d.approved.approvedAt);
    assert.deepEqual(d.events.map((e: any) => [e.kind, e.actor.displayName]), [['started', 'pm'], ['approval_requested', 'pm'], ['approved', 'owner']]);
    assert.deepEqual(await needs(c.owner), []);
    const audit = (await t.pool.query(`SELECT action, detail FROM audit_events WHERE action IN ('document.approval_requested', 'document.approved') ORDER BY action`)).rows;
    assert.deepEqual(audit.map((a) => [a.action, a.detail.key, a.detail.versionNo]), [['document.approval_requested', 'charter', 1], ['document.approved', 'charter', 1]]);
  });

  test("the project's approval count applies", async () => {
    await t.pool.query(`UPDATE approval_policy SET required = 2`);
    const r = await asked();
    await approve(c.owner, r);
    assert.equal((await doc()).state, 'waiting');
    await approve(c.sponsor, r);
    assert.equal((await doc()).state, 'approved');
  });

  test('approving a later version replaces the earlier one, which stands until that moment', async () => {
    await approve(c.owner, await asked());
    await save('Second');
    await save('Third');
    assert.deepEqual(await versions(), { 1: 'approved', 2: 'draft', 3: 'draft' });
    const r = await asked();
    assert.deepEqual(await versions(), { 1: 'approved', 2: 'draft', 3: 'draft' });
    assert.equal((await doc()).state, 'approved');
    await approve(c.owner, r);
    assert.deepEqual(await versions(), { 1: 'superseded', 2: 'draft', 3: 'approved' });
    assert.deepEqual((await doc()).events.slice(-2).map((e: any) => [e.kind, e.versionNo]), [['approved', 3], ['superseded', 1]]);
  });

  test('a Deputy may ask; a Member may not; the Project Manager may not approve', async () => {
    assert.equal((await ask(c.ann)).status, 403);
    assert.equal((await ask(c.owner)).status, 403);
    const r = await asked(c.deputy);
    for (const who of [c.pm, c.deputy, c.ann]) assert.equal((await approve(who, r)).status, 403);
    assert.equal((await doc()).state, 'waiting');
  });

  test('only the newest draft can be put for approval, and never a skipped document', async () => {
    await save('Second');
    const old = await ask(c.pm, 1);
    assert.deepEqual([old.status, old.body.message], [409, 'Only the newest version can be put for approval.']);
    await approve(c.owner, await asked());
    const again = await ask();
    assert.deepEqual([again.status, again.body.message], [409, 'This version has already been approved.']);
    await act('versions', { body: 'x', basedOn: 2 });
    await t.pool.query(`UPDATE project_documents SET skipped_at = now(), skipped_by = $1, skip_reason = 'x'`, [ids.pm]);
    assert.equal((await ask()).status, 409);
  });

  test('text saved after asking changes nothing about the version waiting; asking for the newer one ends the older request', async () => {
    const first = await asked();
    await save('Second');
    assert.equal((await doc()).state, 'waiting');
    const second = await asked();
    const all = listOf(await requests(c.owner));
    assert.equal(all.find((x) => x.id === first.id).status, 'superseded');
    assert.equal(all.find((x) => x.id === second.id).status, 'pending');
    assert.equal((await approve(c.owner, first)).status, 409);
    await save('Third');
    assert.equal((await approve(c.owner, second)).status, 200);
    assert.deepEqual(await versions(), { 1: 'draft', 2: 'approved', 3: 'draft' });
  });

  test('a waiting request about a Restricted document shows only to its managers', async () => {
    const r = await asked();
    assert.equal(listOf(await requests(c.ann)).length, 1);
    await act('restricted', { restricted: true });
    assert.deepEqual(listOf(await requests(c.ann)), []);
    assert.deepEqual(await needs(c.ann), []);
    for (const who of ['pm', 'deputy', 'owner', 'sponsor']) assert.equal(listOf(await requests(c[who])).length, 1, who);
    assert.equal((await needs(c.owner)).length, 1);
    // Not even by its number.
    for (const [what, body] of [['approve', { version: 1 }], ['reject', { reason: 'x' }], ['withdraw', { reason: 'x' }]] as const) {
      assert.equal((await c.ann.request('POST', `/changes/${r.id}/${what}`, body)).status, 404, what);
    }
    for (const path of ['', '/history/events', '/history']) {
      const h = await c.ann.request('GET', `/projects/${project}${path}`);
      assert.ok(!JSON.stringify(h.body ?? '').toLowerCase().includes('charter'), path);
    }
    // An Administrator without a role reads the project's details and its list of changes, never its documents.
    const admin = await t.signIn('admin@example.org');
    assert.ok(!JSON.stringify((await requests(admin)) ?? '').toLowerCase().includes('charter'));
    assert.equal((await approve(c.owner, r)).status, 200);
  });

  test("skipping ends the waiting request and takes it off the Owner's list", async () => {
    const r = await asked();
    assert.equal((await needs(c.owner)).length, 1);
    await act('skip', { reason: 'Covered by the contract' });
    const ended = listOf(await requests(c.owner)).find((x) => x.id === r.id);
    assert.equal(ended.status, 'withdrawn');
    assert.equal(ended.outcomeReason, 'The document was skipped, so this approval request ended.');
    assert.deepEqual(await needs(c.owner), []);
    await act('bring-back');
    assert.equal((await doc()).state, 'draft');
  });

  test('closing the project ends every waiting approval; reopened, it can be asked for again', async () => {
    const charter = await asked();
    const scope = (await c.pm.request('POST', `/projects/${project}/documents/scope/start`, {})).body.document;
    assert.equal((await c.pm.request('POST', `/projects/${project}/changes`, { kind: 'approve_document', targetKind: 'document_version', targetId: scope.latest.id, terms: {} })).status, 201);
    await t.pool.query(`UPDATE projects SET status = 'planned' WHERE id = $1`, [project]);
    const stage = (await c.owner.request('GET', `/projects/${project}`)).body.project.stages[0].name;
    const closed = await c.owner.request('POST', `/projects/${project}/transition`, { to: 'closed', outcome: 'abandoned', reason: 'No longer needed' });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    const all = listOf(await requests(c.owner));
    assert.deepEqual(all.map((r) => [r.status, r.outcomeReason]), Array(2).fill(['withdrawn', 'The project was closed, so this approval request ended.']));
    assert.deepEqual(await needs(c.owner), []);
    assert.equal((await doc()).state, 'draft');
    const { rows } = await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'change.withdrawn' AND subject_id = $1`, [charter.id]);
    assert.ok(rows.length === 1 && rows[0].detail.documentId, 'each names its own document');
    assert.equal((await c.owner.request('POST', `/projects/${project}/transition`, { to: 'active', reason: 'Needed after all', stage })).status, 200);
    assert.equal((await ask()).status, 201);
  });

  test('with no Owner or Sponsor yet, asking works and says why nobody can approve', async () => {
    await t.pool.query(`UPDATE memberships SET revoked_at = now(), revoked_by = $2, revoke_reason = 'x' WHERE project_id = $1 AND role IN ('owner', 'sponsor')`, [project, ids.pm]);
    const r = await ask();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.request.why, 'Not enough approvers: needs 1, the project has 0.');
  });

  test('asking works while Draft, Planned or Active, and is refused in a read-only project', async () => {
    for (const status of ['planned', 'active']) {
      await t.pool.query(`UPDATE projects SET status = $2 WHERE id = $1`, [project, status]);
      const r = await asked();
      assert.equal((await approve(c.owner, r)).status, 200, status);
      await save(`Written while ${status}`);
    }
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [project]);
    const r = await ask();
    assert.deepEqual([r.status, r.body.message], [409, 'Documents and the PM guide are read-only while the project is Deferred, Closed or archived.']);
  });

  test('a rejected version can be asked for again', async () => {
    const r = await asked();
    assert.equal((await c.owner.request('POST', `/changes/${r.id}/reject`, { reason: 'Add the budget' })).status, 200);
    assert.equal((await doc()).state, 'draft');
    assert.equal((await ask()).status, 201);
  });
});
