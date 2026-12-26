import type { Pool, PoolClient } from 'pg';
import { WAITING_FOR_PLACE, guardedAiCall, markStaleReservations } from '../ai/guarded-call';
import { sourceRestrictedSql } from '../ai/restricted';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';
import { inAudience } from '../discussion/audience';
import { AudienceService } from '../discussion/audience.service';
import { notHeldSql } from '../history/deleted-sql';
import { ProjectAccess } from '../projects/access.service';
import { type ProjectStatus, decide } from '../projects/matrix';
import { reportOwned } from '../quarantine/kainow-report';
import { HELD_DURING_RUN, shareSweeps, sweepMarkSql, sweptSince } from '../quarantine/sweep-lock';
import type { Usage } from '../spend/cost';
import { findCredentials } from './credentials';
import { KIND_IN_FORCE, LATEST_EDIT } from './extraction.service';
import { MAX_OUTPUT_TOKENS } from './prompt';
import { type Found, type Listed, REPEATS_PROMPT, REPEATS_SCHEMA, comparisonInput, pairKey, readGroups, requestLots, wordingGroups } from './repeats';
import { CLAIM_ATTEMPTS_SQL, OPEN_STATES, type RunJob, type RunOutcome, type RunnerDeps, SOURCE_DELETED, isLastAttempt } from './runner';

type Db = Pick<Pool, 'query'>;

/** SQL: source `s` is held in a quarantine case, or the discussion it is the transcript of is: a report of its title holds only the thread. */
export const sourceHeldSql = (s: string): string =>
  `(NOT ${notHeldSql(s)} OR (${s}.kind = 'discussion' AND EXISTS (SELECT 1 FROM discussion_threads ht WHERE ht.id = ${s}.thread_id AND NOT ${notHeldSql('ht')})))`;

/** A waiting proposal with the correction in force, if any: what tells that its wording has changed since. */
export interface WaitingItem extends Listed {
  editId: string | null;
}

/**
 * The run's proposals that may be compared, in the order of the list: still to be reviewed, not held in quarantine and
 * without a pending authorisation. `ids` narrows them to those. Dates a reviewer gave are the due in force, as in readDue.
 */
export async function waitingItems(db: Db, runId: string, ids: string[] | null = null): Promise<WaitingItem[]> {
  const { rows } = await db.query<WaitingItem>(
    `SELECT i.id, ${KIND_IN_FORCE} AS kind, COALESCE(e.text, i.text) AS text,
            CASE WHEN e.id IS NULL THEN i.owner ELSE e.owner END AS owner,
            CASE WHEN e.id IS NULL THEN i.due WHEN e.due_earliest IS NULL THEN e.due
                 ELSE to_char(e.due_earliest, 'YYYY-MM-DD') || CASE WHEN e.due_latest > e.due_earliest THEN to_char(e.due_latest, '" to "YYYY-MM-DD') ELSE '' END END AS due,
            CASE WHEN e.due_event IS NOT NULL THEN e.due_event WHEN e.ignore_model_event OR e.due_earliest IS NOT NULL THEN NULL ELSE i.due_event END AS "dueEvent",
            i.quote_matches > 0 AS located, e.id AS "editId"
       FROM extraction_items i ${LATEST_EDIT}
      WHERE i.run_id = $1 AND ($2::uuid[] IS NULL OR i.id = ANY($2)) AND i.review_status = 'pending' AND ${notHeldSql('i')}
        AND NOT EXISTS (SELECT 1 FROM change_requests cr WHERE cr.target_kind = 'extraction_item' AND cr.target_id = i.id AND cr.status = 'pending')
      ORDER BY i.position`,
    [runId, ids],
  );
  return rows;
}

/**
 * Records the requests that compare the run's waiting proposals, one for each lot, and returns their ids. The caller sends
 * their jobs once this has committed. A lot of one proposal has nothing to be compared with, so it gets no request.
 */
export async function createComparisons(c: PoolClient, o: { runId: string; requestedBy: string | null; at: Date }): Promise<string[]> {
  const ids: string[] = [];
  for (const lot of requestLots(await waitingItems(c, o.runId))) {
    if (lot.length < 2) continue;
    const id = uuidv7(o.at.getTime());
    await c.query(`INSERT INTO proposal_comparisons (id, run_id, requested_by, item_ids, status, created_at) VALUES ($1, $2, $3, $4, 'queued', $5)`, [
      id, o.runId, o.requestedBy, lot.map((i) => i.id), o.at,
    ]);
    ids.push(id);
  }
  return ids;
}

