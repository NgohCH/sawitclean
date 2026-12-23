import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { OperationsState } from '../ops/state';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser } from '../testing/projects';

const DAY = 86_400;

describe('the sample project: 30 days and the organisation’s switch (D193, C141)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let mei: Client;

  // One application for all tests (starting one takes seconds); each test begins again on 9 November 2026, 10:00 UTC+8.
  const START = Date.UTC(2026, 10, 9, 2);
  before(async () => {
    t = await startTestApp(START);
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await seedUser(t.pool, 'mei@example.org');
  });
  beforeEach(async () => {
    t.clock.ms = START;
    await t.pool.query('DELETE FROM login_codes');
    await t.pool.query('DELETE FROM sessions');
    await t.pool.query('DELETE FROM sample_project_views');
    await t.pool.query('UPDATE sample_project_settings SET enabled = true');
    await t.pool.query('UPDATE users SET outside = false');
    admin = await t.signIn('admin@example.org');
    mei = await t.signIn('mei@example.org');
  });
  after(async () => {
    await t?.close();
  });

  const view = async (c: Client) => (await c.request('GET', '/sample')).body;
  const later = async (days: number): Promise<Client> => {
    t.clock.advanceSeconds(days * DAY);
    return t.signIn('mei@example.org');
  };
  const turn = (enabled: unknown, reason: unknown = 'We have our own training') => admin.request('PUT', '/admin/sample-project', { enabled, reason });

  test('the count starts on the first visit, moves at midnight UTC+8, and ends after day 30', async () => {
    assert.deepEqual(await view(mei), { state: 'shown', daysLeft: 30, lastDay: '2026-12-08', canCreateProject: false });
    t.clock.ms = Date.UTC(2026, 10, 9, 15, 59);
    mei = await t.signIn('mei@example.org');
    t.clock.ms = Date.UTC(2026, 10, 9, 15, 59);
    assert.equal((await view(mei)).daysLeft, 30);
    t.clock.ms = Date.UTC(2026, 10, 9, 16, 0);
    assert.equal((await view(mei)).daysLeft, 29);
    mei = await later(28);
    assert.equal((await view(mei)).daysLeft, 1);
    mei = await later(1);
    assert.deepEqual(await view(mei), { state: 'ended', daysLeft: 0, lastDay: '2026-12-08', canCreateProject: false });
  });

  test('a person removes it and brings it back; the count does not stop', async () => {
    await view(mei);
    assert.equal((await mei.request('POST', '/sample/remove')).body.state, 'removed');
    mei = await later(3);
    assert.deepEqual(await view(mei), { state: 'removed', daysLeft: 27, lastDay: '2026-12-08', canCreateProject: false });
    assert.equal((await view(await t.signIn('admin@example.org'))).state, 'shown');
    assert.equal((await mei.request('POST', '/sample/restore')).body.state, 'shown');
    await mei.request('POST', '/sample/remove');
    mei = await later(30);
    const r = await mei.request('POST', '/sample/restore');
    assert.equal(r.status, 409);
    assert.equal(r.body.message, 'The sample project was open to you for 30 days and has now been removed.');
  });

  test('while it is Off nobody has it and no days are used; On again, the days left are as before', async () => {
    await view(admin);
    assert.equal((await turn(false)).status, 200);
    assert.deepEqual(await view(mei), { state: 'off', daysLeft: 0, lastDay: null, canCreateProject: false });
    assert.equal((await view(admin)).state, 'off');
    mei = await later(5);
    admin = await t.signIn('admin@example.org');
    assert.equal((await turn(true)).status, 200);
    assert.equal((await view(mei)).daysLeft, 30);
    assert.equal((await view(admin)).daysLeft, 25);
  });

  test('switching it needs an Enterprise Administrator and a reason, and is audited', async () => {
    mei = await later(100); // after every other test's changes, so this one's is the newest
    admin = await t.signIn('admin@example.org');
    assert.equal((await mei.request('GET', '/admin/sample-project')).status, 403);
    assert.equal((await mei.request('PUT', '/admin/sample-project', { enabled: false, reason: 'x' })).status, 403);
    const before = (await admin.request('GET', '/admin/sample-project')).body;
    assert.equal(before.enabled, true);
    for (const reason of [null, '', '  ', 'x'.repeat(1001)]) assert.equal((await turn(false, reason)).status, 400);
    assert.equal((await turn('no')).status, 400);
    const r = await turn(false);
    assert.equal(r.body.enabled, false);
    assert.equal(r.body.changes.length, before.changes.length + 1);
    assert.equal(r.body.changes[0].reason, 'We have our own training');
    assert.equal(r.body.changes[0].actor, 'admin');
    await turn(false); // nothing changed, nothing written
    const { rows } = await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'sample_project.switched' ORDER BY id DESC`);
    assert.equal(rows.length, before.changes.length + 1);
    assert.deepEqual(rows[0].detail, { reason: 'We have our own training', previous: true, next: false });
  });

  test('an external partner does not have it', async () => {
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [mei.userId]);
    assert.equal((await mei.request('GET', '/sample')).status, 403);
    assert.equal((await mei.request('POST', '/sample/restore')).status, 403);
  });

  test('while Kainow is read-only a first visit is not written, so no day is used', async () => {
    await t.pool.query(`UPDATE operations_state SET protective = true, reason = 'low_space', since = now() WHERE id`);
    t.app.get(OperationsState).invalidate();
    assert.equal((await mei.request('GET', '/sample')).status, 200);
    assert.equal((await t.pool.query('SELECT 1 FROM sample_project_views')).rowCount, 0);
    await t.pool.query(`UPDATE operations_state SET protective = false, reason = NULL, since = NULL WHERE id`);
    t.app.get(OperationsState).invalidate();
  });
});
