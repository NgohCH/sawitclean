import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { type AuthUser, CLOCK, type Clock } from '../auth/tokens';
import { ChangesService } from '../changes/changes.service';
import { readReason, refuseSecretsIn } from '../common/reason';
import { uuidv7 } from '../common/uuid7';
import { APP_CONFIG, type AppConfig } from '../config';
import { refuseUnsaveable } from '../contracts/fields';
import { PG_POOL } from '../db/database.module';
import { assertMayExport, loadExportPolicy, mayExport } from '../outputs/exports';
import { outputFileName } from '../outputs/naming';
import { RenderTooLarge, parseBlocks } from '../outputs/render/blocks';
import { renderDocx } from '../outputs/render/docx';
import { formatDate, loadDocumentHeader } from '../outputs/render/header';
import { renderPdf } from '../outputs/render/pdf';
import { personSql, rowMark } from '../people/person-sql';
import { type ProjectContext, ProjectAccess, canReadContent } from '../projects/access.service';
import { GRANT_READ_ONLY, PROJECT_MATRIX, ROLE_LABEL } from '../projects/matrix';
import { type ProjectRole, membershipState } from '../projects/membership';
import { DOCUMENT_MESSAGES, inFamily, managesDocuments, mayDocument, readsDocument, readsSkipReason } from './access';
import { approveDocumentHandler, endDocumentApprovalRequests } from './approval-handler';
import { type DocumentDef, definition } from './catalogue';
import { emptySections, startingBody } from './state';
import { type DocumentRow, documentEvent, loadDocuments } from './store';
import { sectionsInForce } from './templates.service';

type Db = Pool | PoolClient;
export const MAX_BODY_CHARS = 100_000;
const MEDIA = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pdf: 'application/pdf' } as const;
const KEY_PEOPLE: readonly ProjectRole[] = ['pm', 'deputy_pm', 'owner', 'sponsor'];

/** A document's text as stored: NFC, LF line ends, and refused with the D75 wording when it looks like it holds a credential. */
function readBody(input: unknown): string {
  const text = typeof input === 'string' ? input.replace(/\r\n?/g, '\n').normalize('NFC') : '';
  if (text.trim() === '' || text.length > MAX_BODY_CHARS) throw new BadRequestException(DOCUMENT_MESSAGES.text);
  refuseUnsaveable(text, 'The document');
  refuseSecretsIn(text);
  return text;
}

/**
 * Project documents (guided mode, spec A2 and A3): written by the Project Manager and Deputies, read by everyone in the
 * project unless Restricted. Every save is a new version; approval is a change request (approval-handler.ts). Audit
 * detail names the document and version, never its text or a reason.
 */