/** The run's comparisons that no worker has started. */
export async function unstartedComparisons(db: Db, runId: string): Promise<string[]> {
  return (await db.query<{ id: string }>(`SELECT id FROM proposal_comparisons WHERE run_id = $1 AND status = 'queued' AND attempts = 0 ORDER BY id`, [runId])).rows.map((r) => r.id);
}

/**
 * The pairs a person took apart, in any group of the run. Only the members' own marks (separated_at) say so, never the
 * group's status: a marked member is apart from each other member of its group. Ending a group as "not repeats" marks all
 * of them; a group that ends because one member is left marks nobody more.
 */
async function pairsApart(db: Db, runId: string): Promise<Set<string>> {
  const { rows } = await db.query<{ a: string; b: string }>(
    `SELECT a.item_id AS a, b.item_id AS b
       FROM proposal_groups g JOIN proposal_group_items a ON a.group_id = g.id JOIN proposal_group_items b ON b.group_id = g.id AND a.item_id < b.item_id
      WHERE g.run_id = $1 AND (a.separated_at IS NOT NULL OR b.separated_at IS NOT NULL)`,
    [runId],
  );
  return new Set(rows.map((r) => pairKey(r.a, r.b)));
}

interface ComparisonRow {
  id: string;
  status: string;
  run_id: string;
  item_ids: string[];
  requested_by: string | null;
  project_id: string;
  discussion: boolean;
  /** Of the thread, for a discussion. */
  audience_id: string | null;
  source_deleted: boolean;
  source_held: boolean;
  restricted: boolean;
  /** Read before the proposals: a sweep after this is noticed when the answer is saved. */
  sweep_mark: string;
}

interface Reason {
  code: string;
  detail: string;
}

/** The AI's answer about `sent`, or why the wording alone is compared. */
type Basis = { sent: WaitingItem[]; content: unknown; usage: Usage; modelId: string } | { reason: Reason };

/**
 * Runs one comparison of a run's waiting proposals. It never touches the run or a proposal: when the AI cannot compare them,
 * their wording alone is compared and the reason is kept.
 */
export class ComparisonRunner {
  private readonly access: ProjectAccess;
  private readonly audiences: AudienceService;

  constructor(private readonly d: RunnerDeps) {
    // The worker has no Nest container; ProjectAccess only needs a pool and a clock.
    this.access = new ProjectAccess(d.pool, d.clock);
    this.audiences = new AudienceService(d.pool, d.clock, this.access);
  }

