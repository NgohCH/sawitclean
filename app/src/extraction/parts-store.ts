import type { Pool, PoolClient } from 'pg';
import { loadSpans } from '../analysis/transcript';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';
import { shareSweeps } from '../quarantine/sweep-lock';
import { createComparisons } from './comparison-runner';
import type { ModelAnswer } from './model';
import { type Part, mergeParts } from './parts';
import { AUTO_COMPARE_FROM } from './repeats';

/** The stored parts of a run (migration 0069) and the saving of a run's proposals, whole or from its parts. */

export interface StoredPart extends Part {
  /** Also the request id of this part's AI spending. */
  id: string;
  status: 'waiting' | 'done';
  textSha256: string;
  answer: ModelAnswer | null;
}

type Db = Pick<Pool, 'query'>;

/** The parts the run is read in now, in the order of the text; none for a run that is read whole. */
export async function liveParts(db: Db, runId: string): Promise<StoredPart[]> {
  const { rows } = await db.query<StoredPart>(
    `SELECT id, overlap_start AS "overlapStart", text_start AS start, text_end AS "end", status, text_sha256 AS "textSha256", answer
       FROM extraction_parts WHERE run_id = $1 AND status IN ('waiting', 'done') ORDER BY text_start`,
    [runId],
  );
  return rows;
}

/** Whether the run was ever read in parts. */
export const hasParts = async (db: Db, runId: string): Promise<boolean> => ((await db.query(`SELECT 1 FROM extraction_parts WHERE run_id = $1 LIMIT 1`, [runId])).rowCount ?? 0) > 0;

export async function insertParts(client: PoolClient, runId: string, parts: Part[], textSha256: string, at: Date): Promise<void> {
  for (const p of parts) {
    await client.query(
      `INSERT INTO extraction_parts (id, run_id, overlap_start, text_start, text_end, text_sha256, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [uuidv7(at.getTime()), runId, p.overlapStart, p.start, p.end, textSha256, at],
    );
  }
}

/** The run's parts and their kept answers no longer count (the text changed). Their rows stay, for the spending made on them. */
export async function dropParts(client: PoolClient, runId: string): Promise<void> {
  await client.query(`UPDATE extraction_parts SET status = 'replaced', answer = NULL WHERE run_id = $1 AND status IN ('waiting', 'done')`, [runId]);
}

/** Keeps a part's answer; the run names every model that answered so far. Returns how many parts are left to read. */
export async function keepAnswer(client: PoolClient, k: { runId: string; partId: string; modelId: string; answer: ModelAnswer; at: Date }): Promise<number> {
  const done = await client.query(`UPDATE extraction_parts SET status = 'done', answer = $2::jsonb, model_id = $3, finished_at = $4 WHERE id = $1 AND status = 'waiting'`, [
    k.partId, JSON.stringify(k.answer), k.modelId, k.at,
  ]);
  if (done.rowCount !== 1) throw new Error(`extraction ${k.runId}: part ${k.partId} was not waiting`);
  await client.query(
    `UPDATE extraction_runs SET model_id = (SELECT string_agg(DISTINCT model_id, ', ') FROM extraction_parts WHERE run_id = $1 AND status = 'done') WHERE id = $1`,
    [k.runId],
  );
  return (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM extraction_parts WHERE run_id = $1 AND status = 'waiting'`, [k.runId])).rows[0].n;
}

/** Queued for the next part, whose tries start from nothing; the same on the analysis run that asked for it, if one did. */
export async function setBackForNext(client: PoolClient, runId: string): Promise<void> {
  await client.query(`UPDATE extraction_runs SET status = 'queued', attempts = 0 WHERE id = $1`, [runId]);
  await client.query(`UPDATE analysis_runs SET attempts = 0 WHERE extraction_run_id = $1 AND status IN ('queued', 'running')`, [runId]);
}

interface Saving {
  runId: string;
  sourceVersionId: string;
  /** Who the audit trail names: who asked, or who chose to review an unfinished run; null for an automatic run. */
  actorUserId: string | null;
  at: Date;
  modelId: string | null;
  discussion: boolean;
  merged: ReturnType<typeof mergeParts>;
  /** How much of the text the proposals come from, for a run read in parts. */
  parts?: { done: number; total: number };
}

