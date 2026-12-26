import { Inject, Injectable } from '@nestjs/common';
import type { PgBoss } from 'pg-boss';
import { ApiBoss } from '../worker/api-boss';
import { QUEUES } from '../worker/queues';
import { POLICY_BOUNDS } from '../spend/spend.settings';

export const EXTRACTION_QUEUE = Symbol('EXTRACTION_QUEUE');

/** How the API hands a run to the worker. Tests replace it; the real one is a durable pg-boss job. */
export interface ExtractionQueue {
  /** `explicit`: a person asked for it just now; it goes ahead of automatic work (R32). */
  enqueue(runId: string, opts?: EnqueueOptions): Promise<void>;
}

export interface EnqueueOptions {
  explicit?: boolean;
}

/** pg-boss runs a higher priority first: what a person is waiting for goes before automatic runs. */
export const EXPLICIT_PRIORITY = 10;
export const priorityOf = (opts?: EnqueueOptions): number => (opts?.explicit ? EXPLICIT_PRIORITY : 0);

export interface ExtractionJob {
  runId: string;
  /** Sent again after waiting for a free AI place: the attempt number already counted, so the claim does not count it again (spec 6.5). */
  resume?: number;
}

/**
 * Retry timing for a failed attempt. pg-boss may retry up to the highest attempts setting (spec 6.6); the runner, not
 * pg-boss, ends the request when the project's effective attempts are used, counting them on the request row.
 */
export const JOB_OPTIONS = {
  retryLimit: POLICY_BOUNDS.maxAttempts[1] - 1,
  retryDelay: 30,
  retryBackoff: true,
  // Longer than the AI request timeout, so a slow but live request is not taken over by a second worker.
  expireInSeconds: 600,
} as const;

@Injectable()
export class PgBossExtractionQueue implements ExtractionQueue {
  /** The API's shared queue client, started on first use (ApiBoss). */
  constructor(@Inject(ApiBoss) private readonly boss: ApiBoss) {}

  async enqueue(runId: string, opts?: EnqueueOptions): Promise<void> {
    const boss = await this.boss.get();
    const id = await boss.send(QUEUES.ai, { runId } satisfies ExtractionJob, { ...JOB_OPTIONS, singletonKey: runId, priority: priorityOf(opts) });
    if (!id) throw new Error('The job queue did not accept the job');
  }
}

/** One comparison of a run's waiting proposals (comparison-runner.ts). */
export interface ComparisonJob {
  comparisonId: string;
  resume?: number;
  /** The job was held for protective mode as a retry, so its row may still be running (comparison-runner.ts `process`). */
  retried?: boolean;
}

export const COMPARISON_QUEUE = Symbol('COMPARISON_QUEUE');

/** How the API hands a comparison to the worker. Tests replace it. */
export interface ComparisonQueue {
  enqueue(comparisonId: string, opts?: EnqueueOptions): Promise<void>;
}

/** Sends a comparison's job on the `ai` queue: from the API, and from the worker once a reading has ended. */
export async function sendComparison(boss: Pick<PgBoss, 'send'>, comparisonId: string, priority: number): Promise<void> {
  const id = await boss.send(QUEUES.ai, { comparisonId } satisfies ComparisonJob, { ...JOB_OPTIONS, singletonKey: comparisonId, priority });
  if (!id) throw new Error('The job queue did not accept the job');
}

@Injectable()
export class PgBossComparisonQueue implements ComparisonQueue {
  constructor(@Inject(ApiBoss) private readonly boss: ApiBoss) {}

  async enqueue(comparisonId: string, opts?: EnqueueOptions): Promise<void> {
    await sendComparison(await this.boss.get(), comparisonId, priorityOf(opts));
  }
}
