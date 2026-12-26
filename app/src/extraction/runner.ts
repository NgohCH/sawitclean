import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import type { Clock } from '../auth/tokens';
import { type MembershipRow, effectiveRoles, todayUtc8 } from '../projects/membership';
import { type ProjectStatus, decide } from '../projects/matrix';
import { uuidv7 } from '../common/uuid7';
import type { SpendService } from '../spend/spend.service';
import { findCredentials } from './credentials';
import { type GuardedDeps, WAITING_FOR_PLACE, guardedAiCall, markStaleReservations } from '../ai/guarded-call';
import type { ModelAnswer } from './model';
import { type Part, SMALLEST_SPLIT, mergeParts, partInput, planParts, splitPart, wholePart } from './parts';
import { type StoredPart, dropParts, hasParts, insertParts, keepAnswer, liveParts, saveFromParts, saveProposals, setBackForNext } from './parts-store';
import type { ModelClientFactory } from '../ai/client-factory';
import { effectivePolicy } from '../ai/policy';
import { sourceRestrictedSql } from '../ai/restricted';
import type { ProtectedKey } from '../quarantine/protected-key';
import { DISCUSSION_PREAMBLE, EXTRACTION_SYSTEM_PROMPT, MAX_OUTPUT_TOKENS, partPreamble } from './prompt';
import { type Span, loadSpans } from '../analysis/transcript';
import { type KainowReporter, type OwnedText, messagesOfVersions, reportOwned } from '../quarantine/kainow-report';
import { HELD_DURING_RUN, sweepMarkSql, sweptSince } from '../quarantine/sweep-lock';

export const OPEN_STATES: ProjectStatus[] = ['draft', 'planned', 'active'];

/** `next`: one part of a long text is done; the run is queued and the worker sends its job again at once for the next part. */
export type RunOutcome = 'succeeded' | 'failed' | 'blocked' | 'retry' | 'skipped' | 'next';

/** What a runner reads from its job: `resume` is the attempt number already counted when the job waited for an AI place. */
export interface RunJob {
  resume?: number;
}

/**
 * The claim of one attempt, shared by the runners (spec 6.6): the request row's `attempts` is the counter. It goes up by
 * one in the statement that sets the row running, unless the job resumes that same attempt after waiting for an AI place.
 */
export const CLAIM_ATTEMPTS_SQL = `attempts = CASE WHEN $2::int = attempts THEN attempts ELSE attempts + 1 END`;

/** Whether `attemptNo` is the project's last attempt now (its effective attempts, spec 6.6). */
export async function isLastAttempt(pool: Pool, projectId: string | null, attemptNo: number): Promise<boolean> {
  if (!projectId) return true;
  return attemptNo >= (await effectivePolicy(pool, projectId)).maxAttempts;
}

/** The failure code of a run or request blocked at start because its source was deleted (history spec 4.2). */
export const SOURCE_DELETED = 'source_deleted';

export interface RunnerDeps {
  pool: Pool;
  spend: SpendService;
  /** Builds the client for each attempt's chosen connection, with its decrypted key (spec 6.3). */
  factory: ModelClientFactory;
  /** The protected key that opens the connections' keys; without it requests end blocked protected_key_missing. */
  key: ProtectedKey | null;
  /** Waiting for a free AI place; tests shorten it (spec 6.5). */
  slotWait?: GuardedDeps['slotWait'];
  clock: Clock;
  log?: (message: string) => void;
  /** Opens a quarantine case on the item holding a secret found in stored text (history spec 7.1); without it the run only blocks. */
  quarantine?: KainowReporter;
}

interface RunRow {
  id: string;
  status: string;
  source_version_id: string;
  source_id: string;
  project_id: string | null;
  requested_by: string | null;
  /** 'discussion' for a stored transcript of a project discussion; 'notes' and 'minutes' are read as notes. */
  source_kind: string;
  /** 'deleted' once the source was deleted while the run waited (history spec 4.2). */
  source_status: string;
  /** The source is held in a quarantine case (history spec 7.2). */
  source_held: boolean;
  /** 'discussion' only for a run made by the analysis runner, which has already rechecked the requester. */
  trigger: string;
  user_status: string;
  user_role: string;
  text: string;
  /** The stored hash of `text`, read in the same statement: parts cut from another text are not used. */
  text_sha256: string;
  /** The project's sweep marker, read in the same statement as `text` (history spec 7.4; final review C1). */
  sweep_mark: string;
  /** The text is restricted material (spec 6.3), read in the same statement as `text`. */
  restricted: boolean;
}

