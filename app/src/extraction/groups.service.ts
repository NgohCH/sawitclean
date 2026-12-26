import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type Clock } from '../auth/tokens';
import { refuseSecretsIn } from '../common/reason';
import { PG_POOL } from '../db/database.module';
import { notHeldSql } from '../history/deleted-sql';
import { shareSweeps } from '../quarantine/sweep-lock';
import { BOSS_SCHEMA, QUEUES } from '../worker/queues';
import { type WaitingItem, createComparisons, sourceHeldSql, waitingItems } from './comparison-runner';
import { ExtractionService } from './extraction.service';
import { openGroups } from './groups';

export const GROUP_CHANGED = 'These proposals changed while you were looking. The list now shows them as they are.';
export const TOO_FEW = 'There are not enough waiting proposals to compare.';
export const SOURCE_HELD = 'The source is held for a suspected credential, so its proposals cannot be compared.';
export const ALREADY_LOOKING = 'Kainow is already looking for repeats in these proposals.';

/** A comparison no worker took for this long is sent again when someone asks, unless its job is still in the queue. */
const SEND_AGAIN_AFTER_MS = 10 * 60_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The proposals the reviewer was looking at, each with the correction they saw. */
function readMembers(given: unknown): Map<string, string | null> {
  const valid = (m: unknown): m is { id: string; editId: string | null } => isObject(m) && typeof m.id === 'string' && (m.editId === null || typeof m.editId === 'string');
  if (!Array.isArray(given) || !given.every(valid)) throw new BadRequestException('members must list the proposals of the group, each with its id and editId');
  return new Map(given.map((m) => [m.id, m.editId]));
}

/** One group of a run in a project; the caller has checked that they belong together, but for the group. */
export interface GroupPlace {
  projectId: string;
  runId: string;
  groupId: string;
}

