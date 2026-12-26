import type { Pool } from 'pg';
import type { WaitingItem } from './comparison-runner';
import type { ItemKind } from './model';
import { anchorOf } from './repeats';

/** Reading the groups of repeated proposals of a run, as the review screen shows them. */

type Db = Pick<Pool, 'query'>;

export interface OpenGroup {
  id: string;
  kind: ItemKind;
  /** How the group was found: by the AI, or by its wording alone. A run can hold both. */
  method: 'ai' | 'wording';
  mayDisagree: boolean;
  /** Those still waiting, in the order of the list. */
  memberIds: string[];
  /** The member a combined wording is saved on unless the reviewer picks another. */
  anchorId: string | null;
  combined: { text: string; owner: string | null; due: string | null } | null;
}

export interface ComparisonState {
  state: 'none' | 'looking' | 'done';
  method: 'ai' | 'wording' | null;
  /** Why the AI did not compare, in words that follow "Compared by wording only: ". */
  note: string | null;
  /** Whether the latest search found any repeats, whatever became of its groups since. */
  found: boolean;
}

/**
 * The open groups with two or more members among `waiting` (the run's waiting proposals now), at their first mention. The
 * combined wording is left out as soon as it may say something that is held, was taken out or is no longer proposed.
 */
export async function openGroups(db: Db, runId: string, waiting: WaitingItem[]): Promise<OpenGroup[]> {
  const { rows } = await db.query<{
    id: string; kind: ItemKind; method: 'ai' | 'wording'; mayDisagree: boolean; text: string | null; owner: string | null; due: string | null;
    members: Array<{ id: string; editId: string | null }>; anySeparated: boolean;
  }>(
    `SELECT g.id, g.kind, c.method, g.may_disagree AS "mayDisagree", g.combined_text AS text, g.combined_owner AS owner, g.combined_due AS due,
            (SELECT COALESCE(json_agg(json_build_object('id', m.item_id, 'editId', m.edit_id)), '[]') FROM proposal_group_items m
              WHERE m.group_id = g.id AND m.separated_at IS NULL) AS members,
            EXISTS (SELECT 1 FROM proposal_group_items m WHERE m.group_id = g.id AND m.separated_at IS NOT NULL) AS "anySeparated"
       FROM proposal_groups g JOIN proposal_comparisons c ON c.id = g.comparison_id
      WHERE g.run_id = $1 AND g.status = 'open'`,
    [runId],
  );
  const groups: OpenGroup[] = [];
  for (const g of rows) {
    const compared = new Map(g.members.map((m) => [m.id, m.editId]));
    const shown = waiting.filter((i) => compared.has(i.id) && i.kind === g.kind);
    if (shown.length < 2) continue;
    const memberIds = shown.map((i) => i.id);
    const anchorId = anchorOf(memberIds, shown);
    const asCompared = !g.anySeparated && shown.length === g.members.length && shown.every((i) => i.editId === compared.get(i.id));
    groups.push({
      id: g.id, kind: g.kind, method: g.method, mayDisagree: g.mayDisagree, memberIds, anchorId,
      combined: g.text !== null && asCompared && anchorId !== null ? { text: g.text, owner: g.owner, due: g.due } : null,
    });
  }
  const place = new Map(waiting.map((i, n) => [i.id, n]));
  return groups.sort((a, b) => (place.get(a.memberIds[0]) as number) - (place.get(b.memberIds[0]) as number));
}

/**
 * By kept proposal, the ones rejected as its repeats, in the order of the list; with one that was itself kept before, also
 * those rejected as repeats of that one. One decided again since is no longer listed.
 */
export async function repeatsOfKept(db: Db, runId: string): Promise<Map<string, string[]>> {
  const { rows } = await db.query<{ kept: string; id: string }>(
    `SELECT g.kept_item_id AS kept, i.id
       FROM proposal_groups g JOIN proposal_group_items m ON m.group_id = g.id AND m.item_id <> g.kept_item_id AND m.separated_at IS NULL
       JOIN extraction_items i ON i.id = m.item_id AND i.review_status = 'rejected' AND i.reviewed_at = g.closed_at
      WHERE g.run_id = $1 AND g.status = 'settled' ORDER BY i.position`,
    [runId],
  );
  const direct = new Map<string, string[]>();
  for (const r of rows) direct.set(r.kept, [...(direct.get(r.kept) ?? []), r.id]);
  const all = new Map<string, string[]>();
  for (const kept of direct.keys()) {
    const found = new Set([kept]);
    // A set also walks what is added while it is walked, and takes each proposal once.
    for (const id of found) for (const repeat of direct.get(id) ?? []) found.add(repeat);
    all.set(kept, [...new Set(rows.map((r) => r.id))].filter((id) => id !== kept && found.has(id)));
  }
  return all;
}

