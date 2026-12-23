import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readReason } from '../common/reason';
import { PG_POOL } from '../db/database.module';
import { OperationsState } from '../ops/state';
import { todayUtc8 } from '../projects/membership';
import { ProjectsService } from '../projects/projects.service';
import { daysLeft, lastDay } from './days';

const REASON = 'Give a reason for the change (up to 1,000 characters).';
export const SAMPLE_ENDED = 'The sample project was open to you for 30 days and has now been removed.';
const NOT_SHOWN = {
  removed: 'You removed the sample project from your view.',
  ended: SAMPLE_ENDED,
  off: 'The sample project is turned off for your organisation.',
};

export interface SampleView {
  /** shown; removed by the person and can come back; ended after 30 days; off for the whole organisation. */
  state: 'shown' | 'removed' | 'ended' | 'off';
  daysLeft: number;
  /** The last day the person has it. */
  lastDay: string | null;
  /** What the tour's last step offers. */
  canCreateProject: boolean;
}

/** Who has the sample project and until when (D193), and the organisation's switch (C141). */
@Injectable()
export class SampleService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly operations: OperationsState,
    private readonly projects: ProjectsService,
  ) {}

  async view(user: AuthUser): Promise<SampleView> {
    return { ...(await this.state(user)), canCreateProject: await this.projects.mayCreate(user) };
  }

  /** Refuses anyone who does not have the sample now. */
  async mustBeShown(user: AuthUser): Promise<void> {
    if (await this.operations.isProtective()) throw new ServiceUnavailableException({ code: 'sample_closed', message: 'The sample project is closed while Kainow is read-only.' });
    const { state } = await this.state(user);
    if (state !== 'shown') throw new ForbiddenException({ code: 'sample_not_shown', message: NOT_SHOWN[state] });
  }

  /** The person's own state. Their first visit while the sample is On is day 1. */
  private async state(user: AuthUser): Promise<Omit<SampleView, 'canCreateProject'>> {
    if (!(await this.enabled())) return { state: 'off', daysLeft: 0, lastDay: null };
    const today = todayUtc8(this.now());
    let row = await this.row(user.id);
    if (!row) {
      row = { firstDay: today, removed: false };
      if (!(await this.operations.isProtective())) {
        await this.pool.query('INSERT INTO sample_project_views (user_id, first_day) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING', [user.id, today]);
      }
    }
    const left = daysLeft(row.firstDay, today);
    return { state: left === 0 ? 'ended' : row.removed ? 'removed' : 'shown', daysLeft: left, lastDay: lastDay(row.firstDay) };
  }

  async remove(user: AuthUser): Promise<SampleView> {
    await this.view(user);
    await this.pool.query('UPDATE sample_project_views SET removed_at = $2 WHERE user_id = $1 AND removed_at IS NULL', [user.id, this.now()]);
    return this.view(user);
  }

  async restore(user: AuthUser): Promise<SampleView> {
    if ((await this.view(user)).state === 'ended') throw new ConflictException(SAMPLE_ENDED);
    await this.pool.query('UPDATE sample_project_views SET removed_at = NULL WHERE user_id = $1', [user.id]);
    return this.view(user);
  }

  /** The switch and its changes (from the audit trail), newest first. */
  async settings() {
    const { rows } = await this.pool.query(
      `SELECT a.id, a.occurred_at AS at, a.detail->>'reason' AS reason, u.display_name AS actor, a.detail->'previous' AS previous, a.detail->'next' AS next
         FROM audit_events a LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.action = 'sample_project.switched' ORDER BY a.occurred_at DESC, a.id DESC`,
    );
    return { enabled: await this.enabled(), changes: rows };
  }

  async setEnabled(user: AuthUser, enabled: unknown, reasonInput: unknown): Promise<void> {
    if (typeof enabled !== 'boolean') throw new BadRequestException('Choose On or Off.');
    const reason = readReason(reasonInput, 'a reason', { refusal: REASON });
    const at = this.now();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const changed = await c.query('UPDATE sample_project_settings SET enabled = $1, updated_by = $2, updated_at = $3 WHERE id AND enabled <> $1', [enabled, user.id, at]);
      if (changed.rowCount) {
        await writeAudit(c, { at, action: 'sample_project.switched', actorUserId: user.id, subjectType: 'organisation', detail: { reason, previous: !enabled, next: enabled } });
      }
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  private async enabled(): Promise<boolean> {
    return (await this.pool.query<{ enabled: boolean }>('SELECT enabled FROM sample_project_settings WHERE id')).rows[0]?.enabled ?? false;
  }

  private async row(userId: string): Promise<{ firstDay: string; removed: boolean } | undefined> {
    return (
      await this.pool.query<{ firstDay: string; removed: boolean }>(
        `SELECT first_day::text AS "firstDay", removed_at IS NOT NULL AS removed FROM sample_project_views WHERE user_id = $1`,
        [userId],
      )
    ).rows[0];
  }
}
