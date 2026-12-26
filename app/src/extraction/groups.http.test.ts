import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { APP_ROLE } from '../db/app-role';
import { MVP_SPEND_SETTINGS } from '../spend/mvp-settings';
import { SpendService } from '../spend/spend.service';
import { SpendSettingsService } from '../spend/spend.settings';
import { aiDeps, aiReady } from '../testing/ai-runners';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type Reply, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { lockSweeps } from '../quarantine/sweep-lock';
import { standaloneCases } from '../testing/quarantine';
import { ComparisonRunner } from './comparison-runner';

const CHANGED = 'These proposals changed while you were looking. The list now shows them as they are.';
const PEOPLE = ['pm', 'owner', 'sponsor', 'deputy', 'member', 'outsider'] as const;
const MOVED = 'This proposal changed while you were authorising it. Load the page again to see it as it is.';
const STALE = 'This proposal was changed after you opened it. Check its wording, then authorise it again.';
type Person = (typeof PEOPLE)[number];

/** Four mentions of one decision with other points between them; the last mention was not found in the notes. */
const PROPOSALS: Array<{ text: string; kind?: string; owner?: string; dueEvent?: string; located?: boolean }> = [
  { text: 'The budget stays as it is' },
  { text: 'Use Supplier A for the pilot' },
  { text: 'Going with Supplier A', owner: 'Mei' },
  { text: 'Order the chairs', kind: 'action' },
  { text: 'Supplier A, but only from March' },
  { text: 'Supplier A it is', located: false },
];
const MENTIONS = [1, 2, 4, 5];
const COMBINED = { text: 'Use Supplier A for the pilot, from March', owner: 'Mei', due: null };

