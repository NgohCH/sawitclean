import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';

const NO_SCOPE = 'This project has no approved scope statement. People may start work without agreeing what is included.';
const NO_CHARTER = 'This project has no approved charter. People may start work without agreeing why, or who decides.';
const NEITHER = 'This project has no approved charter or scope statement. People may start work without agreeing why, or what is included.';

describe('going Active without a charter or scope statement (guided mode)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let project: string;

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'owner', 'ann']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    project = await seedProject(t.pool, {
      status: 'planned',
      name: 'Harbour survey',
      members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.owner, role: 'owner' }, { userId: ids.ann, role: 'member' }],
    });
    for (const p of ['admin', 'pm', 'owner', 'ann']) c[p] = await t.signIn(`${p}@example.org`);
    await guided('simplified');
  });
  afterEach(async () => {
    await t?.close();
  });

  const guided = (mode: string | null) => t.pool.query(`UPDATE projects SET guide_mode = $2, guide_set_at = now() WHERE id = $1`, [project, mode]);
  const status = (s: string) => t.pool.query(`UPDATE projects SET status = $2 WHERE id = $1`, [project, s]);
  const doc = (key: string, what: string, body: object = {}) => c.pm.request('POST', `/projects/${project}/documents/${key}/${what}`, body);
  const ask = async (key: string) => {
    const d = (await doc(key, 'start')).body.document;
    const r = await c.pm.request('POST', `/projects/${project}/changes`, { kind: 'approve_document', targetKind: 'document_version', targetId: d.latest.id, terms: {} });
    return r.body.request.id as string;
  };
  const approve = async (key: string) => assert.equal((await c.owner.request('POST', `/changes/${await ask(key)}/approve`, { version: 1 })).status, 200);
  const go = (body: object = {}, who = c.pm) => who.request('POST', `/projects/${project}/transition`, { to: 'active', ...body });
  const refused = async (body: object, text: string) => {
    const r = await go(body);
    assert.deepEqual([r.status, r.body.message], [409, text]);
  };
  const detail = async (who = c.pm) => (await who.request('GET', `/projects/${project}`)).body.project;
  const events = async (who: Client) => (await who.request('GET', `/projects/${project}/history/events`)).body.events as any[];

  test('the closing page is told of an unfinished closing report, on a guided project and for its leadership only', async () => {
    const report = async (who: Client) => (await who.request('GET', `/projects/${project}/closure`)).body.closingReport;
    assert.deepEqual([await report(c.pm), await report(c.owner), await report(c.ann)], ['not_started', 'not_started', null]);
    await guided(null);
    assert.equal(await report(c.owner), null);
    await guided('complete');
    await approve('closing_report');
    assert.equal(await report(c.owner), null);
    await doc('closing_report', 'versions', { body: 'A later draft', basedOn: 1 });
    assert.equal(await report(c.owner), null, 'it was approved once');
  });

  test('it warns, asks for a reason, then goes ahead; only the Project Manager and Deputies read that and why in the History', async () => {
    assert.deepEqual([(await detail()).missingDocuments, (await detail(c.owner)).missingDocuments], [['charter', 'scope'], ['charter', 'scope']]);
    assert.ok(!('missingDocuments' in (await detail(c.ann))));
    await refused({}, NEITHER);
    await refused({ reason: 'x' }, NEITHER);
    await refused({ withoutDocuments: true }, 'A reason is required.');
    await refused({ withoutDocuments: true, reason: '  ' }, 'A reason is required.');
    assert.equal((await detail()).status, 'planned');
    const r = await go({ withoutDocuments: true, reason: 'The dive season starts on Monday' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.project.status, 'active');
    const last = async (who: Client) => {
      const x = (await detail(who)).transitions.at(-1);
      return [x.to, x.reason, x.missingDocuments];
    };
    assert.deepEqual(await last(c.pm), ['active', 'The dive season starts on Monday', ['charter', 'scope']]);
    for (const who of [c.ann, c.owner, c.admin]) assert.deepEqual(await last(who), ['active', null, undefined]);
    assert.ok(!('missingDocuments' in (await detail())), 'only while it can still be made Active');
  });

  test('it names only what is missing; approved or skipped is enough, waiting is not', async () => {
    const waiting = await ask('charter');
    await approve('scope');
    await refused({}, NO_CHARTER);
    assert.deepEqual((await detail()).missingDocuments, ['charter']);
    assert.equal((await c.owner.request('POST', `/changes/${waiting}/reject`, { reason: 'x' })).status, 200);
    await doc('charter', 'skip', { reason: 'Covered by the contract' });
    assert.deepEqual((await detail()).missingDocuments, []);
    const r = await go();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual((await detail()).transitions.at(-1).missingDocuments, []);
  });

  test('a scope statement alone missing', async () => {
    await approve('charter');
    await refused({}, NO_SCOPE);
  });

  test('fast track uses its one reason for both; the missing roles are told first', async () => {
    await status('draft');
    assert.ok(!('missingDocuments' in (await detail(c.owner))), 'only the PM fast-tracks');
    await refused({ reason: 'Urgent' }, NEITHER);
    await t.pool.query(`UPDATE memberships SET revoked_at = now(), revoked_by = $2, revoke_reason = 'x' WHERE project_id = $1 AND role = 'owner'`, [project, ids.pm]);
    await refused({ reason: 'Urgent' }, 'The required roles are not all active yet. Still needed: an Owner or a Sponsor.');
    await t.pool.query(`UPDATE memberships SET revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL WHERE project_id = $1`, [project]);
    assert.equal((await go({ reason: 'Urgent', withoutDocuments: true })).status, 200);
    const last = (await detail(c.ann)).transitions.at(-1);
    assert.deepEqual([last.reason, 'missingDocuments' in last], ['Urgent', false], 'a fast track always has a reason, for everyone');
  });

  test('a project without the guide moves as before, and so do Move to Planned, Resume and Reopen', async () => {
    await status('draft');
    assert.equal((await go({ to: 'planned' })).status, 200);
    const stage = (await detail()).stage.stage;
    for (const from of ['deferred', 'closed']) {
      await t.pool.query(`UPDATE projects SET status = $2, closure_outcome = $3 WHERE id = $1`, [project, from, from === 'closed' ? 'abandoned' : null]);
      const r = await go({ reason: 'Again', stage }, c.owner);
      assert.equal(r.status, 200, `${from} ${JSON.stringify(r.body)}`);
    }
    await status('planned');
    await guided(null);
    assert.deepEqual((await detail()).missingDocuments, []);
    assert.equal((await go()).status, 200);
  });

  test('skipping and bringing back the charter or scope statement shows in the History, no other document', async () => {
    await doc('charter', 'skip', { reason: 'Covered by the contract' });
    await doc('charter', 'bring-back');
    await doc('scope', 'skip', { reason: 'One page is enough' });
    await doc('stakeholders', 'skip', { reason: 'Everyone is known' });
    const lines = await events(c.ann);
    assert.deepEqual(
      lines.map((e) => [e.kind, e.detail.key, e.reason, e.actor]).sort(),
      [['document_brought_back', 'charter', null, 'pm'], ['document_skipped', 'charter', 'Covered by the contract', 'pm'], ['document_skipped', 'scope', 'One page is enough', 'pm']],
    );
    assert.ok(lines.every((e) => e.id && e.at));
    // An Administrator without a role has no History to read.
    assert.equal((await c.admin.request('GET', `/projects/${project}/history/events`)).status, 404);
    // A Restricted charter's lines: only to those who may read it.
    await doc('charter', 'restricted', { restricted: true });
    assert.deepEqual((await events(c.ann)).map((e) => e.detail.key), ['scope']);
    assert.equal((await events(c.owner)).length, 3);
  });
});
