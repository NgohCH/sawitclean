import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { type AuthUser, CLOCK, type Clock } from '../auth/tokens';
import { loadClosure, readinessOf } from '../changes/closure';
import { readOptionalReason } from '../common/reason';
import { PG_POOL } from '../db/database.module';
import { liveRecordSql } from '../history/deleted-sql';
import { type ProjectContext, ProjectAccess, canReadContent } from '../projects/access.service';
import { requiredRolesCheck } from '../projects/membership';
import { DOCUMENT_MESSAGES, inFamily, readsSkipReason } from './access';
import { type GuideMode, PHASES, PHASE_LABEL, type Phase } from './catalogue';
import { type GuideItem, type StoredTick, currentPhase, itemState, itemsFor, suggestedPhase } from './guide-items';
import { loadDocumentStates } from './store';

type Db = Pool | PoolClient;
const OPEN_STATES: readonly string[] = ['draft', 'planned', 'active'];

export const GUIDE_MESSAGES = {
  mode: 'Choose Simplified, Complete or No guide.',
  phase: 'Choose a phase.',
  state: 'Say whether the item is ticked, open or not needed.',
  off: 'Turn the PM guide on first.',
  pmOnly: 'Only the Project Manager can change the PM guide.',
  automatic: 'Kainow ticks this item by itself.',
  required: 'Kainow requires this, so it cannot be marked Not needed.',
  document: 'Skip the document on the Documents page instead.',
} as const;

interface GuideRow {
  mode: GuideMode | null;
  phase: Phase | null;
}
const loadGuide = async (db: Db, projectId: string): Promise<GuideRow> =>
  (await db.query(`SELECT guide_mode AS mode, guide_phase AS phase FROM projects WHERE id = $1`, [projectId])).rows[0] as GuideRow;

/** What Kainow can see is done, by item key (spec A4); the documents' own items come from their states. */
async function automaticFacts(db: Db, ctx: ProjectContext): Promise<Record<string, boolean>> {
  const id = ctx.project.id;
  const f = (
    await db.query(
      `SELECT t.*, EXISTS (SELECT 1 FROM risks k WHERE k.project_id = $1 AND ${liveRecordSql('k')}) AS risks,
              EXISTS (SELECT 1 FROM budget_versions b WHERE b.project_id = $1) AS budget,
              EXISTS (SELECT 1 FROM resource_lines l WHERE l.project_id = $1 AND l.status <> 'cancelled') AS resources,
              EXISTS (SELECT 1 FROM lessons l WHERE l.project_id = $1 AND l.deleted_at IS NULL) AS lessons
         FROM (SELECT count(*) > 0 AS tasks,
                      coalesce(bool_or(x.is_milestone), false) AS milestones,
                      count(*) > 0 AND NOT coalesce(bool_or(x.open AND x.effort_hours IS NULL), false) AS estimates,
                      count(*) > 0 AND NOT coalesce(bool_or(x.open AND (x.due_on < $2::date OR x.status = 'blocked')), false) AS on_track
                 FROM (SELECT t.*, t.status NOT IN ('completed', 'cancelled') AS open FROM tasks t WHERE t.project_id = $1 AND ${liveRecordSql('t')}) x) t`,
      [id, ctx.today],
    )
  ).rows[0] as Record<string, boolean>;
  const closed = ctx.project.status === 'closed';
  return {
    ...f,
    roles: requiredRolesCheck(ctx.rows, ctx.today, 'accepted').missing.length === 0,
    // Closing went through that gate, and settled the open items for good.
    open_items: closed || readinessOf(await loadClosure(db, id)).ready,
    closed,
  };
}

/**
 * The PM guide (guided mode, spec A4): advice for the Project Manager, read by Deputies too. To everyone else its routes
 * do not exist. Nothing here is written to the audit or the History, by design (spec A2 rule 3).
 */