/** Why the AI did not compare, by failure code. The stored detail is never shown. */
const REASON: Readonly<Record<string, string>> = {
  ai_not_set_up: 'AI is not set up for this project.',
  no_eligible_connection: 'no AI connection in this project can be used for this right now.',
  protected_key_missing: 'the protected key is not installed, so no AI key can be opened.',
  spend_not_configured: 'the AI settings have not been approved yet.',
  spend_project_not_configured: 'AI is not set up for this project.',
  spend_no_allowance: 'there is no AI allowance.',
  spend_user_no_allowance: 'the person who asked has no personal AI allowance.',
  spend_project_no_allowance: 'the project has no AI allowance.',
  spend_project_daily_no_allowance: 'the project has no daily AI allowance.',
  spend_project_user_no_allowance: 'the person who asked has no personal AI allowance in this project.',
  spend_cap_would_be_exceeded: 'the AI allowance is used up.',
  spend_user_cap_would_be_exceeded: 'the personal AI allowance of the person who asked is used up.',
  spend_project_cap_would_be_exceeded: 'the project AI allowance is used up.',
  spend_project_daily_cap_would_be_exceeded: 'the project daily AI allowance is used up.',
  spend_project_user_cap_would_be_exceeded: 'the personal AI allowance in this project of the person who asked is used up.',
  attempts_used: 'the AI did not give a usable answer.',
  bad_response: 'the AI did not give a usable answer.',
  model_rejected: 'the AI service refused the request.',
  model_unavailable: 'the AI service could not be reached.',
  queue_unavailable: 'the request could not be queued.',
  stalled: 'the request stopped without finishing.',
  restored_from_backup: 'the request ended when Kainow was restored from a backup.',
  held: 'a suspected credential was reported in this project.',
  credential_detected: 'the proposals may contain a credential, so nothing was sent to the AI.',
  nothing_to_compare: 'fewer than two of the proposals are still waiting.',
  project_not_open: 'the project is no longer open.',
  requester_not_allowed: 'the person who asked may no longer run extractions.',
  source_deleted: 'the source was deleted.',
};
const NOT_IN_DISCUSSION = 'the person who asked can no longer ask for analysis of this discussion.';
const OTHER_REASON = 'the AI could not compare the proposals.';

/** How the latest search for repeats went. A long list is compared in several requests: one the AI did not do counts first. */
export async function comparisonState(db: Db, runId: string): Promise<ComparisonState> {
  const { rows } = await db.query<{ active: boolean; method: 'ai' | 'wording' | null; code: string | null; found: boolean; discussion: boolean }>(
    `SELECT status IN ('queued', 'running') AS active, method, failure_code AS code,
            EXISTS (SELECT 1 FROM proposal_groups g JOIN proposal_comparisons o ON o.id = g.comparison_id WHERE o.run_id = c.run_id AND o.created_at = c.created_at) AS found,
            EXISTS (SELECT 1 FROM extraction_runs r JOIN source_versions v ON v.id = r.source_version_id JOIN sources s ON s.id = v.source_id WHERE r.id = c.run_id AND s.kind = 'discussion') AS discussion
       FROM proposal_comparisons c WHERE run_id = $1
      ORDER BY active DESC, created_at DESC, method IS NOT DISTINCT FROM 'ai', method NULLS LAST, id LIMIT 1`,
    [runId],
  );
  const last = rows[0];
  if (!last) return { state: 'none', method: null, note: null, found: false };
  if (last.active) return { state: 'looking', method: null, note: null, found: last.found };
  const note = last.code === 'requester_not_allowed' && last.discussion ? NOT_IN_DISCUSSION : last.code === null ? null : (REASON[last.code] ?? OTHER_REASON);
  return { state: 'done', method: last.method, note, found: last.found };
}