  /**
   * `retried`: pg-boss gives the same job again, so the worker that had it stopped or failed. Only then is a comparison that
   * is already running taken over: a second job for it must not pay for the same answer.
   */
  async process(comparisonId: string, job: RunJob & { retried?: boolean } = {}): Promise<RunOutcome | 'wait'> {
    const { pool, spend } = this.d;
    const row = (
      await pool.query<ComparisonRow>(
        `SELECT c.id, c.status, c.run_id, c.item_ids, c.requested_by, s.project_id, s.kind = 'discussion' AS discussion, t.audience_id,
                s.status = 'deleted' AS source_deleted, ${sourceHeldSql('s')} AS source_held,
                ${sourceRestrictedSql('s')} AS restricted, ${sweepMarkSql('s.project_id')} AS sweep_mark
           FROM proposal_comparisons c JOIN extraction_runs r ON r.id = c.run_id
           JOIN source_versions v ON v.id = r.source_version_id JOIN sources s ON s.id = v.source_id
           LEFT JOIN discussion_threads t ON t.id = s.thread_id
          WHERE c.id = $1`,
        [comparisonId],
      )
    ).rows[0];
    if (!row) return 'skipped';
    const claimed = await pool.query<{ attempts: number }>(
      `UPDATE proposal_comparisons SET status = 'running', ${CLAIM_ATTEMPTS_SQL}, failure_detail = NULLIF(failure_detail, $3)
        WHERE id = $1 AND (status = 'queued' OR (status = 'running' AND $4)) RETURNING attempts`,
      [row.id, job.resume ?? null, WAITING_FOR_PLACE, job.retried === true],
    );
    if (claimed.rowCount === 0) return 'skipped';
    const attemptNo = claimed.rows[0].attempts;
    await markStaleReservations(pool, spend, row.id, attemptNo);

    if (row.source_deleted) return this.fail(row, { code: SOURCE_DELETED, detail: 'The source was deleted, so its proposals were not compared.' });
    if (row.source_held) return this.fail(row, { code: 'held', detail: 'The source is held for a suspected credential, so its proposals were not compared.' });
    const refused = await this.refusal(row);
    if (refused) return this.byWording(row, refused);

    const sent = await waitingItems(pool, row.run_id, row.item_ids);
    if (sent.length < 2) return this.byWording(row, { code: 'nothing_to_compare', detail: 'Fewer than two of the proposals are still waiting, so nothing was sent.' });
    const user = comparisonInput(sent);
    const secrets = findCredentials(user);
    if (secrets.length > 0) {
      // As for the note itself: Kainow opens the case on the proposal that holds it, and nothing is sent.
      const owned = sent.map((i) => ({ kind: 'proposal' as const, id: i.id, text: [i.text, i.owner, i.due, i.dueEvent].filter(Boolean).join('\n') }));
      await reportOwned(this.d.quarantine, row.project_id, owned, this.d.log);
      return this.byWording(row, { code: 'credential_detected', detail: `Not sent to the AI: the proposals appear to contain ${secrets.map((f) => `${f.pattern} (${f.count})`).join(', ')}.` });
    }

    const outcome = await guardedAiCall(
      { pool, spend, clock: this.d.clock, log: this.d.log, key: this.d.key, factory: this.d.factory, slotWait: this.d.slotWait },
      {
        requestId: row.id,
        attemptNo,
        purpose: row.discussion ? 'discussion_analysis' : 'extraction',
        actorUserId: row.requested_by,
        projectId: row.project_id,
        carriesRestricted: row.restricted !== false,
        promptBytes: Buffer.byteLength(REPEATS_PROMPT, 'utf8') + Buffer.byteLength(user, 'utf8'),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        call: async (client, modelId, timeoutMs) => {
          const answer = await client.callJson({ modelId, system: REPEATS_PROMPT, user, maxOutputTokens: MAX_OUTPUT_TOKENS, timeoutMs }, REPEATS_SCHEMA);
          // Only to refuse an unusable answer here, where it can be asked for again; it is read when it is saved.
          readGroups(answer.content, sent, new Set(), answer.usage);
          return answer;
        },
      },
    );
    if (outcome.kind === 'wait') return this.backToQueue(row, 'wait');
    if (outcome.kind === 'retry') return this.backToQueue(row, 'retry');
    if (outcome.kind !== 'ok') return this.byWording(row, outcome);
    // A report swept the project during the call: the answer may repeat what was cleaned, so nothing of it is kept.
    let unused: Reason = { code: HELD_DURING_RUN.code, detail: "A suspected credential was reported in this project while the AI was working, so the AI's answer was not used." };
    try {
      const saved = await this.save(row, { sent, content: outcome.value.content, usage: outcome.value.usage, modelId: outcome.modelId });
      if (saved !== 'swept') return saved;
    } catch (err) {
      // Caught here and not by the queue, which would keep the database's error with the wording in it.
      this.logError(row, err);
      unused = { code: 'internal_error', detail: "The AI's answer could not be saved because of an unexpected error." };
    }
    try {
      if (!(await isLastAttempt(pool, row.project_id, attemptNo))) return await this.backToQueue(row, 'retry');
      return await this.byWording(row, unused);
    } catch (err) {
      // Ended here, not thrown: a retry by the queue would pay for another answer.
      this.logError(row, err);
      return this.fail(row, { code: 'internal_error', detail: 'The comparison stopped on an unexpected error.' });
    }
  }

