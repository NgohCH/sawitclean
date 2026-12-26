import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { formatMessageTime, splitPassages } from '../assist/passages';
import { uuidv7 } from '../common/uuid7';
import { type DocumentDef, definition } from '../documents/catalogue';
import { todayUtc8 } from '../projects/membership';
import { GENERAL_TEMPLATE_ID } from '../projects/stage-templates';

/**
 * The sample project's story (D193): "Library refurbishment" at Example Organisation, the user guide's demo with more to
 * see. Everything is made up. Every date counts from the day the copy is made, in working days, so it always looks
 * current: some work done, one task overdue, one blocked, and a late delivery that pushes the later tasks.
 */
export type SampleRole = 'pm' | 'owner' | 'member';
/** The sign-in the gateway uses for each of the copy's people (runner.ts). */
export type CopySessions = Record<SampleRole, { tokenHash: string }>;
/** The places the tour points at. */
export interface StoryMarks {
  noteId: string;
  runId: string;
  carpetItemId: string;
  blockedTaskId: string;
  lateTaskId: string;
  startTaskId: string;
  questionId: string;
  threadId: string;
  meetingId: string;
  answerId: string;
  decisionId: string;
  riskId: string;
  outputId: string;
}
export interface StoryCopy {
  projectId: string;
  people: Record<SampleRole, { userId: string; sessionId: string; name: string }>;
  marks: StoryMarks;
}

const DAY_MS = 86_400_000;
const sha256 = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const json = (v: unknown): string => JSON.stringify(v);
const id = (): string => uuidv7();

type Row = Record<string, unknown>;

/** Rows gathered by table and written with one statement for each table and set of columns, tables in the order first used. */
class Rows {
  private readonly groups = new Map<string, { table: string; columns: string[]; rows: Row[] }>();

  add(table: string, row: Row): void {
    const columns = Object.keys(row);
    const key = `${table}(${columns.join()})`;
    const group = this.groups.get(key);
    if (group) group.rows.push(row);
    else this.groups.set(key, { table, columns, rows: [row] });
  }

  async write(c: PoolClient): Promise<void> {
    const groups = [...this.groups.values()];
    const tables = groups.map((g) => g.table);
    groups.sort((a, b) => tables.indexOf(a.table) - tables.indexOf(b.table));
    for (const { table, columns, rows } of groups) {
      const values = rows.map((_, r) => `(${columns.map((_c, i) => `$${r * columns.length + i + 1}`).join()})`).join();
      await c.query(`INSERT INTO ${table} (${columns.join()}) VALUES ${values}`, rows.flatMap((row) => columns.map((k) => row[k])));
    }
    this.groups.clear();
  }
}

