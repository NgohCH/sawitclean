import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Pool } from 'pg';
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
import { ModelAnswerTooLong, ModelBadResponse, ModelCallError, type ModelRequest, type ModelResult, type RawItem } from './model';
import { EXTRACTION_SYSTEM_PROMPT } from './prompt';
import { ExtractionRunner, type RunOutcome } from './runner';

const USAGE = { inputTokens: 10_000, cachedInputTokens: 0, outputTokens: 2_000 };
const raw = (over: Partial<RawItem>): RawItem => ({ kind: 'action', text: 'x', owner: null, due: null, due_event: null, alternatives: [], source_quote: 'x', ...over });

/** Notes with one numbered action a paragraph, `size` characters each. */
const minutes = (actions: number, size = 400): string =>
  Array.from({ length: actions }, (_, i) => `Action ${i + 1}: person ${i + 1} checks room ${i + 1}. `.padEnd(size - 2, 'talk ')).join('\n\n');

/** Answers as a model would: every action whose sentence is in the text it was sent. */
const readActions = (req: ModelRequest): ModelResult => ({
  meetingDate: null,
  usage: USAGE,
  items: [...req.user.matchAll(/Action (\d+): (person \d+ checks room \d+)\./g)].map((m) => raw({ text: `Person ${m[1]} checks room ${m[1]}`, owner: `person ${m[1]}`, source_quote: m[0] })),
});

class FakeModel {
  calls: ModelRequest[] = [];
  constructor(private readonly next: (req: ModelRequest, call: number) => ModelResult | Promise<ModelResult> = readActions) {}
  async extract(req: ModelRequest): Promise<ModelResult> {
    this.calls.push(req);
    return this.next(req, this.calls.length);
  }
}
const timeout = (): never => {
  throw new ModelCallError('The AI request timed out', 'unknown', true);
};
const cutOff = (): never => {
  throw new ModelAnswerTooLong('The answer was cut off at the output limit', USAGE);
};

