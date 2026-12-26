import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { runMigrations } from './migrate';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;

describe('proposal groups schema (grouped repeats)', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  const user = uuidv7();
  const run = uuidv7();
  const otherRun = uuidv7();
  const item = uuidv7();
  const other = uuidv7();
  let comparison: string;

  before(async () => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
    await pool.query(`INSERT INTO users (id, email, display_name, role, status, created_at) VALUES ($1, 'a@example.org', 'A', 'enterprise_administrator', 'active', now())`, [user]);
    const source = uuidv7();
    const version = uuidv7();
    await pool.query(`INSERT INTO sources (id, title, created_by, created_at) VALUES ($1, 'T', $2, now())`, [source, user]);
    await pool.query(
      `INSERT INTO source_versions (id, source_id, version_no, origin, text_content, text_sha256, char_count, created_by, created_at)
       VALUES ($1, $2, 1, 'paste', 'Notes.', 'x', 6, $3, now())`,
      [version, source, user],
    );
    for (const id of [run, otherRun]) {
      await pool.query(`INSERT INTO extraction_runs (id, source_version_id, requested_by, status, created_at) VALUES ($1, $2, $3, 'succeeded', now())`, [id, version, user]);
    }
    for (const [position, id] of [item, other].entries()) {
      await pool.query(
        `INSERT INTO extraction_items (id, run_id, source_version_id, position, kind, text, quote, quote_matches, created_at)
         VALUES ($1, $2, $3, $4, 'decision', 'Use A', 'Notes.', 0, now())`,
        [id, run, version, position],
      );
    }
    comparison = await addComparison(run, [item, other], 'succeeded');
  });
  after(async () => {
    await pool.end();
  });

  async function addComparison(runId: string, items: string[], status: string): Promise<string> {
    const id = uuidv7();
    await pool.query(
      `INSERT INTO proposal_comparisons (id, run_id, requested_by, item_ids, status, failure_code, created_at) VALUES ($1, $2, $3, $4, $5, $6, now())`,
      [id, runId, user, items, status, status === 'failed' ? 'provider_error' : null],
    );
    return id;
  }

  const group = async (status: string, kept: string | null, by: string | null, at: Date | null): Promise<string> => {
    try {
      await pool.query(
        `INSERT INTO proposal_groups (id, run_id, comparison_id, kind, status, kept_item_id, closed_by, closed_at) VALUES ($1, $2, $3, 'decision', $4, $5, $6, $7)`,
        [uuidv7(), run, comparison, status, kept, by, at],
      );
      return 'ok';
    } catch (err) {
      return (err as { constraint?: string }).constraint ?? String(err);
    }
  };

  test('a group has the kept proposal, who and when exactly when it is settled', async () => {
    const at = new Date();
    assert.equal(await group('settled', item, user, at), 'ok');
    for (const status of ['open', 'ended', 'replaced']) {
      assert.equal(await group(status, null, null, null), 'ok', status);
      for (const [kept, by, when] of [[item, null, null], [null, user, null], [null, null, at], [item, user, at]] as const) {
        assert.equal(await group(status, kept, by, when), 'proposal_groups_closed_when_settled', status);
      }
    }
    for (const [kept, by, when] of [[null, user, at], [item, null, at], [item, user, null]] as const) {
      assert.equal(await group('settled', kept, by, when), 'proposal_groups_closed_when_settled');
    }
  });

  test('one queued or running comparison at a time holds the same first proposal of a run', async () => {
    const refused = { constraint: 'proposal_comparisons_one_active' };
    const first = await addComparison(run, [item, other], 'queued');
    await assert.rejects(addComparison(run, [item], 'queued'), refused);
    await assert.rejects(addComparison(run, [item], 'running'), refused);
    await addComparison(run, [other, item], 'running'); // another part of a long list
    await addComparison(otherRun, [item], 'queued');
    await addComparison(run, [item], 'succeeded');
    await pool.query(`UPDATE proposal_comparisons SET status = 'succeeded' WHERE id = $1`, [first]);
    await addComparison(run, [item], 'queued');
    // An empty list has no first proposal, so the rule above could not hold it.
    await assert.rejects(addComparison(run, [], 'queued'), { constraint: 'proposal_comparisons_items' });
  });

  test('a correction may say from how many proposals it was combined, never fewer than two', async () => {
    const edit = (n: number | null) =>
      pool.query(`INSERT INTO extraction_item_edits (id, item_id, text, edited_by, edited_at, combined_from) VALUES ($1, $2, 'Use A', $3, now(), $4)`, [uuidv7(), item, user, n]);
    await edit(null);
    await edit(2);
    await assert.rejects(edit(1), { code: '23514' });
  });

  test('a failure says why, a combined owner or due comes with a wording, and a separated proposal says who and when', async () => {
    await assert.rejects(
      pool.query(`INSERT INTO proposal_comparisons (id, run_id, item_ids, status, created_at) VALUES ($1, $2, $3, 'failed', now())`, [uuidv7(), run, [item]]),
      { constraint: 'proposal_comparisons_failure_has_code' },
    );
    const id = uuidv7();
    const open = (column: string) =>
      pool.query(`INSERT INTO proposal_groups (id, run_id, comparison_id, kind, status, ${column}) VALUES ($1, $2, $3, 'decision', 'open', 'x')`, [id, run, comparison]);
    await assert.rejects(open('combined_owner'), { constraint: 'proposal_groups_combined' });
    await open('combined_text');
    await assert.rejects(pool.query(`INSERT INTO proposal_group_items (group_id, item_id, position, separated_at) VALUES ($1, $2, 0, now())`, [id, item]), {
      constraint: 'proposal_group_items_separated',
    });
  });
});
