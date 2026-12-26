/** Making a guided project Active without an approved charter or scope statement: advice, never a block (guided mode, spec A2 rule 8). */
import type { Pool, PoolClient } from 'pg';
import type { DocumentKey } from './catalogue';
import type { DocumentState } from './state';
import { loadDocumentStates } from './store';

export type NeededDocument = Extract<DocumentKey, 'charter' | 'scope'>;
export const NEEDED_DOCUMENTS: readonly NeededDocument[] = ['charter', 'scope'];

/** Which of the two are neither approved nor skipped; none while the project's guide is off. */
export async function missingDocuments(db: Pool | PoolClient, projectId: string): Promise<NeededDocument[]> {
  const { mode } = (await db.query<{ mode: string | null }>(`SELECT guide_mode AS mode FROM projects WHERE id = $1`, [projectId])).rows[0];
  if (mode === null) return [];
  const settled = new Set((await loadDocumentStates(db, projectId)).filter((d) => d.settled).map((d) => d.key));
  return NEEDED_DOCUMENTS.filter((k) => !settled.has(k));
}

/** A guided project's closing report while it is neither approved nor skipped: a note on the closing page, never a block. */
export async function unfinishedClosingReport(db: Pool | PoolClient, projectId: string): Promise<DocumentState | null> {
  const { rowCount } = await db.query(`SELECT 1 FROM projects WHERE id = $1 AND guide_mode IS NOT NULL AND NOT is_parent AND parent_id IS NULL`, [projectId]);
  const report = rowCount ? (await loadDocumentStates(db, projectId)).find((d) => d.key === 'closing_report') : undefined;
  return report && !report.settled ? report.state : null;
}

/** The warning, in the Product Owner's words (spec A5). */
export function missingDocumentsWarning(missing: readonly NeededDocument[]): string {
  if (missing.length === 2) return 'This project has no approved charter or scope statement. People may start work without agreeing why, or what is included.';
  return missing[0] === 'charter'
    ? 'This project has no approved charter. People may start work without agreeing why, or who decides.'
    : 'This project has no approved scope statement. People may start work without agreeing what is included.';
}