async function transaction<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/** What every copy shares: the organisation, its departments and one catalogue item. Written once into an empty area. */
export async function writeBase(pool: Pool, now: Date): Promise<void> {
  await transaction(pool, async (c) => {
    const rows = new Rows();
    const admin = id();
    rows.add('users', { id: admin, email: 'ada.admin@example.org', display_name: 'Ada Admin', role: 'enterprise_administrator', created_at: now });
    rows.add('eligible_domains', { id: id(), domain: 'example.org', added_by: admin, added_at: now });
    for (const name of ['Facilities', 'Learning Services']) rows.add('departments', { id: id(), name, created_by: admin, created_at: now });
    const category = id();
    rows.add('resource_categories', { id: category, name: 'Moving equipment', created_by: admin, created_at: now });
    rows.add('resource_items', {
      id: id(), kind: 'equipment', reference: 'BT-01', name: 'Book trolley', category_id: category, description: 'A three-shelf trolley for moving books.', created_by: admin, created_at: now,
    });
    await rows.write(c);
    await c.query(
      `INSERT INTO organisation (id, name, registered_at, updated_at) VALUES (1, 'Example Organisation', $1, $1)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, registered_at = EXCLUDED.registered_at`,
      [now],
    );
  });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (day: string): string => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** The nth working day from `today` (0: today, or the next working day on a weekend; negative: before today). */
function workday(today: string, n: number): string {
  let ms = Date.parse(`${today}T00:00:00Z`);
  const working = (): boolean => ![0, 6].includes(new Date(ms).getUTCDay());
  if (n >= 0) while (!working()) ms += DAY_MS;
  for (let left = Math.abs(n); left > 0; ) {
    ms += Math.sign(n) * DAY_MS;
    if (working()) left--;
  }
  return new Date(ms).toISOString().slice(0, 10);
}

/** Writes one private copy with its own people, in one transaction. */
export async function writeCopy(pool: Pool, now: Date, sessions: CopySessions): Promise<StoryCopy> {
  return transaction(pool, async (c) => {
    const rows = new Rows();
    const today = todayUtc8(now);
    const day = (n: number): string => workday(today, n);
    const ago = (days: number, minutes = 0): Date => new Date(now.getTime() - days * DAY_MS + minutes * 60_000);

    const departments = new Map((await c.query<{ id: string; name: string }>('SELECT id, name FROM departments')).rows.map((d) => [d.name, d.id]));
    const trolley = (await c.query<{ id: string }>(`SELECT id FROM resource_items WHERE reference = 'BT-01'`)).rows[0].id;
    const specifications = (await c.query<{ id: string }>(`SELECT id FROM report_types WHERE name = 'Specifications'`)).rows[0].id;
    const facilities = departments.get('Facilities') as string;

    // --- People: this copy's own, so Kainow's access rules keep copies apart ---
    const tag = Array.from(sha256(sessions.pm.tokenHash).slice(0, 6), (x) => String.fromCharCode(97 + parseInt(x, 16))).join('');
    const person = (first: string, last: string): string => {
      const user = id();
      rows.add('users', { id: user, email: `${first.toLowerCase()}.${tag}@example.org`, display_name: `${first} ${last}`, role: 'member', department_id: facilities, created_at: ago(60) });
      return user;
    };
    const pm = person('Priya', 'Manager');
    const owner = person('Omar', 'Owner');
    const mei = person('Mei', 'Member');
    const tom = person('Tom', 'Member');
    const sam = person('Sam', 'Sponsor');
    const signedIn = (role: SampleRole, userId: string, name: string) => {
      const sessionId = id();
      rows.add('sessions', { id: sessionId, user_id: userId, token_hash: sessions[role].tokenHash, created_at: now, expires_at: new Date(now.getTime() + 2 * DAY_MS), last_active_at: now });
      return { userId, sessionId, name };
    };
    const people = { pm: signedIn('pm', pm, 'Priya Manager'), owner: signedIn('owner', owner, 'Omar Owner'), member: signedIn('member', mei, 'Mei Member') };

    // --- The project, a month into its work ---
    const projectId = id();
    rows.add('projects', {
      id: projectId, name: 'Library refurbishment', purpose: 'Refurbish the main library: new shelving, carpet and lighting, while the library stays open.',
      owning_department_id: facilities, planned_end: day(30), status: 'active', created_by: pm, created_at: ago(30), stage_template_id: GENERAL_TEMPLATE_ID,
      guide_mode: 'simplified', guide_set_at: ago(30),
    });
    rows.add('project_departments', { project_id: projectId, department_id: departments.get('Learning Services') });
    const stages = (await c.query<{ name: string; substages: string[] }>('SELECT name, substages FROM stage_template_stages WHERE template_id = $1 ORDER BY position', [GENERAL_TEMPLATE_ID])).rows;
    stages.forEach((s, i) => rows.add('project_stages', { id: id(), project_id: projectId, position: i + 1, name: s.name, substages: s.substages, added_by: pm, added_at: ago(30) }));
    for (const [i, [from, to]] of ([[30, 24], [24, 12], [12, null]] as const).entries()) {
      rows.add('project_stage_periods', { id: id(), project_id: projectId, stage: stages[i].name, started_at: ago(from), ended_at: to === null ? null : ago(to), started_by: pm });
    }
    rows.add('project_transitions', { id: id(), project_id: projectId, from_status: 'draft', to_status: 'active', actor_id: pm, reason: 'Everyone has accepted; the works start this month.', fast_track: true, at: ago(29) });
    for (const [user, role] of [[pm, 'pm'], [owner, 'owner'], [sam, 'sponsor'], [mei, 'member'], [tom, 'member']]) {
      const membership = id();
      const starts = todayUtc8(ago(30));
      rows.add('memberships', { id: membership, project_id: projectId, user_id: user, role, starts_on: starts });
      rows.add('membership_events', { id: id(), membership_id: membership, kind: 'appointed', new_starts_on: starts, actor_id: pm, reason: 'Joined at the start of the project', at: ago(30) });
    }

    // --- Authorised work ---
    const authorised = (kind: string, text: string, by: string = pm, days = 20): string => {
      const proposal = id();
      rows.add('human_proposals', { id: proposal, project_id: projectId, kind, text, proposed_by: by, proposed_at: ago(days, -60), review_status: 'approved', reviewed_by: owner, reviewed_at: ago(days) });
      return proposal;
    };
    interface TaskInput {
      who: string;
      due: number;
      start?: number;
      status?: 'not_started' | 'in_progress' | 'blocked' | 'completed';
      parent?: string;
      milestone?: boolean;
      hours?: number;
      about?: string;
      after?: string[];
      /** A copy a repeating task made: it comes from the series, not from a proposal of its own. */
      series?: string;
    }
    const task = (title: string, t: TaskInput): string => {
      const taskId = id();
      const status = t.status ?? 'not_started';
      rows.add('tasks', {
        id: taskId, project_id: projectId, parent_id: t.parent ?? null, depth: t.parent ? 1 : 0, title, description: t.about ?? null, assignee_id: t.who,
        planned_start: t.start === undefined ? null : day(t.start), due_on: day(t.due), status, is_milestone: t.milestone === true, effort_hours: t.hours ?? null,
        origin_proposal_id: t.parent || t.series ? null : authorised('action', title), series_id: t.series ?? null, series_on: t.series ? day(t.due) : null,
        authorised_by: owner, authorised_at: ago(20), completed_at: status === 'completed' ? new Date(Date.parse(`${day(t.due)}T07:00:00Z`)) : null,
      });
      rows.add('task_events', { id: id(), task_id: taskId, kind: 'authorised', from_status: null, to_status: 'not_started', note: null, actor_id: owner, at: ago(20) });
      if (status !== 'not_started') rows.add('task_events', { id: id(), task_id: taskId, kind: 'started', from_status: 'not_started', to_status: 'in_progress', note: null, actor_id: t.who, at: ago(4) });
      if (status === 'completed') rows.add('task_events', { id: id(), task_id: taskId, kind: 'completed', from_status: 'in_progress', to_status: 'completed', note: null, actor_id: t.who, at: ago(3) });
      if (status === 'blocked') rows.add('task_events', { id: id(), task_id: taskId, kind: 'blocked', from_status: 'in_progress', to_status: 'blocked', note: 'The temporary shelving has not arrived yet.', actor_id: t.who, at: ago(1) });
      for (const after of t.after ?? []) links.push({ task_id: taskId, after_task_id: after, project_id: projectId, added_by: pm, added_at: ago(18) });
      return taskId;
    };
    const links: Row[] = [];

    // Before the tasks: its copies refer to it.
    const updates = id();
    rows.add('task_series', {
      id: updates, project_id: projectId, origin_proposal_id: authorised('action', 'Send the weekly update'), title: 'Send the weekly update', description: 'A short email to the Sponsor: done, next, and anything in the way.', assignee_id: pm,
      rule: json({ every: 'working_days', n: 5 }), first_due: day(-4), max_count: 8, lead_days: 5, last_due: day(1), authorised_by: owner, authorised_at: ago(20),
    });
    const layout = task('Agree the new room layout', { who: pm, start: -14, due: -10, status: 'completed', hours: 12 });
    task('Measure the reading room', { who: mei, start: -13, due: -11, status: 'completed', hours: 6 });
    task('Design approved', { who: pm, due: -8, status: 'completed', milestone: true, after: [layout] });
    task('Return the borrowed display cases', { who: tom, start: -6, due: -2, status: 'completed' });
    const shelving = task('Order the new shelving', { who: pm, start: -4, due: 8, status: 'in_progress', hours: 10, about: 'Oak-finish shelving for the reading room, 42 bays. The supplier now ships a week later than planned.' });
    const floorPlan = task('Update the library floor plan', { who: mei, start: -2, due: 14, status: 'in_progress', hours: 24, about: 'Show the shelving on the north wall, the study rooms and the step-free routes.' });
    task('Mark the new shelf positions', { who: mei, start: -2, due: 4, status: 'in_progress', parent: floorPlan });
    task('Check the step-free routes', { who: mei, start: 5, due: 9, parent: floorPlan });
    const blockedTaskId = task('Move the reference collection', { who: tom, start: 0, due: 4, status: 'blocked', hours: 30, about: 'To the periodicals store on the first floor. The most used shelf stays at the help desk.' });
    task('Label the shelves by subject', { who: mei, start: 0, due: 2, status: 'in_progress', parent: blockedTaskId });
    task('Arrange two book trolleys', { who: tom, start: 0, due: 1, parent: blockedTaskId });
    const startTaskId = task('Confirm the paint colours', { who: mei, start: -6, due: -1 });
    const electricians = task('Book the electricians', { who: tom, start: 1, due: 3 });
    // The shelving is due after the fitters were to start, so the fitting, the carpet and the reopening are all pushed.
    const lateTaskId = task('Install the new shelving', { who: tom, start: 6, due: 11, hours: 40, after: [shelving] });
    task('Paint the reading room', { who: tom, start: 7, due: 10, after: [electricians] });
    const carpet = task('Lay the new carpet', { who: mei, start: 12, due: 15, hours: 24, after: [lateTaskId] });
    task('Test the new lighting', { who: tom, start: 13, due: 14, after: [electricians] });
    const ready = task('Reading room ready', { who: pm, due: 17, milestone: true, after: [carpet] });
    const reopening = task('Plan the reopening day', { who: pm, start: 18, due: 26, after: [ready] });
    task('Draft the invitation list', { who: mei, start: 18, due: 22, parent: reopening });
    task('Book the children’s storyteller', { who: tom, start: 18, due: 24, parent: reopening });
    task('Reopening day', { who: pm, due: 28, milestone: true, after: [reopening] });
    task('Write the handover notes', { who: pm, start: 26, due: 30, hours: 8 });

    task('Send the weekly update', { who: pm, due: -4, status: 'completed', series: updates });
    task('Send the weekly update', { who: pm, due: 1, series: updates });
    for (const link of links) rows.add('task_start_links', link);

    // --- Decisions, a question, risks and lessons ---
    const decisionId = id();
    const decision = (decided: string, statement: string, rationale: string): void =>
      rows.add('decisions', { id: decided, project_id: projectId, statement, rationale, origin_proposal_id: authorised('decision', statement), authorised_by: owner, authorised_at: ago(20) });
    decision(decisionId, 'Keep the library open during the works', 'Students need the study rooms through the exam period.');
    decision(id(), 'Use the middle shelving quote', 'It includes fitting, and the ten-year guarantee covers the brackets.');
    const questionId = id();
    const question = 'Can the study rooms stay bookable while the painters are in?';
    rows.add('questions', { id: questionId, project_id: projectId, text: question, requester_id: mei, origin_proposal_id: authorised('question', question, mei, 6), authorised_by: owner, authorised_at: ago(6) });
    const riskId = id();
    const risk = (riskOf: string, description: string, severity: string, who: string, review: number, mitigation: string, status: string): void =>
      rows.add('risks', { id: riskOf, project_id: projectId, description, severity, responsible_id: who, review_on: day(review), mitigation, status, origin_proposal_id: authorised('risk', description), authorised_by: owner, authorised_at: ago(20) });
    risk(riskId, 'The shelving supplier may deliver up to four weeks late', 'high', pm, 5, 'Weekly call with the supplier; the fitters can move by a week without a charge.', 'mitigating');
    risk(id(), 'Dust from the works may set off the smoke detectors', 'medium', tom, 9, 'Cover the detectors while drilling, with the duty officer told each time.', 'open');
    rows.add('lessons', { id: id(), project_id: projectId, kind: 'repeat', text: 'Walking the room with the supplier before ordering saved us a second visit.', link_kind: 'task', link_id: layout, added_by: pm, added_at: ago(8) });
    rows.add('lessons', { id: id(), project_id: projectId, kind: 'avoid', text: 'Do not book fitters before the supplier has confirmed the delivery date in writing.', link_kind: 'risk', link_id: riskId, added_by: tom, added_at: ago(2) });

    // --- The kick-off minutes and what AI proposed from them ---
    const carpetDue = longDate(day(8));
    const text = [
      'Kick-off meeting for the library refurbishment.',
      'Present: Priya, Omar, Sam, Mei and Tom.',
      `Mei will get three quotes for the new carpet by ${carpetDue}.`,
      'We agreed to keep the side entrance open during the works.',
      'Tom will put up signs at the side entrance before the works start.',
      'Question: who keeps the keys to the side entrance at weekends?',
      'Risk: the lighting contractor has not confirmed a start date.',
      'Sam asked for a short weekly update by email.',
    ].join('\n');
    const note = (title: string, body: string, days: number, audience?: string) => {
      const [sourceId, versionId, fileId] = [id(), id(), id()];
      rows.add('stored_files', { id: fileId, purpose: 'source_text', project_id: projectId, name: `${title}.txt`, state: 'stored', created_at: ago(days), stored_at: ago(days) });
      rows.add('sources', { id: sourceId, title, created_by: pm, created_at: ago(days), project_id: projectId, kind: 'notes', audience_id: audience ?? newAudience('project', days) });
      rows.add('source_versions', { id: versionId, source_id: sourceId, version_no: 1, origin: 'paste', text_content: body, text_sha256: sha256(body), char_count: [...body].length, created_by: pm, created_at: ago(days), text_stored_file_id: fileId });
      for (const p of splitPassages(body, 'document')) passage('source_version', versionId, p);
      return { sourceId, versionId };
    };
    const newAudience = (mode: 'project' | 'restricted', days: number, named: string[] = []): string => {
      const audience = id();
      rows.add('audiences', { id: audience, project_id: projectId, mode, created_at: ago(days) });
      for (const user of named) rows.add('audience_members', { audience_id: audience, user_id: user, added_by: pm, added_at: ago(days) });
      return audience;
    };
    const passage = (ownerKind: string, ownerId: string, p: { ordinal: number; location: string; start: number; end: number; body: string }): string => {
      const passageId = id();
      rows.add('passages', { id: passageId, project_id: projectId, owner_kind: ownerKind, owner_id: ownerId, ordinal: p.ordinal, location: p.location, start_offset: p.start, end_offset: p.end, body: p.body });
      return passageId;
    };
    const kickOff = note('Kick-off meeting minutes', text, 6);
    rows.add('source_version_meeting_dates', { id: id(), source_version_id: kickOff.versionId, meeting_date: todayUtc8(ago(6)), set_by: pm, set_at: ago(6) });
    const runId = id();
    const found: Array<[kind: string, text: string, who: string | null, due: string | null, line: number]> = [
      ['action', 'Get three quotes for the new carpet', 'Mei', carpetDue, 2],
      ['decision', 'Keep the side entrance open during the works', null, null, 3],
      ['action', 'Put up signs at the side entrance', 'Tom', null, 4],
      ['question', 'Who keeps the keys to the side entrance at weekends?', null, null, 5],
      ['risk', 'The lighting contractor has not confirmed a start date', null, null, 6],
    ];
    rows.add('extraction_runs', {
      id: runId, source_version_id: kickOff.versionId, requested_by: pm, status: 'succeeded', model_id: 'sample-model', attempts: 1, item_count: found.length, unlocated_count: 0, meeting_date: todayUtc8(ago(6)),
      created_at: ago(6, 5), started_at: ago(6, 5), finished_at: ago(6, 6),
    });
    const itemIds = found.map(([kind, itemText, who, due, line], position) => {
      const quote = text.split('\n')[line];
      const start = text.indexOf(quote);
      const itemId = id();
      rows.add('extraction_items', {
        id: itemId, run_id: runId, source_version_id: kickOff.versionId, position, kind, text: itemText, owner: who, due, quote, quote_start: start, quote_end: start + quote.length, quote_matches: 1, created_at: ago(6, 6),
      });
      return itemId;
    });
    note('Supplier prices', 'Shelving: three quotes received; the middle one is preferred.\nCarpet: prices are held for 30 days.', 5, newAudience('restricted', 5, [pm, owner, sam]));

    // --- A discussion with an AI answer shared in it, and a meeting with minutes drafted by AI ---
    const thread = (kind: 'discussion' | 'meeting', title: string, days: number, said: Array<[who: string, name: string, body: string]>, more: Row = {}) => {
      const threadId = id();
      rows.add('discussion_threads', {
        id: threadId, project_id: projectId, kind, title, audience_id: newAudience('project', days), created_by: pm, created_at: ago(days), last_message_at: ago(days, said.length * 9), next_message_no: said.length + 1, ...more,
      });
      const passages = said.map(([who, name, body], i) => {
        const [messageId, versionId, at] = [id(), id(), ago(days, (i + 1) * 9)];
        rows.add('discussion_messages', { id: messageId, thread_id: threadId, message_no: i + 1, author_id: who, created_at: at });
        rows.add('message_versions', { id: versionId, message_id: messageId, version_no: 1, body, body_sha256: sha256(body), created_at: at });
        rows.add('discussion_events', { id: id(), thread_id: threadId, message_id: messageId, actor_id: who, action: 'posted', at });
        return passage('message_version', versionId, splitPassages(body, 'message', { messageNo: i + 1, author: name, at: formatMessageTime(at) })[0]);
      });
      return { threadId, passages };
    };
    const books = thread('discussion', 'Where the reference books go during the works', 4, [
      [pm, 'Priya Manager', 'The reference collection has to move out of the reading room before the shelving arrives. Where can it go for about six weeks?'],
      [tom, 'Tom Member', 'The old periodicals store on the first floor is empty. It is dry and locks, but it has no trolley access.'],
      [mei, 'Mei Member', 'Students will still need the reference books. Could we keep the most used shelf at the help desk?'],
      [owner, 'Omar Owner', 'Agreed: the periodicals store, and one shelf at the help desk. Tom, please arrange two book trolleys.'],
    ]);
    const answerId = id();
    rows.add('ai_requests', { id: answerId, project_id: projectId, kind: 'question', requested_by: pm, status: 'succeeded', attempts: 1, scope: 'personal', model_id: 'sample-model', created_at: ago(3), started_at: ago(3), finished_at: ago(3, 1) });
    rows.add('ai_answers', {
      request_id: answerId, project_id: projectId, question: 'Where will the reference books be during the works, and can students still use them?',
      answer_markdown: 'They go to the **periodicals store on the first floor** for about six weeks [P2]. One shelf, the most used, stays at the help desk, so students can still use those books [P3].',
      visibility: 'shared', shared_thread_id: books.threadId, shared_by: pm, shared_at: ago(3, 5),
    });
    books.passages.slice(1).forEach((passageId, i) =>
      rows.add('ai_request_material', { request_id: answerId, ordinal: i, marker: `P${i + 1}`, passage_id: passageId, location: `Where the reference books go during the works — message #${i + 2}`, cited: i > 0 }),
    );

    const meetingDay = day(-2);
    const site = thread('meeting', 'Weekly site meeting', 2, [
      [pm, 'Priya Manager', 'The shelving supplier now says the order ships a week later than planned.'],
      [tom, 'Tom Member', 'Then the fitters cannot start when we booked them. I will ask them to move by a week.'],
      [owner, 'Omar Owner', 'Keep the reopening date if we can. Tell me by Friday if it has to move.'],
    ], { meeting_date: meetingDay, state: 'ended', ended_by: pm, ended_at: ago(2, 60) });
    for (const user of [pm, owner, tom]) rows.add('meeting_attendees', { thread_id: site.threadId, user_id: user, marked_by: pm, marked_at: ago(2) });
    rows.add('discussion_events', { id: id(), thread_id: site.threadId, actor_id: pm, action: 'meeting_ended', at: ago(2, 60) });
    const minutesRun = id();
    const minutesDraft = id();
    rows.add('analysis_runs', { id: minutesRun, thread_id: site.threadId, kind: 'minutes', trigger: 'meeting_end', status: 'succeeded', attempts: 1, covers_from_no: 1, covers_through_no: 3, created_at: ago(2, 60), started_at: ago(2, 60), finished_at: ago(2, 61) });
    rows.add('minutes_drafts', {
      id: minutesDraft, thread_id: site.threadId, version_no: 1, origin: 'ai', covers_through_no: 3, analysis_run_id: minutesRun, created_at: ago(2, 61),
      body: [
        '# Weekly site meeting', `Date: ${longDate(meetingDay)} ${meetingDay.slice(0, 4)}`, 'Present: Omar Owner, Priya Manager, Tom Member', 'Drafted by AI from messages #1–#3', '',
        '## Summary', 'The shelving will ship a week late, so the fitters are asked to start a week later. The reopening date stays for now.', '',
        '## Discussion points', '- The shelving supplier ships a week later than planned.', '- The fitters cannot start on the day booked.', '',
        '## Decisions', '- Keep the reopening date if possible.', '',
        '## Action items', '- Ask the fitters to start a week later — Owner: Tom; Due: not stated', '- Say by Friday whether the reopening date has to move — Owner: Priya; Due: Friday', '',
        '## Open questions', 'None recorded.', '', '## Risks', '- The reopening date may have to move.', '',
      ].join('\n'),
    });

    // --- Waiting for someone: a Member's proposal, a new date, and a document to approve ---
    rows.add('human_proposals', { id: id(), project_id: projectId, kind: 'question', text: 'Can the library stay open until 9 pm on the reopening day?', proposed_by: mei, proposed_at: ago(1) });
    const change = (kind: string, targetKind: string, targetId: string, terms: Row, days: number, reason: string | null, more: Row = {}): string => {
      const requestId = id();
      rows.add('change_requests', { id: requestId, project_id: projectId, kind, target_kind: targetKind, target_id: targetId, required_approvals: 1, submitted_by: pm, submitted_at: ago(days), ...more });
      rows.add('change_request_versions', { request_id: requestId, version: 1, terms: json(terms), reason, author_id: pm, at: ago(days) });
      return requestId;
    };
    change('amend_task', 'task', electricians, { dueOn: day(6), reason: 'The electricians are fully booked until next week.' }, 1, null);

    const plan = '# Library floor plan, draft 2\n\nReading room: shelving moves to the north wall.\nStudy rooms: no change.\nStep-free route: through the side entrance.\n';
    const [outputId, outputVersion, file] = [id(), id(), id()];
    rows.add('outputs', { id: outputId, project_id: projectId, title: 'Library floor plan, draft 2', report_type_id: specifications, status: 'registered', author_id: mei, created_at: ago(3), registered_by: pm, registered_at: ago(2) });
    rows.add('stored_files', { id: file, purpose: 'output', project_id: projectId, name: 'floor-plan-draft-2.md', path: 'Library refurbishment/floor-plan-draft-2.md', size_bytes: plan.length, sha256: sha256(plan), state: 'stored', check_status: 'ok', created_at: ago(3), stored_at: ago(3), last_checked_at: ago(1) });
    rows.add('output_versions', { id: outputVersion, output_id: outputId, version_no: 1, origin: 'upload', format: 'md', stored_file_id: file, status: 'draft', sha256: sha256(plan), size_bytes: plan.length, created_by: mei, created_at: ago(3) });
    const approval = change('approve_output', 'output_version', outputVersion, { outputId, versionNo: 1 }, 1, null);
    for (const [kind, who, days, detail] of [['submitted', mei, 3, { origin: 'upload', format: 'md' }], ['registered', pm, 2, {}], ['approval_requested', pm, 1, { requestId: approval, versionNo: 1 }]] as const) {
      rows.add('output_events', { id: id(), output_id: outputId, version_id: outputVersion, kind, actor_id: who, at: ago(days), detail: json(detail) });
    }

    // --- What the project agreed in writing, before it went Active. The closing report is not started. ---
    const agreed = (key: 'charter' | 'scope', written: Record<string, string[]>, minutes: number): void => {
      const [documentId, versionId] = [id(), id()];
      const def = definition(key) as DocumentDef;
      const [startedAt, askedAt, approvedAt] = [ago(30, minutes), ago(30, minutes + 90), ago(30, minutes + 300)];
      rows.add('project_documents', { id: documentId, project_id: projectId, key, sections: json(def.sections), created_by: pm, created_at: startedAt });
      const request = id();
      rows.add('change_requests', { id: request, project_id: projectId, kind: 'approve_document', target_kind: 'document_version', target_id: versionId, required_approvals: 1, submitted_by: pm, submitted_at: askedAt, status: 'authorised', decided_by: owner, decided_at: approvedAt });
      rows.add('change_request_versions', { request_id: request, version: 1, terms: json({ key, versionNo: 1 }), reason: null, author_id: pm, at: askedAt });
      rows.add('approvals', { id: id(), request_id: request, version: 1, approver_id: owner, at: approvedAt });
      const body = def.sections.map((s) => `## ${s.heading}\n\n${written[s.heading].join('\n')}`).join('\n\n');
      rows.add('project_document_versions', { id: versionId, document_id: documentId, version_no: 1, body, status: 'approved', approval_request_id: request, created_by: pm, created_at: startedAt });
      for (const [kind, who, at, detail] of [['started', pm, startedAt, {}], ['approval_requested', pm, askedAt, { requestId: request }], ['approved', owner, approvedAt, { requestId: request }]] as const) {
        rows.add('project_document_events', { id: id(), document_id: documentId, version_id: versionId, kind, actor_id: who, at, detail: json(detail) });
      }
    };
    agreed('charter', {
      Purpose: ['The main library is worn out: the shelving is unsafe when full, the carpet is lifting and the reading room is too dark to work in after 5 pm. This project puts that right while the library stays open.'],
      Objectives: ['- Fit 42 bays of new shelving in the reading room.', '- Replace the carpet and the lighting in the reading room.', '- Keep the library open on every working day of the works.'],
      'In scope': ['- Shelving, carpet, lighting and paint in the reading room.', '- Moving the reference collection out and back.', '- A reopening day.'],
      'Not in scope': ['- The study rooms, apart from keeping them bookable.', '- New computers or a new catalogue.'],
      'Key people': ['- Project Manager: Priya Manager', '- Owner: Omar Owner', '- Sponsor: Sam Sponsor'],
      'Main milestones': [`- Design approved: ${longDate(day(-8))}`, `- Reading room ready: ${longDate(day(17))}`, `- Reopening day: ${longDate(day(28))}`],
      Budget: ['MYR 120,000 from the Facilities budget, agreed with the Finance office.'],
      'Biggest risks': ['- The shelving supplier delivers late.', '- Dust from the works sets off the smoke detectors.'],
      'How we will know it succeeded': ['The reading room is open, every shelf is labelled, and no working day was lost.'],
    }, 60);
    agreed('scope', {
      Deliverables: ['- 42 bays of oak-finish shelving, fitted and labelled.', '- New carpet and lighting in the reading room.', '- An updated floor plan that shows the step-free routes.'],
      Included: ['- Removing the old shelving and carpet.', '- Storing the reference collection for about six weeks.', '- Signs at the side entrance during the works.'],
      'Not included': ['- Repairs to the roof or the heating.', '- Buying new books.'],
      'Acceptance criteria': ['- The supplier’s load test is passed for every bay.', '- The light at each desk is at least 500 lux.', '- A wheelchair user can reach every aisle.'],
      Assumptions: ['- The periodicals store on the first floor stays empty until the reopening.', '- The fitters can work in the evenings.'],
      Constraints: ['- The study rooms stay open through the exam period.', '- The works cost no more than MYR 120,000.'],
    }, 120);

    // --- Resources and money ---
    rows.add('resource_lines', { id: id(), project_id: projectId, item_id: trolley, one_off_kind: null, description: '', quantity: '2', unit: 'items', starts_on: day(0), ends_on: day(14), notes: 'For moving the reference collection.', status: 'arranged', created_by: pm, created_at: ago(3), updated_at: ago(3) });
    rows.add('resource_lines', { id: id(), project_id: projectId, item_id: null, one_off_kind: 'facility', description: 'Periodicals store on the first floor', quantity: null, unit: null, starts_on: day(0), ends_on: day(30), notes: '', status: 'needed', created_by: pm, created_at: ago(3), updated_at: ago(3) });
    rows.add('project_finance_settings', { project_id: projectId, tracking: 'enabled', currency: 'MYR', warn_first_pct: 80, warn_second_pct: 100, members_read: true });
    const budget = change('set_budget', 'project_budget', projectId, { amount: '120000.00', currency: 'MYR', reason: 'The budget agreed with the Finance office.' }, 18, null, { status: 'authorised', decided_by: owner, decided_at: ago(17) });
    rows.add('approvals', { id: id(), request_id: budget, version: 1, approver_id: owner, at: ago(17) });
    rows.add('budget_versions', { id: id(), project_id: projectId, amount: '120000.00', currency: 'MYR', change_request_id: budget, approved_at: ago(17) });
    for (const [n, amount, description, reference] of [[-12, '4200.00', 'Room survey and drawings', 'INV-1007'], [-3, '18500.00', 'Deposit for the new shelving', 'INV-1042']] as const) {
      rows.add('expenditures', { id: id(), project_id: projectId, spent_on: day(n), amount, currency: 'MYR', description, reference, recorded_by: pm, recorded_at: ago(2) });
    }

    await rows.write(c);
    await c.query('UPDATE analysis_runs SET minutes_draft_id = $2 WHERE id = $1', [minutesRun, minutesDraft]);
    return { projectId, people, marks: { noteId: kickOff.sourceId, runId, carpetItemId: itemIds[0], blockedTaskId, lateTaskId, startTaskId, questionId, threadId: books.threadId, meetingId: site.threadId, answerId, decisionId, riskId, outputId } };
  });
}
