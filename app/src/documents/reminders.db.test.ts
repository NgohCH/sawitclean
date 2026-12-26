import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { Client } from 'pg';
import { uuidv7 } from '../common/uuid7';
import type { ConsolidatedRelevance } from '../email/relevance';
import { stillRelevant } from '../email/relevance';
import type { Calendar } from '../notifications/calendar';
import { mailDue } from '../notifications/mailing';
import { isEligible } from '../notifications/recipients';
import { SKIP_NO_DB } from '../testing/db';
import { type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { type DocumentKey, DOCUMENTS } from './catalogue';
import { dueDocuments, remindDocuments, reminderText, weekSlot } from './reminders';
import type { DocumentState } from './state';

const states = (given: Partial<Record<DocumentKey, DocumentState>> = {}) =>
  DOCUMENTS.map((d) => ({ key: d.key, state: given[d.key] ?? ('not_started' as const), settled: given[d.key] === 'approved' || given[d.key] === 'skipped' }));
const keys = (due: ReturnType<typeof dueDocuments>) => due.map((d) => d.key);

test('the reminder, in the exact words', () => {
  const two = dueDocuments({ mode: 'simplified', phase: 'planning', states: states({ charter: 'draft' }) });
  assert.equal(reminderText('Library refurbishment', two), 'Library refurbishment: 2 documents to finish: Charter (draft), Scope statement (not started)');
  const one = dueDocuments({ mode: 'simplified', phase: 'initiating', states: states() });
  assert.equal(reminderText('Library refurbishment', one), 'Library refurbishment: 1 document to finish: Charter (not started)');
});

test('what is due follows the phase and the mode', () => {
  const due = (mode: 'simplified' | 'complete', phase: 'initiating' | 'planning' | 'executing' | 'closing', given = {}) => keys(dueDocuments({ mode, phase, states: states(given) }));
  assert.deepEqual(due('simplified', 'initiating'), ['charter']);
  assert.deepEqual(due('simplified', 'planning', { charter: 'approved' }), ['scope']);
  assert.deepEqual(due('simplified', 'executing', { charter: 'approved', scope: 'skipped' }), []);
  assert.deepEqual(due('simplified', 'closing', { charter: 'approved', scope: 'waiting' }), ['closing_report']);
  assert.deepEqual(due('complete', 'initiating'), ['charter', 'stakeholders']);
  assert.ok(!due('simplified', 'planning').includes('quality'));
});

test("the week's slot is its first working day", () => {
  const cal = (holidays: string[] = [], weekdays = [1, 2, 3, 4, 5]): Calendar => ({ dayCounting: 'working', weekdays, holidays: new Set(holidays) });
  assert.deepEqual(weekSlot(cal(), '2026-11-15'), { monday: '2026-11-09', day: '2026-11-09' }, 'Sunday belongs to the week before');
  assert.deepEqual(weekSlot(cal(['2026-11-09']), '2026-11-09'), { monday: '2026-11-09', day: '2026-11-10' });
  assert.deepEqual(weekSlot(cal([], [7]), '2026-11-10'), { monday: '2026-11-09', day: '2026-11-15' });
  assert.equal(weekSlot(cal(['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13']), '2026-11-10'), null);
});

describe('the weekly reminder of unfinished documents (guided mode)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  let project: string;
  /** 09:00 UTC+8 on a day of November 2026; the 9th, 16th and 23rd are Mondays. */
  const day = (d: number, minute = 0) => new Date(Date.UTC(2026, 10, d, 1, minute));

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'deputy', 'owner', 'sponsor']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    project = await seedProject(t.pool, {
      status: 'draft',
      name: 'Library refurbishment',
      members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.deputy, role: 'deputy_pm' }, { userId: ids.owner, role: 'owner' }, { userId: ids.sponsor, role: 'sponsor' }],
    });
    await guide('simplified', day(1));
  });
  afterEach(async () => {
    await t?.close();
  });

  const guide = (mode: string | null, at: Date) => t.pool.query(`UPDATE projects SET guide_mode = $2, guide_set_at = $3 WHERE id = $1`, [project, mode, at]);
  const status = (s: string) => t.pool.query(`UPDATE projects SET status = $2, closure_outcome = $3 WHERE id = $1`, [project, s, s === 'closed' ? 'abandoned' : null]);
  const run = (at: Date) => remindDocuments(t.pool, at);
  const bell = async () =>
    (await t.pool.query(`SELECT u.email, n.summary, n.link, n.urgent, n.email_off AS off FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.kind = 'documents_due' ORDER BY n.created_at, n.id`)).rows;
  const mailed = async (at: Date) => {
    await mailDue(t.pool, at, 'https://kainow.example.org');
    return (await t.pool.query(`SELECT id, to_address AS "to", text_body AS body, relevance FROM email_outbox WHERE kind = 'notice' ORDER BY created_at, id`)).rows as Array<{ id: string; to: string; body: string; relevance: ConsolidatedRelevance }>;
  };
  const holds = (r: ConsolidatedRelevance, at: Date) => stillRelevant(t.pool, r.items[0].check, at);
  const skip = async (key: string) =>
    t.pool.query(
      `INSERT INTO project_documents (id, project_id, key, created_by, created_at, skipped_at, skipped_by, skip_reason) VALUES ($1, $2, $3, $4, now(), now(), $4, 'x')`,
      [uuidv7(), project, key, ids.pm],
    );
  const version = async (key: string, state: string) => {
    const id = uuidv7();
    const v = uuidv7();
    await t.pool.query(`INSERT INTO project_documents (id, project_id, key, created_by, created_at) VALUES ($1, $2, $3, $4, now())`, [id, project, key, ids.pm]);
    await t.pool.query(`INSERT INTO project_document_versions (id, document_id, version_no, body, status, created_by, created_at) VALUES ($1, $2, 1, 'x', 'draft', $3, now())`, [v, id, ids.pm]);
    if (state === 'draft') return;
    const r = uuidv7();
    await t.pool.query(
      `INSERT INTO change_requests (id, project_id, kind, target_kind, target_id, version, required_approvals, status, submitted_by, submitted_at) VALUES ($1, $2, 'approve_document', 'document_version', $3, 1, 1, $4, $5, now())`,
      [r, project, v, state === 'waiting' ? 'pending' : 'authorised', ids.pm],
    );
    if (state === 'approved') await t.pool.query(`UPDATE project_document_versions SET status = 'approved', approval_request_id = $2 WHERE id = $1`, [v, r]);
  };

  test('one a week, to the Project Manager only, and never twice', async () => {
    assert.equal(await run(day(9)), 1);
    assert.deepEqual(await bell(), [
      { email: 'pm@example.org', summary: 'Library refurbishment: 1 document to finish: Charter (not started)', link: `#/projects/${project}/documents`, urgent: false, off: false },
    ]);
    assert.equal(await run(day(9, 5)), 0);
    assert.equal(await run(day(12)), 0);
    assert.equal(await run(day(16)), 1);
    assert.equal((await bell()).length, 2);
  });

  test('in a Draft project it is really emailed, and still judged worth sending', async () => {
    await run(day(9));
    const [mail, ...rest] = await mailed(day(9, 1));
    assert.deepEqual([mail.to, rest], ['pm@example.org', []]);
    assert.match(mail.body, /1 document to finish: Charter \(not started\)/);
    assert.deepEqual(mail.relevance.items[0].check, { kind: 'documents_due', projectId: project, userId: ids.pm });
    assert.equal(await holds(mail.relevance, day(9, 1)), true);
    assert.equal(await isEligible(t.pool, ids.pm, project, '2026-11-09'), true);
    for (const s of ['planned', 'active']) {
      await status(s);
      assert.equal(await holds(mail.relevance, day(9, 1)), true, s);
    }
    await status('deferred');
    assert.equal(await holds(mail.relevance, day(9, 1)), false);
    await status('draft');
    await skip('charter');
    await skip('scope');
    assert.equal(await holds(mail.relevance, day(9, 1)), false, 'nothing left to finish');
  });

  test('any other notice is still held while the project is not Active', async () => {
    const trigger = uuidv7();
    await t.pool.query(
      `INSERT INTO notification_triggers (id, key, kind, project_id, record_kind, record_id, fire_at, decided_at, outcome, recipients, detail) VALUES ($1, 'k', 'resumption', $2, 'project', $2, $3, $3, 'sent', ARRAY[$4::uuid], '{}')`,
      [trigger, project, day(9), ids.pm],
    );
    await t.pool.query(`INSERT INTO notifications (id, user_id, trigger_id, project_id, kind, urgent, summary, created_at) VALUES ($1, $2, $3, $4, 'resumption', false, 'Other', $5)`, [uuidv7(), ids.pm, trigger, project, day(9)]);
    assert.deepEqual(await mailed(day(9, 1)), []);
  });

  test('a holiday on Monday moves it to Tuesday; a worker that was off catches up the next day', async () => {
    await t.pool.query(`INSERT INTO holidays (id, project_id, on_date, name, added_by, added_at) VALUES ($1, $2, '2026-11-09', 'Founders day', $3, now())`, [uuidv7(), project, ids.pm]);
    assert.equal(await run(day(9)), 0);
    assert.equal(await run(day(10)), 1);
    assert.equal(await run(day(17)), 1, 'the worker was off on Monday the 16th');
    assert.equal(await run(day(18)), 0);
  });

  test("a guide turned on after this week's slot waits for next week", async () => {
    await guide('simplified', day(9, 30));
    assert.equal(await run(day(10)), 0);
    assert.equal(await run(day(16)), 1);
  });

  test('email choice Off: the bell only; away: the email waits', async () => {
    await t.pool.query(`INSERT INTO email_preferences (user_id, project_id, choice, updated_at) VALUES ($1, $2, 'off', now())`, [ids.pm, project]);
    await run(day(9));
    assert.equal((await bell())[0].off, true);
    assert.deepEqual(await mailed(day(9, 1)), []);
    await t.pool.query(`UPDATE email_preferences SET choice = 'daily'`);
    await t.pool.query(`INSERT INTO away_periods (id, user_id, starts_on, ends_on, created_at) VALUES ($1, $2, '2026-11-16', '2026-11-17', now())`, [uuidv7(), ids.pm]);
    await run(day(16));
    assert.deepEqual(await mailed(day(17)), []);
    assert.equal((await mailed(day(18, 1))).length, 1);
  });

  test("after a handover the old PM's email is not sent, and the new PM is reminded next week", async () => {
    await run(day(9));
    const [mail] = await mailed(day(9, 1));
    const next = await seedUser(t.pool, 'next@example.org');
    await t.pool.query(`UPDATE memberships SET revoked_at = $2, revoked_by = $3, revoke_reason = 'Handover' WHERE project_id = $1 AND role = 'pm'`, [project, day(9, 2), ids.owner]);
    for (const [who, role] of [[next, 'pm'], [ids.pm, 'member']]) await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, $4, '2026-11-01')`, [uuidv7(), project, who, role]);
    assert.equal(await holds(mail.relevance, day(9, 3)), false, 'still a Member, no longer the PM');
    assert.equal(await run(day(10)), 0);
    assert.equal(await run(day(16)), 1);
    assert.deepEqual((await bell()).map((b) => b.email), ['pm@example.org', 'next@example.org']);
  });

  test('nothing when all is settled or waiting, the guide is off, or the project is Deferred or Closed', async () => {
    await version('charter', 'waiting');
    assert.equal(await run(day(9)), 0);
    await t.pool.query(`UPDATE change_requests SET status = 'withdrawn'`);
    await skip('scope');
    assert.equal(await run(day(9)), 1, 'a draft again');
    assert.match((await bell())[0].summary, /Charter \(draft\)$/);
    await guide(null, day(1));
    assert.equal(await run(day(16)), 0);
    await guide('simplified', day(1));
    for (const s of ['deferred', 'closed']) {
      await status(s);
      assert.equal(await run(day(16)), 0, s);
    }
    await status('active');
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [project]);
    assert.equal(await run(day(16)), 0, 'a parent project has no guide');
    await t.pool.query(`UPDATE projects SET is_parent = false WHERE id = $1`, [project]);
    await t.pool.query(`UPDATE memberships SET revoked_at = now(), revoked_by = $2, revoke_reason = 'x' WHERE project_id = $1 AND role = 'pm'`, [project, ids.owner]);
    assert.equal(await run(day(16)), 0, 'nobody to remind');
    assert.equal((await t.pool.query(`SELECT 1 FROM notification_triggers`)).rowCount, 1);
  });

  test('approved documents are not asked for again', async () => {
    await version('charter', 'approved');
    await run(day(9));
    assert.match((await bell())[0].summary, /1 document to finish: Scope statement \(not started\)$/);
  });

  test('Needs you shows one line for the PM, and nobody else', async () => {
    const needs = async (who: string) => ((await (await t.signIn(`${who}@example.org`)).request('GET', '/dashboard/me')).body.needsYou as any[]).filter((x) => x.kind === 'document');
    assert.deepEqual(await needs('pm'), [{ kind: 'document', projectId: project, projectName: 'Library refurbishment', label: '1 document to finish: Charter (not started)', since: null, link: `#/projects/${project}/documents` }]);
    for (const p of ['deputy', 'owner', 'sponsor']) assert.deepEqual(await needs(p), [], p);
    await guide(null, day(1));
    assert.deepEqual(await needs('pm'), []);
  });

  test('Needs you asks for the documents of all projects at once, however many the PM has', async () => {
    const pm = await t.signIn('pm@example.org');
    const count = async () => {
      const original = Client.prototype.query;
      let n = 0;
      (Client.prototype as any).query = function (this: unknown, ...args: any[]) {
        if (/project_documents|guide_mode/.test(String(args[0]?.text ?? args[0]))) n++;
        return (original as any).apply(this, args);
      };
      try {
        const items = ((await pm.request('GET', '/dashboard/me')).body.needsYou as any[]).filter((x) => x.kind === 'document');
        return { n, items: items.length };
      } finally {
        Client.prototype.query = original;
      }
    };
    const one = await count();
    assert.equal(one.items, 1);
    for (let i = 0; i < 6; i += 1) {
      const id = await seedProject(t.pool, { status: 'draft', name: `Branch ${i}`, members: [{ userId: ids.pm, role: 'pm' }] });
      await t.pool.query(`UPDATE projects SET guide_mode = 'simplified', guide_set_at = $2 WHERE id = $1`, [id, day(1)]);
    }
    const seven = await count();
    assert.equal(seven.items, 7);
    assert.ok(one.n > 0);
    assert.equal(seven.n, one.n);
  });
});