@Injectable()
export class DocumentsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly access: ProjectAccess,
    changes: ChangesService,
  ) {
    changes.register(approveDocumentHandler);
  }

  private async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await work(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /** The project for someone who reads its content (404 otherwise); a parent or sub-project has no documents (409). */
  private async reader(user: AuthUser, projectId: string): Promise<ProjectContext> {
    const ctx = await this.access.load(projectId, user);
    if (!canReadContent(ctx)) throw new NotFoundException();
    if (inFamily(ctx)) throw new ConflictException(DOCUMENT_MESSAGES.family);
    return ctx;
  }

  /** One document this person may read, or 404 (an unknown key and a Restricted document answer alike). */
  private async readable(user: AuthUser, projectId: string, key: string): Promise<{ ctx: ProjectContext; doc: DocumentRow }> {
    const ctx = await this.reader(user, projectId);
    const doc = (await loadDocuments(this.pool, projectId)).find((d) => d.def.key === key);
    if (!doc || !readsDocument(ctx, doc)) throw new NotFoundException();
    return { ctx, doc };
  }

  /**
   * A change by someone whose role allows it, with the project and then the document row locked: 404 for anyone who does
   * not read the project, 403 for a role without the right, 409 for a parent, a sub-project or a read-only state.
   */
  private async change<T>(
    user: AuthUser,
    projectId: string,
    key: string,
    action: 'document.write' | 'document.manage',
    work: (c: PoolClient, x: { ctx: ProjectContext; doc: DocumentRow; at: Date }) => Promise<T>,
  ): Promise<T> {
    if (!definition(key)) throw new NotFoundException();
    const at = this.now();
    return this.tx(async (c) => {
      const ctx = await this.access.load(projectId, user, c, true);
      if (!canReadContent(ctx)) throw new NotFoundException();
      if (ctx.roles.length === 0) throw new ForbiddenException(GRANT_READ_ONLY);
      const rule = PROJECT_MATRIX[action];
      if (!ctx.roles.some((r) => rule.roles.includes(r))) throw new ForbiddenException(rule.refusal);
      if (inFamily(ctx)) throw new ConflictException(DOCUMENT_MESSAGES.family);
      if (!rule.states.includes(ctx.project.status)) throw new ConflictException(DOCUMENT_MESSAGES.readOnly);
      await c.query(`SELECT 1 FROM project_documents WHERE project_id = $1 AND key = $2 FOR UPDATE`, [projectId, key]);
      const doc = (await loadDocuments(c, projectId)).find((d) => d.def.key === key) as DocumentRow;
      return work(c, { ctx, doc, at });
    });
  }

  /** The document's row, made when this is the first thing done with it. */
  private async ensureRow(c: PoolClient, projectId: string, doc: DocumentRow, userId: string, at: Date): Promise<string> {
    if (doc.id) return doc.id;
    const id = uuidv7(at.getTime());
    await c.query(`INSERT INTO project_documents (id, project_id, key, created_by, created_at) VALUES ($1, $2, $3, $4, $5)`, [id, projectId, doc.def.key, userId, at]);
    return id;
  }

  private async addVersion(c: PoolClient, documentId: string, versionNo: number, body: string, userId: string, at: Date): Promise<string> {
    const id = uuidv7(at.getTime());
    await c.query(
      `INSERT INTO project_document_versions (id, document_id, version_no, body, status, created_by, created_at) VALUES ($1, $2, $3, $4, 'draft', $5, $6)`,
      [id, documentId, versionNo, body, userId, at],
    );
    return id;
  }

  private may(ctx: ProjectContext, d: DocumentRow, exports: boolean) {
    const write = mayDocument(ctx, 'document.write') && !d.skipped;
    const manage = mayDocument(ctx, 'document.manage');
    return {
      start: write && d.latestVersionNo === null,
      write: write && d.latestVersionNo !== null,
      restrict: manage,
      ask: mayDocument(ctx, 'document.approve_request') && !d.skipped && d.latestVersionNo !== null && d.latestVersionNo !== d.approvedVersionNo && d.latestVersionNo !== d.pendingVersionNo,
      skip: manage && !d.skipped && d.approvedVersionNo === null,
      bringBack: manage && d.skipped !== null,
      export: exports && d.latestVersionNo !== null,
    };
  }

  private summary(ctx: ProjectContext, d: DocumentRow, exports: boolean) {
    return {
      key: d.def.key,
      title: d.def.title,
      mode: d.def.mode,
      phase: d.def.phase,
      state: d.state,
      restricted: d.restricted,
      latestVersionNo: d.latestVersionNo,
      approvedVersionNo: d.approvedVersionNo,
      pendingVersionNo: d.pendingVersionNo,
      lastEditedBy: d.lastEditedBy,
      lastEditedAt: d.lastEditedAt,
      skipped: d.skipped && { by: d.skipped.by, at: d.skipped.at, ...(readsSkipReason(ctx) ? { reason: d.skipped.reason } : {}) },
      may: this.may(ctx, d, exports),
    };
  }

  /** The documents this person may read, in the catalogue's order. */
  async list(user: AuthUser, projectId: string) {
    const ctx = await this.reader(user, projectId);
    const exports = await this.exportsOpen(ctx);
    return { documents: (await loadDocuments(this.pool, projectId)).filter((d) => readsDocument(ctx, d)).map((d) => this.summary(ctx, d, exports)) };
  }

  private async versionRows(db: Db, documentId: string) {
    const { rows } = await db.query(
      `SELECT v.id, v.version_no AS "versionNo", v.status, v.created_at AS "createdAt", u.display_name AS "createdBy", ${personSql('u')},
              (SELECT max(e.at) FROM project_document_events e WHERE e.version_id = v.id AND e.kind = 'approved') AS "approvedAt"
         FROM project_document_versions v JOIN users u ON u.id = v.created_by WHERE v.document_id = $1 ORDER BY v.version_no DESC`,
      [documentId],
    );
    return rows.map((r) => ({
      id: r.id as string,
      versionNo: r.versionNo as number,
      status: r.status as string,
      createdAt: r.createdAt as Date,
      createdBy: { displayName: r.createdBy as string, ...rowMark(r) },
      approvedAt: r.approvedAt as Date | null,
    }));
  }

  async get(user: AuthUser, projectId: string, key: string) {
    const { ctx, doc } = await this.readable(user, projectId, key);
    const versions = doc.id ? await this.versionRows(this.pool, doc.id) : [];
    const shown = [...new Set([doc.latestVersionNo, doc.approvedVersionNo])].filter((n) => n !== null);
    const bodies = new Map(
      (await this.pool.query(`SELECT version_no AS no, body FROM project_document_versions WHERE document_id = $1 AND version_no = ANY($2)`, [doc.id, shown])).rows.map((r) => [r.no as number, r.body as string]),
    );
    const full = (no: number | null) => (no === null ? null : { ...versions.find((v) => v.versionNo === no)!, body: bodies.get(no) as string });
    const events = doc.id
      ? (
          await this.pool.query(
            `SELECT e.kind, e.at, e.reason, v.version_no AS "versionNo", u.display_name AS actor, ${personSql('u')}
               FROM project_document_events e JOIN users u ON u.id = e.actor_id LEFT JOIN project_document_versions v ON v.id = e.version_id
              WHERE e.document_id = $1 ORDER BY e.at, e.seq`,
            [doc.id],
          )
        ).rows.map((r) => ({
          kind: r.kind as string,
          at: r.at as Date,
          versionNo: r.versionNo as number | null,
          actor: { displayName: r.actor as string, ...rowMark(r) },
          ...(readsSkipReason(ctx) && r.reason !== null ? { reason: r.reason as string } : {}),
        }))
      : [];
    const summary = this.summary(ctx, doc, await this.exportsOpen(ctx));
    const sections = doc.sections ?? (await sectionsInForce(this.pool, doc.def.key));
    const latest = full(doc.latestVersionNo);
    return {
      document: {
        ...summary,
        latest,
        approved: full(doc.approvedVersionNo),
        versions,
        events,
        emptySections: latest ? emptySections(latest.body, sections) : [],
        // The hints and examples are for the people who write.
        ...(summary.may.start || summary.may.write ? { sections } : {}),
      },
    };
  }

  private async exportsOpen(ctx: ProjectContext): Promise<boolean> {
    if (!managesDocuments(ctx)) return false;
    const policy = await loadExportPolicy(this.pool, ctx.project.id);
    return policy.allowed && mayExport(ctx, policy);
  }

  /** One version as a Word or PDF file. The text only: a starter template's hints and examples are never part of it. */
  async export(user: AuthUser, projectId: string, key: string, no: string, format: unknown): Promise<{ filename: string; mediaType: string; bytes: Buffer }> {
    if (format !== 'docx' && format !== 'pdf') throw new BadRequestException(DOCUMENT_MESSAGES.format);
    const { ctx, doc } = await this.readable(user, projectId, key);
    const { title, version: v } = await this.version(user, projectId, key, no);
    if (!managesDocuments(ctx)) throw new ForbiddenException(DOCUMENT_MESSAGES.exporter);
    await assertMayExport(this.pool, ctx);
    // Every generated file passes the credential check (D79) before it is made.
    refuseSecretsIn(v.body);
    const at = this.now();
    const projectName = (await this.pool.query(`SELECT name FROM projects WHERE id = $1`, [projectId])).rows[0].name as string;
    const header = await loadDocumentHeader(this.pool, {
      title,
      projectName,
      reportType: title,
      versionNo: v.versionNo,
      issueDate: v.createdAt.toISOString(),
      aiAssisted: false,
      generatedAt: at,
      ...(v.status === 'approved' && v.approvedAt ? { statusLine: `Approved on ${formatDate(v.approvedAt)}` } : v.status === 'superseded' ? { statusLine: 'Superseded' } : {}),
    });
    let bytes: Buffer;
    try {
      const blocks = parseBlocks(v.body, this.config.appUrl);
      bytes = format === 'docx' ? await renderDocx(header, blocks) : await renderPdf(header, blocks);
    } catch (err) {
      if (err instanceof RenderTooLarge) throw new BadRequestException(err.message);
      throw err;
    }
    await writeAudit(this.pool, { at, action: 'document.exported', actorUserId: user.id, subjectType: 'project_document', subjectId: doc.id as string, detail: { projectId, key: doc.def.key, versionNo: v.versionNo, format } });
    return { filename: outputFileName(`${projectName} ${title}`, v.versionNo, format), mediaType: MEDIA[format], bytes };
  }

  async version(user: AuthUser, projectId: string, key: string, no: string) {
    const { doc } = await this.readable(user, projectId, key);
    const found = doc.id && /^[1-9]\d{0,8}$/.test(no) ? (await this.versionRows(this.pool, doc.id)).find((v) => v.versionNo === Number(no)) : undefined;
    if (!found) throw new NotFoundException();
    const body = (await this.pool.query(`SELECT body FROM project_document_versions WHERE id = $1`, [found.id])).rows[0].body as string;
    return { title: doc.def.title, version: { ...found, body } };
  }

  /** What Kainow already knows, by heading (spec A3). */
  private async filled(c: PoolClient, ctx: ProjectContext, def: DocumentDef): Promise<Record<string, string>> {
    const p = (await c.query(`SELECT purpose, to_char(planned_end, 'YYYY-MM-DD') AS "plannedEnd" FROM projects WHERE id = $1`, [ctx.project.id])).rows[0] as { purpose: string; plannedEnd: string | null };
    const end = p.plannedEnd ? `- Planned end: ${formatDate(new Date(`${p.plannedEnd}T00:00:00+08:00`))}` : '';
    if (def.key === 'closing_report') return { 'Final cost and dates': end };
    if (def.key !== 'charter') return {};
    const people = KEY_PEOPLE.flatMap((role) => ctx.rows.filter((r) => r.role === role && membershipState(r, ctx.today) === 'active').map((r) => `- ${ROLE_LABEL[role]}: ${r.displayName}`));
    return { Purpose: p.purpose, 'Key people': people.join('\n'), 'Main milestones': end };
  }

  /** Version 1, from the starter template and what Kainow already knows. */
  async start(user: AuthUser, projectId: string, key: string) {
    await this.change(user, projectId, key, 'document.write', async (c, { ctx, doc, at }) => {
      if (doc.skipped) throw new ConflictException(DOCUMENT_MESSAGES.skipped);
      if (doc.latestVersionNo !== null) throw new ConflictException(DOCUMENT_MESSAGES.started);
      const id = await this.ensureRow(c, projectId, doc, user.id, at);
      const sections = await sectionsInForce(c, doc.def.key);
      await c.query(`UPDATE project_documents SET sections = $2 WHERE id = $1`, [id, JSON.stringify(sections)]);
      const versionId = await this.addVersion(c, id, 1, startingBody(sections, await this.filled(c, ctx, doc.def)), user.id, at);
      await documentEvent(c, { documentId: id, versionId, kind: 'started', actorId: user.id, at });
      await writeAudit(c, { at, action: 'document.started', actorUserId: user.id, subjectType: 'project_document', subjectId: id, detail: { projectId, key: doc.def.key, versionNo: 1 } });
    });
    return this.get(user, projectId, key);
  }

  /** { body, basedOn }: the next version, refused when `basedOn` is not the newest. The same text again saves nothing. */
  async save(user: AuthUser, projectId: string, key: string, input: Record<string, unknown>) {
    const body = readBody(input.body);
    if (!Number.isInteger(input.basedOn)) throw new BadRequestException(DOCUMENT_MESSAGES.basedOn);
    await this.change(user, projectId, key, 'document.write', async (c, { doc, at }) => {
      if (doc.skipped) throw new ConflictException(DOCUMENT_MESSAGES.skipped);
      if (doc.id === null || doc.latestVersionNo === null) throw new ConflictException(DOCUMENT_MESSAGES.notStarted);
      if (input.basedOn !== doc.latestVersionNo) throw new ConflictException(DOCUMENT_MESSAGES.stale);
      const newest = (await c.query(`SELECT body FROM project_document_versions WHERE document_id = $1 AND version_no = $2`, [doc.id, doc.latestVersionNo])).rows[0].body as string;
      if (newest === body) return;
      const versionNo = doc.latestVersionNo + 1;
      const versionId = await this.addVersion(c, doc.id, versionNo, body, user.id, at);
      await documentEvent(c, { documentId: doc.id, versionId, kind: 'saved', actorId: user.id, at });
      await writeAudit(c, { at, action: 'document.saved', actorUserId: user.id, subjectType: 'project_document', subjectId: doc.id, detail: { projectId, key: doc.def.key, versionNo } });
    });
    return this.get(user, projectId, key);
  }

  /** { restricted } */
  async restrict(user: AuthUser, projectId: string, key: string, input: Record<string, unknown>) {
    const restricted = input.restricted;
    if (typeof restricted !== 'boolean') throw new BadRequestException(DOCUMENT_MESSAGES.restricted);
    await this.change(user, projectId, key, 'document.manage', async (c, { doc, at }) => {
      if (doc.restricted === restricted) return;
      const id = await this.ensureRow(c, projectId, doc, user.id, at);
      await c.query(`UPDATE project_documents SET restricted = $2 WHERE id = $1`, [id, restricted]);
      await documentEvent(c, { documentId: id, kind: restricted ? 'restricted' : 'unrestricted', actorId: user.id, at });
      await writeAudit(c, { at, action: 'document.restricted', actorUserId: user.id, subjectType: 'project_document', subjectId: id, detail: { projectId, key: doc.def.key, restricted } });
    });
    return this.get(user, projectId, key);
  }

  /** { reason }: also ends an approval request that is waiting. */
  async skip(user: AuthUser, projectId: string, key: string, input: Record<string, unknown>) {
    const reason = readReason(input.reason);
    await this.change(user, projectId, key, 'document.manage', async (c, { doc, at }) => {
      if (doc.skipped) throw new ConflictException(DOCUMENT_MESSAGES.alreadySkipped);
      if (doc.approvedVersionNo !== null) throw new ConflictException(DOCUMENT_MESSAGES.approvedSkip);
      const id = await this.ensureRow(c, projectId, doc, user.id, at);
      await c.query(`UPDATE project_documents SET skipped_at = $2, skipped_by = $3, skip_reason = $4 WHERE id = $1`, [id, at, user.id, reason]);
      await endDocumentApprovalRequests(c, id, user.id, at);
      await documentEvent(c, { documentId: id, kind: 'skipped', actorId: user.id, at, reason });
      await writeAudit(c, { at, action: 'document.skipped', actorUserId: user.id, subjectType: 'project_document', subjectId: id, detail: { projectId, key: doc.def.key } });
    });
    return this.get(user, projectId, key);
  }

  async bringBack(user: AuthUser, projectId: string, key: string) {
    await this.change(user, projectId, key, 'document.manage', async (c, { doc, at }) => {
      if (doc.id === null || !doc.skipped) throw new ConflictException(DOCUMENT_MESSAGES.notSkipped);
      await c.query(`UPDATE project_documents SET skipped_at = NULL, skipped_by = NULL, skip_reason = NULL WHERE id = $1`, [doc.id]);
      await documentEvent(c, { documentId: doc.id, kind: 'brought_back', actorId: user.id, at });
      await writeAudit(c, { at, action: 'document.brought_back', actorUserId: user.id, subjectType: 'project_document', subjectId: doc.id, detail: { projectId, key: doc.def.key } });
    });
    return this.get(user, projectId, key);
  }
}
