import 'reflect-metadata';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import { createApp } from '../bootstrap';
import { seedOrganisation, seedProject, seedUser } from '../testing/projects';
import { loadConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { CaptureSender, FakeClock, NO_FAN_OUT_NUDGE, testEnv } from '../testing/fakes';
import { UsersService } from './users.service';

const EMAIL = 'admin@example.org';

describe('people over HTTP', { skip: SKIP_NO_DB }, () => {
  let app: INestApplication;
  let pool: Pool;
  let base: string;
  let cookie: string;
  let csrf: string;
  let adminId: string;
  let clock: FakeClock;

  async function api(method: string, path: string, body?: unknown, signedIn = true): Promise<{ status: number; body: any }> {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(signedIn ? { Cookie: cookie, 'X-CSRF-Token': csrf } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  }

  beforeEach(async () => {
    const sender = new CaptureSender();
    clock = new FakeClock(Date.UTC(2026, 10, 9, 2, 0, 0));
    const config = loadConfig(testEnv(testDatabaseUrl() as string));
    pool = new Pool({ connectionString: config.databaseUrl });
    await resetPublicSchema(pool);
    await runMigrations(pool, config.migrationsDir);
    await seedOrganisation(pool);
    adminId = (await new UsersService(pool, clock.now).create({ email: EMAIL, displayName: 'Admin' })).id;
    // New Administrators must be on an organisation email domain.
    await pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES (gen_random_uuid(), 'example.org', $1, now())`, [adminId]);
    app = await createApp(config, { codeSender: sender, clock: clock.now, logger: false, fanOutNudge: NO_FAN_OUT_NUDGE, extractionQueue: { enqueue: async () => undefined } });
    await app.listen(0);
    base = await app.getUrl();
    await api('POST', '/auth/request-code', { email: EMAIL }, false);
    const verify = await fetch(`${base}/auth/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, code: sender.lastCode(EMAIL) }) });
    cookie = (verify.headers.getSetCookie()[0] ?? '').split(';')[0];
    csrf = ((await verify.json()) as { csrfToken: string }).csrfToken;
  });
  afterEach(async () => {
    await app?.close();
    await pool?.end();
  });

  test('listing people needs a signed-in administrator', async () => {
    assert.equal((await api('GET', '/users', undefined, false)).status, 401);
  });

  test('lists everyone with their status, oldest first', async () => {
    clock.advanceSeconds(1); // people added at the same instant would have no defined order
    await api('POST', '/users', { email: 'second@example.org', displayName: 'Second' });
    const { users } = (await api('GET', '/users')).body;
    assert.deepEqual(users.map((u: any) => [u.email, u.status, u.role]), [[EMAIL, 'active', 'enterprise_administrator'], ['second@example.org', 'active', 'enterprise_administrator']]);
  });

  test('each person carries their roles and access by project: not Closed, not ended, and never the project content (D196)', async () => {
    const member = await seedUser(pool, 'member@example.org');
    const gone = await seedUser(pool, 'gone@example.org');
    const held = await seedUser(pool, 'held@example.org');
    const alpha = await seedProject(pool, { name: 'Alpha', status: 'active', members: [{ userId: adminId, role: 'pm' }, { userId: member, role: 'member' }, { userId: gone, role: 'member', revoked: true }, { userId: held, role: 'member' }] });
    await pool.query(`UPDATE memberships SET held_at = '2026-11-08T00:00:00Z' WHERE user_id = $1`, [held]);
    const beta = await seedProject(pool, { name: 'Beta', status: 'planned', members: [{ userId: adminId, role: 'pm' }, { userId: adminId, role: 'owner' }, { userId: member, role: 'member', startsOn: '2026-12-01' }] });
    await seedProject(pool, { status: 'closed', members: [{ userId: adminId, role: 'pm' }, { userId: member, role: 'member' }] });
    const grant = (projectId: string, userId: string, kind: string, decision: string | null, expiresOn = '2026-12-01') =>
      pool.query(
        `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision)
         VALUES (gen_random_uuid(), $1, $2, $3, 'Check', 'All', '2026-11-01', $4, $5, now(), $6)`,
        [projectId, userId, kind, expiresOn, adminId, decision],
      );
    await grant(beta, member, 'audit', 'approved');
    await grant(alpha, member, 'audit', null); // still waiting for a decision
    await grant(alpha, gone, 'oversight', 'approved', '2026-11-08'); // ended yesterday
    await grant(alpha, held, 'oversight', 'approved');
    for (const expiresOn of [null, '2026-11-08']) {
      const { rows } = await pool.query(
        `INSERT INTO leadership_grants (id, user_id, scope_kind, starts_on, expires_on, reason, granted_by, granted_at)
         VALUES (gen_random_uuid(), $1, 'projects', '2026-11-01', $2, 'Summary', $3, now()) RETURNING id`,
        [held, expiresOn, adminId],
      );
      await pool.query(`INSERT INTO leadership_grant_projects (grant_id, project_id) VALUES ($1, $2)`, [rows[0].id, alpha]);
    }
    const { users } = (await api('GET', '/users')).body;
    const roles = (email: string) => users.find((u: any) => u.email === email).access.map((a: any) => [a.projectName, a.as, a.state]);
    assert.deepEqual(roles(EMAIL).sort(), [['Alpha', 'pm', 'active'], ['Beta', 'owner', 'active'], ['Beta', 'pm', 'active']], 'every role; none in a Closed project');
    assert.deepEqual(roles('member@example.org'), [['Alpha', 'member', 'active'], ['Beta', 'member', 'scheduled'], ['Beta', 'audit', 'active']], 'by project; a later start says so');
    assert.deepEqual(roles('gone@example.org'), [], 'a revoked role is not listed');
    assert.deepEqual(roles('held@example.org'), [['Alpha', 'member', 'on_hold'], ['Alpha', 'oversight', 'suspended']], 'a role On Hold also stops access there');
    const heldRow = users.find((u: any) => u.email === 'held@example.org');
    assert.deepEqual(heldRow.leadership, [{ scopeKind: 'projects', names: ['Alpha'], state: 'active' }], 'an ended Leadership access is not listed');
    assert.deepEqual(Object.keys(heldRow.access[0]).sort(), ['as', 'projectId', 'projectName', 'state'], 'names, roles and states only');
  });

  test('a disabled person can be enabled again, which is audited, clears any lock and is safe to repeat', async () => {
    const second = (await api('POST', '/users', { email: 'back@example.org', displayName: 'Back' })).body.user;
    assert.equal((await api('POST', `/users/${second.id}/disable`)).status, 204);
    await pool.query(`UPDATE users SET locked_until = now() + interval '1 hour', failed_code_attempts = 5 WHERE id = $1`, [second.id]);
    clock.advanceSeconds(1);
    assert.equal((await api('POST', `/users/${second.id}/enable`)).status, 204);
    assert.equal((await api('POST', `/users/${second.id}/enable`)).status, 204, 'repeating is harmless');
    const row = (await pool.query('SELECT status, locked_until, failed_code_attempts FROM users WHERE id = $1', [second.id])).rows[0];
    assert.deepEqual([row.status, row.locked_until, row.failed_code_attempts], ['active', null, 0]);
    const audit = await pool.query(`SELECT actor_user_id FROM audit_events WHERE action = 'user.enabled' AND subject_id = $1`, [second.id]);
    assert.equal(audit.rowCount, 1, 'only the real change is audited');
    assert.equal(audit.rows[0].actor_user_id, adminId);
    assert.equal((await api('POST', '/users/not-a-uuid/enable')).status, 404);
    assert.equal((await api('POST', `/users/00000000-0000-4000-8000-000000000000/enable`)).status, 404);
  });

  test('a second administrator can be added and the first can then be disabled, but never the last', async () => {
    assert.equal((await api('POST', `/users/${adminId}/disable`)).status, 409, 'the only administrator cannot be disabled');
    const second = (await api('POST', '/users', { email: 'second@example.org', displayName: 'Second' })).body.user;
    assert.equal((await api('POST', `/users/${second.id}/disable`)).status, 204);
    assert.equal((await api('GET', '/users')).body.users.find((u: any) => u.id === second.id).status, 'disabled');
    assert.equal((await api('POST', `/users/${adminId}/disable`)).status, 409, 'now the last active one again');
  });
});