  private logError(row: ComparisonRow, err: unknown): void {
    this.d.log?.(`comparison ${row.id}: unexpected error: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  }

  /** The same rules as for asking for the reading, checked again now: the project is open, and the requester may still ask and, for a discussion, is still in its audience. */
  private async refusal(row: ComparisonRow): Promise<Reason | null> {
    const status = (await this.d.pool.query<{ status: ProjectStatus }>(`SELECT status FROM projects WHERE id = $1`, [row.project_id])).rows[0].status;
    if (!OPEN_STATES.includes(status)) return { code: 'project_not_open', detail: 'The project is no longer open, so nothing was sent to the AI.' };
    if (row.requested_by === null) return null;
    const user = (
      await this.d.pool.query<{ id: string; email: string; displayName: string; role: string; status: string; outside: boolean }>(
        `SELECT id, email, display_name AS "displayName", role, status, outside FROM users WHERE id = $1`,
        [row.requested_by],
      )
    ).rows[0];
    const ctx = user.status === 'active' ? await this.access.load(row.project_id, user) : null;
    // Anyone in the project may ask for the analysis of a discussion (analysis/run-recheck.ts).
    const action = row.discussion ? 'analysis.request' : 'extraction.run';
    const allowed = ctx && ctx.roles.length > 0 && decide({ action, roles: ctx.roles, status }).allowed;
    if (allowed && (!row.audience_id || inAudience(ctx, await this.audiences.load(row.audience_id)))) return null;
    return { code: 'requester_not_allowed', detail: row.discussion ? 'The person who asked can no longer ask for analysis of this discussion.' : 'The person who asked is no longer allowed to run extractions.' };
  }

  private async byWording(row: ComparisonRow, reason: Reason): Promise<RunOutcome> {
    // Never 'swept': it compares the wording as it is when it is saved.
    return (await this.save(row, { reason })) as RunOutcome;
  }

  /**
   * Stores the groups and ends the comparison. 'swept', with nothing stored, when a report moved the project's sweep marker
   * since the proposals were read.
   *
   * Lock order, which settling or separating a group must follow too: the project's sweep lock, the run, the comparison, the
   * groups (by id), the pending authorisations, the proposals (by id). Authorising, rejecting and correcting take the last
   * two in the same order; a sweep takes the first, exclusive, before anything.
   */
  private async save(row: ComparisonRow, basis: Basis): Promise<RunOutcome | 'swept'> {
    const client = await this.d.pool.connect();
    try {
      await client.query('BEGIN');
      const outcome = await this.store(client, row, basis);
      await client.query(outcome === 'succeeded' ? 'COMMIT' : 'ROLLBACK');
      // Deleted or held a moment ago: the next try finds it so before anything is sent, and ends there.
      return outcome === 'retry' ? this.backToQueue(row, 'retry') : outcome;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private async store(client: PoolClient, row: ComparisonRow, basis: Basis): Promise<'succeeded' | 'skipped' | 'swept' | 'retry'> {
    if ('reason' in basis) await shareSweeps(client, row.project_id);
    else if (await sweptSince(client, row.project_id, row.sweep_mark)) return 'swept';
    await client.query(`SELECT 1 FROM extraction_runs WHERE id = $1 FOR UPDATE`, [row.run_id]);
    const live = await client.query(`SELECT 1 FROM proposal_comparisons WHERE id = $1 AND status = 'running' FOR UPDATE`, [row.id]);
    if (live.rowCount === 0) return 'skipped';
    const source = await client.query(
      `SELECT 1 FROM extraction_runs r JOIN source_versions v ON v.id = r.source_version_id JOIN sources s ON s.id = v.source_id
        WHERE r.id = $1 AND s.status <> 'deleted' AND NOT ${sourceHeldSql('s')}`,
      [row.run_id],
    );
    if (source.rowCount === 0) return 'retry';
    const old = await client.query<{ id: string }>(
      `SELECT g.id FROM proposal_groups g
        WHERE g.run_id = $1 AND g.status = 'open' AND EXISTS (SELECT 1 FROM proposal_group_items gi WHERE gi.group_id = g.id AND gi.item_id = ANY($2::uuid[]))
        ORDER BY g.id FOR UPDATE OF g`,
      [row.run_id, row.item_ids],
    );
    await client.query(`SELECT 1 FROM extraction_items WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE`, [row.item_ids]);
    // Read after the locks, each in its own statement, so what was corrected, decided or separated while we waited is seen.
    const waiting = await waitingItems(client, row.run_id);
    const now = waiting.filter((i) => row.item_ids.includes(i.id));
    const apart = await pairsApart(client, row.run_id);
    // Wording alone never replaces what the AI found, while two of its members still wait.
    const kept = 'reason' in basis ? (await this.aiGroups(client, old.rows.map((g) => g.id))).filter((g) => waiting.filter((i) => g.members.includes(i.id)).length >= 2) : [];
    const taken = new Set(kept.flatMap((g) => g.members));
    await client.query(`UPDATE proposal_groups SET status = 'replaced' WHERE id = ANY($1::uuid[]) AND id <> ALL($2::uuid[])`, [old.rows.map((g) => g.id), kept.map((g) => g.id)]);

    const compared = 'reason' in basis ? now : basis.sent;
    const found = 'reason' in basis ? wordingGroups(now.filter((i) => !taken.has(i.id)), apart) : readGroups(basis.content, basis.sent, apart, basis.usage);
    const at = this.d.clock();
    let groups = 0;
    for (const group of found) if (await this.storeGroup(client, row, group, compared, now, at)) groups++;
    const method = 'reason' in basis ? 'wording' : 'ai';
    const reason = 'reason' in basis ? basis.reason : null;
    await client.query(
      `UPDATE proposal_comparisons SET status = 'succeeded', method = $2, model_id = $3, failure_code = $4, failure_detail = $5, finished_at = $6 WHERE id = $1`,
      [row.id, method, 'reason' in basis ? null : basis.modelId, reason?.code ?? null, reason?.detail ?? null, at],
    );
    await writeAudit(client, {
      at,
      action: 'proposal.repeats_compared',
      actorUserId: row.requested_by,
      subjectType: 'extraction_run',
      subjectId: row.run_id,
      detail: { runId: row.run_id, comparisonId: row.id, method, groups },
    });
    return 'succeeded';
  }

  /** Those of the groups that the AI made, with the members nobody took out. */
  private async aiGroups(client: PoolClient, ids: string[]): Promise<Array<{ id: string; members: string[] }>> {
    const { rows } = await client.query<{ id: string; members: string[] }>(
      `SELECT g.id, ARRAY(SELECT m.item_id FROM proposal_group_items m WHERE m.group_id = g.id AND m.separated_at IS NULL) AS members
         FROM proposal_groups g JOIN proposal_comparisons c ON c.id = g.comparison_id
        WHERE g.id = ANY($1::uuid[]) AND c.method = 'ai'`,
      [ids],
    );
    return rows;
  }

  /** Stores one group with the members that still wait and are still of its type; false when fewer than two are left. */
  private async storeGroup(client: PoolClient, row: ComparisonRow, group: Found, compared: WaitingItem[], now: WaitingItem[], at: Date): Promise<boolean> {
    const was = new Map(compared.map((i) => [i.id, i]));
    const is = new Map(now.map((i) => [i.id, i]));
    const kind = was.get(group.memberIds[0])!.kind;
    const members = group.memberIds.filter((id) => is.get(id)?.kind === kind);
    if (members.length < 2) return false;
    // The combined wording was made from every member as it was sent: with one gone or corrected it is not offered.
    const same = members.length === group.memberIds.length && members.every((id) => is.get(id)!.editId === was.get(id)!.editId);
    const combined = same ? group.combined : null;
    const id = uuidv7(at.getTime());
    await client.query(
      `INSERT INTO proposal_groups (id, run_id, comparison_id, kind, may_disagree, combined_text, combined_owner, combined_due, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open')`,
      [id, row.run_id, row.id, kind, group.mayDisagree, combined?.text ?? null, combined?.owner ?? null, combined?.due ?? null],
    );
    for (const [position, item] of members.entries()) {
      await client.query(`INSERT INTO proposal_group_items (group_id, item_id, position, edit_id) VALUES ($1, $2, $3, $4)`, [id, item, position, was.get(item)!.editId]);
    }
    return true;
  }

  /** 'wait' shows that it waits for a free AI place; the attempt stays counted for the resumed job. */
  private async backToQueue<T extends 'wait' | 'retry'>(row: ComparisonRow, why: T): Promise<T> {
    await this.d.pool.query(`UPDATE proposal_comparisons SET status = 'queued', failure_detail = $2 WHERE id = $1 AND status = 'running'`, [row.id, why === 'wait' ? WAITING_FOR_PLACE : null]);
    return why;
  }

  private async fail(row: ComparisonRow, reason: Reason): Promise<RunOutcome> {
    const done = await this.d.pool.query(
      `UPDATE proposal_comparisons SET status = 'failed', failure_code = $2, failure_detail = $3, finished_at = $4 WHERE id = $1 AND status = 'running'`,
      [row.id, reason.code, reason.detail, this.d.clock()],
    );
    return done.rowCount ? 'failed' : 'skipped';
  }
}
