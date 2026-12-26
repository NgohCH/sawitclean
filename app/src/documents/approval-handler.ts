import { ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import type { ChangeHandler, Row } from '../changes/handlers';
import type { ProjectContext } from '../projects/access.service';
import { PROJECT_MATRIX } from '../projects/matrix';
import { DOCUMENT_MESSAGES, inFamily } from './access';
import { documentEvent } from './store';

export const ALREADY_APPROVED = 'This version has already been approved.';
export const NOT_NEWEST = 'Only the newest version can be put for approval.';
export const DOCUMENT_SKIPPED = 'The document was skipped, so this approval request ended.';
export const PROJECT_CLOSED = 'The project was closed, so this approval request ended.';
export const NEWER_ASKED = 'Approval was asked for a newer version of the document.';

/** Locks what waits before the project itself, the order an approval takes, so closing and approving at once cannot deadlock. */
export async function lockDocumentApprovalRequests(c: PoolClient, projectId: string): Promise<void> {
  await c.query(`SELECT 1 FROM change_requests WHERE project_id = $1 AND kind = 'approve_document' AND status = 'pending' ORDER BY id FOR UPDATE`, [projectId]);
}

/**
 * Ends the pending approval requests of a document, or of every document of a project (`ofId` is either's id), in the
 * caller's transaction: withdrawn (the document was skipped, or `closed`: its project was) or superseded
 * (`beforeVersionNo`: approval was asked for a newer version). Returns how many ended.
 */
export async function endDocumentApprovalRequests(c: PoolClient, ofId: string, by: string, at: Date, opts: { beforeVersionNo?: number; closed?: boolean } = {}): Promise<number> {
  const superseding = opts.beforeVersionNo !== undefined;
  const { rows } = await c.query<{ id: string; projectId: string; version: number; documentId: string }>(
    `UPDATE change_requests r SET status = $4, decided_by = $2, decided_at = $3, reason = $5
       FROM project_document_versions v JOIN project_documents d ON d.id = v.document_id
      WHERE r.kind = 'approve_document' AND r.status = 'pending' AND r.target_id = v.id
        AND $1::uuid IN (d.id, d.project_id) AND ($6::int IS NULL OR v.version_no < $6)
      RETURNING r.id, r.project_id AS "projectId", r.version, d.id AS "documentId"`,
    [ofId, by, at, superseding ? 'superseded' : 'withdrawn', superseding ? NEWER_ASKED : opts.closed ? PROJECT_CLOSED : DOCUMENT_SKIPPED, opts.beforeVersionNo ?? null],
  );
  for (const r of rows) {
    const detail = { projectId: r.projectId, version: r.version, documentId: r.documentId };
    if (superseding) await writeAudit(c, { at, action: 'change.superseded', actorUserId: by, subjectType: 'change_request', subjectId: r.id, detail });
    else await writeAudit(c, { at, action: 'change.withdrawn', actorUserId: by, subjectType: 'change_request', subjectId: r.id, detail });
  }
  return rows.length;
}

const terms = (target: Row) => ({ key: target.key as string, versionNo: target.versionNo as number });

/** What still has to hold when the approval completes: text saved since asking does not change the version that waits. */
async function stillApprovable(target: Row): Promise<Record<string, unknown>> {
  if (target.skippedAt) throw new ConflictException(DOCUMENT_MESSAGES.skipped);
  if (target.status !== 'draft') throw new ConflictException(ALREADY_APPROVED);
  return terms(target);
}

/**
 * Approval of one exact version of a project document through the project's approval count (guided mode, spec A2). Asked
 * for by the Project Manager or a Deputy while the project is Draft, Planned or Active; approved by Owners and Sponsors
 * like any change. Approving it supersedes the version approved before. Lock order: the document, then its versions.
 */
export const approveDocumentHandler: ChangeHandler = {
  kind: 'approve_document',
  targetKind: 'document_version',
  mayPropose(ctx: ProjectContext) {
    const rule = PROJECT_MATRIX['document.approve_request'];
    if (!ctx.roles.some((r) => rule.roles.includes(r))) return rule.refusal;
    if (inFamily(ctx)) return DOCUMENT_MESSAGES.family;
    return rule.states.includes(ctx.project.status) ? null : DOCUMENT_MESSAGES.readOnly;
  },
  async validate(c, _ctx, target) {
    const out = await stillApprovable(target);
    const newer = await c.query(`SELECT 1 FROM project_document_versions WHERE document_id = $1 AND version_no > $2`, [target.documentId, target.versionNo]);
    if (newer.rowCount) throw new ConflictException(NOT_NEWEST);
    return out;
  },
  async validateBeforeApply(_c, _ctx, target) {
    return stillApprovable(target);
  },
  async afterSubmit(c, ctx, target, request, at) {
    await endDocumentApprovalRequests(c, target.documentId, request.submittedBy, at, { beforeVersionNo: target.versionNo });
    await documentEvent(c, { documentId: target.documentId, versionId: target.id, kind: 'approval_requested', actorId: request.submittedBy, at, detail: { requestId: request.id } });
    await writeAudit(c, {
      at, action: 'document.approval_requested', actorUserId: request.submittedBy, subjectType: 'project_document', subjectId: target.documentId,
      detail: { projectId: ctx.project.id, ...terms(target), requestId: request.id },
    });
  },
  async apply(c, ctx, target, _terms, request, at) {
    const by = request.decidedBy as string;
    // The earlier one first: a document never has two approved versions, not even within a transaction.
    const replaced = (
      await c.query<{ id: string; versionNo: number }>(
        `UPDATE project_document_versions SET status = 'superseded' WHERE document_id = $1 AND status = 'approved' RETURNING id, version_no AS "versionNo"`,
        [target.documentId],
      )
    ).rows;
    await c.query(`UPDATE project_document_versions SET status = 'approved', approval_request_id = $2 WHERE id = $1`, [target.id, request.id]);
    const detail = { requestId: request.id };
    await documentEvent(c, { documentId: target.documentId, versionId: target.id, kind: 'approved', actorId: by, at, detail });
    // The history orders by time: the approval, then what it replaced.
    for (const r of replaced) await documentEvent(c, { documentId: target.documentId, versionId: r.id, kind: 'superseded', actorId: by, at: new Date(at.getTime() + 1), detail: { ...detail, by: target.versionNo } });
    await writeAudit(c, {
      at, action: 'document.approved', actorUserId: by, subjectType: 'project_document', subjectId: target.documentId,
      detail: { projectId: ctx.project.id, ...terms(target), requestId: request.id, superseded: replaced.map((r) => r.versionNo) },
    });
    return {};
  },
};
