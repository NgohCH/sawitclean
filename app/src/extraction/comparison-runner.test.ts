import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Pool, type PoolClient } from 'pg';
import { WAITING_FOR_PLACE } from '../ai/guarded-call';
import { uuidv7 } from '../common/uuid7';
import { loadDatabaseConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { SpendService } from '../spend/spend.service';
import { SpendSettingsService } from '../spend/spend.settings';
import { MVP_SPEND_SETTINGS } from '../spend/mvp-settings';
import { aiDeps, aiReady } from '../testing/ai-runners';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { FakeClock } from '../testing/fakes';
import { seedProject, seedUser } from '../testing/projects';
import { projectHolding, standaloneCases } from '../testing/quarantine';
import { ComparisonRunner, createComparisons } from './comparison-runner';
import { readDue } from './due';
import { comparisonState } from './groups';
import { ModelBadResponse, ModelCallError, type ModelRequest } from './model';
import { MAX_OUTPUT_TOKENS } from './prompt';
import { REPEATS_PROMPT, REPEATS_SCHEMA } from './repeats';
import { ExtractionRunner } from './runner';

const USAGE = { inputTokens: 5_000, cachedInputTokens: 0, outputTokens: 500 };
const group = (members: number[], text: string | null = null, over: object = {}) => ({ members, agree: text !== null, text, owner: null, due: null, ...over });

/** Answers each request as told; the last answer is repeated. */
class FakeModel {
  calls: ModelRequest[] = [];
  schemas: object[] = [];
  constructor(private readonly next: (req: ModelRequest, call: number) => unknown) {}
  async callJson(req: ModelRequest, schema: object) {
    this.calls.push(req);
    this.schemas.push(schema);
    const groups = await this.next(req, this.calls.length);
    return { content: JSON.stringify({ groups }), usage: USAGE };
  }
}
const timeout = (): never => {
  throw new ModelCallError('The AI request timed out', 'unknown', true);
};

interface Seeded {
  text: string;
  kind?: string;
  due?: string;
  due_event?: string;
}

/** A project of its own for every test, with finished readings to compare. The notes and quotes all hold the word SPOKEN. */
class Seeder {
  pool!: Pool;
  clock!: FakeClock;
  spend!: SpendService;
  pm!: string;
  project!: string;

  async open(): Promise<void> {
    this.pool = new Pool({ connectionString: testDatabaseUrl() });
    await resetPublicSchema(this.pool);
    await runMigrations(this.pool, loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir);
  }
  close = () => this.pool.end();

  async newProject(): Promise<void> {
    this.clock = new FakeClock(Date.UTC(2026, 10, 9, 2, 0, 0));
    this.spend = new SpendService(this.pool, this.clock.now);
    this.pm = await seedUser(this.pool, `pm-${uuidv7()}@example.org`);
    await new SpendSettingsService(this.pool, this.clock.now).apply(MVP_SPEND_SETTINGS, this.pm);
    this.project = await seedProject(this.pool, { status: 'active', members: [{ userId: this.pm, role: 'pm' }, { userId: this.pm, role: 'owner' }] });
    await aiReady(this.pool, this.project);
  }

  private deps = (model: object) => ({
    pool: this.pool, spend: this.spend, ...aiDeps(model), clock: this.clock.now, slotWait: { maxWaitMs: 0 }, quarantine: standaloneCases(this.pool, this.clock.now),
  });
  runner = (model: object) => new ComparisonRunner(this.deps(model));

  private async newRun(status: string): Promise<{ run: string; source: string; version: string }> {
    const [source, version, run] = [uuidv7(), uuidv7(), uuidv7()];
    const text = 'SPOKEN words of the meeting.';
    await this.pool.query(`INSERT INTO sources (id, title, created_by, created_at, project_id) VALUES ($1, 'Notes', $2, $3, $4)`, [source, this.pm, this.clock.now(), this.project]);
    await this.pool.query(
      `INSERT INTO source_versions (id, source_id, version_no, origin, text_content, text_sha256, char_count, created_by, created_at) VALUES ($1, $2, 1, 'paste', $3, 'x', $4, $5, $6)`,
      [version, source, text, text.length, this.pm, this.clock.now()],
    );
    await this.pool.query(`INSERT INTO extraction_runs (id, source_version_id, requested_by, status, created_at) VALUES ($1, $2, $3, $4, $5)`, [run, version, this.pm, status, this.clock.now()]);
    return { run, source, version };
  }

  /** A real reading that finds `count` proposals. */
  async read(count: number): Promise<string> {
    const { run } = await this.newRun('queued');
    const items = Array.from({ length: count }, (_, i) => ({ kind: 'decision', text: `Point ${i + 1}`, owner: null, due: null, due_event: null, alternatives: [], source_quote: 'SPOKEN words' }));
    assert.equal(await new ExtractionRunner(this.deps({ extract: async () => ({ meetingDate: null, items, usage: USAGE }) })).process(run), 'succeeded');
    return run;
  }

  async finishedRun(proposals: Seeded[]): Promise<{ run: string; source: string; items: string[] }> {
    const { run, source, version } = await this.newRun('succeeded');
    const items = proposals.map(() => uuidv7());
    for (const [position, p] of proposals.entries()) {
      await this.pool.query(
        `INSERT INTO extraction_items (id, run_id, source_version_id, position, kind, text, due, due_event, quote, quote_start, quote_end, quote_matches, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'SPOKEN words', 0, 12, 1, $9)`,
        [items[position], run, version, position, p.kind ?? 'decision', p.text, p.due ?? null, p.due_event ?? null, this.clock.now()],
      );
    }
    return { run, source, items };
  }

  async edit(item: string, text: string, over: { kind?: string; due?: string; due_event?: string; earliest?: string; latest?: string } = {}, db: Pool | PoolClient = this.pool): Promise<void> {
    await db.query(`INSERT INTO extraction_item_edits (id, item_id, text, due, due_event, kind, edited_by, due_earliest, due_latest, edited_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`, [
      uuidv7(), item, text, over.due ?? null, over.due_event ?? null, over.kind ?? null, this.pm, over.earliest ?? null, over.latest ?? null,
    ]);
  }

  async askAuthorisation(item: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO change_requests (id, project_id, kind, target_kind, target_id, required_approvals, submitted_by, submitted_at) VALUES ($1, $2, 'authorise_proposal', 'extraction_item', $3, 2, $4, now())`,
      [uuidv7(), this.project, item, this.pm],
    );
  }

  /** Reported while the protected key is missing: held, not cleaned. */
  async hold(kind: 'proposal' | 'source' | 'thread', id: string, marked: string): Promise<void> {
    await standaloneCases(this.pool, this.clock.now, false).report('kainow', { projectId: this.project, kind, id, marked: [marked], reason: null });
  }

  /** Makes the note the transcript of a discussion of its own; returns the thread. */
  async asDiscussion(source: string, title: string): Promise<string> {
    const thread = uuidv7();
    await this.pool.query(
      `INSERT INTO discussion_threads (id, project_id, audience_id, kind, title, created_by, created_at) SELECT $1, project_id, audience_id, 'discussion', $4, $2, now() FROM sources WHERE id = $3`,
      [thread, this.pm, source, title],
    );
    await this.pool.query(`UPDATE sources SET kind = 'discussion', thread_id = $2 WHERE id = $1`, [source, thread]);
    return thread;
  }

  /** Until another connection waits for a lock. */
  async waitForBlocked(): Promise<void> {
    for (let i = 0; i < 100; i++) {
      if ((await this.pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rowCount) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail('nothing waited for the lock');
  }
}

describe('comparing the proposals of a reading', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  const s = new Seeder();

  before(async () => {
    await s.open();
    pool = s.pool;
  });
  after(() => s.close());
  beforeEach(() => s.newProject());

  const comparisons = async (run: string) => (await pool.query(`SELECT * FROM proposal_comparisons WHERE run_id = $1 ORDER BY created_at, id`, [run])).rows;
  const one = async (id: string) => (await pool.query(`SELECT * FROM proposal_comparisons WHERE id = $1`, [id])).rows[0];
  const entries = async (id: string) => (await pool.query(`SELECT * FROM ai_spend_entries WHERE request_id = $1 ORDER BY attempt_no`, [id])).rows;
  const wholeRun = async (run: string) =>
    JSON.stringify([
      (await pool.query(`SELECT * FROM extraction_runs WHERE id = $1`, [run])).rows,
      (await pool.query(`SELECT * FROM extraction_items WHERE run_id = $1 ORDER BY position`, [run])).rows,
    ]);
  /** The run's groups in one state, as the positions of their members in the list. */
  const groups = async (run: string, status = 'open') =>
    (
      await pool.query(
        `SELECT g.id, g.kind, g.may_disagree AS "mayDisagree", g.combined_text AS text, g.combined_owner AS owner, g.combined_due AS due,
                array_agg(i.position ORDER BY gi.position) AS members, array_agg(gi.edit_id ORDER BY gi.position) AS edits
           FROM proposal_groups g JOIN proposal_group_items gi ON gi.group_id = g.id JOIN extraction_items i ON i.id = gi.item_id
          WHERE g.run_id = $1 AND g.status = $2 GROUP BY g.id ORDER BY min(i.position)`,
        [run, status],
      )
    ).rows;
  /** A finished reading with these proposals and one comparison of them. */
  async function compared(texts: string[], kind = 'decision'): Promise<{ run: string; source: string; items: string[]; id: string }> {
    const made = await s.finishedRun(texts.map((text) => ({ text, kind })));
    return { ...made, id: (await ask(made.run))[0] };
  }
  async function ask(run: string, requestedBy: string | null = s.pm): Promise<string[]> {
    const c = await pool.connect();
    try {
      return await createComparisons(c, { runId: run, requestedBy, at: s.clock.now() });
    } finally {
      c.release();
    }
  }
  /** The project's allowance is used up. */
  const spent = () => pool.query(`UPDATE project_ai_limits SET monthly_limit_micro_myr = 1 WHERE project_id = $1`, [s.project]);
  const never = new FakeModel(() => assert.fail('nothing may be sent'));

  test('20 proposals start a comparison, 19 do not, and the run can be reviewed before it ends', async () => {
    const few = await s.read(19);
    assert.deepEqual(await comparisons(few), []);
    const many = await s.read(20);
    const [c, ...rest] = await comparisons(many);
    assert.equal(rest.length, 0);
    assert.deepEqual([c.status, c.requested_by, c.attempts, c.item_ids.length], ['queued', s.pm, 0, 20]);
    const run = (await pool.query(`SELECT status, item_count, finished_at FROM extraction_runs WHERE id = $1`, [many])).rows[0];
    assert.deepEqual([run.status, run.item_count], ['succeeded', 20]);
    assert.ok(run.finished_at);
  });

  test('only the wording of the proposals is sent; the groups, the cost and the audit entry are kept once', async () => {
    const { run, items, id } = await compared(['Use Supplier A', 'We go with Supplier A', 'Close the shop']);
    const before = await wholeRun(run);
    const model = new FakeModel(() => [group([1, 2], 'Use Supplier A for the pilot')]);
    assert.equal(await s.runner(model).process(id), 'succeeded');
    assert.deepEqual(model.calls.map((c) => [c.system, c.maxOutputTokens]), [[REPEATS_PROMPT, MAX_OUTPUT_TOKENS]]);
    assert.deepEqual(model.schemas, [REPEATS_SCHEMA]);
    const lines = model.calls[0].user.split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.n, l.type, l.text]), [[1, 'decision', 'Use Supplier A'], [2, 'decision', 'We go with Supplier A'], [3, 'decision', 'Close the shop']]);
    assert.ok(!model.calls[0].user.includes('SPOKEN'), 'neither the note nor a quote');

    const [g, ...none] = await groups(run);
    assert.equal(none.length, 0);
    assert.deepEqual([g.kind, g.mayDisagree, g.text, g.members, g.edits], ['decision', false, 'Use Supplier A for the pilot', [0, 1], [null, null]]);
    const c = await one(id);
    assert.deepEqual([c.status, c.method, c.model_id, c.failure_code, c.failure_detail, c.attempts], ['succeeded', 'ai', 'gpt-6.1-sol', null, null, 1]);
    assert.ok(c.finished_at);
    assert.deepEqual((await entries(id)).map((e) => [e.attempt_no, e.status, e.purpose, e.actor_user_id, e.project_id]), [[1, 'confirmed', 'extraction', s.pm, s.project]]);
    const audit = (await pool.query(`SELECT actor_user_id AS who, detail FROM audit_events WHERE action = 'proposal.repeats_compared' AND subject_id = $1`, [run])).rows;
    assert.deepEqual(audit, [{ who: s.pm, detail: { runId: run, comparisonId: id, method: 'ai', groups: 1 } }]);
    assert.equal(await wholeRun(run), before, 'the run and its proposals are as they were');

    assert.equal(await s.runner(never).process(id), 'skipped', 'the job delivered again');
    assert.equal((await entries(id)).length, 1);
    assert.equal(items.length, 3);
  });

  test('what is sent is the wording in force, without what is decided, held or waiting for authorisation', async () => {
    const { run, items } = await s.finishedRun([
      { text: 'One', due: 'Friday', due_event: 'the audit' }, { text: 'Two' }, { text: 'Three' }, { text: 'Four, the vault' }, { text: 'Five', due_event: 'the audit' },
    ]);
    await s.edit(items[0], 'One, corrected', { due: 'Monday', due_event: 'the handover' });
    await pool.query(`UPDATE extraction_items SET review_status = 'rejected', reviewed_by = $2, reviewed_at = now() WHERE id = $1`, [items[1], s.pm]);
    await s.askAuthorisation(items[2]);
    await s.hold('proposal', items[3], 'Four, the vault');
    const [id] = await ask(run);
    assert.deepEqual((await one(id)).item_ids, [items[0], items[4]]);
    const model = new FakeModel(() => []);
    assert.equal(await s.runner(model).process(id), 'succeeded');
    assert.deepEqual(model.calls[0].user.split('\n').map((l) => JSON.parse(l)), [
      { n: 1, type: 'decision', text: 'One, corrected', owner: null, due: 'Monday', waits_on: 'the handover' },
      { n: 2, type: 'decision', text: 'Five', owner: null, due: null, waits_on: 'the audit' },
    ]);
  });

  test('the AI cannot compare: the wording is compared, the reason is kept and the run is unchanged', async () => {
    const cases: Array<[code: RegExp, model: FakeModel, before: () => Promise<unknown>, outcomes: string[]]> = [
      [/^spend_/, never, () => pool.query(`UPDATE project_ai_limits SET monthly_limit_micro_myr = 1 WHERE project_id = $1`, [s.project]), ['succeeded']],
      [/^ai_not_set_up$|^no_eligible_connection$/, never, () => pool.query(`UPDATE ai_connections SET state = 'disabled' WHERE project_id = $1`, [s.project]), ['succeeded']],
      [/^model_unavailable$/, new FakeModel(timeout), async () => undefined, ['retry', 'retry', 'succeeded']],
      [/^bad_response$/, new FakeModel(() => 'none'), async () => undefined, ['retry', 'retry', 'succeeded']],
      [/^requester_not_allowed$/, never, () => pool.query(`UPDATE memberships SET revoked_at = now() WHERE project_id = $1`, [s.project]), ['succeeded']],
      [/^requester_not_allowed$/, never, () => pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [s.pm]), ['succeeded']],
      [/^project_not_open$/, never, () => pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [s.project]), ['succeeded']],
    ];
    for (const [code, model, change, outcomes] of cases) {
      await s.newProject();
      const { run, id } = await compared(['Paint the north wall', 'Paint the north wall again', 'Close the shop']);
      const before = await wholeRun(run);
      await change();
      const said: string[] = [];
      do said.push(await s.runner(model).process(id));
      while (said.at(-1) === 'retry');
      assert.deepEqual(said, outcomes, String(code));
      const c = await one(id);
      assert.deepEqual([c.status, c.method, c.model_id], ['succeeded', 'wording', null], String(code));
      assert.match(c.failure_code, code);
      assert.ok(c.failure_detail);
      assert.deepEqual((await groups(run)).map((g) => [g.members, g.text]), [[[0, 1], null]], String(code));
      assert.equal(await wholeRun(run), before);
    }
  });

  test('a discussion: compared under its own kind of work, for any participant who asked, and nobody else', async () => {
    const { run, source, id } = await compared(['A', 'B']);
    const member = await seedUser(pool, `member-${uuidv7()}@example.org`);
    await pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-01-01')`, [uuidv7(), s.project, member]);
    await pool.query(`UPDATE proposal_comparisons SET requested_by = $2 WHERE id = $1`, [id, member]);
    const thread = uuidv7();
    await pool.query(
      `INSERT INTO discussion_threads (id, project_id, audience_id, kind, title, created_by, created_at) SELECT $1, project_id, audience_id, 'discussion', 'T', $2, now() FROM sources WHERE id = $3`,
      [thread, member, source],
    );
    await pool.query(`UPDATE sources SET kind = 'discussion', thread_id = $2 WHERE id = $1`, [source, thread]);
    assert.equal(await s.runner(new FakeModel(() => [])).process(id), 'succeeded');
    assert.deepEqual((await entries(id)).map((e) => [e.purpose, e.actor_user_id]), [['discussion_analysis', member]]);

    const other = await compared(['A', 'B']);
    await pool.query(`UPDATE proposal_comparisons SET requested_by = $2 WHERE id = $1`, [other.id, member]);
    assert.equal(await s.runner(never).process(other.id), 'succeeded');
    const refused = await one(other.id);
    assert.deepEqual([refused.failure_code, refused.failure_detail], ['requester_not_allowed', 'The person who asked is no longer allowed to run extractions.'], 'a Member may not run an extraction of notes');
    assert.equal((await comparisonState(pool, other.run)).note, 'the person who asked may no longer run extractions.');

    // The thread was narrowed to named people since the member asked.
    const [narrowed] = await ask(run, member);
    await pool.query(`UPDATE audiences SET mode = 'restricted' WHERE id = (SELECT audience_id FROM discussion_threads WHERE id = $1)`, [thread]);
    assert.equal(await s.runner(never).process(narrowed), 'succeeded');
    const outside = await one(narrowed);
    assert.deepEqual([outside.failure_code, outside.failure_detail], ['requester_not_allowed', 'The person who asked can no longer ask for analysis of this discussion.'], 'outside the audience');
    assert.equal((await comparisonState(pool, run)).note, 'the person who asked can no longer ask for analysis of this discussion.');
    await pool.query(`INSERT INTO audience_members (audience_id, user_id, added_by, added_at) SELECT audience_id, $2, $2, now() FROM discussion_threads WHERE id = $1`, [thread, member]);
    const [named] = await ask(run, member);
    assert.equal(await s.runner(new FakeModel(() => [])).process(named), 'succeeded');
    assert.equal((await one(named)).method, 'ai', 'a named person may');
  });

  test('proposals of restricted notes go only to a connection approved for them', async () => {
    const { source, id } = await compared(['A', 'B']);
    await pool.query(`UPDATE audiences SET mode = 'restricted' WHERE id = (SELECT audience_id FROM sources WHERE id = $1)`, [source]);
    await pool.query(`UPDATE ai_models SET restricted_ok = false`);
    try {
      assert.equal(await s.runner(never).process(id), 'succeeded');
      assert.deepEqual([(await one(id)).method, (await one(id)).failure_code], ['wording', 'no_eligible_connection']);
    } finally {
      await pool.query(`UPDATE ai_models SET restricted_ok = true`);
    }
  });

  test('a note deleted or held meanwhile: nothing is sent, and the comparison fails without groups', async () => {
    const changes: Array<[string, string]> = [
      ['source_deleted', `UPDATE sources SET status = 'deleted', deleted_by = '${s.pm}', deleted_at = now(), delete_reason = 'Not needed' WHERE id = $1`],
      ['held', ''],
    ];
    for (const [code, sql] of changes) {
      const { run, source, id } = await compared(['Paint the wall', 'Paint the wall']);
      if (sql) await pool.query(sql, [source]);
      else await s.hold('source', source, 'SPOKEN words of');
      assert.equal(await s.runner(never).process(id), 'failed');
      const c = await one(id);
      assert.deepEqual([c.status, c.failure_code, c.method], ['failed', code, null]);
      assert.deepEqual(await groups(run), []);
    }
  });

  test('the note deleted during the call: the answer is not used and nothing more is sent', async () => {
    const { run, source, id } = await compared(['Paint the wall', 'Paint the wall']);
    const model = new FakeModel(async () => {
      await pool.query(`UPDATE sources SET status = 'deleted', deleted_by = $2, deleted_at = now(), delete_reason = 'Not needed' WHERE id = $1`, [source, s.pm]);
      return [group([1, 2], 'Paint')];
    });
    assert.equal(await s.runner(model).process(id), 'retry');
    assert.equal(await s.runner(model).process(id), 'failed');
    assert.deepEqual([(await one(id)).failure_code, model.calls.length, await groups(run)], ['source_deleted', 1, []]);
  });

  test('a discussion held by its title: nothing is sent or paid', async () => {
    const { run, source, id } = await compared(['Paint the wall', 'Paint the wall']);
    const thread = await s.asDiscussion(source, 'Vault Zq7vault-Hinge88');
    await s.hold('thread', thread, 'Zq7vault-Hinge88');
    assert.equal((await pool.query(`SELECT held_case_id FROM sources WHERE id = $1`, [source])).rows[0].held_case_id, null, 'only the thread is held');
    assert.equal(await s.runner(never).process(id), 'failed');
    const c = await one(id);
    assert.deepEqual([c.status, c.failure_code, c.method], ['failed', 'held', null]);
    assert.deepEqual([await groups(run), await entries(id)], [[], []]);
  });

  test('a discussion held during the call: nothing is stored, neither from the AI nor by the wording', async () => {
    await pool.query(`UPDATE project_ai_limits SET max_attempts = 1 WHERE project_id = $1`, [s.project]);
    for (const answer of [() => [group([1, 2], 'Paint')], timeout]) {
      const { run, source, id } = await compared(['Paint the wall', 'Paint the wall']);
      const thread = await s.asDiscussion(source, 'Walls');
      const model = new FakeModel(async () => {
        const held = uuidv7();
        await pool.query(
          `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at) VALUES ($1, $2, 'thread', $3, 'test', 8, 'held', true, now())`,
          [held, s.project, thread],
        );
        await pool.query(`UPDATE discussion_threads SET held_case_id = $2 WHERE id = $1`, [thread, held]);
        return answer();
      });
      assert.equal(await s.runner(model).process(id), 'retry');
      assert.equal(await s.runner(model).process(id), 'failed');
      assert.deepEqual([(await one(id)).failure_code, model.calls.length, await groups(run)], ['held', 1, []]);
    }
  });

  test('no free AI place: it waits, uses no attempt and pays nothing', async () => {
    const { id } = await compared(['A', 'B']);
    const model = new FakeModel(() => []);
    await pool.query(`UPDATE ai_call_slots SET holder = 'someone-else:1', leased_until = now() + interval '1 hour'`);
    try {
      assert.equal(await s.runner(model).process(id), 'wait');
      assert.equal(await s.runner(model).process(id, { resume: 1 }), 'wait');
      const c = await one(id);
      assert.deepEqual([c.status, c.attempts, c.failure_detail], ['queued', 1, WAITING_FOR_PLACE]);
      assert.deepEqual([await entries(id), model.calls.length], [[], 0]);
    } finally {
      await pool.query(`UPDATE ai_call_slots SET holder = NULL, leased_until = NULL`);
    }
    assert.equal(await s.runner(model).process(id, { resume: 1 }), 'succeeded');
    assert.deepEqual((await entries(id)).map((e) => e.attempt_no), [1]);
    assert.equal((await one(id)).failure_detail, null);
  });

  test('corrected during the call: no combined wording from the old text; decided, sent for authorisation or of another type: left out', async () => {
    const { run, items, id } = await compared(Array.from({ length: 15 }, (_, i) => `Point ${i + 1}`));
    const model = new FakeModel(async () => {
      await s.edit(items[0], 'Point 1, but only from March');
      await pool.query(`UPDATE extraction_items SET review_status = 'approved', reviewed_by = $2, reviewed_at = now() WHERE id = $1`, [items[3], s.pm]);
      await s.askAuthorisation(items[6]);
      await s.edit(items[9], 'Point 10', { kind: 'risk' });
      return [group([1, 2, 3], 'One to three'), group([4, 5, 6], 'Four to six'), group([7, 8], 'Seven, eight'), group([10, 11, 12], 'Ten to twelve'), group([13, 14, 15], 'The last three')];
    });
    assert.equal(await s.runner(model).process(id), 'succeeded');
    assert.deepEqual((await groups(run)).map((g) => [g.members, g.text]), [[[0, 1, 2], null], [[4, 5], null], [[10, 11], null], [[12, 13, 14], 'The last three']]);
    assert.deepEqual((await groups(run))[0].edits, [null, null, null], 'the correction that was compared, not the later one');
  });

  test('a correction and a comparison being saved at the same moment: the saving waits for it and sees it', async () => {
    const { run, items, id } = await compared(['Paint the wall', 'Paint the wall']);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT 1 FROM extraction_items WHERE id = $1 FOR UPDATE`, [items[1]]);
      const saving = s.runner(new FakeModel(() => [group([1, 2], 'Paint the wall')])).process(id);
      await s.waitForBlocked();
      await s.edit(items[1], 'Paint the door', {}, c);
      await c.query('COMMIT');
      assert.equal(await saving, 'succeeded');
    } finally {
      c.release();
    }
    assert.deepEqual((await groups(run)).map((g) => [g.members, g.text]), [[[0, 1], null]]);
  });

  test('a credential reported during the call: nothing of the old answer is stored', async () => {
    const secret = 'Zq7vault-Hinge88';
    const report = async (item: string) => {
      await standaloneCases(pool, s.clock.now).report('kainow', { projectId: s.project, kind: 'proposal', id: item, marked: [secret], reason: null });
    };
    const texts = [`Keep the vault code ${secret}`, `The vault code ${secret} stays`, 'Paint the wall', 'Paint the wall again'];
    const { run, items, id } = await compared(texts);
    const model = new FakeModel(async (req, n) => {
      if (n === 1) await report(items[0]);
      return req.user.includes(secret) ? [group([1, 2], `The vault code is ${secret}`)] : [];
    });
    assert.equal(await s.runner(model).process(id), 'retry');
    assert.deepEqual([(await one(id)).status, await groups(run)], ['queued', []]);
    assert.equal(await s.runner(model).process(id), 'succeeded', 'asked again with the clean wording');
    assert.ok(!model.calls[1].user.includes(secret));
    assert.deepEqual(await projectHolding(pool, s.project, secret), []);

    // On the last try nothing more is asked: the clean wording is compared.
    await s.newProject();
    await pool.query(`UPDATE project_ai_limits SET max_attempts = 1 WHERE project_id = $1`, [s.project]);
    const last = await compared(texts);
    const again = new FakeModel(async () => {
      await report(last.items[0]);
      return [group([1, 2], `The vault code is ${secret}`)];
    });
    assert.equal(await s.runner(again).process(last.id), 'succeeded');
    const c = await one(last.id);
    assert.deepEqual([c.method, c.failure_code], ['wording', 'held']);
    assert.ok((await groups(last.run)).every((g) => g.text === null));
    assert.deepEqual(await projectHolding(pool, s.project, secret), []);
  });

  test('a credential in a proposal is not sent: Kainow reports it and compares the wording', async () => {
    const secret = 'password: Zq7vault-Hinge88';
    const { items, id } = await compared([`Log in with ${secret}`, 'Paint the wall', 'Paint the wall again']);
    assert.equal(await s.runner(never).process(id), 'succeeded');
    const c = await one(id);
    assert.deepEqual([c.method, c.failure_code], ['wording', 'credential_detected']);
    assert.ok(!c.failure_detail.includes('Zq7vault'));
    assert.equal((await pool.query(`SELECT 1 FROM quarantine_items WHERE item_id = $1`, [items[0]])).rowCount, 1);
  });

  test('301 proposals of two types make two requests, each of one type', async () => {
    const { run } = await s.finishedRun(Array.from({ length: 301 }, (_, i) => ({ text: `Point ${i + 1}`, kind: i % 2 ? 'risk' : 'action' })));
    const ids = await ask(run);
    assert.equal(ids.length, 2);
    const sent: string[][] = [];
    for (const id of ids) {
      const model = new FakeModel((req) => (sent.push([...new Set(req.user.split('\n').map((l) => JSON.parse(l).type as string))]), []));
      assert.equal(await s.runner(model).process(id), 'succeeded');
      assert.equal(model.calls.length, 1);
    }
    assert.deepEqual(sent, [['action'], ['risk']]);
  });

  test('two jobs for one comparison at the same time pay once', async () => {
    const { run, id } = await compared(['A', 'B']);
    const model = new FakeModel(async () => {
      assert.equal(await s.runner(never).process(id), 'skipped', 'delivered while the first is asking');
      return [group([1, 2], 'A and B')];
    });
    assert.deepEqual((await Promise.all([s.runner(model).process(id), s.runner(model).process(id)])).sort(), ['skipped', 'succeeded']);
    assert.deepEqual([model.calls.length, (await entries(id)).length, (await groups(run)).length], [1, 1, 1]);
  });

  test('a worker that stopped in the middle: its job is taken over, and the open reservation stays counted', async () => {
    const { run, id } = await compared(['A', 'B']);
    const model = new FakeModel(() => [group([1, 2], 'A and B')]);
    // The worker dies while asking: the row stays running and the reservation open.
    const other = await compared(['C', 'D']);
    await s.runner(new FakeModel(() => [])).process(other.id);
    const [paid] = await entries(other.id);
    await pool.query(`INSERT INTO ai_spend_entries SELECT * FROM jsonb_populate_record(NULL::ai_spend_entries, $1::jsonb)`, [
      JSON.stringify({ ...paid, id: uuidv7(), request_id: id, status: 'reserved', amount_micro_myr: paid.estimate_micro_myr }),
    ]);
    await pool.query(`UPDATE proposal_comparisons SET status = 'running', attempts = 1 WHERE id = $1`, [id]);
    assert.equal(await s.runner(model).process(id, { retried: true }), 'succeeded');
    assert.deepEqual((await entries(id)).map((e) => [e.attempt_no, e.status]), [[1, 'uncertain'], [2, 'confirmed']]);
    assert.equal((await groups(run)).length, 1);
  });

  test('a comparison ended as stalled during the call stores nothing', async () => {
    const { run, id } = await compared(['A', 'B']);
    const model = new FakeModel(async () => {
      await pool.query(`UPDATE proposal_comparisons SET status = 'failed', failure_code = 'stalled', finished_at = now() WHERE id = $1`, [id]);
      return [group([1, 2], 'A and B')];
    });
    assert.equal(await s.runner(model).process(id), 'skipped');
    assert.deepEqual([(await one(id)).failure_code, await groups(run)], ['stalled', []]);
  });

  test('asked again: only open groups are replaced, and a pair a person took apart stays apart', async () => {
    const { run, items, id } = await compared(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    await s.runner(new FakeModel(() => [group([1, 2, 3], 'ABC'), group([4, 5], 'DE'), group([6, 7], 'FG')])).process(id);
    const [abc, de, fg] = await groups(run);
    const part = (g: string, item: string | null) =>
      pool.query(`UPDATE proposal_group_items SET separated_by = $3, separated_at = now() WHERE group_id = $1 AND ($2::uuid IS NULL OR item_id = $2)`, [g, item, s.pm]);
    await part(abc.id, items[0]); // "Not a repeat" on A
    await part(de.id, null); // "These are not repeats"
    await pool.query(`UPDATE proposal_groups SET status = 'ended' WHERE id = $1`, [de.id]);
    await pool.query(`UPDATE proposal_groups SET status = 'settled', kept_item_id = $2, closed_by = $3, closed_at = now() WHERE id = $1`, [fg.id, items[5], s.pm]);

    const [again] = await ask(run);
    await s.runner(new FakeModel(() => [group([1, 2, 3], 'ABC'), group([4, 5], 'DE')])).process(again);
    assert.deepEqual((await groups(run)).map((g) => [g.members, g.text]), [[[1, 2], null]], 'A is kept from B and C, which stay together; D is kept from E');
    assert.deepEqual((await groups(run, 'replaced')).map((g) => g.id), [abc.id]);
    assert.deepEqual([(await groups(run, 'ended')).length, (await groups(run, 'settled')).length], [1, 1]);

    const [third] = await ask(run);
    await s.runner(new FakeModel(() => [group([2, 3], 'BC')])).process(third);
    assert.deepEqual((await groups(run)).map((g) => [g.members, g.text]), [[[1, 2], 'BC']], 'B and C were never taken apart');
  });

  test('a group that ended because one member was left keeps only the marked ones apart', async () => {
    const { run, items, id } = await compared(['A', 'B', 'C']);
    await s.runner(new FakeModel(() => [group([1, 2, 3], 'ABC')])).process(id);
    const [g] = await groups(run);
    await pool.query(`UPDATE proposal_group_items SET separated_by = $3, separated_at = now() WHERE group_id = $1 AND item_id = $2`, [g.id, items[0], s.pm]);
    await pool.query(`UPDATE proposal_groups SET status = 'ended' WHERE id = $1`, [g.id]);
    const [again] = await ask(run);
    await s.runner(new FakeModel(() => [group([2, 3], 'BC')])).process(again);
    assert.deepEqual((await groups(run)).map((x) => x.members), [[1, 2]]);
  });

  test('dates a reviewer gave are the due that is compared, and a combined due copied from them can be read', async () => {
    const { run, items } = await s.finishedRun(Array.from({ length: 3 }, () => ({ text: 'Paint the wall', kind: 'action', due: 'Friday' })));
    await s.edit(items[0], 'Paint the wall', { due: 'Friday', earliest: '2026-11-13', latest: '2026-11-13' });
    await s.edit(items[1], 'Paint the wall', { due: 'Friday', earliest: '2026-11-20', latest: '2026-11-27' });
    const [id] = await ask(run);
    const dues = ['2026-11-13', '2026-11-20 to 2026-11-27', 'Friday'];
    const model = new FakeModel(() => [group([1, 2], 'Paint the wall', { due: dues[1] })]);
    assert.equal(await s.runner(model).process(id), 'succeeded');
    assert.deepEqual(model.calls[0].user.split('\n').map((l) => JSON.parse(l).due), dues);
    const [g] = await groups(run);
    const reading = readDue({ due: g.due, dueEvent: null, meetingDate: null });
    assert.deepEqual([reading.state, reading.earliest, reading.latest], ['range', '2026-11-20', '2026-11-27']);

    // By wording alone they are alike, and may not agree.
    await s.newProject();
    const other = await s.finishedRun(Array.from({ length: 2 }, () => ({ text: 'Paint the wall', kind: 'action', due: 'Friday' })));
    for (const [n, day] of ['2026-11-13', '2026-11-20'].entries()) await s.edit(other.items[n], 'Paint the wall', { due: 'Friday', earliest: day, latest: day });
    await spent();
    assert.equal(await s.runner(never).process((await ask(other.run))[0]), 'succeeded');
    assert.deepEqual((await groups(other.run)).map((x) => [x.members, x.mayDisagree]), [[[0, 1], true]]);
  });

  test('compared by wording only: the open groups the AI made stay, and only the others are grouped', async () => {
    const { run, items, id } = await compared(['Paint the wall', 'Do the wall', 'Order the pipes', 'Order the pipes now', 'Close the shop', 'Shut the shop', 'Paint the wall again']);
    await s.runner(new FakeModel(() => [group([1, 2], 'Paint the wall'), group([5, 6], 'Close the shop')])).process(id);
    const [kept, broken] = await groups(run);
    await pool.query(`UPDATE extraction_items SET review_status = 'rejected', reviewed_by = $2, reviewed_at = now() WHERE id = $1`, [items[5], s.pm]);
    await spent();
    const again = async () => assert.equal(await s.runner(never).process((await ask(run))[0]), 'succeeded');
    await again();
    const now = await groups(run);
    assert.deepEqual(now.map((g) => [g.members, g.text]), [[[0, 1], 'Paint the wall'], [[2, 3], null]], 'the last one is like a member of the first group, which is taken');
    assert.equal(now[0].id, kept.id);
    assert.deepEqual((await groups(run, 'replaced')).map((g) => g.id), [broken.id], 'one waiting member is no group');

    await again();
    assert.deepEqual((await groups(run)).map((g) => g.members), [[0, 1], [2, 3]]);
    assert.notEqual((await groups(run))[1].id, now[1].id, 'a group made by wording is replaced');

    await pool.query(`UPDATE project_ai_limits SET monthly_limit_micro_myr = 1000000000 WHERE project_id = $1`, [s.project]);
    const [third] = await ask(run);
    await s.runner(new FakeModel(() => [])).process(third);
    assert.deepEqual(await groups(run), [], 'an answer of the AI replaces both');
  });

  test('compared by wording only: a proposal a person took out of a kept AI group may be grouped with others', async () => {
    const { run, items, id } = await compared(['Paint the wall', 'Do the wall', 'Order the pipes', 'Order the pipes now']);
    await s.runner(new FakeModel(() => [group([1, 2, 3], 'Paint the wall')])).process(id);
    await pool.query(`UPDATE proposal_group_items SET separated_by = $2, separated_at = now() WHERE item_id = $1`, [items[2], s.pm]);
    await spent();
    assert.equal(await s.runner(never).process((await ask(run))[0]), 'succeeded');
    assert.deepEqual((await groups(run)).map((g) => g.members), [[0, 1, 2], [2, 3]]);
    await pool.query(`UPDATE extraction_items SET review_status = 'rejected', reviewed_by = $2, reviewed_at = now() WHERE id = $1`, [items[0], s.pm]);
    assert.equal(await s.runner(never).process((await ask(run))[0]), 'succeeded');
    assert.deepEqual((await groups(run)).map((g) => g.members), [[2, 3]], 'the one taken out does not count as a second member');
  });

  test('compared by wording only: a proposal taken out while the saving waits for the group is seen as taken out', async () => {
    const { run, items, id } = await compared(['Paint the wall', 'Do the wall', 'Order the pipes', 'Order the pipes now']);
    await s.runner(new FakeModel(() => [group([1, 2, 3], 'Paint the wall')])).process(id);
    await spent();
    const [next] = await ask(run);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT 1 FROM proposal_groups WHERE run_id = $1 FOR UPDATE`, [run]);
      const saving = s.runner(never).process(next);
      await s.waitForBlocked();
      await c.query(`UPDATE proposal_group_items SET separated_by = $2, separated_at = now() WHERE item_id = $1`, [items[2], s.pm]);
      await c.query('COMMIT');
      assert.equal(await saving, 'succeeded');
    } finally {
      c.release();
    }
    assert.deepEqual((await groups(run)).map((g) => g.members), [[0, 1, 2], [2, 3]]);
  });

  test('an answer the database refuses ends as a comparison by wording', async () => {
    const { run, id } = await compared(['Paint the wall', 'Paint the wall again']);
    const model = new FakeModel(() => [group([1, 2], 'Paint\0 the wall')]);
    assert.equal(await s.runner(model).process(id), 'retry');
    assert.equal(await s.runner(model).process(id), 'retry');
    assert.equal(await s.runner(model).process(id), 'succeeded');
    const c = await one(id);
    assert.deepEqual([c.status, c.method, c.failure_code], ['succeeded', 'wording', 'internal_error']);
    assert.deepEqual((await groups(run)).map((g) => [g.members, g.text]), [[[0, 1], null]]);
  });

  test('the limits cannot be read after the paid call: its answer is stored all the same', async () => {
    const { run, id } = await compared(['A', 'B']);
    const model = new FakeModel(async () => {
      await pool.query(`ALTER TABLE project_ai_limits RENAME TO away`);
      return [group([1, 2], 'A and B')];
    });
    try {
      assert.equal(await s.runner(model).process(id), 'succeeded');
    } finally {
      await pool.query(`ALTER TABLE away RENAME TO project_ai_limits`);
    }
    assert.deepEqual([(await groups(run)).length, model.calls.length], [1, 1]);
  });

  test('the answer cannot be saved and the limits cannot be read: the comparison fails, and no other answer is paid for', async () => {
    const { run, id } = await compared(['A', 'B']);
    const model = new FakeModel(async () => {
      await pool.query(`ALTER TABLE project_ai_limits RENAME TO away`);
      return [group([1, 2], 'A\0 and B')];
    });
    try {
      assert.equal(await s.runner(model).process(id), 'failed');
    } finally {
      await pool.query(`ALTER TABLE away RENAME TO project_ai_limits`);
    }
    const c = await one(id);
    assert.deepEqual([c.status, c.method, c.failure_code, c.failure_detail], ['failed', null, 'internal_error', 'The comparison stopped on an unexpected error.']);
    assert.deepEqual([await groups(run), model.calls.length], [[], 1]);
  });

  test('an answer that breaks the shape is paid for and asked again', async () => {
    const { id } = await compared(['A', 'B']);
    const model = new FakeModel((_req, n) => {
      if (n === 1) throw new ModelBadResponse('The answer was not valid JSON', USAGE);
      return [];
    });
    assert.equal(await s.runner(model).process(id), 'retry');
    assert.equal(await s.runner(model).process(id), 'succeeded');
    assert.deepEqual((await entries(id)).map((e) => e.status), ['confirmed', 'confirmed']);
  });
});