/**
 * Writes the proposals and ends the run as succeeded, with its audit event. The caller holds the run and the sweep lock.
 * A long list also gets its comparisons (unstartedComparisons); the caller's side sends their jobs after the commit.
 */
export async function saveProposals(client: PoolClient, s: Saving): Promise<void> {
  const { items, repeated, meetingDate } = s.merged;
  for (const [position, item] of items.entries()) {
    await client.query(
      `INSERT INTO extraction_items
         (id, run_id, source_version_id, position, kind, text, owner, due, quote, quote_start, quote_end, quote_matches, created_at,
          due_event, alternatives)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        uuidv7(s.at.getTime()), s.runId, s.sourceVersionId, position, item.kind, item.text, item.owner, item.due,
        item.source_quote, item.start, item.end, item.matches, s.at,
        item.due_event, item.alternatives,
      ],
    );
  }
  const unlocated = items.filter((i) => i.matches === 0).length;
  await client.query(
    `UPDATE extraction_runs
        SET status = 'succeeded', model_id = $2, item_count = $3, unlocated_count = $4, finished_at = $5,
            failure_code = NULL, failure_detail = NULL, meeting_date = $6
      WHERE id = $1`,
    [s.runId, s.modelId, items.length, unlocated, s.at, meetingDate],
  );
  if (s.discussion) await client.query(`UPDATE analysis_runs SET repeated_count = $2 WHERE extraction_run_id = $1`, [s.runId, repeated]);
  await writeAudit(client, {
    at: s.at,
    action: 'extraction.finished',
    actorUserId: s.actorUserId,
    subjectType: 'extraction_run',
    subjectId: s.runId,
    detail: {
      status: 'succeeded', sourceVersionId: s.sourceVersionId, items: items.length, unlocated, modelId: s.modelId,
      ...(s.discussion ? { repeated } : {}), ...(s.parts ? { partsRead: s.parts.done, partsTotal: s.parts.total } : {}),
    },
  });
  if (items.length >= AUTO_COMPARE_FROM) await createComparisons(client, { runId: s.runId, requestedBy: s.actorUserId, at: s.at });
}

/**
 * Saves the proposals of the parts read so far, inside the caller's transaction. The sweep lock is taken (shared) before
 * anything is read, so the text and the answers are as clean as each other. Anything but 'saved' wrote nothing:
 * 'not_live' the run is in another state than `from`, 'unusable' the note is held, deleted or its text changed since it
 * was cut, 'nothing' no part has been read.
 */
export async function saveFromParts(
  client: PoolClient,
  o: { runId: string; projectId: string; actorUserId: string | null; at: Date; from: string[] },
): Promise<'saved' | 'not_live' | 'unusable' | 'nothing'> {
  await shareSweeps(client, o.projectId);
  const run = (
    await client.query<{ version: string; model: string | null }>(
      `SELECT source_version_id AS version, model_id AS model FROM extraction_runs WHERE id = $1 AND status = ANY($2::text[]) FOR UPDATE`,
      [o.runId, o.from],
    )
  ).rows[0];
  if (!run) return 'not_live';
  const source = (
    await client.query<{ text: string; sha: string; kind: string; usable: boolean }>(
      `SELECT v.text_content AS text, v.text_sha256 AS sha, s.kind, s.status <> 'deleted' AND s.held_case_id IS NULL AS usable
         FROM source_versions v JOIN sources s ON s.id = v.source_id WHERE v.id = $1`,
      [run.version],
    )
  ).rows[0];
  const parts = await liveParts(client, o.runId);
  if (!source.usable || parts.some((p) => p.textSha256 !== source.sha)) return 'unusable';
  const read = parts.flatMap((p) => (p.answer ? [{ ...p, answer: p.answer }] : []));
  if (read.length === 0) return 'nothing';
  const discussion = source.kind === 'discussion';
  const merged = mergeParts(source.text, read, discussion ? await loadSpans(client, run.version) : null);
  await saveProposals(client, {
    runId: o.runId, sourceVersionId: run.version, actorUserId: o.actorUserId, at: o.at, modelId: run.model, discussion, merged,
    parts: { done: read.length, total: parts.length },
  });
  await client.query(`UPDATE extraction_parts SET answer = NULL WHERE run_id = $1`, [o.runId]);
  return 'saved';
}
