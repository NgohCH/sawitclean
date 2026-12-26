/** Who may read and change a project's documents (guided mode, spec A2). Pure. */
import { RESTRICTED_ROLES } from '../discussion/audience';
import { type ProjectContext, canReadContent } from '../projects/access.service';
import { decide, type ProjectAction } from '../projects/matrix';

export const DOCUMENT_MESSAGES = {
  family: 'Documents and the PM guide are not available for parent projects or sub-projects yet.',
  readOnly: 'Documents and the PM guide are read-only while the project is Deferred, Closed or archived.',
  stale: 'Someone saved a newer version while you were writing. Copy your text, open the newest version and add your changes.',
  approvedSkip: 'An approved document cannot be skipped.',
  started: 'This document has already been started.',
  notStarted: 'Start this document first.',
  skipped: 'This document is skipped. Bring it back first.',
  alreadySkipped: 'This document is already skipped.',
  notSkipped: 'This document is not skipped.',
  text: 'Write the document (up to 100,000 characters).',
  basedOn: 'Say which version this text was based on.',
  exporter: 'Only the Project Manager, Deputies, Owner and Sponsors can export a project document.',
  format: 'Choose Word (docx) or PDF (pdf).',
  restricted: 'Choose whether the document is Restricted.',
} as const;

/** The Project Manager, Deputies, Owner and Sponsors: who read a Restricted document and who may export one. */
export const managesDocuments = (ctx: ProjectContext): boolean => ctx.roles.some((r) => (RESTRICTED_ROLES as readonly string[]).includes(r));

/** Everyone who reads the project's content; a Restricted document only the Project Manager, Deputies, Owner and Sponsors. */
export const readsDocument = (ctx: ProjectContext, d: { restricted: boolean }): boolean => canReadContent(ctx) && (!d.restricted || managesDocuments(ctx));

/** The Project Manager and Deputies read why a document was skipped. */
export const readsSkipReason = (ctx: ProjectContext): boolean => ctx.roles.includes('pm') || ctx.roles.includes('deputy_pm');

/** Parent projects and sub-projects have neither documents nor a guide yet. */
export const inFamily = (ctx: ProjectContext): boolean => ctx.project.isParent === true || (ctx.parentId ?? null) !== null;

export const mayDocument = (ctx: ProjectContext, action: Extract<ProjectAction, `document.${string}`>): boolean =>
  decide({ action, roles: ctx.roles, status: ctx.project.status }).allowed;
