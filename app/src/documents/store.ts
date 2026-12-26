/** Reading a project's document rows, and writing a line of a document's history. */
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { type PersonMark, personSql, rowMark } from '../people/person-sql';
import { DOCUMENTS, type DocumentDef, type DocumentKey, type Section } from './catalogue';
import { type DocumentState, documentState, isSettled } from './state';

type Db = Pick<Pool | PoolClient, 'query'>;
export type Person = { displayName: string } & PersonMark;

/** One of the nine documents of a project; `id` is null while nothing was done with it. */
export interface DocumentRow {
  def: DocumentDef;
  id: string | null;
  sections: readonly Section[] | null;
  restricted: boolean;
  state: DocumentState;
  settled: boolean;
  latestVersionNo: number | null;
  approvedVersionNo: number | null;
  /** The version a waiting approval request is about. */
  pendingVersionNo: number | null;
  lastEditedBy: Person | null;
  lastEditedAt: Date | null;
  skipped: { by: Person; at: Date; reason: string } | null;
}

/** All nine documents of a project, in the catalogue's order. */
export async function loadDocuments(db: Db, projectId: string): Promise<DocumentRow[]> {
  return (await loadDocumentsOf(db, [projectId])).get(projectId) as DocumentRow[];
}

/** The same for many projects, with one query. */
export async function loadDocumentsOf(db: Db, projectIds: string[]): Promise<Map<string, DocumentRow[]>> {
  const { rows } = await db.query(
    `SELECT d.project_id AS "projectId", d.id, d.key, d.sections, d.restricted, d.skipped_at AS "skippedAt", d.skip_reason AS "skipReason",
            s.display_name AS "skipName", ${personSql('s', 'skip')},
            v.version_no AS "latestNo", v.created_at AS "editedAt", e.display_name AS "editName", ${personSql('e', 'edit')},
            (SELECT a.version_no FROM project_document_versions a WHERE a.document_id = d.id AND a.status = 'approved') AS "approvedNo",
            (SELECT max(w.version_no) FROM project_document_versions w JOIN change_requests r ON r.target_id = w.id
              WHERE w.document_id = d.id AND r.target_kind = 'document_version' AND r.status = 'pending') AS "pendingNo"
       FROM project_documents d
       LEFT JOIN users s ON s.id = d.skipped_by
       LEFT JOIN LATERAL (SELECT x.version_no, x.created_at, x.created_by FROM project_document_versions x WHERE x.document_id = d.id ORDER BY x.version_no DESC LIMIT 1) v ON true
       LEFT JOIN users e ON e.id = v.created_by
      WHERE d.project_id = ANY($1::uuid[])`,
    [projectIds],
  );
  const byDocument = new Map(rows.map((r) => [`${r.projectId}:${r.key}`, r]));
  return new Map(projectIds.map((projectId) => [projectId, DOCUMENTS.map((def) => {
    const r = byDocument.get(`${projectId}:${def.key}`);
    const facts = { versions: r?.latestNo ? 1 : 0, hasApproved: (r?.approvedNo ?? null) !== null, pending: (r?.pendingNo ?? null) !== null, skipped: !!r?.skippedAt };
    return {
      def,
      id: r?.id ?? null,
      sections: r?.sections ?? null,
      restricted: r?.restricted ?? false,
      state: documentState(facts),
      settled: isSettled(facts),
      latestVersionNo: r?.latestNo ?? null,
      approvedVersionNo: r?.approvedNo ?? null,
      pendingVersionNo: r?.pendingNo ?? null,
      lastEditedBy: r?.editName ? { displayName: r.editName, ...rowMark(r, 'edit') } : null,
      lastEditedAt: r?.editedAt ?? null,
      skipped: r?.skippedAt ? { by: { displayName: r.skipName, ...rowMark(r, 'skip') }, at: r.skippedAt, reason: r.skipReason } : null,
    };
  })]));
}

/** Where each of the nine documents of a project stands, for the guide, the warning before Active and the reminders. */
export async function loadDocumentStates(
  db: Db,
  projectId: string,
): Promise<Array<{ key: DocumentKey; title: string; id: string | null; state: DocumentState; settled: boolean; restricted: boolean; latestVersionNo: number | null; approvedVersionNo: number | null }>> {
  return (await loadDocuments(db, projectId)).map((d) => ({
    key: d.def.key, title: d.def.title, id: d.id, state: d.state, settled: d.settled, restricted: d.restricted,
    latestVersionNo: d.latestVersionNo, approvedVersionNo: d.approvedVersionNo,
  }));
}

export type DocumentEventKind = 'started' | 'saved' | 'approval_requested' | 'approved' | 'superseded' | 'skipped' | 'brought_back' | 'restricted' | 'unrestricted';

/** Writes one line of a document's history. */
export async function documentEvent(
  c: PoolClient,
  e: { documentId: string; versionId?: string | null; kind: DocumentEventKind; actorId: string; at: Date; reason?: string | null; detail?: object },
): Promise<void> {
  await c.query(
    `INSERT INTO project_document_events (id, document_id, version_id, kind, actor_id, at, reason, detail) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [uuidv7(e.at.getTime()), e.documentId, e.versionId ?? null, e.kind, e.actorId, e.at, e.reason ?? null, JSON.stringify(e.detail ?? {})],
  );
}
