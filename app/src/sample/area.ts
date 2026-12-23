import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { APP_ROLE } from '../db/app-role';
import { runMigrations } from '../db/migrate';

/**
 * The sample project's temporary area (D193): a schema with every table Kainow has, holding only dummy people and the
 * copies of the tutorial project that people are trying out. It is never backed up and is emptied whenever nobody uses it.
 *
 * It belongs to a role of its own that has no right on any table in `public`, so nothing that runs in it (its own
 * migrations included) can read or change real data: PostgreSQL refuses. The application's login may take on that role
 * and gets no other right (D170).
 */
export const SAMPLE_SCHEMA = 'kainow_sample';
export const SAMPLE_ROLE = 'kainow_sample';
/** Copies of the rows the migrations themselves put in (stage templates, settings), to put back after emptying. */
const REFERENCE_PREFIX = 'ref__';

const ident = (s: string): string => `"${s.replace(/"/g, '""')}"`;

/** The same database and login, working in the sample's area as the sample's role. */
export function sampleDatabaseUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  // `public` comes second only for what the pg_trgm extension put there; the role can open no table in it.
  url.searchParams.set('options', `-c jit=off -c role=${SAMPLE_ROLE} -c search_path=${SAMPLE_SCHEMA},public`);
  return url.toString();
}

/** What the area was built from. The extension counts: replacing it (a restored database) drops the area's search indexes. */
async function buildMark(pool: Pool, migrationsDir: string): Promise<string> {
  const hash = createHash('sha256');
  for (const f of readdirSync(migrationsDir).filter((n) => /^\d{4}_.+\.sql$/.test(n)).sort()) {
    hash.update(f).update('\0').update(readFileSync(join(migrationsDir, f), 'utf8').replace(/\r\n/g, '\n')).update('\0');
  }
  const extension = (await pool.query<{ oid: string }>(`SELECT oid::text FROM pg_extension WHERE extname = 'pg_trgm'`)).rows[0]?.oid ?? 'none';
  return `built:${hash.digest('hex')}:${extension}`;
}

/**
 * Makes the area, or makes it afresh when the migrations changed since. Run by the migrate step after the real
 * migrations, as the owning superuser. A build that stops half-way leaves no mark, so the next start builds it again.
 */
export async function buildSampleArea(pool: Pool, databaseUrl: string, migrationsDir: string): Promise<'built' | 'current'> {
  await prepareRole(pool);
  const mark = await buildMark(pool, migrationsDir);
  const found = (await pool.query<{ mark: string | null }>(`SELECT obj_description(to_regnamespace($1), 'pg_namespace') AS mark`, [SAMPLE_SCHEMA])).rows[0].mark;
  if (found === mark) return 'current';

  await pool.query(`DROP SCHEMA IF EXISTS ${SAMPLE_SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SAMPLE_SCHEMA} AUTHORIZATION ${SAMPLE_ROLE}`);
  const sample = new Pool({ connectionString: sampleDatabaseUrl(databaseUrl), max: 1 });
  sample.on('error', () => undefined);
  try {
    // Made first, so the migration runner does not find the real one behind it on the search path.
    await sample.query(`CREATE TABLE ${SAMPLE_SCHEMA}.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    await runMigrations(sample, migrationsDir);
    for (const t of await areaTables(sample)) {
      if ((await sample.query(`SELECT 1 FROM ${ident(t)} LIMIT 1`)).rowCount) {
        await sample.query(`CREATE TABLE ${SAMPLE_SCHEMA}.${ident(REFERENCE_PREFIX + t)} AS TABLE ${ident(t)}`);
      }
    }
  } finally {
    await sample.end();
  }
  await pool.query(`COMMENT ON SCHEMA ${SAMPLE_SCHEMA} IS '${mark}'`);
  return 'built';
}

async function prepareRole(pool: Pool): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // Roles belong to the whole server: serialise with another migrate step, as ensureAppRole does.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('kainow.app-role'))`);
    const has = async (role: string): Promise<boolean> => (await c.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [role])).rowCount === 1;
    const attributes = 'NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT';
    await c.query(`${(await has(SAMPLE_ROLE)) ? 'ALTER' : 'CREATE'} ROLE ${SAMPLE_ROLE} ${attributes}`);
    if (await has(APP_ROLE)) await c.query(`GRANT ${SAMPLE_ROLE} TO ${APP_ROLE}`);
    await c.query(`GRANT USAGE ON SCHEMA public TO ${SAMPLE_ROLE}`);
    await c.query('COMMIT');
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/** The area's tables in the order they were made, so a table comes after the ones it refers to. */
async function areaTables(db: Pool | PoolClient, reference = false): Promise<string[]> {
  const { rows } = await db.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') AND c.relname <> 'schema_migrations' ORDER BY c.oid`,
    [SAMPLE_SCHEMA],
  );
  return rows.map((r) => r.name).filter((t) => t.startsWith(REFERENCE_PREFIX) === reference);
}

/**
 * Removes everything people left in the area and puts the reference rows back; nothing to do when nobody is in it.
 * `pool` works as the sample's role. Takes seconds on a slow disk (every table gets a new file), so never while someone waits.
 */
export async function emptySampleArea(pool: Pool): Promise<void> {
  if (!(await pool.query('SELECT 1 FROM users LIMIT 1')).rowCount) return;
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const { rows: guards } = await c.query<{ name: string; tab: string }>(
      `SELECT t.tgname AS name, c.relname AS tab FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND NOT t.tgisinternal AND (t.tgtype & 32) <> 0`,
      [SAMPLE_SCHEMA],
    );
    const setGuards = async (verb: 'DISABLE' | 'ENABLE'): Promise<void> => {
      if (guards.length) await c.query(guards.map((g) => `ALTER TABLE ${ident(g.tab)} ${verb} TRIGGER ${ident(g.name)}`).join(';'));
    };
    const tables = await areaTables(c);
    const kept = new Set(await areaTables(c, true));
    await setGuards('DISABLE');
    await c.query(`TRUNCATE ${tables.map(ident).join(', ')}`);
    for (const t of tables) {
      if (kept.has(REFERENCE_PREFIX + t)) await c.query(`INSERT INTO ${ident(t)} SELECT * FROM ${ident(REFERENCE_PREFIX + t)}`);
    }
    await setGuards('ENABLE');
    await c.query('COMMIT');
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/** The migrate step's call. The sample is an extra: when it cannot be made, Kainow says so and starts without it. */
export async function prepareSampleArea(pool: Pool, databaseUrl: string, migrationsDir: string, say: (line: string) => void): Promise<void> {
  try {
    await buildSampleArea(pool, databaseUrl, migrationsDir);
    say('The sample project is ready.');
  } catch (err) {
    say(`The sample project is not available: ${err instanceof Error ? err.message : 'it could not be made'}`);
  }
}
