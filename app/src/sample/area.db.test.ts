import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { loadDatabaseConfig } from '../config';
import { connectionIsLimited } from '../db/app-role';
import { runMigrations } from '../db/migrate';
import { SKIP_NO_DB, appRolePool, asAppRole, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { SAMPLE_SCHEMA, buildSampleArea, emptySampleArea, prepareSampleArea, sampleDatabaseUrl } from './area';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;
const url = (): string => testDatabaseUrl() as string;

describe('the sample project’s temporary area', { skip: SKIP_NO_DB }, () => {
  let owner: Pool;
  let app: Pool;
  let sample: Pool;

  const tables = async (schema: string): Promise<string[]> =>
    (await owner.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = $1 AND tablename NOT LIKE 'ref\\_\\_%' ORDER BY 1`, [schema])).rows.map((r) => r.t);

  before(async () => {
    owner = new Pool({ connectionString: url() });
    await owner.query(`DROP SCHEMA IF EXISTS ${SAMPLE_SCHEMA} CASCADE`);
    await resetPublicSchema(owner);
    await runMigrations(owner, migrationsDir);
    app = await appRolePool(owner);
    assert.equal(await buildSampleArea(owner, url(), migrationsDir), 'built');
    sample = new Pool({ connectionString: sampleDatabaseUrl(asAppRole(url())) });
  });
  after(async () => {
    await sample?.end();
    await app?.end();
    await owner.query(`DROP SCHEMA IF EXISTS ${SAMPLE_SCHEMA} CASCADE`);
    await owner.end();
  });

  test('it has every table Kainow has', async () => {
    assert.deepEqual(await tables(SAMPLE_SCHEMA), await tables('public'));
  });

  test('building again does nothing while the migrations are the same', async () => {
    assert.equal(await buildSampleArea(owner, url(), migrationsDir), 'current');
  });

  test('the application reaches it only by taking on the sample’s role, and then reaches no real table', async () => {
    await assert.rejects(app.query(`SELECT 1 FROM ${SAMPLE_SCHEMA}.users`), /permission denied/);
    await assert.rejects(sample.query('SELECT 1 FROM public.users'), /permission denied/);
    assert.equal((await sample.query('SELECT 1 FROM users')).rowCount, 0);
    assert.equal(await connectionIsLimited(app), true);
    assert.equal(await connectionIsLimited(sample), true);
  });

  test('a migration that names a table only the real data has fails and leaves that table alone', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kainow-sample-'));
    try {
      cpSync(migrationsDir, dir, { recursive: true });
      writeFileSync(join(dir, '9999_x.sql'), 'UPDATE only_in_public SET a = 1;');
      await owner.query('CREATE TABLE public.only_in_public (a int)');
      await owner.query('INSERT INTO public.only_in_public VALUES (0)');
      await assert.rejects(buildSampleArea(owner, url(), dir), /permission denied/);
      assert.equal((await owner.query('SELECT a FROM public.only_in_public')).rows[0].a, 0);
    } finally {
      await owner.query('DROP TABLE IF EXISTS public.only_in_public');
      rmSync(dir, { recursive: true, force: true });
    }
    // A build that failed, like a new migration, means the next start builds it afresh.
    assert.equal(await buildSampleArea(owner, url(), migrationsDir), 'built');
  });

  test('emptying it removes every person and record, protected ones too, and keeps the reference rows', async () => {
    const count = async (t: string): Promise<number> => Number((await sample.query(`SELECT count(*) AS n FROM ${t}`)).rows[0].n);
    const reference = await count('stage_templates');
    assert.ok(reference > 0);
    const id = uuidv7();
    await sample.query(`INSERT INTO users (id, email, display_name, role) VALUES ($1, 'mei@example.org', 'Mei Member', 'member')`, [id]);
    await sample.query(`INSERT INTO audit_events (id, occurred_at, action, actor_user_id, subject_type, subject_id) VALUES ($1, now(), 'test.event', $2, 'user', 'x')`, [uuidv7(), id]);
    await emptySampleArea(sample);
    assert.equal(await count('users'), 0);
    assert.equal(await count('audit_events'), 0);
    assert.equal(await count('stage_templates'), reference);
    // The protections are on again.
    await assert.rejects(sample.query('TRUNCATE audit_events'));
  });

  test('a build that fails is said and never stops Kainow from starting', async () => {
    const said: string[] = [];
    await prepareSampleArea(owner, url(), join(tmpdir(), 'no-such-folder'), (line) => said.push(line));
    assert.equal(said.length, 1);
    assert.match(said[0], /^The sample project is not available: /);
    said.length = 0;
    await prepareSampleArea(owner, url(), migrationsDir, (line) => said.push(line));
    assert.deepEqual(said, ['The sample project is ready.']);
  });

  test('the build leaves the real tables as they were', async () => {
    assert.ok((await owner.query('SELECT 1 FROM schema_migrations')).rowCount);
    assert.ok((await owner.query('SELECT 1 FROM stage_templates')).rowCount);
  });
});
