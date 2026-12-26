import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { SpendService } from '../spend/spend.service';
import { MVP_SPEND_SETTINGS } from '../spend/mvp-settings';
import { SpendSettingsService } from '../spend/spend.settings';
import { aiDeps, aiReady } from '../testing/ai-runners';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { standaloneCases } from '../testing/quarantine';
import { ModelCallError, type ModelRequest, type ModelResult } from './model';
import { ExtractionRunner } from './runner';

/** About 81,000 characters, so three parts; an action in each paragraph, the first one of `label`. */
const longNote = (label: string): string => Array.from({ length: 200 }, (_, i) => `${label} action ${i + 1}: check room ${i + 1}. `.padEnd(403, 'talk ')).join('\n\n');

describe('a long note that stopped partway: Continue, or review what was found', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let pm: Client;
  let owner: Client;
  let member: Client;
  let project: string;
  let sent: string[];
  let queue: { sent: Array<[id: string, explicit: boolean | undefined]>; works: boolean };

  before(async () => {
    queue = { sent: [], works: true };
    t = await startTestApp(undefined, {
      comparisonQueue: {
        enqueue: async (id, opts) => {
          if (!queue.works) throw new Error('no queue');
          queue.sent.push([id, opts?.explicit]);
        },
      },
    });
    const ids = [await seedUser(t.pool, 'pm@example.org'), await seedUser(t.pool, 'owner@example.org'), await seedUser(t.pool, 'member@example.org')];
    project = await seedProject(t.pool, { status: 'active', members: [{ userId: ids[0], role: 'pm' }, { userId: ids[1], role: 'owner' }, { userId: ids[2], role: 'member' }] });
    await new SpendSettingsService(t.pool, t.clock.now).apply(MVP_SPEND_SETTINGS, ids[0]);
    await aiReady(t.pool, project);
    [pm, owner, member] = [await t.signIn('pm@example.org'), await t.signIn('owner@example.org'), await t.signIn('member@example.org')];
  });
  after(async () => {
    await t.close();
  });

  const read = (req: ModelRequest): ModelResult => ({
    meetingDate: null,
    usage: { inputTokens: 1_000, cachedInputTokens: 0, outputTokens: 100 },
    items: [...req.user.matchAll(/action (\d+): check room \d+\./g)].map((m) => ({ kind: 'action' as const, text: `Check room ${m[1]}`, owner: null, due: null, due_event: null, alternatives: [], source_quote: m[0] })),
  });
  /** One job of a run; `works` false makes the AI service refuse the request. Kept to the limited account the worker uses. */
  const job = (runId: string, works = true) =>
    new ExtractionRunner({
      pool: t.appPool,
      spend: new SpendService(t.appPool, t.clock.now),
      clock: t.clock.now,
      ...aiDeps({
        extract: async (req: ModelRequest) => {
          sent.push(req.user);
          if (!works) throw new ModelCallError('The AI service refused the request (400)', 'rejected', false, 400);
          return read(req);
        },
      }),
    }).process(runId, {});
  async function note(label: string): Promise<string> {
    const r = await pm.request('POST', `/projects/${project}/notes`, { title: label, text: longNote(label) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.source.id;
  }
  /** A run that read one part of three, then failed. */
  async function stopped(label: string): Promise<{ source: string; run: string }> {
    const source = await note(label);
    const run = (await pm.request('POST', `/notes/${source}/versions/1/extractions`)).body.run.id;
    sent = [];
    assert.equal(await job(run), 'next');
    assert.equal(await job(run, false), 'failed');
    return { source, run };
  }
  const view = async (source: string, by = pm) => (await by.request('GET', `/notes/${source}/versions/1/extractions`)).body;

  test('the page is told how many parts there are, and how far a run is', async () => {
    const source = await note('Plan');
    assert.deepEqual(await view(source), { runs: [], partsNeeded: 3 });
    const run = (await pm.request('POST', `/notes/${source}/versions/1/extractions`)).body.run;
    assert.deepEqual([run.parts, run.resumable], [null, false]);
    sent = [];
    await job(run.id);
    assert.deepEqual([(await view(source)).runs[0].parts, (await view(source)).runs[0].resumable], [{ done: 1, total: 3 }, false]);
    await job(run.id, false);
    const [r] = (await view(source)).runs;
    assert.deepEqual([r.status, r.parts, r.resumable], ['failed', { done: 1, total: 3 }, true]);
  });

  test('Continue reads only the parts left, for the person who pressed it', async () => {
    const { source, run } = await stopped('Site');
    const before = sent.length;
    const r = await owner.request('POST', `/extractions/${run}/continue`);
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.deepEqual([r.body.run.status, r.body.run.failureCode, r.body.run.parts], ['queued', null, { done: 1, total: 3 }]);
    assert.equal(await job(run), 'next');
    assert.equal(await job(run), 'succeeded');
    assert.equal(sent.length - before, 2);
    const done = (await view(source)).runs[0];
    assert.deepEqual([done.status, done.itemCount, done.parts, done.resumable], ['succeeded', 200, { done: 3, total: 3 }, false]);
    const spent = (await t.pool.query(`SELECT e.actor_user_id AS who, e.status FROM ai_spend_entries e JOIN extraction_parts p ON p.id = e.request_id WHERE p.run_id = $1 ORDER BY e.created_at, e.id`, [run])).rows;
    assert.deepEqual(spent.map((e) => [e.who, e.status]), [[pm.userId, 'confirmed'], [pm.userId, 'released'], [owner.userId, 'confirmed'], [owner.userId, 'confirmed']]);
    const audit = (await t.pool.query(`SELECT actor_user_id AS who, detail FROM audit_events WHERE action = 'extraction.continued' AND subject_id = $1`, [run])).rows;
    assert.deepEqual(audit, [{ who: owner.userId, detail: { partsRead: 1, partsTotal: 3, stoppedBy: 'model_rejected', previousRequester: pm.userId } }]);
  });

  test('Review what was found opens the proposals so far, marked as incomplete, with no AI request', async () => {
    const { source, run } = await stopped('Shop');
    const before = sent.length;
    const r = await pm.request('POST', `/extractions/${run}/review-found`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.run.status, r.body.run.parts, r.body.run.resumable], ['succeeded', { done: 1, total: 3 }, false]);
    assert.ok(r.body.items.length > 50 && r.body.items.length < 80, `${r.body.items.length}`);
    assert.ok(r.body.items.every((i: { quoteMatches: number }) => i.quoteMatches === 1));
    assert.equal(sent.length, before);
    assert.equal((await pm.request('POST', `/extractions/${run}/continue`)).status, 409, 'the run has ended; the rest needs a new run');
    assert.equal((await pm.request('POST', `/extractions/${run}/review-found`)).status, 409);
    assert.equal((await pm.request('POST', `/notes/${source}/versions/1/extractions`)).status, 202);
  });

  test('Review what was found also looks for repeats in a long list, for the person who pressed it; a queue that is down does not hold up the review', async () => {
    const comparisons = async (run: string) =>
      (await t.pool.query(`SELECT id, requested_by AS who, status, failure_code AS code, cardinality(item_ids) AS items FROM proposal_comparisons WHERE run_id = $1`, [run])).rows;
    const { run } = await stopped('Gate');
    queue.sent = [];
    const r = await owner.request('POST', `/extractions/${run}/review-found`);
    const [c, ...rest] = await comparisons(run);
    assert.deepEqual([rest.length, c.who, c.status, c.items], [0, owner.userId, 'queued', r.body.items.length]);
    assert.deepEqual(queue.sent, [[c.id, true]]);

    const second = await stopped('Lift');
    queue.works = false;
    const again = await pm.request('POST', `/extractions/${second.run}/review-found`);
    queue.works = true;
    assert.deepEqual([again.status, again.body.run.status], [200, 'succeeded']);
    assert.deepEqual((await comparisons(second.run)).map((x) => [x.status, x.code]), [['failed', 'queue_unavailable']]);
  });

  test('pressing Continue twice, or while another run of the note is going, starts nothing more', async () => {
    const { source, run } = await stopped('Roof');
    const both = await Promise.all([pm.request('POST', `/extractions/${run}/continue`), owner.request('POST', `/extractions/${run}/continue`)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [202, 409]);
    assert.equal(await job(run, false), 'failed');
    assert.equal((await pm.request('POST', `/notes/${source}/versions/1/extractions`)).status, 202);
    const refused = await pm.request('POST', `/extractions/${run}/continue`);
    assert.deepEqual([refused.status, refused.body.message], [409, 'An extraction of this version is already queued or running']);
  });

  test('only those who may run an extraction can; there is nothing to go on from without a finished part', async () => {
    const { run } = await stopped('Yard');
    for (const what of ['continue', 'review-found']) {
      assert.equal((await member.request('POST', `/extractions/${run}/${what}`)).status, 403);
      assert.equal((await t.anonymous('POST', `/extractions/${run}/${what}`)).status, 401);
      assert.equal((await pm.request('POST', `/extractions/0197c3a0-0000-7000-8000-000000000000/${what}`)).status, 404);
    }
    const source = await note('Hall');
    const fresh = (await pm.request('POST', `/notes/${source}/versions/1/extractions`)).body.run.id;
    for (const what of ['continue', 'review-found']) assert.equal((await pm.request('POST', `/extractions/${fresh}/${what}`)).status, 409, 'still queued');
    assert.equal(await job(fresh, false), 'failed');
    assert.equal((await view(source)).runs[0].resumable, false);
    for (const what of ['continue', 'review-found']) assert.equal((await pm.request('POST', `/extractions/${fresh}/${what}`)).status, 409);
  });

  test('once a secret was removed from the note, the parts read before no longer count', async () => {
    const { source, run } = await stopped('Vault');
    await standaloneCases(t.pool, t.clock.now).report('kainow', { projectId: project, kind: 'source', id: source, marked: ['Vault action 3: check room 3'], reason: null });
    await t.pool.query(`UPDATE sources SET held_case_id = NULL WHERE id = $1`, [source]);
    assert.equal((await view(source)).runs[0].resumable, false);
    for (const what of ['continue', 'review-found']) assert.equal((await pm.request('POST', `/extractions/${run}/${what}`)).status, 409);
  });
});