describe('reading a long note in parts', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let clock: FakeClock;
  let spend: SpendService;
  let pm: string;
  let projectId: string;
  const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;

  // One database for the file: every test has a person and a project of its own, so nothing is shared but the AI places.
  before(async () => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
  });
  after(async () => {
    await pool.end();
  });
  beforeEach(async () => {
    clock = new FakeClock(Date.UTC(2026, 10, 9, 2, 0, 0));
    spend = new SpendService(pool, clock.now);
    pm = await seedUser(pool, `pm-${uuidv7()}@example.org`);
    await new SpendSettingsService(pool, clock.now).apply(MVP_SPEND_SETTINGS, pm);
    projectId = await seedProject(pool, { status: 'active', members: [{ userId: pm, role: 'pm' }, { userId: pm, role: 'owner' }] });
    await aiReady(pool, projectId);
  });

  async function newRun(text: string): Promise<{ id: string; source: string }> {
    const source = uuidv7();
    await pool.query(`INSERT INTO sources (id, title, created_by, created_at, project_id) VALUES ($1, 'Notes', $2, $3, $4)`, [source, pm, clock.now(), projectId]);
    const version = uuidv7();
    await pool.query(
      `INSERT INTO source_versions (id, source_id, version_no, origin, text_content, text_sha256, char_count, created_by, created_at)
       VALUES ($1, $2, 1, 'paste', $3, 'x', $4, $5, $6)`,
      [version, source, text, text.length, pm, clock.now()],
    );
    const id = uuidv7();
    await pool.query(`INSERT INTO extraction_runs (id, source_version_id, requested_by, status, created_at) VALUES ($1, $2, $3, 'queued', $4)`, [id, version, pm, clock.now()]);
    return { id, source };
  }
  const runner = (model: object) => new ExtractionRunner({ pool, spend, ...aiDeps(model), clock: clock.now, slotWait: { maxWaitMs: 0 } });
  /** Runs jobs as the worker does, until the run ends; answers what each job said. */
  async function drive(model: object, id: string, max = 60): Promise<Array<RunOutcome | 'wait'>> {
    const out: Array<RunOutcome | 'wait'> = [];
    while (out.length < max) {
      const o = await runner(model).process(id, {});
      out.push(o);
      if (o !== 'next' && o !== 'retry') return out;
    }
    throw new Error('the run did not end');
  }
  const run = async (id: string) => (await pool.query(`SELECT * FROM extraction_runs WHERE id = $1`, [id])).rows[0];
  const parts = async (id: string) => (await pool.query(`SELECT * FROM extraction_parts WHERE run_id = $1 AND status IN ('waiting', 'done') ORDER BY text_start`, [id])).rows;
  const items = async (id: string) => (await pool.query(`SELECT * FROM extraction_items WHERE run_id = $1 ORDER BY position`, [id])).rows;
  const entries = async () => (await pool.query(`SELECT * FROM ai_spend_entries WHERE project_id = $1 ORDER BY created_at, id`, [projectId])).rows;

  test('a note with more than 200 items: every one is found once, at its place', async () => {
    const text = minutes(425);
    const { id } = await newRun(text);
    const model = new FakeModel();
    assert.deepEqual(await drive(model, id), ['next', 'next', 'next', 'next', 'next', 'succeeded']);
    const saved = await items(id);
    assert.equal(saved.length, 425);
    assert.equal(new Set(saved.map((i) => i.text)).size, 425);
    for (const i of saved) assert.equal(text.slice(i.quote_start, i.quote_end), i.quote);
    assert.deepEqual(saved.map((i) => i.quote_start), saved.map((i) => i.quote_start).sort((a, b) => a - b), 'in the order of the note');
    const r = await run(id);
    assert.deepEqual([r.status, r.item_count, r.unlocated_count, r.model_id], ['succeeded', 425, 0, 'gpt-6.1-sol']);

    // Each part was a request of its own, paid for once, and says which part it is.
    assert.equal(model.calls.length, 6);
    assert.match(model.calls[2].system, /^The input is part 3 of 6 /);
    assert.ok(model.calls.every((c) => c.system.endsWith(EXTRACTION_SYSTEM_PROMPT)));
    const paid = await entries();
    assert.equal(new Set(paid.map((e) => e.request_id)).size, 6);
    assert.ok(paid.every((e) => e.status === 'confirmed' && e.attempt_no === 1 && e.project_id === projectId && e.actor_user_id === pm));
    assert.ok((await parts(id)).every((p) => p.status === 'done' && p.answer === null), 'the kept answers are gone once the proposals are saved');
  });

  test('a short note is one request, under the run\'s own id, with the prompt unchanged', async () => {
    const text = minutes(100);
    const { id } = await newRun(text);
    const model = new FakeModel();
    assert.deepEqual(await drive(model, id), ['succeeded']);
    assert.deepEqual([model.calls.length, model.calls[0].system, model.calls[0].user], [1, EXTRACTION_SYSTEM_PROMPT, text]);
    assert.deepEqual((await entries()).map((e) => e.request_id), [id]);
    assert.deepEqual(await parts(id), []);
  });

  test('only the part that failed is tried again, and each part has its own tries', async () => {
    const { id } = await newRun(minutes(250));
    const model = new FakeModel((req, n) => (n === 2 || n === 3 || n === 5 || n === 6 ? timeout() : readActions(req)));
    assert.deepEqual(await drive(model, id), ['next', 'retry', 'retry', 'next', 'retry', 'retry', 'next', 'succeeded']);
    assert.equal((await items(id)).length, 250);
    assert.deepEqual((await entries()).map((e) => e.attempt_no), [1, 1, 2, 3, 1, 2, 3, 1]);
  });

  test('a part that keeps failing stops the run; the parts before it are kept', async () => {
    const { id } = await newRun(minutes(250));
    const model = new FakeModel((req, n) => (n > 2 ? timeout() : readActions(req)));
    assert.deepEqual(await drive(model, id), ['next', 'next', 'retry', 'retry', 'failed']);
    assert.deepEqual([(await run(id)).status, (await run(id)).failure_code], ['failed', 'model_unavailable']);
    assert.deepEqual((await parts(id)).map((p) => [p.status, p.answer !== null]), [['done', true], ['done', true], ['waiting', false], ['waiting', false]]);
    assert.deepEqual(await items(id), []);
  });

  test('the allowance running out midway stops before the next part, with nothing more sent', async () => {
    const { id } = await newRun(minutes(250));
    const model = new FakeModel(async (req, n) => {
      if (n === 2) await pool.query(`UPDATE project_ai_limits SET monthly_limit_micro_myr = 1 WHERE project_id = $1`, [projectId]);
      return readActions(req);
    });
    assert.deepEqual(await drive(model, id), ['next', 'next', 'blocked']);
    assert.match((await run(id)).failure_code, /^spend_/);
    assert.equal(model.calls.length, 2);
    assert.equal((await parts(id)).filter((p) => p.status === 'done').length, 2);
  });

  test('a worker that stopped after keeping an answer, or in the middle of a part, does not pay for a finished part again', async () => {
    const { id } = await newRun(minutes(250));
    const model = new FakeModel();
    assert.equal(await runner(model).process(id, {}), 'next');
    // The worker dies in the middle of part 2: its reservation stays open and the run stays running.
    const [, second] = await parts(id);
    await pool.query(`UPDATE extraction_runs SET status = 'running', attempts = 1 WHERE id = $1`, [id]);
    const [first] = await entries();
    const copy = { ...first, id: uuidv7(), request_id: second.id, status: 'reserved', amount_micro_myr: first.estimate_micro_myr };
    await pool.query(`INSERT INTO ai_spend_entries SELECT * FROM jsonb_populate_record(NULL::ai_spend_entries, $1::jsonb)`, [JSON.stringify(copy)]);
    assert.deepEqual(await drive(model, id), ['next', 'next', 'succeeded']);
    assert.equal(model.calls.length, 4);
    assert.equal((await items(id)).length, 250);
    const of2 = (await entries()).filter((e) => e.request_id === second.id);
    assert.deepEqual(of2.map((e) => [e.attempt_no, e.status]).sort(), [[1, 'uncertain'], [2, 'confirmed']]);
  });

  test('a cut-off part is split, paid for once, and never sent again as it was', async () => {
    const { id } = await newRun(minutes(200));
    const model = new FakeModel((req, n) => (n === 2 ? cutOff() : readActions(req)));
    assert.deepEqual(await drive(model, id), ['next', 'next', 'next', 'next', 'succeeded']);
    assert.equal((await items(id)).length, 200);
    assert.equal(new Set(model.calls.map((c) => c.user)).size, model.calls.length);
    assert.match(model.calls[2].system, /^The input is part 2 of 4 /);
    assert.equal((await entries()).length, 5);
  });

  test('a short note whose answer is cut off is read in halves instead of failing', async () => {
    const { id } = await newRun(minutes(100));
    const model = new FakeModel((req) => (req.user.length > 30_000 ? cutOff() : readActions(req)));
    assert.deepEqual(await drive(model, id), ['next', 'next', 'succeeded']);
    assert.equal((await items(id)).length, 100);
    assert.equal(model.calls.length, 3);
  });

  test('a text too small to split fails after its tries, as before', async () => {
    const { id } = await newRun(minutes(5));
    const model = new FakeModel(cutOff);
    assert.deepEqual(await drive(model, id), ['retry', 'retry', 'failed']);
    assert.deepEqual([(await run(id)).failure_code, model.calls.length], ['bad_response', 3]);
  });

  test('another unusable answer is tried again, not split', async () => {
    const { id } = await newRun(minutes(100));
    const model = new FakeModel((req, n) => {
      if (n === 1) throw new ModelBadResponse('The answer was not valid JSON', USAGE);
      return readActions(req);
    });
    assert.deepEqual(await drive(model, id), ['retry', 'succeeded']);
  });

  test('a secret removed from the note between parts: reading starts again on the clean text', async () => {
    const secret = 'Zq7vault-Hinge88';
    const { id, source } = await newRun(`The vault code is ${secret} for now.\n\n${minutes(200)}`);
    const model = new FakeModel((req) => {
      const a = readActions(req);
      return { ...a, items: [...a.items, ...(req.user.includes(secret) ? [raw({ text: `Rotate ${secret}`, source_quote: `The vault code is ${secret} for now.` })] : [])] };
    });
    assert.equal(await runner(model).process(id, {}), 'next');
    assert.ok((await projectHolding(pool, projectId, secret)).some((h) => JSON.stringify(h).includes('extraction_parts')), 'a kept answer is covered by the search for secrets');
    await standaloneCases(pool, clock.now).report('kainow', { projectId, kind: 'source', id: source, marked: [secret], reason: null });
    assert.deepEqual(await projectHolding(pool, projectId, secret), [], 'the kept answer is cleaned with the note');

    assert.equal(await runner(model).process(id, {}), 'blocked', 'the note is held, so the next part is not sent');
    assert.equal(model.calls.length, 1);

    // Released, and asked to go on.
    await pool.query(`UPDATE sources SET held_case_id = NULL WHERE id = $1`, [source]);
    await pool.query(`UPDATE extraction_runs SET status = 'queued', failure_code = NULL, failure_detail = NULL, finished_at = NULL WHERE id = $1`, [id]);
    assert.equal((await drive(model, id)).at(-1), 'succeeded');
    assert.ok(model.calls.slice(1).every((c) => !c.user.includes(secret)));
    const text = (await pool.query(`SELECT text_content AS t FROM source_versions WHERE source_id = $1`, [source])).rows[0].t;
    const saved = await items(id);
    assert.equal(saved.length, 200);
    for (const i of saved) assert.equal(text.slice(i.quote_start, i.quote_end), i.quote);
  });

  test('a note deleted, or a project closed, between parts: the next part is not sent', async () => {
    const model = new FakeModel();
    const a = await newRun(minutes(200));
    assert.equal(await runner(model).process(a.id, {}), 'next');
    await pool.query(`UPDATE sources SET status = 'deleted', deleted_by = $2, deleted_at = now(), delete_reason = 'Not needed' WHERE id = $1`, [a.source, pm]);
    assert.equal(await runner(model).process(a.id, {}), 'blocked');
    assert.equal((await run(a.id)).failure_code, 'source_deleted');

    const b = await newRun(minutes(200));
    assert.equal(await runner(model).process(b.id, {}), 'next');
    await pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [projectId]);
    assert.equal(await runner(model).process(b.id, {}), 'blocked');
    assert.equal(model.calls.length, 2);
  });

  test('the meeting date is used from the part that states it, and left blank when parts differ', async () => {
    const dated = (dates: Array<string | null>) => new FakeModel((req, n) => ({ ...readActions(req), meetingDate: dates[n - 1] ?? null }));
    const date = async (id: string) => (await pool.query(`SELECT to_char(meeting_date, 'YYYY-MM-DD') AS d FROM extraction_runs WHERE id = $1`, [id])).rows[0].d;
    const one = await newRun(minutes(150));
    await drive(dated(['2026-11-04']), one.id);
    assert.equal(await date(one.id), '2026-11-04');
    const two = await newRun(minutes(150));
    await drive(dated(['2026-11-04', '2026-11-05']), two.id);
    assert.equal(await date(two.id), null);
  });

  test('waiting for an AI place in the middle uses no try and pays nothing', async () => {
    const { id } = await newRun(minutes(150));
    const model = new FakeModel();
    assert.equal(await runner(model).process(id, {}), 'next');
    await pool.query(`UPDATE ai_call_slots SET holder = 'someone-else:1', leased_until = now() + interval '1 hour'`);
    assert.equal(await runner(model).process(id, {}), 'wait');
    assert.equal(await runner(model).process(id, { resume: 1 }), 'wait');
    assert.equal(model.calls.length, 1);
    await pool.query(`UPDATE ai_call_slots SET holder = NULL, leased_until = NULL`);
    assert.equal(await runner(model).process(id, { resume: 1 }), 'succeeded');
    assert.deepEqual((await entries()).map((e) => e.attempt_no), [1, 1]);
  });
});
