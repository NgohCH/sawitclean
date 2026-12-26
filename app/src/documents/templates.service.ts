import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { type AuthUser, CLOCK, type Clock } from '../auth/tokens';
import { readReason, refuseSecretsIn } from '../common/reason';
import { refuseUnsaveable } from '../contracts/fields';
import { PG_POOL } from '../db/database.module';
import { personSql, rowMark } from '../people/person-sql';
import { DOCUMENTS, type DocumentDef, type DocumentKey, type Section, definition } from './catalogue';

type Db = Pool | PoolClient;
export const MAX_SECTIONS = 20;
const MAX_HEADING = 80;
const MAX_HELP = 500;

export const TEMPLATE_MESSAGES = {
  sections: `Give 1 to ${MAX_SECTIONS} sections.`,
  heading: `Each section needs a heading of up to ${MAX_HEADING} characters, on one line.`,
  twice: 'Two sections have the same heading.',
  help: `A hint or an example can have up to ${MAX_HELP} characters.`,
  notChanged: 'This template is already Kainow’s own.',
} as const;

/** The starter template documents are started from: the organisation's own when it has one, else Kainow's. */
export async function sectionsInForce(db: Db, key: DocumentKey): Promise<readonly Section[]> {
  const own = (await db.query<{ sections: Section[] }>(`SELECT sections FROM document_templates WHERE key = $1`, [key])).rows[0];
  return own?.sections ?? (definition(key) as DocumentDef).sections;
}

function help(input: unknown): string {
  if (input === undefined || input === null) return '';
  const text = typeof input === 'string' ? input.replace(/\r\n?/g, '\n').normalize('NFC').trim() : null;
  if (text === null || text.length > MAX_HELP) throw new BadRequestException(TEMPLATE_MESSAGES.help);
  return text;
}

function readSections(input: unknown): Section[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_SECTIONS) throw new BadRequestException(TEMPLATE_MESSAGES.sections);
  const sections = input.map((raw): Section => {
    const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const heading = typeof s.heading === 'string' ? s.heading.normalize('NFC').trim() : '';
    if (heading === '' || heading.length > MAX_HEADING || /[\r\n\u2028\u2029]/.test(heading)) throw new BadRequestException(TEMPLATE_MESSAGES.heading);
    const example = help(s.example);
    return { heading, hint: help(s.hint), ...(example === '' ? {} : { example }) };
  });
  if (new Set(sections.map((s) => s.heading.toLowerCase())).size !== sections.length) throw new BadRequestException(TEMPLATE_MESSAGES.twice);
  for (const s of sections) for (const text of Object.values(s)) refuseUnsaveable(text, 'The template');
  refuseSecretsIn(sections);
  return sections;
}

/** The organisation's starter templates (guided mode, spec A2 rule 9): documents already started keep the headings they had. */
@Injectable()
export class DocumentTemplatesService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  async list() {
    const { rows } = await this.pool.query(
      `SELECT d.key, d.sections, d.updated_at AS "updatedAt", u.display_name AS "displayName", ${personSql('u')} FROM document_templates d JOIN users u ON u.id = d.updated_by`,
    );
    return {
      templates: DOCUMENTS.map((def) => {
        const own = rows.find((r) => r.key === def.key);
        return {
          key: def.key,
          title: def.title,
          mode: def.mode,
          sections: (own?.sections ?? def.sections) as readonly Section[],
          changed: own !== undefined,
          updatedBy: own ? { displayName: own.displayName as string, ...rowMark(own) } : null,
          updatedAt: own ? (own.updatedAt as Date) : null,
        };
      }),
    };
  }

  /** One change at a time per template, so that the audit's "before" is what was replaced. */
  private async change(key: string, work: (c: PoolClient, def: DocumentDef, before: readonly Section[]) => Promise<void>) {
    const def = definition(key);
    if (!def) throw new NotFoundException();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`document_template:${def.key}`]);
      await work(c, def, await sectionsInForce(c, def.key));
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
    return this.list();
  }

  /** { sections: [{ heading, hint, example? }], reason } */
  async set(user: AuthUser, key: string, input: Record<string, unknown>) {
    return this.change(key, async (c, def, before) => {
      const after = readSections(input.sections);
      const reason = readReason(input.reason);
      const at = this.now();
      await c.query(
        `INSERT INTO document_templates (key, sections, updated_by, updated_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (key) DO UPDATE SET sections = EXCLUDED.sections, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [def.key, JSON.stringify(after), user.id, at],
      );
      await writeAudit(c, { at, action: 'document_template.changed', actorUserId: user.id, subjectType: 'document_template', subjectId: def.key, detail: { key: def.key, reason, before, after } });
    });
  }

  /** { reason }: back to Kainow's own. */
  async reset(user: AuthUser, key: string, input: Record<string, unknown>) {
    return this.change(key, async (c, def, before) => {
      const reason = readReason(input.reason);
      const at = this.now();
      const gone = await c.query(`DELETE FROM document_templates WHERE key = $1`, [def.key]);
      if (!gone.rowCount) throw new ConflictException(TEMPLATE_MESSAGES.notChanged);
      await writeAudit(c, { at, action: 'document_template.reset', actorUserId: user.id, subjectType: 'document_template', subjectId: def.key, detail: { key: def.key, reason, before, after: def.sections } });
    });
  }
}