@Injectable()
export class GuideService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
  ) {}

  /** The project for its PM or a Deputy; 404 for anyone else, 409 for a parent or a sub-project. */
  private async context(user: AuthUser, projectId: string, c?: PoolClient): Promise<ProjectContext> {
    const ctx = await this.access.load(projectId, user, c, c !== undefined);
    if (!canReadContent(ctx) || !readsSkipReason(ctx)) throw new NotFoundException();
    if (inFamily(ctx)) throw new ConflictException(DOCUMENT_MESSAGES.family);
    return ctx;
  }

  async get(user: AuthUser, projectId: string) {
    const ctx = await this.context(user, projectId);
    const { mode, phase } = await loadGuide(this.pool, projectId);
    const may = { change: ctx.roles.includes('pm') && OPEN_STATES.includes(ctx.project.status) };
    if (mode === null) return { guide: { mode, phase: null, suggestedPhase: null, phases: [], may } };
    const documents = new Map((await loadDocumentStates(this.pool, projectId)).map((d) => [d.key, d]));
    const auto = await automaticFacts(this.pool, ctx);
    const stored = new Map(
      (await this.pool.query<StoredTick & { key: string; reason: string | null }>(`SELECT key, state, month, reason FROM guide_items WHERE project_id = $1`, [projectId])).rows.map((r) => [r.key, r]),
    );
    const month = ctx.today.slice(0, 7);
    const view = (i: GuideItem) => {
      const doc = i.document ? documents.get(i.document) : undefined;
      const tick = stored.get(i.key) ?? null;
      const state = itemState(i, { auto: doc ? doc.approvedVersionNo !== null : auto[i.key] === true, stored: tick, skipped: doc?.state === 'skipped', month });
      return {
        key: i.key,
        text: i.text,
        kind: i.kind,
        required: i.required === true,
        document: i.document ?? null,
        documentState: doc?.state ?? null,
        state,
        reason: state === 'not_needed' ? (tick?.reason ?? null) : null,
      };
    };
    const settled = documents.get('charter')?.settled === true;
    return {
      guide: {
        mode,
        phase: currentPhase(ctx.project.status, settled, phase),
        suggestedPhase: suggestedPhase(ctx.project.status, settled),
        phases: PHASES.map((p) => ({ key: p, label: PHASE_LABEL[p], items: itemsFor(mode).filter((i) => i.phase === p).map(view) })),
        may,
      },
    };
  }

  /** A change by the PM, with the project locked. */
  private async change(user: AuthUser, projectId: string, work: (c: PoolClient, guide: GuideRow, at: Date, ctx: ProjectContext) => Promise<void>) {
    const at = this.now();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const ctx = await this.context(user, projectId, c);
      if (!ctx.roles.includes('pm')) throw new ForbiddenException(GUIDE_MESSAGES.pmOnly);
      if (!OPEN_STATES.includes(ctx.project.status)) throw new ConflictException(DOCUMENT_MESSAGES.readOnly);
      await work(c, await loadGuide(c, projectId), at, ctx);
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
    return this.get(user, projectId);
  }

  /** { mode: 'simplified' | 'complete' | 'off' }: every tick is kept; turning the guide on starts the reminders' clock. */
  async setMode(user: AuthUser, projectId: string, input: Record<string, unknown>) {
    return this.change(user, projectId, async (c, guide, at) => {
      const mode = input.mode;
      if (mode !== 'simplified' && mode !== 'complete' && mode !== 'off') throw new BadRequestException(GUIDE_MESSAGES.mode);
      if (mode === 'off') await c.query(`UPDATE projects SET guide_mode = NULL WHERE id = $1`, [projectId]);
      else await c.query(`UPDATE projects SET guide_mode = $2, guide_set_at = CASE WHEN $3 THEN $4::timestamptz ELSE guide_set_at END WHERE id = $1`, [projectId, mode, guide.mode === null, at]);
    });
  }

  /** { phase } */
  async setPhase(user: AuthUser, projectId: string, input: Record<string, unknown>) {
    return this.change(user, projectId, async (c, guide) => {
      if (guide.mode === null) throw new ConflictException(GUIDE_MESSAGES.off);
      if (!(PHASES as readonly unknown[]).includes(input.phase)) throw new BadRequestException(GUIDE_MESSAGES.phase);
      await c.query(`UPDATE projects SET guide_phase = $2 WHERE id = $1`, [projectId, input.phase]);
    });
  }

  /** { state: 'ticked' | 'open' | 'not_needed', reason? } */
  async mark(user: AuthUser, projectId: string, key: string, input: Record<string, unknown>) {
    return this.change(user, projectId, async (c, guide, at, ctx) => {
      if (guide.mode === null) throw new ConflictException(GUIDE_MESSAGES.off);
      const item = itemsFor(guide.mode).find((i) => i.key === key);
      if (!item) throw new NotFoundException();
      const state = input.state;
      if (state !== 'ticked' && state !== 'open' && state !== 'not_needed') throw new BadRequestException(GUIDE_MESSAGES.state);
      if (state === 'ticked' && item.kind === 'auto') throw new ConflictException(GUIDE_MESSAGES.automatic);
      if (state === 'not_needed' && item.required) throw new ConflictException(GUIDE_MESSAGES.required);
      if (state === 'not_needed' && item.document) throw new ConflictException(GUIDE_MESSAGES.document);
      if (state === 'open') {
        await c.query(`DELETE FROM guide_items WHERE project_id = $1 AND key = $2`, [projectId, key]);
        return;
      }
      const reason = state === 'not_needed' ? readOptionalReason(input.reason) : null;
      const month = state === 'ticked' && item.kind === 'monthly' ? ctx.today.slice(0, 7) : null;
      await c.query(
        `INSERT INTO guide_items (project_id, key, state, month, reason, by_id, at) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (project_id, key) DO UPDATE SET state = EXCLUDED.state, month = EXCLUDED.month, reason = EXCLUDED.reason, by_id = EXCLUDED.by_id, at = EXCLUDED.at`,
        [projectId, key, state, month, reason, user.id, at],
      );
    });
  }
}
