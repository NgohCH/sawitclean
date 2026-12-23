import { loadConfig } from '../config';
import { createApp } from '../bootstrap';
import { Pool } from 'pg';
import { PG_POOL } from '../db/database.module';
import { SAMPLE_SCHEMA } from './area';
import { SampleRunner } from './runner';

/**
 * `npm run bench-sample`: what the sample project costs (D193), against the limits its design set. Needs a migrated
 * database that nobody uses, a development one: it opens and clears copies. Run with `node --expose-gc`.
 */
const LIMITS = { memoryMb: 15, diskMb: 30, openMs: 1000 };

async function main(): Promise<void> {
  const app = await createApp(loadConfig(), { logger: ['error', 'warn'] });
  await app.init();
  const runner = app.get(SampleRunner);
  const pool = app.get<Pool>(PG_POOL);
  const memory = (): number => {
    global.gc?.();
    const m = process.memoryUsage();
    return (m.heapUsed + m.external) / 1048576;
  };
  const disk = async (): Promise<number> =>
    Number((await pool.query(`SELECT sum(pg_total_relation_size(c.oid)) AS n FROM pg_class c WHERE c.relnamespace = to_regnamespace($1) AND c.relkind = 'r'`, [SAMPLE_SCHEMA])).rows[0].n) / 1048576;
  const timed = async (work: () => Promise<unknown>): Promise<number> => {
    const from = performance.now();
    await work();
    return performance.now() - from;
  };
  const line = (what: string, value: number, unit: string, limit?: number): void => {
    const over = limit !== undefined && value >= limit;
    if (over) process.exitCode = 1;
    console.log(`${what.padEnd(34)}${value.toFixed(1).padStart(8)} ${unit}${limit === undefined ? '' : `  (limit ${limit}: ${over ? 'OVER' : 'ok'})`}`);
  };

  await runner.stop();
  const before = memory();
  line('Disk, nobody using it', await disk(), 'MB');
  line('First opening', await timed(() => runner.open('bench-0')), 'ms', LIMITS.openMs);
  line('Memory, one copy', memory() - before, 'MB', LIMITS.memoryMb);
  line('Next opening', await timed(() => runner.open('bench-1')), 'ms', LIMITS.openMs);
  line('Start again', await timed(() => runner.startAgain('bench-1')), 'ms', LIMITS.openMs);
  for (let i = 2; i < 50; i++) await runner.open(`bench-${i}`);
  line('Memory, 50 copies', memory() - before, 'MB', LIMITS.memoryMb);
  line('Disk, 50 copies', await disk(), 'MB', LIMITS.diskMb);
  line('Emptying after the last one leaves', await timed(() => runner.stop()), 'ms');
  line('Memory afterwards', memory() - before, 'MB');
  await app.close();
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exitCode = 1;
});
