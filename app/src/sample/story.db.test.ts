import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { emptySections } from '../documents/state';
import { SKIP_NO_DB, appRolePool, asAppRole, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { SAMPLE_SCHEMA, buildSampleArea, emptySampleArea, sampleDatabaseUrl } from './area';
import { type StoryCopy, writeBase, writeCopy } from './story';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;
const TUESDAY = new Date('2026-12-22T03:00:00Z');
const SUNDAY = new Date('2027-01-31T03:00:00Z');

describe('the sample project’s story', { skip: SKIP_NO_DB }, () => {
  let owner: Pool;
  let app: Pool;
  let sample: Pool;
  let n = 0;
  const copy = (now: Date): Promise<StoryCopy> => {
    n++;
    return writeCopy(sample, now, { pm: { tokenHash: `pm${n}` }, owner: { tokenHash: `owner${n}` }, member: { tokenHash: `member${n}` } });
  };
  const count = async (sql: string, ...params: unknown[]): Promise<number> => (await sample.query(`SELECT count(*)::int AS n FROM ${sql}`, params)).rows[0].n;

  before(async () => {
    owner = new Pool({ connectionString: testDatabaseUrl() });
    await resetPublicSchema(owner);
    await runMigrations(owner, migrationsDir);
    app = await appRolePool(owner);
    await buildSampleArea(owner, testDatabaseUrl() as string, migrationsDir);
    sample = new Pool({ connectionString: sampleDatabaseUrl(asAppRole(testDatabaseUrl() as string)) });
    await emptySampleArea(sample);
    await writeBase(sample, TUESDAY);
  });
  after(async () => {
    await sample?.end();
    await app?.end();
    await owner.query(`DROP SCHEMA IF EXISTS ${SAMPLE_SCHEMA} CASCADE`);
    await owner.end();
  });

  test('a copy shows the whole flow', async () => {
    const c = await copy(TUESDAY);
    const p = c.projectId;
    const tasks = await count('tasks WHERE project_id = $1', p);
    assert.ok(tasks >= 24 && tasks <= 28, `${tasks} tasks`);
    assert.ok((await count('tasks WHERE project_id = $1 AND depth = 1', p)) >= 4);
    assert.equal(await count('tasks WHERE project_id = $1 AND is_milestone', p), 3);
    assert.equal(await count(`tasks WHERE project_id = $1 AND status = 'blocked'`, p), 1);
    assert.equal(await count('task_series WHERE project_id = $1', p), 1);
    assert.equal(await count(`questions WHERE project_id = $1 AND status = 'open'`, p), 1);
    assert.equal(await count(`extraction_items WHERE run_id = $1`, c.marks.runId), 5);
    assert.equal(await count(`extraction_items WHERE id = $1 AND review_status = 'pending' AND kind = 'action'`, c.marks.carpetItemId), 1);
    assert.equal(await count('lessons WHERE project_id = $1', p), 2);
    assert.equal(await count(`change_requests WHERE project_id = $1 AND status = 'pending' AND kind = 'approve_output'`, p), 1);
    for (const [name, id] of Object.entries(c.marks)) assert.match(id, /^[0-9a-f-]{36}$/, name);
  });

  test('its charter and scope statement are written in full and approved before the project went Active', async () => {
    const c = await copy(TUESDAY);
    const { rows } = await sample.query(
      `SELECT d.key, d.sections, v.body, v.status, v.approval_request_id IS NOT NULL AS approved,
              (SELECT max(at) FROM project_document_events e WHERE e.document_id = d.id AND e.kind = 'approved') < (SELECT at FROM project_transitions WHERE project_id = d.project_id AND to_status = 'active') AS "inTime"
         FROM project_documents d JOIN project_document_versions v ON v.document_id = d.id WHERE d.project_id = $1 ORDER BY d.key`,
      [c.projectId],
    );
    assert.deepEqual(rows.map((r) => [r.key, r.status, r.approved, r.inTime]), [['charter', 'approved', true, true], ['scope', 'approved', true, true]]);
    for (const r of rows) assert.deepEqual(emptySections(r.body, r.sections), [], r.key);
    assert.equal((await sample.query(`SELECT guide_mode FROM projects WHERE id = $1`, [c.projectId])).rows[0].guide_mode, 'simplified');
  });

  test('every quote is where the note says it is', async () => {
    const c = await copy(TUESDAY);
    const { rows } = await sample.query(
      `SELECT i.quote, substr(v.text_content, i.quote_start + 1, i.quote_end - i.quote_start) AS found FROM extraction_items i JOIN source_versions v ON v.id = i.source_version_id WHERE i.run_id = $1`,
      [c.marks.runId],
    );
    assert.equal(rows.length, 5);
    for (const r of rows) assert.equal(r.found, r.quote);
  });

  test('two copies share no person, project or session', async () => {
    const [a, b] = [await copy(TUESDAY), await copy(TUESDAY)];
    assert.notEqual(a.projectId, b.projectId);
    const people = [...Object.values(a.people), ...Object.values(b.people)].map((x) => x.userId);
    assert.equal(new Set(people).size, 6);
    assert.equal(await count('memberships m JOIN memberships o ON o.user_id = m.user_id WHERE m.project_id = $1 AND o.project_id = $2', a.projectId, b.projectId), 0);
  });

  test('whatever day it is, the dates fit the story: one task overdue, nothing planned on a weekend, the shelving late', async () => {
    for (const now of [TUESDAY, SUNDAY]) {
      const c = await copy(now);
      const today = now.toISOString().slice(0, 10);
      const late = (await sample.query(`SELECT title FROM tasks WHERE project_id = $1 AND due_on < $2 AND status NOT IN ('completed', 'cancelled')`, [c.projectId, today])).rows;
      assert.deepEqual(late.map((r) => r.title), ['Confirm the paint colours'], today);
      assert.equal(await count('tasks WHERE project_id = $1 AND (extract(isodow FROM due_on) > 5 OR extract(isodow FROM planned_start) > 5)', c.projectId), 0);
      assert.equal(await count('tasks t JOIN task_start_links l ON l.task_id = t.id JOIN tasks a ON a.id = l.after_task_id WHERE t.id = $1 AND a.due_on >= t.planned_start', c.marks.lateTaskId), 1);
    }
  });

  test('a copy is made in under a second', async () => {
    const t = performance.now();
    await copy(TUESDAY);
    const took = performance.now() - t;
    assert.ok(took < 1000, `${Math.round(took)} ms`);
  });
});
