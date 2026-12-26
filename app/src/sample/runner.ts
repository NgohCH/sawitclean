import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ConflictException, GoneException, HttpException, Inject, Injectable, Logger, ServiceUnavailableException, type LogLevel, type LoggerService, type OnApplicationShutdown } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { CSRF_HEADER } from '../auth/auth.guard';
import { AuthService } from '../auth/auth.service';
import { tokenHash } from '../auth/session-start';
import { CLOCK, SESSION_COOKIE, type Clock } from '../auth/tokens';
import { APP_CONFIG, type AppConfig } from '../config';
import { PG_POOL } from '../db/database.module';
import { NO_MEETING_END_HOOK } from '../discussion/meetings.service';
import { SAMPLE_SCHEMA, emptySampleArea, sampleDatabaseUrl } from './area';
import { type SampleRole, type StoryCopy, writeBase, writeCopy } from './story';

export const SAMPLE_LOGGING = Symbol('SAMPLE_LOGGING');
export const SAMPLE_ROLES: readonly SampleRole[] = ['pm', 'owner', 'member'];

const MAX_CHANGES = 200;
const MAX_COPIES = 50;
/** Copies written before the area must be emptied, those since reset included: 0.15 MB each, so under 30 MB in all. */
const MAX_WRITTEN = 150;
const MAX_CONNECTIONS = 5;
const TIDY_EVERY_MS = 60_000;

interface Copy {
  story: StoryCopy;
  headers: Record<SampleRole, { cookie: string; csrf: string }>;
  changes: number;
}

/**
 * Runs the sample project (D193): a second, quiet instance of the application that works only in the sample's area, and
 * one private copy of the story for each session that opened it. Kainow's own rules run on dummy data, so nothing is
 * imitated. The instance starts at the first opening and stops, emptying the area, when the last copy ends.
 */
