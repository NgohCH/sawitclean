import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { loadDatabaseConfig } from '../config';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { seedProject, seedUser } from '../testing/projects';
import { runMigrations } from './migrate';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;
const CHECK = '23514';
const UNIQUE = '23505';
const RESTRICT = '23001';
/** What change_requests accepted before 0073 (the database after 0072). */
const KINDS_BEFORE = [
  'authorise_proposal', 'amend_task', 'cancel_task', 'supersede_decision', 'withdraw_decision', 'deadline_review', 'reconcile_completion', 'risk_handover', 'approve_output',
  'set_budget', 'finance_adjustment', 'amend_shared_item', 'remove_shared_item', 'set_own_dates', 'reschedule_task', 'amend_series', 'stop_series',
];
const TARGETS_BEFORE = ['extraction_item', 'human_proposal', 'task', 'decision', 'risk', 'output_version', 'project_budget', 'expenditure', 'shared_item', 'task_series'];

describe('project documents and the PM guide: tables (0073)', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let user: string;

  before(async () => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
    user = await seedUser(pool, 'pm@example.org');
  });
  after(async () => {
    await pool.end();
  });

  async function state(sql: string, params: unknown[] = []): Promise<string> {
    try {
      await pool.query(sql, params);
      return 'ok';
    } catch (err) {
      return (err as { code?: string }).code ?? 'unknown';
    }
  }
  const newProject = () => seedProject(pool, { status: 'active', members: [{ userId: user, role: 'pm' }] });
  async function document(project: string, key = 'charter'): Promise<string> {
    const id = uuidv7();
    await pool.query(`INSERT INTO project_documents (id, project_id, key, sections, created_by, created_at) VALUES ($1, $2, $3, '[]', $4, now())`, [id, project, key, user]);
    return id;
  }
  async function version(doc: string, no = 1): Promise<string> {
    const id = uuidv7();
    await pool.query(`INSERT INTO project_document_versions (id, document_id, version_no, body, status, created_by, created_at) VALUES ($1, $2, $3, '## Purpose', 'draft', $4, now())`, [id, doc, no, user]);
    return id;
  }

  test('one of each document in a project, from the nine keys only', async () => {
    const project = await newProject();
    await document(project);
    const again = `INSERT INTO project_documents (id, project_id, key, created_by, created_at) VALUES ($1, $2, $3, $4, now())`;
    assert.equal(await state(again, [uuidv7(), project, 'charter', user]), UNIQUE);
    assert.equal(await state(again, [uuidv7(), project, 'memo', user]), CHECK);
    assert.equal(await state(again, [uuidv7(), project, 'scope', user]), 'ok');
  });

  test('a skip has its time, person and reason, or none of them', async () => {
    const doc = await document(await newProject());
    assert.equal(await state(`UPDATE project_documents SET skipped_at = now() WHERE id = $1`, [doc]), CHECK);
    assert.equal(await state(`UPDATE project_documents SET skipped_at = now(), skipped_by = $2 WHERE id = $1`, [doc, user]), CHECK);
    assert.equal(await state(`UPDATE project_documents SET skipped_at = now(), skipped_by = $2, skip_reason = 'Covered by the contract' WHERE id = $1`, [doc, user]), 'ok');
  });

  test("a version's text never changes and it is never deleted; its status may change", async () => {
    const doc = await document(await newProject());
    const v = await version(doc);
    assert.equal(await state(`UPDATE project_document_versions SET body = 'Other' WHERE id = $1`, [v]), RESTRICT);
    assert.equal(await state(`DELETE FROM project_document_versions WHERE id = $1`, [v]), RESTRICT);
    assert.equal(await state(`UPDATE project_document_versions SET status = 'approved' WHERE id = $1`, [v]), 'ok');
    assert.equal(await state(`UPDATE project_document_versions SET status = 'agreed' WHERE id = $1`, [v]), CHECK);
    assert.equal(await state(`INSERT INTO project_document_versions (id, document_id, version_no, body, status, created_by, created_at) VALUES ($1, $2, 1, 'x', 'draft', $3, now())`, [uuidv7(), doc, user]), UNIQUE);
  });

  test('a document has at most one approved version', async () => {
    const doc = await document(await newProject());
    const [one, two] = [await version(doc, 1), await version(doc, 2)];
    await pool.query(`UPDATE project_document_versions SET status = 'approved' WHERE id = $1`, [one]);
    assert.equal(await state(`UPDATE project_document_versions SET status = 'approved' WHERE id = $1`, [two]), UNIQUE);
  });

  test("a document's history is append-only", async () => {
    const doc = await document(await newProject());
    const e = uuidv7();
    await pool.query(`INSERT INTO project_document_events (id, document_id, kind, actor_id, at) VALUES ($1, $2, 'started', $3, now())`, [e, doc, user]);
    assert.equal(await state(`DELETE FROM project_document_events WHERE id = $1`, [e]), RESTRICT);
    assert.equal(await state(`UPDATE project_document_events SET kind = 'saved' WHERE id = $1`, [e]), RESTRICT);
  });

  test('the guide: known modes, phases, item states and months only', async () => {
    const p = await newProject();
    assert.equal(await state(`UPDATE projects SET guide_mode = 'full' WHERE id = $1`, [p]), CHECK);
    assert.equal(await state(`UPDATE projects SET guide_phase = 'middle' WHERE id = $1`, [p]), CHECK);
    assert.equal(await state(`UPDATE projects SET guide_mode = 'complete', guide_phase = 'planning', guide_set_at = now() WHERE id = $1`, [p]), 'ok');
    const item = (key: string, s: string, month: string | null) =>
      state(`INSERT INTO guide_items (project_id, key, state, month, by_id, at) VALUES ($1, $2, $3, $4, $5, now())`, [p, key, s, month, user]);
    assert.equal(await item('risk_review', 'ticked', '2026-13'), CHECK);
    assert.equal(await item('risk_review', 'open', null), CHECK);
    assert.equal(await item('risk_review', 'ticked', '2026-12'), 'ok');
    assert.equal(await item('risk_review', 'ticked', null), UNIQUE);
  });

  test('change requests accept a document approval, and every kind they accepted before', async () => {
    const project = await newProject();
    const doc = await document(project);
    const v = await version(doc);
    assert.equal(
      await state(
        `INSERT INTO change_requests (id, project_id, kind, target_kind, target_id, required_approvals, status, submitted_by, submitted_at)
         VALUES ($1, $2, 'approve_document', 'document_version', $3, 1, 'pending', $4, now())`,
        [uuidv7(), project, v, user],
      ),
      'ok',
    );
    const allowed = async (column: string) => {
      const { def } = (await pool.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'change_requests'::regclass AND conname = $1`, [`change_requests_${column}_check`])).rows[0];
      return [...(def as string).matchAll(/'([^']+)'::text/g)].map((m) => m[1]).sort();
    };
    assert.deepEqual(await allowed('kind'), [...KINDS_BEFORE, 'approve_document'].sort());
    assert.deepEqual(await allowed('target_kind'), [...TARGETS_BEFORE, 'document_version'].sort());
  });
});