describe('groups of repeated proposals', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let project: string;
  let queue: { sent: string[]; works: boolean };
  let run: string;
  let source: string;
  let version: string;
  let items: string[];
  let group: string;
  const ids = {} as Record<Person, string>;
  const people = {} as Record<Person, Client>;

  before(async () => {
    queue = { sent: [], works: true };
    t = await startTestApp(undefined, {
      comparisonQueue: {
        enqueue: async (id) => {
          if (!queue.works) throw new Error('no queue');
          queue.sent.push(id);
        },
      },
    });
    for (const p of PEOPLE) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    await new SpendSettingsService(t.pool, t.clock.now).apply(MVP_SPEND_SETTINGS, ids.pm);
    for (const p of PEOPLE) people[p] = await t.signIn(`${p}@example.org`);
  });
  after(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    t.clock.advanceSeconds(1);
    queue.sent = [];
    queue.works = true;
    project = await seedProject(t.pool, {
      status: 'active',
      members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.owner, role: 'owner' }, { userId: ids.sponsor, role: 'sponsor' }, { userId: ids.deputy, role: 'deputy_pm' }, { userId: ids.member, role: 'member' }],
    });
    ({ run, source, version, items } = await reading(PROPOSALS));
    group = await addGroup(MENTIONS, { combined: COMBINED });
  });

  /** A note whose reading has ended, each proposal quoting its own line. */
  async function reading(proposals: typeof PROPOSALS) {
    const lines = proposals.map((p, i) => `Line ${i + 1}: ${p.text}.`);
    const text = lines.join('\n');
    const note = await people.pm.request('POST', `/projects/${project}/notes`, { title: 'Weekly', text });
    assert.equal(note.status, 201, JSON.stringify(note.body));
    const versionId = note.body.version.id as string;
    const runId = await addRun(versionId);
    const made: string[] = [];
    for (const [i, p] of proposals.entries()) {
      const start = p.located === false ? null : text.indexOf(lines[i]);
      made.push(await addItem(runId, versionId, i, { ...p, quote: p.located === false ? 'Never said' : lines[i], start }));
    }
    return { run: runId, source: note.body.source.id as string, version: versionId, items: made };
  }
  async function addRun(versionId: string): Promise<string> {
    const id = uuidv7();
    await t.pool.query(`INSERT INTO extraction_runs (id, source_version_id, requested_by, status, created_at, finished_at) VALUES ($1, $2, $3, 'succeeded', now(), now())`, [id, versionId, ids.pm]);
    return id;
  }
  async function addItem(runId: string, versionId: string, position: number, p: { text: string; kind?: string; owner?: string; dueEvent?: string; quote: string; start: number | null }): Promise<string> {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO extraction_items (id, run_id, source_version_id, position, kind, text, owner, quote, quote_start, quote_end, quote_matches, due_event, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())`,
      [id, runId, versionId, position, p.kind ?? 'decision', p.text, p.owner ?? null, p.quote, p.start, p.start === null ? null : p.start + p.quote.length, p.start === null ? 0 : 1, p.dueEvent ?? null],
    );
    return id;
  }
  /** An open group as the comparison stores it. */
  async function addGroup(members: number[], o: { method?: 'ai' | 'wording'; combined?: { text: string; owner: string | null; due: string | null }; mayDisagree?: boolean; code?: string } = {}): Promise<string> {
    const [comparison, id] = [uuidv7(), uuidv7()];
    await addComparison(comparison, { status: 'succeeded', method: o.method ?? 'ai', code: o.code });
    await t.pool.query(
      `INSERT INTO proposal_groups (id, run_id, comparison_id, kind, may_disagree, combined_text, combined_owner, combined_due, status) VALUES ($1, $2, $3, 'decision', $4, $5, $6, $7, 'open')`,
      [id, run, comparison, o.mayDisagree ?? false, o.combined?.text ?? null, o.combined?.owner ?? null, o.combined?.due ?? null],
    );
    for (const [position, n] of members.entries()) {
      await t.pool.query(
        `INSERT INTO proposal_group_items (group_id, item_id, position, edit_id) VALUES ($1, $2, $3, (SELECT id FROM extraction_item_edits WHERE item_id = $2 ORDER BY edited_at DESC, id DESC LIMIT 1))`,
        [id, items[n], position],
      );
    }
    return id;
  }
  async function addComparison(id: string, o: { status: string; method?: string; code?: string; minutesAgo?: number }): Promise<void> {
    await t.pool.query(
      `INSERT INTO proposal_comparisons (id, run_id, requested_by, item_ids, status, method, failure_code, failure_detail, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, run, ids.pm, items, o.status, o.method ?? null, o.code ?? null, o.code ? 'RAW DETAIL' : null, new Date(t.clock.now().getTime() - (o.minutesAgo ?? 0) * 60_000)],
    );
  }

  const view = async (as: Person = 'pm') => {
    const r = await people[as].request('GET', `/extractions/${run}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  const inView = async (n: number) => (await view()).items.find((i: { id: string }) => i.id === items[n]);
  const status = async () => (await t.pool.query(`SELECT review_status AS s FROM extraction_items WHERE run_id = $1 ORDER BY position`, [run])).rows.map((r) => r.s);
  /** What the screen sends: the members as it shows them. */
  async function seen(id = group): Promise<Array<{ id: string; editId: string | null }>> {
    const v = await view();
    const g = v.groups.find((x: { id: string }) => x.id === id);
    return g.memberIds.map((m: string) => ({ id: m, editId: v.items.find((i: { id: string }) => i.id === m).editId }));
  }
  const post = (as: Person, path: string, body?: unknown): Promise<Reply> => people[as].request('POST', `/extractions/${run}/${path}`, body);
  const settle = (as: Person, body: Record<string, unknown>, id = group) => post(as, `groups/${id}/settle`, { sourceVersionId: version, ...body });
  const separate = (as: Person, body: unknown, id = group) => post(as, `groups/${id}/separate`, body);
  const edit = (n: number, body: Record<string, unknown>) => post('pm', `items/${items[n]}/edit`, { sourceVersionId: version, ...body });
  const authorise = (as: Person, n: number) => post(as, `items/${items[n]}/authorise`, { sourceVersionId: version });
  const answered = (r: Reply, code: number, message?: string) => {
    assert.equal(r.status, code, JSON.stringify(r.body));
    if (message) assert.equal(r.body.message, message);
  };
  const audits = async (action: string) => (await t.pool.query(`SELECT actor_user_id AS who, subject_id AS subject, detail FROM audit_events WHERE action = $1 AND detail->>'runId' = $2 ORDER BY id`, [action, run])).rows;
  const nothingChanged = async () => {
    assert.deepEqual(await status(), Array(6).fill('pending'));
    assert.equal((await t.pool.query(`SELECT status FROM proposal_groups WHERE id = $1`, [group])).rows[0].status, 'open');
    assert.deepEqual(await audits('proposal.group_settled'), []);
    assert.deepEqual(await audits('proposal.rejected'), []);
  };
  const hold = (kind: 'proposal' | 'source' | 'thread', id: string, marked: string) => standaloneCases(t.pool, t.clock.now, false).report('kainow', { projectId: project, kind, id, marked: [marked], reason: null });
  const waitForBlocked = async (n: number) => {
    for (let i = 0; i < 200; i++) {
      if (((await t.pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rowCount ?? 0) >= n) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail(`${n} requests did not wait for a lock`);
  };
  /** Both requests wait for the same proposal, the first one first; then they go on. */
  async function meet(n: number, first: () => Promise<Reply>, second: () => Promise<Reply>): Promise<[Reply, Reply]> {
    const c = await t.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT 1 FROM extraction_items WHERE id = $1 FOR UPDATE`, [items[n]]);
      const one = first();
      await waitForBlocked(1);
      const two = second();
      await waitForBlocked(2);
      await c.query('COMMIT');
      return await Promise.all([one, two]);
    } finally {
      c.release();
    }
  }

  test('the run shows its groups, each with how it was found, and the state of the comparison', async () => {
    const other = await addGroup([0, 3], { method: 'wording', code: 'spend_cap_would_be_exceeded' });
    assert.deepEqual((await view()).groups.map((g: { id: string }) => g.id), [group], 'an action is not shown in a group of decisions');
    await edit(3, { text: 'The budget stays', kind: 'decision', reason: 'It was decided' });
    const v = await view('member');
    assert.deepEqual(v.groups, [
      { id: other, kind: 'decision', method: 'wording', mayDisagree: false, memberIds: [items[0], items[3]], anchorId: items[3], combined: null },
      { id: group, kind: 'decision', method: 'ai', mayDisagree: false, memberIds: MENTIONS.map((n) => items[n]), anchorId: items[4], combined: COMBINED },
    ]);
    assert.deepEqual(v.comparison, { state: 'done', method: 'wording', note: 'the AI allowance is used up.', found: true });
    assert.deepEqual([v.items[0].editId, v.items[0].alsoSaid, typeof v.items[3].editId, v.items[3].corrections[0].combinedFrom], [null, [], 'string', null]);
  });

  test('the comparison: none, looking, done; a reason in plain words and never the stored detail', async () => {
    ({ run, version, items } = await reading(PROPOSALS));
    assert.deepEqual((await view()).comparison, { state: 'none', method: null, note: null, found: false });
    const id = uuidv7();
    await addComparison(id, { status: 'queued' });
    assert.deepEqual((await view()).comparison, { state: 'looking', method: null, note: null, found: false });
    await t.pool.query(`UPDATE proposal_comparisons SET status = 'succeeded', method = 'ai' WHERE id = $1`, [id]);
    assert.deepEqual((await view()).comparison, { state: 'done', method: 'ai', note: null, found: false });
    // The other half of the same long list.
    const half = uuidv7();
    await addComparison(half, { status: 'succeeded', method: 'wording', code: 'some_new_code' });
    assert.deepEqual((await view()).comparison, { state: 'done', method: 'wording', note: 'the AI could not compare the proposals.', found: false });
    await t.pool.query(`UPDATE proposal_comparisons SET status = 'failed', method = NULL, failure_code = 'stalled' WHERE id = $1`, [half]);
    assert.deepEqual((await view()).comparison, { state: 'done', method: null, note: 'the request stopped without finishing.', found: false });
  });

  test('whether the latest search found any repeats, whatever became of the groups since', async () => {
    const found = async () => (await view()).comparison.found;
    assert.equal(await found(), true, 'an open group');
    answered(await separate('pm', { all: true }), 200);
    assert.deepEqual([(await view()).groups, await found()], [[], true], 'ended as not repeats');
    // One of the two requests of a long list found nothing; the other did.
    await addComparison(uuidv7(), { status: 'succeeded', method: 'ai' });
    assert.equal(await found(), true);
    t.clock.advanceSeconds(1);
    await addComparison(uuidv7(), { status: 'succeeded', method: 'ai' });
    assert.equal(await found(), false, 'a later search, which found nothing');
    group = await addGroup(MENTIONS, { combined: COMBINED });
    answered(await settle('pm', { members: await seen(), keep: items[4] }), 200);
    assert.deepEqual([(await view()).groups, await found()], [[], true], 'settled');
  });

  test('an original is kept: it stays as it was, waiting; the others are rejected as its repeats', async () => {
    const before = await inView(4);
    const members = await seen();
    const r = await settle('owner', { members, keep: items[4] });
    answered(r, 200);
    assert.deepEqual(await status(), ['pending', 'rejected', 'rejected', 'pending', 'pending', 'rejected']);
    const { alsoSaid, ...kept } = await inView(4);
    const { alsoSaid: none, ...was } = before;
    assert.deepEqual([kept, none], [was, []]);
    assert.deepEqual(alsoSaid, [
      { itemId: items[1], quote: 'Line 2: Use Supplier A for the pilot.', start: 35, end: 72 },
      { itemId: items[2], quote: 'Line 3: Going with Supplier A.', start: 73, end: 103 },
      { itemId: items[5], quote: 'Never said', start: null, end: null },
    ]);
    assert.deepEqual([r.body.groups, r.body.items[1].rejectReason, r.body.items[1].reviewedAs], [[], 'Repeat of proposal 5.', null]);

    assert.deepEqual(await audits('proposal.group_settled'), [{ who: ids.owner, subject: run, detail: { runId: run, groupId: group, keptItemId: items[4], rejected: 3 } }]);
    const usual = { runId: run, sourceVersionId: version, previousStatus: 'pending', withReason: true };
    assert.deepEqual(await audits('proposal.rejected'), [1, 2, 5].map((n) => ({ who: ids.owner, subject: items[n], detail: usual })));
    assert.equal((await t.pool.query(`SELECT 1 FROM decisions WHERE project_id = $1`, [project])).rowCount, 0);

    // As today, a rejected one can still be authorised; it is then no longer a repeat.
    answered(await authorise('owner', 1), 201);
    assert.deepEqual((await inView(4)).alsoSaid.map((a: { itemId: string }) => a.itemId), [items[2], items[5]]);
  });

  test('the number in the reason is the one on the screen, which leaves held proposals out', async () => {
    await hold('proposal', items[0], 'budget');
    answered(await settle('owner', { members: await seen(), keep: items[1] }), 200);
    const v = await view();
    assert.equal(v.items.findIndex((i: { id: string }) => i.id === items[1]) + 1, 1);
    assert.equal(v.items.find((i: { id: string }) => i.id === items[2]).rejectReason, 'Repeat of proposal 1.');
  });

  test('the combined wording is kept as a correction of the chosen passage; nothing is authorised', async () => {
    const before = await inView(4);
    answered(await settle('owner', { members: await seen(), keep: items[4], combined: COMBINED }), 200);
    const kept = await inView(4);
    assert.deepEqual([kept.text, kept.owner, kept.due, kept.reviewStatus], [COMBINED.text, 'Mei', null, 'pending']);
    assert.deepEqual([kept.original, kept.quote], [before.original, before.quote]);
    assert.deepEqual(kept.corrections.map((c: { combinedFrom: number; changed: string[]; by: string }) => [c.combinedFrom, c.changed, c.by]), [[4, ['text', 'owner'], 'owner']]);
    assert.deepEqual(await status(), ['pending', 'rejected', 'rejected', 'pending', 'pending', 'rejected']);
    assert.equal((await audits('proposal.group_settled'))[0].detail.combinedFrom, 4);
    assert.deepEqual((await audits('proposal.corrected')).map((a) => [a.subject, a.detail.fields]), [[items[4], ['text', 'owner']]]);
    for (const table of ['decisions', 'change_requests']) assert.equal((await t.pool.query(`SELECT 1 FROM ${table} WHERE project_id = $1`, [project])).rowCount, 0, table);
  });

  test('an edited combined wording, on another passage, with its dates', async () => {
    answered(await settle('sponsor', { members: await seen(), keep: items[2], combined: { text: 'Supplier A from March', owner: '', due: 'March', dueEarliest: '2027-03-01', dueLatest: '2027-03-31' } }), 200);
    const kept = await inView(2);
    assert.deepEqual([kept.text, kept.owner, kept.due, kept.reviewerDue], ['Supplier A from March', null, 'March', { earliest: '2027-03-01', latest: '2027-03-31', event: null, ignoreModelEvent: false }]);
    assert.equal(kept.corrections[0].combinedFrom, 4);
    assert.deepEqual(await status(), ['pending', 'rejected', 'pending', 'pending', 'rejected', 'rejected']);
  });

  test('a combined wording that changes nothing counts as keeping the original', async () => {
    answered(await settle('owner', { members: await seen(), keep: items[2], combined: { text: PROPOSALS[2].text, owner: 'Mei', due: null } }), 200);
    const kept = await inView(2);
    assert.deepEqual([kept.edited, kept.reviewStatus, kept.alsoSaid.length], [false, 'pending', 3]);
    assert.equal((await audits('proposal.group_settled'))[0].detail.combinedFrom, undefined);
  });

  test('a combined wording must rest on a passage that was found; the original may be kept all the same', async () => {
    const members = await seen();
    answered(await settle('owner', { members, keep: items[5], combined: COMBINED }), 400);
    await nothingChanged();
    answered(await settle('owner', { members, keep: items[5] }), 200);
  });

  test('a credential in the combined wording is refused and nothing is saved', async () => {
    const r = await settle('owner', { members: await seen(), keep: items[4], combined: { ...COMBINED, text: 'Supplier A, password: hunter2hunter2' } });
    answered(r, 400);
    assert.ok(!JSON.stringify(r.body).includes('hunter2'));
    await nothingChanged();
    assert.equal((await inView(4)).edited, false);
  });

  test('a request that says something else is refused', async () => {
    const members = await seen();
    answered(await settle('owner', { members, keep: items[0] }), 400);
    answered(await settle('owner', { members }), 400);
    answered(await settle('owner', { members: 'all', keep: items[4] }), 400);
    answered(await settle('owner', { members: [{ id: items[4] }], keep: items[4] }), 400);
    answered(await settle('owner', { members, keep: items[4], combined: 'text' }), 400);
    answered(await settle('owner', { members, keep: items[4], combined: { owner: 'Mei' } }), 400);
    answered(await settle('owner', { members, keep: items[4], sourceVersionId: undefined }), 400);
    answered(await settle('owner', { members, keep: items[4], sourceVersionId: uuidv7() }), 409);
    answered(await settle('owner', { members: members.slice(1), keep: items[4] }), 409, CHANGED);
    answered(await settle('owner', { members, keep: items[4] }, uuidv7()), 404);
    answered(await separate('owner', {}), 400);
    answered(await separate('owner', { itemId: items[1], all: true }), 400);
    answered(await separate('owner', { itemId: items[0] }), 409, CHANGED);
    await nothingChanged();
  });

  test('a member corrected, decided or sent for authorisation since the screen loaded: nothing is changed', async () => {
    const members = await seen();
    answered(await edit(1, { text: 'Use Supplier B for the pilot' }), 200);
    answered(await settle('owner', { members, keep: items[4] }), 409, CHANGED);
    await nothingChanged();
    // Loaded again, the group is there, but its combined wording says what nobody proposes any more.
    const [g] = (await view()).groups;
    assert.deepEqual([g.memberIds.length, g.combined], [4, null]);
    answered(await settle('owner', { members: await seen(), keep: items[4], combined: COMBINED }), 409, CHANGED);

    const now = await seen();
    await t.pool.query(`INSERT INTO change_requests (id, project_id, kind, target_kind, target_id, required_approvals, submitted_by, submitted_at) VALUES ($1, $2, 'authorise_proposal', 'extraction_item', $3, 2, $4, now())`, [uuidv7(), project, items[2], ids.pm]);
    answered(await settle('owner', { members: now, keep: items[4] }), 409, CHANGED);
    await nothingChanged();
    assert.deepEqual((await view()).groups[0].memberIds, [items[1], items[4], items[5]]);
    answered(await post('owner', `items/${items[1]}/review`, { sourceVersionId: version, decision: 'rejected' }), 200);
    answered(await post('owner', `items/${items[5]}/review`, { sourceVersionId: version, decision: 'rejected' }), 200);
    assert.deepEqual((await view()).groups, [], 'one left is no group');
  });

  test('no combined wording once a member was taken out: it may still say what that one said', async () => {
    answered(await separate('owner', { itemId: items[1] }), 200);
    const [g] = (await view()).groups;
    assert.deepEqual([g.memberIds, g.combined], [[items[2], items[4], items[5]], null]);
    answered(await settle('owner', { members: await seen(), keep: items[4], combined: COMBINED }), 409, CHANGED);
    await nothingChanged();
    answered(await settle('owner', { members: await seen(), keep: items[4] }), 200);
  });

  test('no combined wording while a member is held: it may show its text', async () => {
    await hold('proposal', items[1], 'pilot');
    const [g] = (await view()).groups;
    assert.deepEqual([g.memberIds, g.combined], [[items[2], items[4], items[5]], null]);
  });

  test('a combined wording with another due and no dates: the dates a reviewer gave before no longer count', async () => {
    const dated = async () => {
      ({ run, source, version, items } = await reading(PROPOSALS));
      answered(await edit(4, { text: PROPOSALS[4].text, due: 'January', dueEarliest: '2027-01-10', ignoreModelEvent: true }), 200);
      t.clock.advanceSeconds(1);
      group = await addGroup(MENTIONS, { combined: { ...COMBINED, due: 'March 2027' } });
    };
    await dated();
    answered(await settle('owner', { members: await seen(), keep: items[4], combined: { ...COMBINED, due: 'March 2027' } }), 200);
    let kept = await inView(4);
    assert.deepEqual([kept.due, kept.reviewerDue], ['March 2027', { earliest: null, latest: null, event: null, ignoreModelEvent: true }]);

    await dated();
    // The due in force, as the group and the AI see it.
    answered(await settle('owner', { members: await seen(), keep: items[4], combined: { ...COMBINED, due: '2027-01-10' } }), 200);
    kept = await inView(4);
    assert.deepEqual([kept.text, kept.reviewerDue.earliest], [COMBINED.text, '2027-01-10']);
  });

  test('clearing the dates or the event a reviewer gave before does not bring back the event the AI named', async () => {
    const waits = PROPOSALS.map((p, i) => (i === 4 ? { ...p, dueEvent: 'the audit' } : p));
    for (const given of [{ dueEarliest: '2027-01-10' }, { dueEvent: 'the board' }]) {
      for (const due of [null, 'TBC']) {
        ({ run, source, version, items } = await reading(waits));
        answered(await edit(4, { text: PROPOSALS[4].text, due: 'January', ...given }), 200);
        t.clock.advanceSeconds(1);
        group = await addGroup(MENTIONS, { combined: { ...COMBINED, due: 'March 2027' } });
        answered(await settle('owner', { members: await seen(), keep: items[4], combined: { ...COMBINED, due } }), 200);
        const kept = await inView(4);
        assert.deepEqual([kept.reviewerDue.ignoreModelEvent, kept.dueReading.event], [true, null], `${JSON.stringify(given)}, ${due}`);
      }
    }
    // A correction without dates never set the event aside.
    ({ run, source, version, items } = await reading(waits));
    answered(await edit(4, { text: 'Other words', due: 'January' }), 200);
    t.clock.advanceSeconds(1);
    group = await addGroup(MENTIONS, { combined: COMBINED });
    answered(await settle('owner', { members: await seen(), keep: items[4], combined: { ...COMBINED, due: null } }), 200);
    assert.equal((await inView(4)).dueReading.event, 'the audit');
  });

  test('Also said here leaves out a repeat that is held now', async () => {
    answered(await settle('owner', { members: await seen(), keep: items[4] }), 200);
    await hold('proposal', items[1], 'pilot');
    assert.deepEqual((await inView(4)).alsoSaid.map((a: { itemId: string }) => a.itemId), [items[2], items[5]]);
  });

  test('kept once and a repeat in a later group: what it had taken in is listed with the new one', async () => {
    answered(await settle('owner', { members: await seen(), keep: items[4] }), 200);
    t.clock.advanceSeconds(1);
    const later = await addGroup([0, 4]);
    answered(await settle('owner', { members: await seen(later), keep: items[0] }, later), 200);
    const listed = async () => (await inView(0)).alsoSaid.map((a: { itemId: string }) => a.itemId);
    assert.deepEqual(await listed(), MENTIONS.map((n) => items[n]));
    await hold('proposal', items[1], 'pilot');
    assert.deepEqual(await listed(), [items[2], items[4], items[5]]);
  });

  test('Also said here does not quote a message hidden since', async () => {
    const thread = (await people.pm.request('POST', `/projects/${project}/threads`, { kind: 'discussion', title: 'Supplier' })).body;
    const threadId = thread.thread?.id ?? thread.id;
    for (const body of ['Supplier A then', 'Yes, Supplier A']) answered(await people.pm.request('POST', `/threads/${threadId}/messages`, { body }), 201);
    const messages = (await t.pool.query(`SELECT m.id, v.id AS version, m.message_no AS no FROM discussion_messages m JOIN message_versions v ON v.message_id = m.id WHERE m.thread_id = $1 ORDER BY m.message_no`, [threadId])).rows;
    source = uuidv7();
    version = uuidv7();
    const text = 'Supplier A then\nYes, Supplier A';
    await t.pool.query(`INSERT INTO sources (id, title, created_by, created_at, project_id, kind, audience_id, thread_id) SELECT $1, 'Supplier', $2, now(), $3, 'discussion', audience_id, id FROM discussion_threads WHERE id = $4`, [source, ids.pm, project, threadId]);
    await t.pool.query(`INSERT INTO source_versions (id, source_id, version_no, origin, text_content, text_sha256, char_count, created_by, created_at) VALUES ($1, $2, 1, 'discussion', $3, 'h', $4, $5, now())`, [version, source, text, text.length, ids.pm]);
    run = await addRun(version);
    items = [];
    for (const [i, line] of text.split('\n').entries()) {
      const start = text.indexOf(line);
      await t.pool.query(`INSERT INTO transcript_spans (source_version_id, message_no, message_version_id, author_id, header_start, body_start, body_end) VALUES ($1, $2, $3, $4, $5, $5, $6)`, [version, messages[i].no, messages[i].version, ids.pm, start, start + line.length]);
      items.push(await addItem(run, version, i, { text: line, quote: line, start }));
    }
    group = await addGroup([0, 1]);
    answered(await settle('owner', { members: await seen(), keep: items[1] }), 200);
    assert.deepEqual((await inView(1)).alsoSaid, [{ itemId: items[0], quote: 'Supplier A then', start: 0, end: 15 }]);
    const hidden = await people.deputy.request('POST', `/messages/${messages[0].id}/hide`, { reason: 'Off topic' });
    assert.ok(hidden.status < 300, JSON.stringify(hidden.body));
    assert.deepEqual((await inView(1)).alsoSaid, [{ itemId: items[0], quote: null, start: 0, end: 15 }]);
  });

  test('two people settle one group at the same moment: one does, the other is told', async () => {
    const members = await seen();
    const both = await Promise.all([settle('owner', { members, keep: items[4], combined: COMBINED }), settle('pm', { members, keep: items[1] })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.equal(both.find((r) => r.status === 409)?.body.message, CHANGED);
    const kept = both[0].status === 200 ? 4 : 1;
    assert.deepEqual(await status(), PROPOSALS.map((_, n) => (MENTIONS.includes(n) && n !== kept ? 'rejected' : 'pending')));
    assert.equal((await audits('proposal.group_settled')).length, 1);
    assert.equal((await inView(4)).edited, kept === 4);
  });

  test('one person authorises a member while another settles: whoever is second is told', async () => {
    const members = await seen();
    const [made, late] = await meet(1, () => authorise('sponsor', 1), () => settle('owner', { members, keep: items[4] }));
    answered(made, 201);
    answered(late, 409, CHANGED);
    assert.deepEqual(await status(), ['pending', 'approved', 'pending', 'pending', 'pending', 'pending']);
    assert.deepEqual(await audits('proposal.rejected'), []);

    const rest = await seen();
    const [settled, refused] = await meet(2, () => settle('owner', { members: rest, keep: items[4] }), () => authorise('sponsor', 2));
    answered(settled, 200);
    answered(refused, 409, MOVED);
    assert.deepEqual(await status(), ['pending', 'approved', 'rejected', 'pending', 'pending', 'rejected']);
    assert.equal((await t.pool.query(`SELECT 1 FROM decisions WHERE project_id = $1`, [project])).rowCount, 1);
  });

  const decided = async () => (await t.pool.query(`SELECT statement AS text FROM decisions WHERE project_id = $1`, [project])).rows.map((r) => r.text);

  test('authorising the kept proposal is refused when a combined wording was saved on it meanwhile', async () => {
    const members = await seen();
    const [settled, late] = await meet(4, () => settle('owner', { members, keep: items[4], combined: COMBINED }), () => authorise('sponsor', 4));
    answered(settled, 200);
    answered(late, 409, MOVED);
    assert.deepEqual([await decided(), (await inView(4)).reviewStatus, (await inView(4)).text], [[], 'pending', COMBINED.text]);
  });

  test('authorising a proposal is refused when it was corrected meanwhile; the next click takes the new wording', async () => {
    const [corrected, second] = await meet(0, () => edit(0, { text: 'The budget is cut' }), () => authorise('sponsor', 0));
    answered(corrected, 200);
    answered(second, 409, MOVED);
    assert.deepEqual(await decided(), []);
    answered(await authorise('sponsor', 0), 201);
    assert.deepEqual(await decided(), ['The budget is cut']);
  });

  test('authorising from a page that shows another wording is refused; the wording in force, or a page that does not say, goes on', async () => {
    const from = (n: number, editId?: unknown) => post('sponsor', `items/${items[n]}/authorise`, { sourceVersionId: version, ...(editId === undefined ? {} : { editId }) });
    // The AI's own wording was on the page; a combined wording was saved since.
    answered(await settle('owner', { members: await seen(), keep: items[4], combined: COMBINED }), 200);
    answered(await from(4, null), 409, STALE);
    const first = (await inView(4)).editId;
    answered(await edit(4, { text: 'Use Supplier A from April' }), 200);
    answered(await from(4, first), 409, STALE);
    assert.deepEqual([await decided(), (await inView(4)).reviewStatus], [[], 'pending']);
    answered(await from(4, 7), 400);

    const shown = (await inView(4)).editId;
    answered(await from(4, shown), 201);
    assert.deepEqual(await decided(), ['Use Supplier A from April']);
    answered(await from(4, shown), 200);
    answered(await from(4, first), 409, STALE);

    // Rejected proposals can still be authorised, and nothing to correct is null.
    answered(await from(1, null), 201);
    answered(await edit(0, { text: 'The budget is cut' }), 200);
    answered(await from(0), 201);
    const terms = (await t.pool.query(`SELECT v.terms FROM change_request_versions v JOIN change_requests r ON r.id = v.request_id WHERE r.project_id = $1`, [project])).rows;
    assert.ok(terms.length === 3 && terms.every((r) => !('editId' in r.terms)), 'what the page showed is not part of what is authorised');
  });

  test('authorising the kept proposal while it is kept as it was: both succeed', async () => {
    const members = await seen();
    const [settled, made] = await meet(4, () => settle('owner', { members, keep: items[4] }), () => authorise('sponsor', 4));
    answered(settled, 200);
    answered(made, 201);
    assert.deepEqual(await decided(), [PROPOSALS[4].text]);
    assert.deepEqual(await status(), ['pending', 'rejected', 'rejected', 'pending', 'approved', 'rejected']);
  });

  test('settling waits for a report of a credential that is still cleaning the project', async () => {
    const body = { members: await seen(), keep: items[4] };
    const c = await t.pool.connect();
    try {
      await c.query('BEGIN');
      await lockSweeps(c, project);
      const waits = settle('owner', body);
      await waitForBlocked(1);
      await nothingChanged();
      await c.query('COMMIT');
      answered(await waits, 200);
    } finally {
      c.release(true);
    }
  });

  test('a comparison saved while its group is being settled: both end, and the settled group stays', async () => {
    const members = await seen();
    answered(await post('pm', 'compare'), 202);
    // Without AI in the project it compares the wording, and takes the same locks to save.
    const [settled, compared] = await meet(4, () => settle('owner', { members, keep: items[4] }), async () => ({ status: 200, body: await runner().process(queue.sent[0]) }));
    answered(settled, 200);
    assert.equal(compared.body, 'succeeded');
    assert.equal((await t.pool.query(`SELECT status FROM proposal_groups WHERE id = $1`, [group])).rows[0].status, 'settled');
    assert.deepEqual([(await view()).groups, await status()], [[], ['pending', 'rejected', 'rejected', 'pending', 'pending', 'rejected']]);
  });

  test('what the Project Manager rejects is marked so, unless they are switched off', async () => {
    const members = await seen();
    await t.pool.query(`UPDATE projects SET pm_reviews_ai = false WHERE id = $1`, [project]);
    const off = 'In this project only the Owner or a Sponsor can accept or reject AI proposals.';
    answered(await settle('pm', { members, keep: items[4] }), 403, off);
    answered(await separate('pm', { all: true }), 403, off);
    await nothingChanged();
    await t.pool.query(`UPDATE projects SET pm_reviews_ai = true WHERE id = $1`, [project]);
    answered(await settle('pm', { members, keep: items[4] }), 200);
    assert.deepEqual((await view()).items.map((i: { reviewedAs: string | null }) => i.reviewedAs), [null, 'pm', 'pm', null, null, 'pm']);
  });

  test('who may do what: a Deputy asks and looks, a Member looks, outside the audience there is nothing', async () => {
    const body = { members: await seen(), keep: items[4] };
    for (const p of ['deputy', 'member'] as const) {
      assert.equal((await view(p)).groups.length, 1);
      answered(await settle(p, body), 403);
      answered(await separate(p, { all: true }), 403);
    }
    answered(await post('member', 'compare'), 403);
    answered(await post('deputy', 'compare'), 202);

    await t.pool.query(`UPDATE audiences SET mode = 'restricted' WHERE id = (SELECT audience_id FROM sources WHERE id = $1)`, [source]);
    for (const p of ['member', 'outsider'] as const) {
      const as = await people[p].request('GET', `/extractions/${run}`);
      for (const r of [as, await settle(p, body), await separate(p, { all: true }), await post(p, 'compare')]) assert.equal(r.status, as.status, p);
      assert.equal(as.status, 404, p);
    }
    for (const path of ['compare', `groups/${group}/settle`, `groups/${group}/separate`]) assert.equal((await t.anonymous('POST', `/extractions/${run}/${path}`, body)).status, 401);
  });

  test('one taken out goes back to the list for everyone; a group left with one ends, and marks nobody more', async () => {
    const marked = async () => (await t.pool.query(`SELECT item_id AS id, separated_by AS who FROM proposal_group_items WHERE group_id = $1 AND separated_at IS NOT NULL ORDER BY position`, [group])).rows;
    const state = async () => (await t.pool.query(`SELECT status FROM proposal_groups WHERE id = $1`, [group])).rows[0].status;
    const r = await separate('pm', { itemId: items[2] });
    answered(r, 200);
    assert.deepEqual(r.body.groups[0].memberIds, [items[1], items[4], items[5]]);
    answered(await separate('pm', { itemId: items[2] }), 409, CHANGED);
    answered(await separate('owner', { itemId: items[4] }), 200);
    const last = await separate('owner', { itemId: items[1] });
    assert.deepEqual([last.body.groups, await state()], [[], 'ended']);
    assert.deepEqual(await marked(), [{ id: items[1], who: ids.owner }, { id: items[2], who: ids.pm }, { id: items[4], who: ids.owner }]);
    assert.deepEqual(await status(), Array(6).fill('pending'));
    const audit = await audits('proposal.group_separated');
    assert.deepEqual([audit[0].who, audit[0].detail], [ids.pm, { runId: run, groupId: group, itemId: items[2], separated: 1, ended: false }]);
    assert.equal(audit[2].detail.ended, true);
    answered(await separate('owner', { all: true }), 409, CHANGED);
  });

  test('These are not repeats ends the group and marks every member', async () => {
    answered(await separate('owner', { all: true }), 200);
    assert.deepEqual((await view()).groups, []);
    const { rows } = await t.pool.query(`SELECT g.status, count(*)::int AS n FROM proposal_groups g JOIN proposal_group_items m ON m.group_id = g.id AND m.separated_by = $2 WHERE g.id = $1 GROUP BY g.status`, [group, ids.owner]);
    assert.deepEqual(rows, [{ status: 'ended', n: 4 }]);
    assert.deepEqual((await audits('proposal.group_separated'))[0].detail, { runId: run, groupId: group, separated: 4, ended: true });
  });

  const runner = (model: object | null = null) =>
    new ComparisonRunner({ pool: t.appPool, spend: new SpendService(t.appPool, t.clock.now), clock: t.clock.now, ...aiDeps(model), slotWait: { maxWaitMs: 0 }, quarantine: standaloneCases(t.pool, t.clock.now) });
  /** The worker takes the comparison that was asked for; the AI answers with these groups of numbers. */
  async function answerWith(...groups: number[][]): Promise<void> {
    const usage = { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10 };
    const callJson = async () => ({ usage, content: JSON.stringify({ groups: groups.map((members) => ({ members, agree: true, text: 'Supplier A', owner: null, due: null })) }) });
    assert.equal(await runner({ callJson }).process(queue.sent[queue.sent.length - 1]), 'succeeded');
  }

  test('asked again, the AI does not bring a separated pair back together, and settled groups stay', async () => {
    await aiReady(t.pool, project);
    answered(await separate('owner', { itemId: items[4] }), 200);
    const r = await post('pm', 'compare');
    answered(r, 202);
    assert.deepEqual([r.body.comparison.state, queue.sent.length], ['looking', 1]);
    await answerWith([2, 3, 5]);
    let v = await view();
    assert.deepEqual(v.comparison, { state: 'done', method: 'ai', note: null, found: true });
    assert.deepEqual(v.groups.map((g: { memberIds: string[] }) => g.memberIds), [[items[1], items[2]]], 'without the one taken out');

    answered(await settle('owner', { members: await seen(v.groups[0].id), keep: items[2] }, v.groups[0].id), 200);
    answered(await post('pm', 'compare'), 202);
    await answerWith([1, 2]);
    v = await view();
    assert.deepEqual(v.groups.map((g: { memberIds: string[] }) => g.memberIds), [[items[0], items[2]]]);
    assert.deepEqual((await inView(2)).alsoSaid.map((a: { itemId: string }) => a.itemId), [items[1]]);
  });

  test('asking while one is waiting or running is refused; one that waited over 10 minutes is sent again', async () => {
    const busy = 'Kainow is already looking for repeats in these proposals.';
    const both = await Promise.all([post('pm', 'compare'), post('deputy', 'compare')]);
    assert.deepEqual(both.map((r) => r.status).sort(), [202, 409]);
    const [id] = queue.sent;
    assert.deepEqual(queue.sent, [id]);
    const age = (minutes: number, state = 'queued') => t.pool.query(`UPDATE proposal_comparisons SET created_at = $2, status = $3 WHERE id = $1`, [id, new Date(t.clock.now().getTime() - minutes * 60_000), state]);
    await age(10);
    answered(await post('pm', 'compare'), 409, busy);
    await age(11, 'running');
    answered(await post('pm', 'compare'), 409, busy);
    await age(11);
    // Its job is still in the queue: another one would change nothing.
    // The schema outlives a test database's reset: a program run on it before leaves its own job table.
    await t.pool.query(`DROP SCHEMA IF EXISTS pgboss CASCADE`);
    await t.pool.query(`CREATE SCHEMA pgboss`);
    await t.pool.query(`GRANT USAGE ON SCHEMA pgboss TO ${APP_ROLE}`);
    await t.pool.query(`CREATE TABLE pgboss.job (name text NOT NULL, singleton_key text, state text NOT NULL)`);
    try {
      await t.pool.query(`ALTER TABLE pgboss.job OWNER TO ${APP_ROLE}`);
      await t.pool.query(`INSERT INTO pgboss.job (name, singleton_key, state) VALUES ('ai', $1, 'created')`, [id]);
      answered(await post('pm', 'compare'), 409, busy);
      assert.deepEqual(queue.sent, [id]);
      await t.pool.query(`UPDATE pgboss.job SET state = 'failed'`);
      answered(await post('pm', 'compare'), 202);
      assert.deepEqual(queue.sent, [id, id]);
    } finally {
      await t.pool.query(`DROP SCHEMA pgboss CASCADE`);
    }
    // No queue has ever started: there is no job to find.
    answered(await post('pm', 'compare'), 202);
    assert.equal(queue.sent.length, 3);
  });

  test('a held note or discussion: looking for repeats is refused at once', async () => {
    const HELD = 'The source is held for a suspected credential, so its proposals cannot be compared.';
    await hold('source', source, 'Supplier');
    answered(await post('pm', 'compare'), 409, HELD);

    ({ run, source, version, items } = await reading([{ text: 'Paint the wall' }, { text: 'Paint the wall again' }]));
    const thread = uuidv7();
    await t.pool.query(`INSERT INTO discussion_threads (id, project_id, audience_id, kind, title, created_by, created_at) SELECT $1, project_id, audience_id, 'discussion', 'Vault Zq7vault-Hinge88', $2, now() FROM sources WHERE id = $3`, [thread, ids.pm, source]);
    await t.pool.query(`UPDATE sources SET kind = 'discussion', thread_id = $2 WHERE id = $1`, [source, thread]);
    await hold('thread', thread, 'Zq7vault-Hinge88');
    answered(await post('pm', 'compare'), 409, HELD);
    assert.deepEqual(queue.sent, []);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM proposal_comparisons WHERE run_id = $1`, [run])).rows[0].n, 0);
  });

  test('fewer than two waiting proposals are not compared; a queue that is down says so and can be asked again', async () => {
    t.clock.advanceSeconds(1);
    queue.works = false;
    answered(await post('pm', 'compare'), 503);
    assert.deepEqual((await view()).comparison, { state: 'done', method: null, note: 'the request could not be queued.', found: false });
    queue.works = true;
    answered(await post('pm', 'compare'), 202);

    ({ run, version, items } = await reading(PROPOSALS.slice(0, 2)));
    answered(await post('owner', `items/${items[0]}/review`, { sourceVersionId: version, decision: 'rejected' }), 200);
    answered(await post('pm', 'compare'), 409, 'There are not enough waiting proposals to compare.');
    assert.equal(queue.sent.length, 1);
  });
});