/**
 * Runs one extraction. Every request to the AI goes through the spend cap: reserve before sending,
 * settle from reported usage afterwards, and keep the full estimate counted whenever the outcome
 * is unknown. Safe to call again for the same run after a crash or a retry.
 *
 * A long text is read in parts, one part a call (extraction/parts.ts): each part is an AI request of its own, its answer is
 * kept, and the proposals are saved together when no part is left. `extraction_runs.attempts` counts the current part's tries.
 */
export class ExtractionRunner {
  constructor(private readonly d: RunnerDeps) {}

  /**
   * The same project rule as when the run was requested, checked again now: roles Active today, project open.
   * A discussion run is a participant's request and has been rechecked against the thread's audience by the analysis runner
   * just before this point, so here only the project state counts.
   */
  private async mayStillRun(run: RunRow): Promise<boolean> {
    const p = await this.d.pool.query<{ project_id: string | null; status: ProjectStatus | null }>(
      `SELECT s.project_id, p.status FROM source_versions v JOIN sources s ON s.id = v.source_id
         LEFT JOIN projects p ON p.id = s.project_id WHERE v.id = $1`,
      [run.source_version_id],
    );
    const project = p.rows[0];
    if (!project?.project_id || !project.status) return false;
    // An automatic run has no requester to recheck: it runs while the project is open.
    if (run.requested_by === null || run.trigger === 'discussion') return OPEN_STATES.includes(project.status);
    const requester = run.requested_by;
    const m = await this.d.pool.query<MembershipRow>(
      `SELECT user_id AS "userId", role, to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn",
              revoked_at AS "revokedAt", held_at AS "heldAt", restored_at AS "restoredAt"
         FROM memberships WHERE project_id = $1 AND user_id = $2`,
      [project.project_id, requester],
    );
    const roles = effectiveRoles(m.rows, requester, todayUtc8(this.d.clock()));
    return decide({ action: 'extraction.run', roles, status: project.status }).allowed;
  }

