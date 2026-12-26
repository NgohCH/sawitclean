/**
 * The weekly reminder of unfinished documents (guided mode, spec A2 rule 7): to the Project Manager only, on the first
 * working day of the week at 09:00 UTC+8, one per project, naming every document that is due and neither settled nor
 * waiting for approval. A run missed that day is caught up later the same week; the trigger's key keeps it to one.
 */
import type { Pool, PoolClient } from 'pg';
import { type Calendar, isWorkingDay, slotOn } from '../notifications/calendar';
import { recordTrigger, recordedKeys } from '../notifications/fire';
import { loadHolders } from '../notifications/recipients';
import { loadEffectiveMany } from '../notifications/settings';
import type { ProjectStatus } from '../projects/matrix';
import { todayUtc8 } from '../projects/membership';
import { DOCUMENTS, type DocumentKey, type GuideMode, PHASES, type Phase } from './catalogue';
import { currentPhase } from './guide-items';
import type { DocumentState } from './state';
import { loadDocumentsOf } from './store';

type Db = Pick<Pool | PoolClient, 'query'>;
export type DueDocument = { key: DocumentKey; title: string; state: 'not_started' | 'draft' };

/** The documents to finish now: their mode applies, the phase has reached them, and they are not settled or waiting. */
export function dueDocuments(input: { mode: GuideMode; phase: Phase; states: Array<{ key: DocumentKey; state: DocumentState; settled: boolean }> }): DueDocument[] {
  const reached = PHASES.indexOf(input.phase);
  return DOCUMENTS.flatMap((d) => {
    const s = input.states.find((x) => x.key === d.key);
    const applies = (input.mode === 'complete' || d.mode === 'simplified') && PHASES.indexOf(d.dueFrom) <= reached;
    return applies && s && !s.settled && (s.state === 'not_started' || s.state === 'draft') ? [{ key: d.key, title: d.title, state: s.state }] : [];
  });
}

const STATE_WORD = { not_started: 'not started', draft: 'draft' } as const;

/** "2 documents to finish: Charter (draft), Scope statement (not started)" */
export const toFinish = (due: DueDocument[]): string => `${due.length} ${due.length === 1 ? 'document' : 'documents'} to finish: ${due.map((d) => `${d.title} (${STATE_WORD[d.state]})`).join(', ')}`;
export const reminderText = (projectName: string, due: DueDocument[]): string => `${projectName}: ${toFinish(due)}`;

const DAY_MS = 86_400_000;
const shift = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The Monday of `today`'s week, and the first working day of that week; null when it has none. */
export function weekSlot(cal: Calendar, today: string): { monday: string; day: string } | null {
  const monday = shift(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  for (let i = 0; i < 7; i += 1) if (isWorkingDay(cal, shift(monday, i))) return { monday, day: shift(monday, i) };
  return null;
}

/** What is due now in each of these projects; only ordinary projects, Draft, Planned or Active, with the guide on and something due. */
export async function dueInProjects(db: Db, projectIds: string[]): Promise<Map<string, DueDocument[]>> {
  if (projectIds.length === 0) return new Map();
  const { rows } = await db.query<{ id: string; status: ProjectStatus; mode: GuideMode; phase: Phase | null }>(
    `SELECT id, status, guide_mode AS mode, guide_phase AS phase FROM projects
      WHERE id = ANY($1::uuid[]) AND guide_mode IS NOT NULL AND status IN ('draft', 'planned', 'active') AND NOT is_parent AND parent_id IS NULL`,
    [projectIds],
  );
  const out = new Map<string, DueDocument[]>();
  if (rows.length === 0) return out;
  const documents = await loadDocumentsOf(db, rows.map((p) => p.id));
  for (const p of rows) {
    const states = (documents.get(p.id) ?? []).map((d) => ({ key: d.def.key, state: d.state, settled: d.settled }));
    const charter = states.some((s) => s.key === 'charter' && s.settled);
    const due = dueDocuments({ mode: p.mode, phase: currentPhase(p.status, charter, p.phase), states });
    if (due.length > 0) out.set(p.id, due);
  }
  return out;
}

/** Whether a queued reminder is still worth sending: the person is still the active PM, and something is still due. */
export async function documentsStillDue(db: Db, projectId: string, userId: string, today: string): Promise<boolean> {
  const pm = (await loadHolders(db, projectId, today)).some((h) => h.userId === userId && h.roles.includes('pm'));
  return pm && (await dueInProjects(db, [projectId])).has(projectId);
}

/** The daily run. Returns how many reminders it recorded; one project's failure does not stop the others, and is thrown at the end. */
export async function remindDocuments(pool: Pool, now: Date): Promise<number> {
  const today = todayUtc8(now);
  const projects = (
    await pool.query<{ id: string; name: string; setAt: Date }>(
      `SELECT id, name, guide_set_at AS "setAt" FROM projects
        WHERE guide_mode IS NOT NULL AND guide_set_at IS NOT NULL AND status IN ('draft', 'planned', 'active') AND NOT is_parent AND parent_id IS NULL ORDER BY id`,
    )
  ).rows;
  const settings = await loadEffectiveMany(pool, projects.map((p) => p.id));
  const open = projects.flatMap((p) => {
    const eff = settings.get(p.id);
    const slot = eff && weekSlot(eff.cal, today);
    if (!slot) return [];
    const at = slotOn(slot.day);
    // As every notice: nothing whose time fell before the go-live time.
    if (now < at || p.setAt >= at || (eff.noticesFrom && at < eff.noticesFrom)) return [];
    return [{ ...p, at, key: `documents_due:${p.id}:${slot.monday}` }];
  });
  const done = await recordedKeys(pool, open.map((p) => p.key));
  let sent = 0;
  let failed: unknown;
  for (const p of open) {
    if (done.has(p.key)) continue;
    try {
      const due = (await dueInProjects(pool, [p.id])).get(p.id);
      if (!due) continue;
      const pm = (await loadHolders(pool, p.id, today)).find((h) => h.roles.includes('pm'));
      if (!pm) continue;
      const out = await recordTrigger(
        pool,
        {
          key: p.key, kind: 'documents_due', projectId: p.id, recordKind: 'project', recordId: p.id, fireAt: p.at, outcome: 'sent', recipients: [pm.userId],
          detail: { documents: due.map((d) => d.key) }, summary: reminderText(p.name, due), link: `#/projects/${p.id}/documents`,
        },
        now,
      );
      sent += out.triggers;
    } catch (err) {
      failed ??= err;
    }
  }
  if (failed !== undefined) throw failed;
  return sent;
}