/** Asking for repeated proposals, and what a reviewer does with a group of them. */
@Injectable()
export class GroupsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly extraction: ExtractionService,
  ) {}

  /** Asks for the run's waiting proposals to be compared; the worker does it later. */
  async compare(runId: string, actorUserId: string) {
    const at = this.now();
    const ids = await this.inTransaction(async (c) => {
      // Two people asking at the same moment: the second sees the first one's request.
      await c.query(`SELECT 1 FROM extraction_runs WHERE id = $1 FOR UPDATE`, [runId]);
      const held = await c.query(
        `SELECT 1 FROM extraction_runs r JOIN source_versions v ON v.id = r.source_version_id JOIN sources s ON s.id = v.source_id WHERE r.id = $1 AND ${sourceHeldSql('s')}`,
        [runId],
      );
      if (held.rowCount) throw new ConflictException(SOURCE_HELD);
      const { rows: active } = await c.query<{ id: string; status: string; since: Date }>(
        `SELECT id, status, created_at AS since FROM proposal_comparisons WHERE run_id = $1 AND status IN ('queued', 'running') ORDER BY id`,
        [runId],
      );
      if (active.some((a) => a.status === 'running' || at.getTime() - a.since.getTime() <= SEND_AGAIN_AFTER_MS)) throw new ConflictException(ALREADY_LOOKING);
      if (active.length > 0) {
        const lost = await this.withoutJob(c, active.map((a) => a.id));
        if (lost.length === 0) throw new ConflictException(ALREADY_LOOKING);
        return lost;
      }
      const created = await createComparisons(c, { runId, requestedBy: actorUserId, at });
      if (created.length === 0) throw new ConflictException(TOO_FEW);
      return created;
    });
    if (!(await this.extraction.sendComparisons(ids))) throw new ServiceUnavailableException('The search for repeats could not be queued. Try again shortly.');
    return this.extraction.getRun(runId);
  }

  /**
   * Keeps one proposal of a group, as it is or with a combined wording, and rejects the others as its repeats: all of it or
   * nothing. The kept one stays waiting; nothing is authorised. `actedAs` marks what the Project Manager rejected as such.
   */
  async settle(place: GroupPlace, body: Record<string, unknown>, actorUserId: string, actedAs: 'pm' | null) {
    const { runId, groupId } = place;
    const { sourceVersionId, keep } = body;
    const seen = readMembers(body.members);
    const combined = body.combined ?? null;
    if (combined !== null && !isObject(combined)) throw new BadRequestException('combined must hold the wording to save');
    refuseSecretsIn(combined);
    const at = this.now();
    await this.onOpenGroup(place, async (c) => {
      const stored = (await c.query<{ id: string }>(`SELECT item_id AS id FROM proposal_group_items WHERE group_id = $1`, [groupId])).rows.map((r) => r.id);
      await c.query(`SELECT 1 FROM change_requests WHERE target_kind = 'extraction_item' AND target_id = ANY($1::uuid[]) AND status = 'pending' ORDER BY id FOR UPDATE`, [stored]);
      await c.query(`SELECT 1 FROM extraction_items WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [stored]);
      // Read after the locks, so what was corrected, decided or sent for authorisation while we waited is seen.
      const waiting = await waitingItems(c, runId);
      const group = (await openGroups(c, runId, waiting)).find((g) => g.id === groupId);
      const members = waiting.filter((i) => group?.memberIds.includes(i.id));
      if (!group || seen.size !== members.length || members.some((m) => seen.get(m.id) !== m.editId)) throw new ConflictException(GROUP_CHANGED);
      const kept = members.find((m) => m.id === keep);
      if (!kept) throw new BadRequestException('keep must be one of the proposals of the group');
      if (combined && !kept.located) throw new BadRequestException('A combined wording must be based on a passage that was found in the notes');
      if (combined && !group.combined) throw new ConflictException(GROUP_CHANGED);

      const corrected =
        combined !== null &&
        (await this.extraction.editInTx(
          c, runId, kept.id,
          {
            sourceVersionId, text: combined.text, owner: combined.owner, due: combined.due,
            ...(await this.datesOf(c, combined, kept)),
          },
          actorUserId, at, members.length,
        ));
      // As the review screen numbers its cards: held proposals are left out.
      const { rows } = await c.query<{ no: number }>(
        `SELECT count(*)::int AS no FROM extraction_items i WHERE i.run_id = $1 AND ${notHeldSql('i')} AND i.position <= (SELECT position FROM extraction_items WHERE id = $2)`,
        [runId, kept.id],
      );
      const others = members.filter((m) => m !== kept);
      for (const m of others) await this.extraction.rejectInTx(c, runId, m.id, { sourceVersionId, reason: `Repeat of proposal ${rows[0].no}.` }, actorUserId, at, actedAs);
      await c.query(`UPDATE proposal_groups SET status = 'settled', kept_item_id = $2, closed_by = $3, closed_at = $4 WHERE id = $1`, [groupId, kept.id, actorUserId, at]);
      await writeAudit(c, {
        at,
        action: 'proposal.group_settled',
        actorUserId,
        subjectType: 'extraction_run',
        subjectId: runId,
        detail: { runId, groupId, keptItemId: kept.id, rejected: others.length, ...(corrected ? { combinedFrom: members.length } : {}) },
      });
    });
    return this.extraction.getRun(runId);
  }

  /**
   * Takes one proposal out of a group, or ends the group as not repeats. Only the members' own marks keep proposals apart in
   * a later comparison, so ending the group marks all of them; a group that ends with one member left marks nobody more.
   */
  async separate(place: GroupPlace, body: Record<string, unknown>, actorUserId: string) {
    const { runId, groupId } = place;
    const all = body.all === true;
    if (all ? body.itemId !== undefined : typeof body.itemId !== 'string') throw new BadRequestException('Give itemId, or all: true');
    const at = this.now();
    await this.onOpenGroup(place, async (c) => {
      const group = (await openGroups(c, runId, await waitingItems(c, runId))).find((g) => g.id === groupId);
      if (!group || (!all && !group.memberIds.includes(body.itemId as string))) throw new ConflictException(GROUP_CHANGED);
      const marked = await c.query(
        `UPDATE proposal_group_items SET separated_by = $2, separated_at = $3 WHERE group_id = $1 AND separated_at IS NULL AND ($4::uuid IS NULL OR item_id = $4)`,
        [groupId, actorUserId, at, all ? null : body.itemId],
      );
      const left = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM proposal_group_items WHERE group_id = $1 AND separated_at IS NULL`, [groupId])).rows[0].n;
      if (left < 2) await c.query(`UPDATE proposal_groups SET status = 'ended' WHERE id = $1`, [groupId]);
      await writeAudit(c, {
        at,
        action: 'proposal.group_separated',
        actorUserId,
        subjectType: 'extraction_run',
        subjectId: runId,
        detail: { runId, groupId, ...(all ? {} : { itemId: body.itemId }), separated: marked.rowCount, ended: left < 2 },
      });
    });
    return this.extraction.getRun(runId);
  }

  /**
   * The date fields of a combined wording. Left out, they keep the reviewer's earlier ones, as in any correction; but with
   * another due than the one in force those are cleared, or they would win over the due that was shown. The AI's event, which
   * they had set aside, does not come back.
   */
  private async datesOf(c: PoolClient, combined: Record<string, unknown>, kept: WaitingItem) {
    const { dueEarliest, dueLatest, dueEvent, ignoreModelEvent } = combined;
    const given = { dueEarliest, dueLatest, dueEvent, ignoreModelEvent };
    const due = typeof combined.due === 'string' ? combined.due.trim() || null : null;
    if (kept.editId === null || due === kept.due || Object.values(given).some((v) => v !== undefined)) return given;
    const { rows } = await c.query<{ ignore: boolean }>(`SELECT ignore_model_event OR due_earliest IS NOT NULL OR due_event IS NOT NULL AS ignore FROM extraction_item_edits WHERE id = $1`, [kept.editId]);
    return { dueEarliest: null, dueLatest: null, dueEvent: null, ignoreModelEvent: rows[0].ignore };
  }

  /** Those of the comparisons without a live job: the rule by which AnalysisTick ends stalled ones. */
  private async withoutJob(c: PoolClient, ids: string[]): Promise<string[]> {
    // Without a pg-boss schema (no queue has ever started) there is no job to find.
    if (!(await c.query(`SELECT to_regclass('${BOSS_SCHEMA}.job') IS NOT NULL AS ok`)).rows[0].ok) return ids;
    const { rows } = await c.query<{ id: string }>(
      `SELECT singleton_key AS id FROM ${BOSS_SCHEMA}.job WHERE name = '${QUEUES.ai}' AND singleton_key = ANY($1::text[]) AND state IN ('created', 'retry', 'active')`,
      [ids],
    );
    const live = new Set(rows.map((r) => r.id));
    return ids.filter((id) => !live.has(id));
  }

  /** `work` with the group open and locked, in the lock order of ComparisonRunner.save. */
  private onOpenGroup(place: GroupPlace, work: (c: PoolClient) => Promise<void>): Promise<void> {
    return this.inTransaction(async (c) => {
      await shareSweeps(c, place.projectId);
      const group = (await c.query<{ status: string }>(`SELECT status FROM proposal_groups WHERE id = $1 AND run_id = $2 FOR UPDATE`, [place.groupId, place.runId])).rows[0];
      if (!group) throw new NotFoundException();
      if (group.status !== 'open') throw new ConflictException(GROUP_CHANGED);
      await work(c);
    });
  }

  private async inTransaction<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await work(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