  async process(runId: string, job: RunJob = {}): Promise<RunOutcome | 'wait'> {
    const { pool, spend } = this.d;
    const { rows } = await pool.query<RunRow>(
      `SELECT r.id, r.status, r.source_version_id, s.id AS source_id, s.project_id, r.requested_by, r.trigger, s.kind AS source_kind, s.status AS source_status, s.held_case_id IS NOT NULL AS source_held,
              u.status AS user_status, u.role AS user_role,
              v.text_content AS text, v.text_sha256, ${sweepMarkSql('s.project_id')} AS sweep_mark, ${sourceRestrictedSql('s')} AS restricted
         FROM extraction_runs r
         JOIN source_versions v ON v.id = r.source_version_id
         JOIN sources s ON s.id = v.source_id
         LEFT JOIN users u ON u.id = r.requested_by
        WHERE r.id = $1`,
      [runId],
    );
    const run = rows[0];
    if (!run || run.status === 'succeeded' || run.status === 'failed' || run.status === 'blocked') {
      return 'skipped';
    }

    const claimed = await pool.query<{ attempts: number }>(
      `UPDATE extraction_runs SET status = 'running', ${CLAIM_ATTEMPTS_SQL}, started_at = COALESCE(started_at, $3),
              failure_detail = NULLIF(failure_detail, $4)
        WHERE id = $1 AND status IN ('queued', 'running') RETURNING attempts`,
      [runId, job.resume ?? null, this.d.clock(), WAITING_FOR_PLACE],
    );
    if (claimed.rowCount === 0) return 'skipped';
    const attemptNo = claimed.rows[0].attempts;

    const stored = await liveParts(pool, runId);
    await markStaleReservations(pool, spend, stored.find((p) => p.status === 'waiting')?.id ?? runId, attemptNo);

    // A source deleted while the run waited is never sent (history spec 4.2): no AI call, no charge.
    if (run.source_status === 'deleted') {
      return this.finish(run, 'blocked', SOURCE_DELETED, 'The source was deleted, so the extraction did not run.');
    }
    // Nor is a source held for a suspected credential (history spec 7.2).
    if (run.source_held) {
      return this.finish(run, 'blocked', 'held', 'The source is held for a suspected credential, so the extraction did not run.');
    }
    // The person may have been disabled, or lost the right in the note's project, since they asked (A11).
    // Automatic runs (no requester) recheck the project state only.
    if (run.requested_by !== null && run.user_status !== 'active') {
      return this.finish(run, 'blocked', 'requester_not_allowed', 'The person who asked is no longer allowed to run extractions.');
    }
    if (!(await this.mayStillRun(run))) {
      // An automatic run has no person to name: it only needs the project to be open.
      return run.requested_by === null
        ? this.finish(run, 'blocked', 'project_not_open', 'The project is no longer open, so the automatic analysis did not run.')
        : this.finish(run, 'blocked', 'requester_not_allowed', 'The person who asked is no longer allowed to run extractions.');
    }

    const findings = findCredentials(run.text);
    if (findings.length > 0) {
      // A secret in stored text: Kainow opens the case itself on the owning item, then blocks as before (history spec 7.1).
      await this.reportStored(run);
      const kinds = findings.map((f) => `${f.pattern} (${f.count})`).join(', ');
      return this.finish(
        run,
        'blocked',
        'credential_detected',
        `Not sent to the AI: the notes appear to contain ${kinds}. Remove it and upload the notes as a new version.`,
      );
    }


    const discussion = run.source_kind === 'discussion';
    const spans = discussion ? await loadSpans(pool, run.source_version_id) : null;
    const parts = await this.partsOf(run, stored, spans);
    if (parts === 'skipped') return 'skipped';
    const reading = parts?.findIndex((p) => p.status === 'waiting') ?? -1;
    // Every part is read (the last job stopped before the proposals were saved): only saving is left, with no AI request.
    if (parts && reading === -1) return this.saveParts(run, attemptNo);
    const part: Part = parts ? parts[reading] : wholePart(run.text, spans);
    const user = partInput(run.text, part, spans);
    const prompt = discussion ? `${DISCUSSION_PREAMBLE} ${EXTRACTION_SYSTEM_PROMPT}` : EXTRACTION_SYSTEM_PROMPT;
    const system = parts ? `${partPreamble(reading + 1, parts.length)} ${prompt}` : prompt;
    const outcome = await guardedAiCall(
      { pool, spend, clock: this.d.clock, log: this.d.log, key: this.d.key, factory: this.d.factory, slotWait: this.d.slotWait },
      {
        requestId: parts ? parts[reading].id : runId,
        attemptNo,
        purpose: discussion ? 'discussion_analysis' : 'extraction',
        actorUserId: run.requested_by,
        // mayStillRun above refuses a run whose source has no project.
        projectId: run.project_id as string,
        // Worked out again at every attempt: an audience may have been narrowed while the run waited.
        carriesRestricted: run.restricted !== false,
        promptBytes: Buffer.byteLength(system, 'utf8') + Buffer.byteLength(user, 'utf8'),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        splitTooLong: part.end - part.start > SMALLEST_SPLIT,
        call: (client, modelId, timeoutMs) =>
          client.extract({
            modelId,
            system,
            user,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            timeoutMs,
          }),
      },
    );
    // No AI place was free: nothing was reserved or sent, and the worker sends the job again with `resume`.
    if (outcome.kind === 'wait') return this.waiting(run);
    if (outcome.kind === 'retry') return this.requeue(run);
    if (outcome.kind === 'too_long') return this.splitInTwo(run, part, parts ? parts[reading].id : null, spans);
    if (outcome.kind !== 'ok') return this.finish(run, outcome.kind, outcome.code, outcome.detail);
    try {
      const { meetingDate, items } = outcome.value;
      const saved = parts ? await this.keepPart(run, parts[reading].id, outcome.modelId, { meetingDate, items }) : await this.saveItems(run, outcome.modelId, outcome.value, spans);
      if (saved === 'read') return this.saveParts(run, attemptNo);
      if (saved !== 'swept') return saved;
      // A report swept this project while the AI call ran: nothing was saved. Asked again, the run reads the cleaned
      // text (or finds its source held and blocks); on its last attempt it ends blocked (C1).
      if (!(await isLastAttempt(pool, run.project_id, attemptNo))) return this.requeue(run);
      return this.finish(run, 'blocked', HELD_DURING_RUN.code, HELD_DURING_RUN.detail);
    } catch (err) {
      return this.savingFailed(run, attemptNo, err);
    }
  }

