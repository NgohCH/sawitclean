import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import type { ProjectStatus } from '../projects/matrix';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp, uploadFile } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain } from '../testing/sub-projects';

const TEXT = 'We agreed to ship on Friday.';
const PEOPLE = ['pm', 'deputy', 'owner', 'sponsor', 'ann', 'both', 'pm2'] as const;
type Person = (typeof PEOPLE)[number];
type Run = { projectId: string; runId: string; versionId: string; itemId: string };

const SWITCHED_OFF = 'In this project only the Owner or a Sponsor can accept or reject AI proposals.';
const MISSING_ROLE = 'The project is missing a required role, so proposals cannot be approved until it is repaired.';

describe('the Project Manager accepts and rejects AI proposals', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let projectId: string;
  let run: Run;
  const ids = {} as Record<Person, string>;
  const people = {} as Record<Person, Client>;

  /** A note by `by` with a finished run holding one proposed decision. */
  async function noteWithRun(project: string, by: Person, kind: 'decision' | 'action' | 'question' | 'risk' = 'decision'): Promise<Run> {
    const note = await people[by].request('POST', `/projects/${project}/notes`, { title: 'Weekly', text: TEXT });
    assert.equal(note.status, 201, JSON.stringify(note.body));
    const versionId = note.body.version.id as string;
    const runId = uuidv7();
    await t.pool.query(
      `INSERT INTO extraction_runs (id, source_version_id, requested_by, status, item_count, unlocated_count, created_at, finished_at) VALUES ($1, $2, $3, 'succeeded', 1, 0, now(), now())`,
      [runId, versionId, ids[by]],
    );
    const itemId = uuidv7();
    await t.pool.query(
      `INSERT INTO extraction_items (id, run_id, source_version_id, position, kind, text, due, quote, quote_start, quote_end, quote_matches, created_at)
       VALUES ($1, $2, $3, 0, $6, 'Ship on Friday', $7, $4, 0, $5, 1, now())`,
      [itemId, runId, versionId, TEXT, TEXT.length, kind, kind === 'action' ? 'by 20 November 2026' : null],
    );
    return { projectId: project, runId, versionId, itemId };
  }

  beforeEach(async () => {
    t = await startTestApp();
    const adminId = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, adminId);
    for (const p of PEOPLE) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    projectId = await seedProject(t.pool, {
      status: 'active',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.deputy, role: 'deputy_pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.sponsor, role: 'sponsor' },
        { userId: ids.ann, role: 'member' },
      ],
    });
    for (const p of PEOPLE) people[p] = await t.signIn(`${p}@example.org`);
    run = await noteWithRun(projectId, 'pm');
  });
  afterEach(async () => {
    await t?.close();
  });

  const setCount = (n: number) => t.pool.query(`UPDATE approval_policy SET required = $1`, [n]);
  const setStatus = (s: ProjectStatus) => t.pool.query(`UPDATE projects SET status = $2 WHERE id = $1`, [projectId, s]);
  const switchTo = (on: boolean) => t.pool.query(`UPDATE projects SET pm_reviews_ai = $2 WHERE id = $1`, [projectId, on]);
  const leave = (p: Person) => t.pool.query(`UPDATE memberships SET revoked_at = now() WHERE project_id = $1 AND user_id = $2`, [projectId, ids[p]]);
  const join = (p: Person, role: string) =>
    t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, $4, '2026-11-01')`, [uuidv7(), projectId, ids[p], role]);
  // The clock moves on before each approval, so approvals have an order.
  const authorise = (p: Person, r = run) => (t.clock.advanceSeconds(1), people[p].request('POST', `/extractions/${r.runId}/items/${r.itemId}/authorise`, { sourceVersionId: r.versionId }));
  const review = (p: Person, decision: 'approved' | 'rejected', reason?: string, r = run) =>
    people[p].request('POST', `/extractions/${r.runId}/items/${r.itemId}/review`, { sourceVersionId: r.versionId, decision, reason });
  const approve = (p: Person, id: string, version = 1) => (t.clock.advanceSeconds(1), people[p].request('POST', `/changes/${id}/approve`, { version }));
  const viewAs = async (p: Person, r = run) => {
    const v = await people[p].request('GET', `/extractions/${r.runId}`);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    return { permissions: v.body.permissions, item: v.body.items[0] };
  };
  const mark = async (r = run) => {
    const { item } = await viewAs(r.projectId === projectId ? 'ann' : 'both', r);
    return [item.reviewStatus, item.reviewedAs, item.reviewedByName];
  };
  const requestAs = async (p: Person, id: string) => (await people[p].request('GET', `/projects/${projectId}/changes`)).body.requests.find((r: { id: string }) => r.id === id);
  const givenBy = (r: { approvals: Array<{ name: string; role: string | null }> }) => r.approvals.map((a) => [a.name, a.role]);
  const roles = async () => (await t.pool.query(`SELECT u.display_name AS name, a.approver_role AS role FROM approvals a JOIN users u ON u.id = a.approver_id ORDER BY a.at, a.id`)).rows.map((r) => [r.name, r.role]);
  /** The PM's approval on a request that needs two. */
  const waitingRequest = async (): Promise<string> => {
    await setCount(2);
    const r = await authorise('pm');
    assert.equal(r.status, 202, JSON.stringify(r.body));
    return r.body.request.id;
  };
  const refused = (r: { status: number; body: { message: string } }, status: number, message?: string) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (message) assert.equal(r.body.message, message);
  };

  test('one approval: the Project Manager makes it official at once, and it is marked', async () => {
    assert.deepEqual((await viewAs('pm')).permissions, { approve: true, reject: true, edit: true, note: null });
    const r = await authorise('pm');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const decision = (await t.pool.query(`SELECT authorised_by, status FROM decisions WHERE id = $1`, [r.body.record.id])).rows[0];
    assert.deepEqual(decision, { authorised_by: ids.pm, status: 'active' });
    assert.deepEqual(await roles(), [['pm', 'pm']]);
    assert.deepEqual(await mark(), ['approved', 'pm', 'pm']);
    await leave('pm');
    assert.deepEqual(await mark(), ['approved', 'pm', 'pm'], 'the mark stays when they leave the role');
  });

  test('a rejection is marked for the Project Manager only, and an edit clears it', async () => {
    const r = await review('pm', 'rejected', 'Already covered');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.item.reviewStatus, r.body.item.reviewedAs, r.body.item.reviewedByName], ['rejected', 'pm', 'pm']);
    assert.equal(r.body.item.rejectReason, 'Already covered');
    const edit = await people.pm.request('POST', `/extractions/${run.runId}/items/${run.itemId}/edit`, { sourceVersionId: run.versionId, text: 'Ship on Monday' });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.deepEqual(await mark(), ['pending', null, null]);

    assert.equal((await review('pm', 'approved')).body.item.reviewedAs, null, 'approving here makes nothing official, so it is not marked');
    assert.equal((await review('pm', 'rejected')).body.item.reviewedAs, 'pm');
    assert.equal((await review('owner', 'rejected')).body.item.reviewedAs, null, "an Owner's later decision replaces the mark");
    assert.equal((await review('pm', 'rejected')).body.item.reviewedAs, 'pm');
    assert.equal((await authorise('owner')).status, 201);
    assert.deepEqual(await mark(), ['approved', null, 'owner']);
  });

  test('two approvals: the Project Manager counts as one of them, once, and there is no mark', async () => {
    const id = await waitingRequest();
    assert.deepEqual(givenBy(await requestAs('ann', id)), [['pm', 'pm']]);
    const again = await approve('pm', id);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual([again.body.request.status, again.body.request.approvals.length, again.body.request.mayApprove], ['pending', 1, false]);
    const done = await approve('owner', id);
    assert.equal(done.body.applied?.record?.kind, 'decision', JSON.stringify(done.body));
    assert.deepEqual(givenBy(done.body.request), [['pm', 'pm'], ['owner', 'owner']]);
    assert.deepEqual(await roles(), [['pm', 'pm'], ['owner', 'owner']]);
    assert.deepEqual(await mark(), ['approved', null, 'owner']);
  });

  test('two approvals: the Project Manager may give the one that completes it', async () => {
    await setCount(2);
    const id = (await authorise('sponsor')).body.request.id;
    const done = await approve('pm', id);
    assert.equal(done.body.applied?.record?.kind, 'decision', JSON.stringify(done.body));
    assert.deepEqual(await roles(), [['sponsor', 'sponsor'], ['pm', 'pm']]);
    assert.deepEqual(await mark(), ['approved', null, 'pm']);
  });

  test('a Deputy does neither, and the Project Manager only in a Planned or Active project', async () => {
    refused(await authorise('deputy'), 403);
    refused(await review('deputy', 'approved'), 403);
    refused(await review('deputy', 'rejected'), 403);
    const id = await waitingRequest();
    refused(await approve('deputy', id), 403);
    refused(await people.deputy.request('POST', `/changes/${id}/reject`, { reason: 'No' }), 403);
    for (const s of ['draft', 'deferred'] as const) {
      await setStatus(s);
      refused(await authorise('pm'), 403);
      refused(await review('pm', 'approved'), 403);
      refused(await review('pm', 'rejected'), 403);
      refused(await people.pm.request('POST', `/changes/${id}/reject`, { reason: 'No' }), 403);
    }
    await setStatus('planned');
    const no = await people.pm.request('POST', `/changes/${id}/reject`, { reason: 'No' });
    assert.deepEqual([no.status, no.body.request?.status], [200, 'rejected'], JSON.stringify(no.body));
  });

  test('nothing is accepted while a required role is empty; rejecting works', async () => {
    const other = await noteWithRun(projectId, 'pm');
    const id = await waitingRequest();
    await leave('ann');
    refused(await authorise('pm', other), 409, MISSING_ROLE);
    refused(await review('pm', 'approved', undefined, other), 409, MISSING_ROLE);
    refused(await approve('owner', id), 409, MISSING_ROLE);
    refused(await people.pm.request('POST', `/projects/${projectId}/changes`, {
      kind: 'authorise_proposal', targetKind: 'extraction_item', targetId: other.itemId, terms: { sourceVersionId: other.versionId }, approve: true,
    }), 409, MISSING_ROLE);
    assert.deepEqual((await viewAs('pm', other)).permissions, { approve: false, reject: true, edit: true, note: MISSING_ROLE });
    assert.equal((await review('pm', 'rejected', undefined, other)).body.item?.reviewedAs, 'pm');
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM decisions`)).rows[0].n, 0);
  });

  test("people's proposals and imports stay with the Owner and Sponsors", async () => {
    const made = await people.ann.request('POST', `/projects/${projectId}/proposals`, { kind: 'decision', text: 'Rent a crane' });
    const proposal = made.body.proposal.id as string;
    refused(await people.pm.request('POST', `/proposals/${proposal}/authorise`, {}), 403);
    refused(await people.pm.request('POST', `/proposals/${proposal}/reject`, { reason: 'No' }), 403);
    refused(await people.pm.request('POST', `/projects/${projectId}/proposals/authorise-many`, { items: [{ proposalId: proposal }] }), 403);
    await setCount(2);
    const id = (await people.owner.request('POST', `/proposals/${proposal}/authorise`, {})).body.request.id;
    refused(await approve('pm', id), 403, 'Only an Owner or Sponsor of this project can approve.');
    refused(await people.pm.request('POST', `/changes/${id}/reject`, { reason: 'No' }), 403, 'Only an Owner or Sponsor of this project can reject.');
    assert.equal((await requestAs('pm', id)).mayApprove, false);

    await t.pool.query(`UPDATE projects SET created_at = $2, planned_end = '2027-06-30' WHERE id = $1`, [projectId, t.clock.now()]);
    const sent = await uploadFile(people.pm, `/projects/${projectId}/imports`, 'tasks.csv', Buffer.from('Task,Assignee email,Due date\nOrder the samples,ann@example.org,2026-12-31'));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    refused(await people.pm.request('POST', `/projects/${projectId}/imports/${sent.body.batchId}/authorise`, {}), 403);
    const row = (await t.pool.query(`SELECT id FROM human_proposals WHERE import_batch_id = $1`, [sent.body.batchId])).rows[0].id;
    refused(await people.pm.request('POST', `/proposals/${row}/authorise`, {}), 403);
    refused(await people.pm.request('POST', `/proposals/${row}/reject`, { reason: 'No' }), 403);
  });

  test('someone who is also the Owner acts as Owner, whatever the switch says', async () => {
    const own = await seedProject(t.pool, {
      status: 'active',
      members: [{ userId: ids.both, role: 'pm' }, { userId: ids.both, role: 'owner' }, { userId: ids.ann, role: 'member' }],
    });
    const accepted = await noteWithRun(own, 'both');
    const rejected = await noteWithRun(own, 'both');
    assert.equal((await authorise('both', accepted)).status, 201);
    assert.deepEqual(await mark(accepted), ['approved', null, 'both']);
    assert.deepEqual(await roles(), [['both', 'owner']]);
    await t.pool.query(`UPDATE projects SET pm_reviews_ai = false WHERE id = $1`, [own]);
    assert.equal((await review('both', 'rejected', undefined, rejected)).status, 200);
    assert.deepEqual(await mark(rejected), ['rejected', null, 'both']);
  });

  test('switched off, the Project Manager can do neither, and an approval they gave no longer counts', async () => {
    const other = await noteWithRun(projectId, 'pm');
    const id = await waitingRequest();
    await switchTo(false);
    const seen = await requestAs('pm', id);
    assert.deepEqual([seen.status, seen.requiredApprovals, seen.approvals, seen.mayApprove], ['pending', 2, [], false], '0 of 2');
    refused(await approve('pm', id), 403, SWITCHED_OFF);
    refused(await people.pm.request('POST', `/changes/${id}/reject`, { reason: 'No' }), 403, SWITCHED_OFF);
    refused(await authorise('pm', other), 403, SWITCHED_OFF);
    refused(await review('pm', 'approved', undefined, other), 403, SWITCHED_OFF);
    refused(await review('pm', 'rejected', undefined, other), 403, SWITCHED_OFF);
    assert.deepEqual((await viewAs('pm', other)).permissions, { approve: false, reject: false, edit: true, note: SWITCHED_OFF });
    const first = await approve('owner', id);
    assert.deepEqual([first.body.request.status, givenBy(first.body.request)], ['pending', [['owner', 'owner']]], '1 of 2');
    assert.equal((await approve('sponsor', id)).body.applied?.record?.kind, 'decision');
    assert.deepEqual(await mark(), ['approved', null, 'sponsor']);
  });

  test('switched off, the Project Manager is not one of the approvers a project has', async () => {
    await leave('sponsor');
    const id = await waitingRequest();
    assert.equal((await requestAs('owner', id)).why, null);
    await switchTo(false);
    assert.equal((await requestAs('owner', id)).why, 'Not enough approvers: needs 2, the project has 1.');
  });

  test('the approval of a replaced Project Manager no longer counts, and the new one may approve', async () => {
    const id = await waitingRequest();
    await leave('pm');
    await join('pm2', 'pm');
    const seen = await requestAs('pm2', id);
    assert.deepEqual([seen.approvals, seen.mayApprove], [[], true], '0 of 2');
    refused(await approve('pm', id), 404);
    const next = await approve('pm2', id);
    assert.deepEqual([next.body.request.status, givenBy(next.body.request)], ['pending', [['pm2', 'pm']]]);
    assert.equal((await approve('owner', id)).body.applied?.record?.kind, 'decision');
    assert.deepEqual(await mark(), ['approved', null, 'owner']);
  });

  test('the mark follows the approvals that count: two given as Project Manager, although a Sponsor who left had approved', async () => {
    await setCount(2);
    const id = (await authorise('sponsor')).body.request.id;
    await leave('sponsor');
    assert.equal((await approve('pm', id)).body.request.status, 'pending');
    // The Project Manager becomes a Sponsor: the approval they gave counts still, as what it was given as.
    await leave('pm');
    await join('pm', 'sponsor');
    await join('pm2', 'pm');
    assert.equal((await approve('pm2', id)).body.applied?.record?.kind, 'decision');
    assert.deepEqual(await mark(), ['approved', 'pm', 'pm2']);
  });

  test('Needs you and Reviews offer the Project Manager AI proposals only, and stop when it is switched off', async () => {
    const made = await people.ann.request('POST', `/projects/${projectId}/proposals`, { kind: 'decision', text: 'Rent a crane' });
    const offered = async (p: Person) =>
      ((await people[p].request('GET', '/dashboard/me')).body.needsYou as Array<{ kind: string; link: string }>).filter((n) => n.kind === 'proposal' || n.kind === 'approval').map((n) => [n.kind, n.link]).sort();
    const aiRun = ['proposal', `#/runs/${run.runId}`];
    const human = ['proposal', `#/projects/${projectId}/notes/${made.body.proposal.id}`];
    assert.deepEqual(await offered('pm'), [aiRun]);
    assert.deepEqual(await offered('deputy'), []);
    assert.deepEqual(await offered('owner'), [aiRun, human].sort());
    await switchTo(false);
    assert.deepEqual(await offered('pm'), []);
    assert.deepEqual(await offered('owner'), [aiRun, human].sort());

    // Under approval, each shows as that approval to those who may still give one.
    await setCount(2);
    assert.equal((await authorise('owner')).status, 202);
    assert.equal((await people.owner.request('POST', `/proposals/${made.body.proposal.id}/authorise`, {})).status, 202);
    assert.deepEqual(await offered('pm'), []);
    assert.equal((await offered('sponsor')).length, 2);
    await switchTo(true);
    assert.deepEqual((await offered('pm')).map(([kind]) => kind), ['approval']);
    assert.deepEqual(await offered('deputy'), []);
  });

  test('the project page counts for each person the waiting proposals they may decide', async () => {
    await noteWithRun(projectId, 'pm');
    await people.ann.request('POST', `/projects/${projectId}/proposals`, { kind: 'decision', text: 'Rent a crane' });
    const counts = async () => {
      const out: Record<string, number[]> = {};
      for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'ann'] as const) {
        const { proposals } = (await people[p].request('GET', `/projects/${projectId}/dashboard`)).body;
        out[p] = [proposals.waiting, proposals.mayDecide];
      }
      return out;
    };
    assert.deepEqual(await counts(), { pm: [3, 2], deputy: [3, 0], owner: [3, 3], sponsor: [3, 3], ann: [3, 0] });
    await switchTo(false);
    assert.deepEqual(await counts(), { pm: [3, 0], deputy: [3, 0], owner: [3, 3], sponsor: [3, 3], ann: [3, 0] });
    await switchTo(true);
    await setStatus('deferred');
    assert.deepEqual(await counts(), { pm: [3, 0], deputy: [3, 0], owner: [3, 0], sponsor: [3, 0], ann: [3, 0] }, 'nobody can decide now');
  });

  test('a proposal this person has already approved still waits, but no longer for them', async () => {
    await setCount(2);
    const made = await people.ann.request('POST', `/projects/${projectId}/proposals`, { kind: 'decision', text: 'Rent a crane' });
    const count = async (p: Person) => {
      const { proposals } = (await people[p].request('GET', `/projects/${projectId}/dashboard`)).body;
      return [proposals.waiting, proposals.mayDecide];
    };
    const before = { pm: await count('pm'), owner: await count('owner'), sponsor: await count('sponsor') };
    const left = ([waiting, mine]: number[], fewer: number) => [waiting, mine - fewer];
    assert.equal((await authorise('pm')).status, 202);
    assert.deepEqual(await count('pm'), left(before.pm, 1), 'their own approval');
    assert.deepEqual(await count('owner'), before.owner, 'someone else still may');
    assert.equal((await people.owner.request('POST', `/proposals/${made.body.proposal.id}/authorise`, {})).status, 202);
    assert.deepEqual(await count('owner'), left(before.owner, 1), "a person's proposal too");
    assert.deepEqual(await count('sponsor'), before.sponsor);
    // The approvals start again: it waits for the Project Manager once more.
    await flip(false);
    await flip(true);
    assert.deepEqual(await count('pm'), before.pm);
  });

  const flip = async (allowed: boolean) => {
    t.clock.advanceSeconds(1);
    const r = await people.owner.request('POST', `/projects/${projectId}/approval-policy/pm-review`, { allowed, reason: 'Our call' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  const stored = async (id: string) => {
    const r = (await t.pool.query(`SELECT version, required_approvals AS required, status FROM change_requests WHERE id = $1`, [id])).rows[0];
    const n = (await t.pool.query(`SELECT count(*)::int AS n FROM approvals WHERE request_id = $1 AND version = $2`, [id, r.version])).rows[0].n;
    return [r.version, r.required, r.status, n];
  };

  test('switching off restarts a request holding the approval, so switching on again does not strand it', async () => {
    const id = await waitingRequest();
    await setCount(3); // the request keeps the count it was made with
    await flip(false);
    assert.deepEqual(await stored(id), [2, 2, 'pending', 0]);
    const why = (await t.pool.query(`SELECT reason, author_id AS author FROM change_request_versions WHERE request_id = $1 AND version = 2`, [id])).rows[0];
    assert.deepEqual(why, { reason: 'Review restarted because the Project Manager may no longer accept AI proposals', author: ids.owner });
    assert.equal((await approve('owner', id, 2)).body.request.status, 'pending', '1 of 2');
    await flip(true);
    assert.deepEqual(await stored(id), [2, 2, 'pending', 1], 'switching on restarts nothing');
    const done = await approve('pm', id, 2);
    assert.equal(done.body.applied?.record?.kind, 'decision', JSON.stringify(done.body));
  });

  test('after the restart, the finished request and the task name only those who approved again', async () => {
    const action = await noteWithRun(projectId, 'pm', 'action');
    await setCount(2);
    const first = await people.pm.request('POST', `/extractions/${action.runId}/items/${action.itemId}/authorise`, { sourceVersionId: action.versionId, assigneeId: ids.ann, dueOn: '2026-11-20' });
    assert.equal(first.status, 202, JSON.stringify(first.body));
    const id = first.body.request.id as string;
    await flip(false);
    assert.equal((await approve('owner', id, 2)).body.request.status, 'pending');
    const done = await approve('sponsor', id, 2);
    assert.equal(done.body.applied?.record?.kind, 'task', JSON.stringify(done.body));
    assert.deepEqual(givenBy(done.body.request), [['owner', 'owner'], ['sponsor', 'sponsor']]);
    const page = await people.ann.request('GET', `/records/tasks/${done.body.applied.record.id}`);
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.deepEqual(page.body.authorised.approvers.map((a: { name: string }) => a.name), ['owner', 'sponsor']);
  });

  test("switching off leaves a request the Project Manager has not approved, and people's proposals", async () => {
    await setCount(2);
    const ai = (await authorise('owner')).body.request.id as string;
    const made = await people.ann.request('POST', `/projects/${projectId}/proposals`, { kind: 'decision', text: 'Rent a crane' });
    const theirs = (await people.owner.request('POST', `/proposals/${made.body.proposal.id}/authorise`, {})).body.request.id as string;
    await flip(false);
    assert.deepEqual([await stored(ai), await stored(theirs)], [[1, 2, 'pending', 1], [1, 2, 'pending', 1]]);
  });

  test('switching off reads the count of a request once nobody else is changing it', async () => {
    const id = await waitingRequest();
    const other = await t.pool.connect();
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE change_requests SET required_approvals = 3 WHERE id = $1`, [id]);
      const off = flip(false);
      // It waits for the other change, seen here as a lock not granted.
      for (let i = 0; i < 200; i += 1) {
        if ((await t.pool.query(`SELECT 1 FROM pg_locks WHERE NOT granted`)).rowCount) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      await other.query('COMMIT');
      await off;
    } finally {
      other.release();
    }
    assert.deepEqual(await stored(id), [2, 3, 'pending', 0]);
  });

  test('switching off changes nothing already accepted', async () => {
    assert.equal((await authorise('pm')).status, 201);
    await flip(false);
    assert.deepEqual(await mark(), ['approved', 'pm', 'pm']);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM decisions WHERE status = 'active'`)).rows[0].n, 1);
  });

  test('a waiting request says whether someone acting as Project Manager can still approve it', async () => {
    const pmMay = async (id: string) => (await requestAs('ann', id)).pmMayApprove;
    await setCount(2);
    const id = (await authorise('owner')).body.request.id as string;
    assert.equal(await pmMay(id), true);
    await switchTo(false);
    assert.equal(await pmMay(id), false, 'switched off');
    await switchTo(true);
    // The only Project Manager is also a Sponsor: they act as Sponsor.
    await leave('sponsor');
    await join('pm', 'sponsor');
    assert.equal(await pmMay(id), false, 'nobody acts as Project Manager');
    const other = await noteWithRun(projectId, 'pm');
    const own = await authorise('pm', other);
    assert.deepEqual(givenBy(own.body.request), [['pm', 'sponsor']]);
    assert.equal(own.body.request.pmMayApprove, false, 'their own approval, given as Sponsor');
    // Another person takes over as Project Manager; the first stays a Sponsor.
    await t.pool.query(`UPDATE memberships SET revoked_at = now() WHERE project_id = $1 AND user_id = $2 AND role = 'pm'`, [projectId, ids.pm]);
    await join('pm2', 'pm');
    assert.equal(await pmMay(own.body.request.id), true, 'another person acts as Project Manager');
    await setStatus('deferred');
    assert.equal(await pmMay(id), false, 'nobody can approve now');
    await setStatus('active');
    const made = await people.ann.request('POST', `/projects/${projectId}/proposals`, { kind: 'decision', text: 'Rent a crane' });
    const theirs = (await people.owner.request('POST', `/proposals/${made.body.proposal.id}/authorise`, {})).body.request;
    assert.equal(theirs.pmMayApprove, false, "a person's proposal");
  });

  test('once the Project Manager has approved, no one acting as that is left', async () => {
    const id = await waitingRequest();
    assert.equal((await requestAs('owner', id)).pmMayApprove, false);
  });

  test('a Deputy or Member is told who may decide an AI proposal', async () => {
    const id = await waitingRequest();
    const who = 'Only the Project Manager, the Owner or a Sponsor can accept or reject AI proposals, and only while the project is Planned or Active.';
    for (const p of ['deputy', 'ann'] as const) {
      refused(await approve(p, id), 403, who);
      refused(await people[p].request('POST', `/changes/${id}/reject`, { reason: 'No' }), 403, who);
    }
  });

  const KIND_LISTS = { action: 'tasks', decision: 'decisions', question: 'questions', risk: 'risks' } as const;
  type Marked = { id: string; parentId?: string | null; title?: string; acceptedByPm: boolean };
  const records = async (p: Person) => {
    const r = await people[p].request('GET', `/projects/${projectId}/records`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as Record<(typeof KIND_LISTS)[keyof typeof KIND_LISTS], Marked[]>;
  };
  const accept = async (p: Person, r: Run, more: object = {}) => {
    t.clock.advanceSeconds(1);
    const out = await people[p].request('POST', `/extractions/${r.runId}/items/${r.itemId}/authorise`, { sourceVersionId: r.versionId, assigneeId: ids.ann, dueOn: '2026-11-20', severity: 'high', ...more });
    assert.equal(out.status, 201, JSON.stringify(out.body));
    return out.body.record.id as string;
  };
  const change = async (kind: string, targetKind: string, targetId: string, terms: object) => {
    t.clock.advanceSeconds(1);
    const r = await people.owner.request('POST', `/projects/${projectId}/changes`, { kind, targetKind, targetId, terms, approve: true });
    assert.equal(r.body.request?.status, 'authorised', JSON.stringify(r.body));
  };

  test('every kind of record says whether the Project Manager accepted it, also after they are replaced', async () => {
    const made: Array<{ list: (typeof KIND_LISTS)[keyof typeof KIND_LISTS]; pm: string; owner: string }> = [];
    for (const kind of ['action', 'decision', 'question', 'risk'] as const) {
      made.push({ list: KIND_LISTS[kind], pm: await accept('pm', await noteWithRun(projectId, 'pm', kind)), owner: await accept('owner', await noteWithRun(projectId, 'pm', kind)) });
    }
    const check = async (when: string) => {
      const all = await records('ann');
      for (const m of made) assert.deepEqual([m.pm, m.owner].map((id) => all[m.list].find((x) => x.id === id)?.acceptedByPm), [true, false], `${m.list} ${when}`);
    };
    await check('now');
    await leave('pm');
    await join('pm2', 'pm');
    await check('after the Project Manager is replaced');
    const page = (await people.ann.request('GET', `/records/tasks/${made[0].pm}`)).body;
    assert.equal(page.task.acceptedByPm, true);
    assert.deepEqual(page.authorised.approvers.map((a: { name: string; role: string }) => [a.name, a.role]), [['pm', 'pm']]);
  });

  test('a subtask made with the task follows it; one added later, a replacement and a person\'s own record have no mark', async () => {
    const task = await accept('pm', await noteWithRun(projectId, 'pm', 'action'), { subtasks: [{ title: 'Made with it', assigneeId: ids.ann, dueOn: '2026-11-19' }] });
    await change('amend_task', 'task', task, { addSubtask: { title: 'Added later', assigneeId: ids.ann, dueOn: '2026-11-19' }, reason: 'More work' });
    const old = await accept('pm', run);
    await change('supersede_decision', 'decision', old, { statement: 'Ship on Monday', reason: 'New date', affected: [] });
    const proposed = await people.ann.request('POST', `/projects/${projectId}/proposals`, { kind: 'decision', text: 'Rent a crane' });
    assert.equal((await people.owner.request('POST', `/proposals/${proposed.body.proposal.id}/authorise`, {})).status, 201);
    const { tasks, decisions } = await records('ann');
    const subtasks = tasks.filter((x) => x.parentId === task).map((x) => [x.title, x.acceptedByPm]);
    assert.deepEqual(subtasks.sort(), [['Added later', false], ['Made with it', true]]);
    assert.deepEqual((decisions as unknown as Array<{ statement: string; acceptedByPm: boolean }>).map((d) => [d.statement, d.acceptedByPm]).sort(), [['Rent a crane', false], ['Ship on Friday', true], ['Ship on Monday', false]]);
  });

  type Event = { id: string; kind: string; at: string; actor: string; reason: string | null; detail: { type: string; text?: string } };
  const events = async (p: Person): Promise<Event[]> => {
    const r = await people[p].request('GET', `/projects/${projectId}/history/events`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.events;
  };
  const brief = (e: Event) => [e.kind, e.actor, e.detail.type, e.detail.text, e.reason];
  const DECIDED = { accepted: ['proposal_accepted_by_pm', 'pm', 'task', 'Ship on Friday', null], rejected: ['proposal_rejected_by_pm', 'pm', 'risk', 'Ship on Friday', 'Already covered'] };
  /** One proposed task the Project Manager accepted, then one proposed risk they rejected; and one of each by the Owner. */
  const decided = async () => {
    const accepted = await noteWithRun(projectId, 'pm', 'action');
    const rejected = await noteWithRun(projectId, 'pm', 'risk');
    const task = await accept('pm', accepted);
    t.clock.advanceSeconds(1);
    assert.equal((await review('pm', 'rejected', 'Already covered', rejected)).status, 200);
    await accept('owner', await noteWithRun(projectId, 'pm'));
    assert.equal((await review('owner', 'rejected', 'No', run)).status, 200);
    return { accepted, rejected, task };
  };
  const addCase = async (itemKind: string, itemId: string) => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reporter_id, reason, marked_length, state, reported_at) VALUES ($1, $2, $3, $4, $5, 'A password', 8, 'held', now())`,
      [id, projectId, itemKind, itemId, ids.pm],
    );
    return id;
  };
  const sourceOf = async (r: Run) => (await t.pool.query(`SELECT source_id AS id FROM source_versions WHERE id = $1`, [r.versionId])).rows[0].id as string;

  test('History says what the Project Manager accepted and rejected, while the decision is in force', async () => {
    const { accepted, rejected } = await decided();
    const seen = await events('ann');
    assert.deepEqual(seen.map(brief), [DECIDED.rejected, DECIDED.accepted], 'newest first, and none by the Owner');
    const at = async (r: Run) => (await t.pool.query(`SELECT reviewed_at AS at FROM extraction_items WHERE id = $1`, [r.itemId])).rows[0].at.toISOString();
    assert.deepEqual(seen.map((e) => e.at), [await at(rejected), await at(accepted)]);
    await leave('pm');
    await join('pm2', 'pm');
    assert.deepEqual((await events('ann')).map(brief), [DECIDED.rejected, DECIDED.accepted]);
    const edit = await people.pm2.request('POST', `/extractions/${rejected.runId}/items/${rejected.itemId}/edit`, { sourceVersionId: rejected.versionId, text: 'Ship on Monday' });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.deepEqual((await events('ann')).map(brief), [DECIDED.accepted], 'sent back to waiting, the rejection is no longer in force');
  });

  test("the Project Manager's rejection of a request the Owner approved rejects the proposal, marked; the Owner's leaves it waiting", async () => {
    await setCount(2);
    const reject = (p: Person, id: string, reason: string) => people[p].request('POST', `/changes/${id}/reject`, { reason });
    const first = (await authorise('owner')).body.request.id as string;
    const told = async (p: Person, id = first) => (await requestAs(p, id)).rejectionEndsProposal;
    assert.deepEqual([await told('pm'), await told('owner'), await told('sponsor'), await told('ann')], [true, false, false, false], 'the form can say so');
    refused(await reject('pm', first, 'x'.repeat(501)), 400, 'The reason can be at most 500 characters');
    assert.equal((await requestAs('owner', first)).status, 'pending', 'nothing was changed');
    const no = await reject('pm', first, 'Already covered');
    assert.deepEqual([no.status, no.body.request?.status, no.body.request?.outcomeReason], [200, 'rejected', 'Already covered'], JSON.stringify(no.body));
    assert.deepEqual(await mark(), ['rejected', 'pm', 'pm']);
    assert.equal((await viewAs('ann')).item.rejectReason, 'Already covered');
    assert.deepEqual((await events('ann')).map(brief), [['proposal_rejected_by_pm', 'pm', 'decision', 'Ship on Friday', 'Already covered']]);

    // As after any rejection, the Owner may still ask for it to be authorised.
    const second = (await authorise('owner')).body.request.id as string;
    assert.equal((await approve('sponsor', second)).body.applied?.record?.kind, 'decision');
    assert.deepEqual([await mark(), await events('ann')], [['approved', null, 'sponsor'], []]);

    const other = await noteWithRun(projectId, 'pm');
    const third = (await authorise('pm', other)).body.request.id as string;
    assert.equal((await reject('owner', third, 'Not now')).status, 200);
    assert.deepEqual(await mark(other), ['pending', null, null]);
  });

  test('History lists nothing of a proposal whose note the viewer cannot read, as the change list does', async () => {
    const { accepted } = await decided();
    await t.pool.query(`UPDATE audiences SET mode = 'restricted' WHERE id = (SELECT audience_id FROM sources WHERE id = $1)`, [await sourceOf(accepted)]);
    assert.deepEqual((await events('ann')).map(brief), [DECIDED.rejected]);
    assert.deepEqual((await events('owner')).map(brief), [DECIDED.rejected, DECIDED.accepted]);
    const listed = async (p: Person) => (await people[p].request('GET', `/projects/${projectId}/changes`)).body.requests.some((r: { target: { id: string } }) => r.target.id === accepted.itemId);
    assert.deepEqual([await listed('ann'), await listed('owner')], [false, true]);
    assert.deepEqual((await people.pm2.request('GET', `/projects/${projectId}/history/events`)).status, 404);
  });

  test('a held proposal has no line and no mark; a Deleted or held source or record leaves the line without its wording', async () => {
    const { accepted, rejected, task } = await decided();
    const bare = (d: unknown[]) => [d[0], d[1], d[2], undefined, null];
    const both = [DECIDED.rejected, DECIDED.accepted];
    const now = async () => (await events('owner')).map(brief);
    /** What History says while a table's row is held, or Deleted, and that it says everything again afterwards. */
    const during = async (table: string, id: string, set: string, undo: string, expected: unknown[][], message: string) => {
      await t.pool.query(`UPDATE ${table} SET ${set} WHERE id = $1`, [id]);
      assert.deepEqual(await now(), expected, message);
      await t.pool.query(`UPDATE ${table} SET ${undo} WHERE id = $1`, [id]);
      assert.deepEqual(await now(), both);
    };
    const held = async (kind: string, id: string) => `held_case_id = '${await addCase(kind, id)}'`;
    await during('extraction_items', rejected.itemId, await held('proposal', rejected.itemId), 'held_case_id = NULL', [DECIDED.accepted], 'held proposal');
    const source = await sourceOf(rejected);
    await during('sources', source, await held('source', source), 'held_case_id = NULL', [bare(DECIDED.rejected), DECIDED.accepted], 'held source');
    await during('sources', source, `status = 'deleted', deleted_by = '${ids.pm}', deleted_at = now(), delete_reason = 'Old'`, `status = 'active', deleted_by = NULL, deleted_at = NULL, delete_reason = NULL`, [bare(DECIDED.rejected), DECIDED.accepted], 'Deleted source');
    await during('tasks', task, await held('task', task), 'held_case_id = NULL', [DECIDED.rejected, bare(DECIDED.accepted)], 'held record');
    await during('tasks', task, `deleted_by = '${ids.pm}', deleted_at = now(), delete_reason = 'Old'`, `deleted_by = NULL, deleted_at = NULL, delete_reason = NULL`, [DECIDED.rejected, bare(DECIDED.accepted)], 'Deleted record');

    // Once the case is cleaned the record is in view again on the Work tab, but its wording stays out of History until release.
    const cleaned = await addCase('task', task);
    await t.pool.query(`UPDATE quarantine_cases SET state = 'cleaned', cleaned_at = now() WHERE id = $1`, [cleaned]);
    await during('tasks', task, `held_case_id = '${cleaned}'`, 'held_case_id = NULL', [DECIDED.rejected, bare(DECIDED.accepted)], 'cleaned record under review');
    const thread = uuidv7();
    await t.pool.query(
      `INSERT INTO discussion_threads (id, project_id, kind, title, audience_id, created_by, created_at) SELECT $1, project_id, 'discussion', 'Weekly', audience_id, $3, now() FROM sources WHERE id = $2`,
      [thread, source, ids.pm],
    );
    await t.pool.query(`UPDATE sources SET kind = 'discussion', thread_id = $2 WHERE id = $1`, [source, thread]);
    assert.deepEqual(await now(), both);
    await during('discussion_threads', thread, await held('thread', thread), 'held_case_id = NULL', [bare(DECIDED.rejected), DECIDED.accepted], 'held discussion');

    const marked = async () => (await records('owner')).tasks.find((x) => x.id === task)?.acceptedByPm;
    assert.equal(await marked(), true);
    await t.pool.query(`UPDATE extraction_items SET ${await held('proposal', accepted.itemId)} WHERE id = $1`, [accepted.itemId]);
    assert.equal(await marked(), false);
  });
});