@Injectable()
export class SampleRunner implements OnApplicationShutdown {
  private readonly log = new Logger('SampleProject');
  private readonly copies = new Map<string, Copy>();
  private inner: NestExpressApplication | null = null;
  /** Copies written since the area was last empty. */
  private written = 0;
  private timer: NodeJS.Timeout | null = null;
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(SAMPLE_LOGGING) private readonly logging: false | LoggerService | LogLevel[],
    private readonly auth: AuthService,
  ) {}

  /** The session's copy: the one it has, or a new one. */
  open(sessionId: string) {
    return this.oneAtATime(async () => this.answer(this.copies.get(sessionId) ?? (await this.create(sessionId))));
  }

  /** A new copy in place of the session's old one, which can no longer be reached. */
  startAgain(sessionId: string) {
    return this.oneAtATime(async () => this.answer(await this.create(sessionId)));
  }

  /** Passes a request on to the instance as one of the copy's people. The address was checked (allowed.ts). */
  handle(sessionId: string, projectId: string, role: SampleRole, path: string, req: Request, res: Response): void {
    const copy = this.copies.get(sessionId);
    if (!this.inner || copy?.story.projectId !== projectId) {
      throw new GoneException({ code: 'sample_reset', message: 'The sample was reset. Open it again to carry on.' });
    }
    if (req.method !== 'GET') {
      if (copy.changes >= MAX_CHANGES) {
        throw new ConflictException({ code: 'sample_full', message: `You have made ${MAX_CHANGES} changes in this sample. Start again for a fresh copy.` });
      }
      // Counted before it runs, so many at once cannot pass the limit; given back when it was refused.
      copy.changes++;
      res.once('finish', () => {
        if (res.statusCode >= 400) copy.changes--;
      });
    }
    const as = copy.headers[role];
    req.url = path;
    req.headers.cookie = as.cookie;
    req.headers[CSRF_HEADER] = as.csrf;
    delete (req as { auth?: unknown }).auth;
    this.inner.getHttpAdapter().getInstance()(req, res);
  }

  /** Ends the copies whose session is over, and stops the instance when none is left. */
  tidy(): Promise<void> {
    return this.oneAtATime(async () => {
      const live = new Set(await this.auth.liveSessions([...this.copies.keys()]));
      for (const sessionId of this.copies.keys()) if (!live.has(sessionId)) this.copies.delete(sessionId);
      if (this.copies.size === 0) await this.shut();
    });
  }

  stop(): Promise<void> {
    return this.oneAtATime(() => this.shut());
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }

  private answer(copy: Copy) {
    const { projectId, marks, people } = copy.story;
    return { projectId, marks, people: SAMPLE_ROLES.map((role) => ({ role, userId: people[role].userId, name: people[role].name })), changesLeft: MAX_CHANGES - copy.changes };
  }

  /** Starting, copying and emptying never overlap. */
  private oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const run = this.last.then(work);
    this.last = run.catch(() => undefined);
    return run;
  }

  private async create(sessionId: string): Promise<Copy> {
    const others = this.copies.size - (this.copies.has(sessionId) ? 1 : 0);
    if (others >= MAX_COPIES || (others > 0 && this.written >= MAX_WRITTEN)) {
      throw new ServiceUnavailableException({ code: 'sample_busy', message: 'Many people are trying the sample right now. Try again in a few minutes.' });
    }
    this.copies.delete(sessionId);
    try {
      // Only this person is here: clear what the earlier copies left.
      if (this.written >= MAX_WRITTEN) await this.shut();
      this.inner ??= await this.start();
      const inner = this.inner;
      const pool = inner.get<Pool>(PG_POOL);
      if (this.written === 0) {
        // What a process that was killed left cannot be reached. It counts towards the limit and goes with the last copy,
        // so nobody waits for the clearing (some seconds).
        const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM projects');
        this.written = rows[0].n;
        if (this.written === 0 || this.written >= MAX_WRITTEN) {
          await emptySampleArea(pool);
          this.written = 0;
          await writeBase(pool, this.now());
        }
      }
      this.written++;
      const tokens = { pm: newToken(), owner: newToken(), member: newToken() };
      const story = await writeCopy(pool, this.now(), { pm: { tokenHash: tokenHash(tokens.pm) }, owner: { tokenHash: tokenHash(tokens.owner) }, member: { tokenHash: tokenHash(tokens.member) } });
      const as = (role: SampleRole) => ({ cookie: `${SESSION_COOKIE}=${tokens[role]}`, csrf: inner.get(AuthService).csrfToken(story.people[role].sessionId) });
      const copy: Copy = { story, headers: { pm: as('pm'), owner: as('owner'), member: as('member') }, changes: 0 };
      this.copies.set(sessionId, copy);
      return copy;
    } catch (err) {
      if (this.copies.size === 0) await this.shut();
      if (err instanceof HttpException) throw err;
      this.log.warn(`The sample project could not be opened: ${err instanceof Error ? err.message : 'unknown error'}`);
      throw new ServiceUnavailableException({ code: 'sample_unavailable', message: 'The sample project is not available right now.' });
    }
  }

  private async start(): Promise<NestExpressApplication> {
    const { rows } = await this.pool.query<{ built: boolean }>(`SELECT obj_description(to_regnamespace($1), 'pg_namespace') IS NOT NULL AS built`, [SAMPLE_SCHEMA]);
    if (!rows[0].built) throw new Error('its database area has not been made');
    // Loaded here, not at the top: bootstrap imports this module.
    const { createApp } = await import('../bootstrap');
    const nothing = async (): Promise<void> => undefined;
    const never = (): never => {
      throw new Error('The sample project sends no email and stores no file');
    };
    const config: AppConfig = { ...this.config, databaseUrl: sampleDatabaseUrl(this.config.databaseUrl), dbMaxConnections: MAX_CONNECTIONS, auth: { ...this.config.auth, idleMinutes: 0 } };
    try {
      const app = await createApp(config, {
        insideSample: true,
        logger: this.logging && ['error', 'warn'],
        webDir: join(__dirname, 'no-web-pages'),
        clock: this.now,
        codeSender: { send: async () => never(), sendLinkCode: async () => never(), sendSetupInvitation: async () => never() },
        storageConnectors: { forDestination: async () => never(), forNew: async () => never() },
        extractionQueue: { enqueue: nothing },
        comparisonQueue: { enqueue: nothing },
        analysisQueue: { enqueue: nothing },
        assistQueue: { enqueue: nothing },
        emailNudge: { nudge: nothing },
        meetingEndHook: NO_MEETING_END_HOOK,
      });
      await app.init();
      this.timer = setInterval(() => void this.tidy().catch((err: Error) => this.log.warn(`The sample project could not be tidied: ${err.message}`)), TIDY_EVERY_MS);
      this.timer.unref();
      return app;
    } finally {
      // What is logged is one setting for the whole process, and starting an application sets it.
      Logger.overrideLogger(this.logging);
    }
  }

  private async shut(): Promise<void> {
    const inner = this.inner;
    this.inner = null;
    this.written = 0;
    this.copies.clear();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!inner) return;
    try {
      await emptySampleArea(inner.get<Pool>(PG_POOL));
    } catch (err) {
      // Nobody can reach what is left; the next start empties it.
      this.log.warn(`The sample project's area was not emptied: ${(err as Error).message}`);
    } finally {
      await inner.close();
    }
  }
}

const newToken = (): string => randomBytes(32).toString('base64url');