  /** The cost is already settled; saving failed, so the run is retried or ends as an internal error. */
  private async savingFailed(run: RunRow, attemptNo: number, err: unknown): Promise<RunOutcome> {
    this.d.log?.(`extraction ${run.id}: unexpected error: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    if (!(await isLastAttempt(this.d.pool, run.project_id, attemptNo))) return this.requeue(run);
    return this.finish(run, 'failed', 'internal_error', `An unexpected error stopped the ${run.source_kind === 'discussion' ? 'analysis' : 'extraction'}.`);
  }

  /**
   * The parts this run is read in, in the order of the text, or null when it is read whole. Cut on the first call for a
   * long text, and again when the text was cleaned of a secret since: the places and answers no longer fit it.
   */
  private async partsOf(run: RunRow, stored: StoredPart[], spans: Span[] | null): Promise<StoredPart[] | null | 'skipped'> {
    if (stored.length > 0 && stored.every((p) => p.textSha256 === run.text_sha256)) return stored;
    const plan = planParts(run.text, spans);
    // Once a run has parts, its own id is spent as a request id: from then on it always reads parts, be it a single one.
    if (plan.length === 1 && stored.length === 0 && !(await hasParts(this.d.pool, run.id))) return null;
    const done = await this.whileLive(run, async (client) => {
      await dropParts(client, run.id);
      await insertParts(client, run.id, plan, run.text_sha256, this.d.clock());
    });
    return done ? liveParts(this.d.pool, run.id) : 'skipped';
  }

  /** The answer was too long for one request: two halves take the part's place. The call is paid for and not made again. */
  private async splitInTwo(run: RunRow, part: Part, partId: string | null, spans: Span[] | null): Promise<RunOutcome> {
    const halves = splitPart(run.text, part, spans);
    if (!halves) throw new Error(`extraction ${run.id}: a part of ${part.end - part.start} characters cannot be split`);
    const done = await this.whileLive(run, async (client) => {
      if (partId) await client.query(`UPDATE extraction_parts SET status = 'split', finished_at = $2 WHERE id = $1`, [partId, this.d.clock()]);
      await insertParts(client, run.id, halves, run.text_sha256, this.d.clock());
      await setBackForNext(client, run.id);
    });
    return done ? 'next' : 'skipped';
  }

  /** Keeps one part's answer. 'read' when it was the last. 'swept' as for saveItems: nothing is kept. */
  private async keepPart(run: RunRow, partId: string, modelId: string, answer: ModelAnswer): Promise<'next' | 'read' | 'swept' | 'skipped'> {
    let swept = false;
    let left = 0;
    const done = await this.whileLive(run, async (client) => {
      left = await keepAnswer(client, { runId: run.id, partId, modelId, answer, at: this.d.clock() });
      await setBackForNext(client, run.id);
    }, async (client) => (swept = run.project_id !== null && (await sweptSince(client, run.project_id, run.sweep_mark))));
    if (swept) return 'swept';
    if (!done) return 'skipped';
    return left > 0 ? 'next' : 'read';
  }

  /** Every part is read: their proposals are saved together, from the text and the answers as they are now. */
  private async saveParts(run: RunRow, attemptNo: number): Promise<RunOutcome> {
    try {
      const client = await this.d.pool.connect();
      try {
        await client.query('BEGIN');
        const saved = await saveFromParts(client, { runId: run.id, projectId: run.project_id as string, actorUserId: run.requested_by, at: this.d.clock(), from: ['queued', 'running'] });
        await client.query(saved === 'saved' ? 'COMMIT' : 'ROLLBACK');
        if (saved === 'saved') return 'succeeded';
        if (saved === 'not_live') return 'skipped';
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
      // The note was held, deleted or cleaned a moment ago: the next call checks it again and says so, or reads the clean text.
      return this.requeue(run);
    } catch (err) {
      return this.savingFailed(run, attemptNo, err);
    }
  }

  /** `work` in a transaction that holds the run, only while it is waiting or running (a run ended meanwhile is left as it is). `stop` comes first. */
  private async whileLive(run: RunRow, work: (client: PoolClient) => Promise<void>, stop?: (client: PoolClient) => Promise<boolean>): Promise<boolean> {
    const client = await this.d.pool.connect();
    try {
      await client.query('BEGIN');
      const go = !(await stop?.(client)) && (await client.query(`SELECT 1 FROM extraction_runs WHERE id = $1 AND status IN ('queued', 'running') FOR UPDATE`, [run.id])).rowCount === 1;
      if (go) await work(client);
      await client.query(go ? 'COMMIT' : 'ROLLBACK');
      return go;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Notes and minutes: the source owns its text. A stored discussion transcript: each message whose body holds a match
   * owns it, found through the transcript's spans (the transcript itself is not an item). No transaction is open here.
   */
  private async reportStored(run: RunRow): Promise<void> {
    let owned: OwnedText[];
    if (run.source_kind === 'discussion') {
      const spans = await loadSpans(this.d.pool, run.source_version_id);
      owned = await messagesOfVersions(this.d.pool, spans.map((s) => ({ messageVersionId: s.messageVersionId, text: run.text.slice(s.bodyStart, s.bodyEnd) })));
    } else {
      owned = [{ kind: 'source', id: run.source_id, text: run.text }];
    }
    await reportOwned(this.d.quarantine, run.project_id, owned, this.d.log);
  }

  /** Back to queued, showing that it waits for a free AI place; the attempt stays counted for the resumed job. */
  private async waiting(run: RunRow): Promise<'wait'> {
    await this.d.pool.query(`UPDATE extraction_runs SET status = 'queued', failure_detail = $2 WHERE id = $1 AND status IN ('queued', 'running')`, [run.id, WAITING_FOR_PLACE]);
    return 'wait';
  }

  private async requeue(run: RunRow): Promise<RunOutcome> {
    await this.d.pool.query(`UPDATE extraction_runs SET status = 'queued' WHERE id = $1 AND status IN ('queued', 'running')`, [run.id]);
    return 'retry';
  }

  /**
   * 'swept' when a report swept or held something in the project since the text was read: nothing is saved, since the
   * answer may repeat text the sweep has since cleaned (C1). Checked first, under the project's sweep lock (shared).
   */
  private async saveItems(run: RunRow, modelId: string, answer: ModelAnswer, spans: Span[] | null): Promise<RunOutcome | 'swept'> {
    let swept = false;
    const done = await this.whileLive(run, async (client) => {
      const merged = mergeParts(run.text, [{ ...wholePart(run.text, spans), answer }], spans);
      await saveProposals(client, { runId: run.id, sourceVersionId: run.source_version_id, actorUserId: run.requested_by, at: this.d.clock(), modelId, discussion: spans !== null, merged });
    }, async (client) => (swept = run.project_id !== null && (await sweptSince(client, run.project_id, run.sweep_mark))));
    return swept ? 'swept' : done ? 'succeeded' : 'skipped';
  }

  private async finish(run: RunRow, status: 'failed' | 'blocked', code: string, detail: string): Promise<RunOutcome> {
    const at = this.d.clock();
    const client = await this.d.pool.connect();
    try {
      await client.query('BEGIN');
      const done = await client.query(
        `UPDATE extraction_runs SET status = $2, failure_code = $3, failure_detail = $4, finished_at = $5 WHERE id = $1 AND status IN ('queued', 'running')`,
        [run.id, status, code, detail, at],
      );
      if (done.rowCount === 0) {
        await client.query('ROLLBACK');
        return 'skipped';
      }
      await this.audit(client, run, status, { failureCode: code });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    return status;
  }

  private audit(client: PoolClient, run: RunRow, status: string, extra: Record<string, unknown>): Promise<void> {
    return writeAudit(client, {
      at: this.d.clock(),
      action: 'extraction.finished',
      actorUserId: run.requested_by,
      subjectType: 'extraction_run',
      subjectId: run.id,
      detail: { status, sourceVersionId: run.source_version_id, ...extra },
    });
  }
}
