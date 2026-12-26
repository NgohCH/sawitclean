/** Project documents (guided mode): what the screens show and offer. Pure: no fetching, no React. */
import type { PersonMark } from './person.ts';
import type { Meaning } from './ui/meanings.ts';

export type DocumentState = 'not_started' | 'draft' | 'waiting' | 'approved' | 'skipped';
export type DocumentPerson = { displayName: string } & PersonMark;
export interface TemplateSection { heading: string; hint: string; example?: string }

export interface DocumentMay { start: boolean; write: boolean; restrict: boolean; ask: boolean; skip: boolean; bringBack: boolean; export: boolean }

/** One row of GET /projects/:id/documents. */
export interface DocumentSummary {
  key: string;
  title: string;
  mode: 'simplified' | 'complete';
  state: DocumentState;
  restricted: boolean;
  latestVersionNo: number | null;
  approvedVersionNo: number | null;
  /** The version a waiting approval request is about. */
  pendingVersionNo: number | null;
  lastEditedBy: DocumentPerson | null;
  lastEditedAt: string | null;
  /** The reason is sent only to the Project Manager and Deputies. */
  skipped: { by: DocumentPerson; at: string; reason?: string } | null;
  may: DocumentMay;
}

export interface DocumentVersion { id: string; versionNo: number; status: 'draft' | 'approved' | 'superseded'; createdAt: string; createdBy: DocumentPerson; approvedAt: string | null }
export interface DocumentEvent { kind: string; at: string; versionNo: number | null; actor: DocumentPerson; reason?: string }

/** GET /projects/:id/documents/:key */
export interface DocumentDetail extends DocumentSummary {
  latest: (DocumentVersion & { body: string }) | null;
  approved: (DocumentVersion & { body: string }) | null;
  versions: DocumentVersion[];
  events: DocumentEvent[];
  emptySections: string[];
  /** The template's hints and examples: sent only to someone who may write here. */
  sections?: TemplateSection[];
}

export const documentsHref = (projectId: string, key?: string): string => `#/projects/${projectId}/documents${key ? `/${key}` : ''}`;

export function stateWord(d: Pick<DocumentSummary, 'state' | 'latestVersionNo' | 'approvedVersionNo' | 'pendingVersionNo'>): string {
  if (d.state === 'not_started') return 'Not started';
  if (d.state === 'skipped') return 'Skipped';
  if (d.state === 'draft') return `Draft, version ${d.latestVersionNo}`;
  if (d.state === 'waiting') return `Waiting for approval, version ${d.pendingVersionNo}`;
  const later = d.pendingVersionNo !== null
    ? `. Version ${d.pendingVersionNo} waits for approval`
    : (d.latestVersionNo ?? 0) > (d.approvedVersionNo ?? 0) ? `. Version ${d.latestVersionNo} is a draft` : '';
  return `Approved, version ${d.approvedVersionNo}${later}`;
}

const STATE_MEANING: Record<DocumentState, Meaning> = { not_started: 'off', draft: 'draft', waiting: 'review', approved: 'ok', skipped: 'off' };
export const stateMeaning = (s: DocumentState): Meaning => STATE_MEANING[s];

export const VERSION_STATE: Record<DocumentVersion['status'], { word: string; meaning: Meaning }> = {
  draft: { word: 'Draft', meaning: 'draft' },
  approved: { word: 'Approved', meaning: 'ok' },
  superseded: { word: 'Superseded', meaning: 'off' },
};

/**
 * What the page lists: the three essentials and whatever was begun, skipped or restricted; Complete lists all nine. The
 * rest may be added, by someone who may start them.
 */
export function documentRows(all: DocumentSummary[], mode: 'simplified' | 'complete' | undefined): { shown: DocumentSummary[]; others: DocumentSummary[] } {
  const shows = (d: DocumentSummary) => mode === 'complete' || d.mode === 'simplified' || d.state !== 'not_started' || d.restricted;
  return { shown: all.filter(shows), others: all.filter((d) => !shows(d) && d.may.start) };
}

const CLOSING_REPORT: Partial<Record<DocumentState, string>> = { not_started: 'has not been started', draft: 'is still a draft', waiting: 'is waiting for approval' };
/** On the page where the project is closed: a note, never a block. */
export const closingReportNote = (state: DocumentState | null | undefined): string | null =>
  state && CLOSING_REPORT[state] ? `The closing report ${CLOSING_REPORT[state]}. You can close the project without it.` : null;

export type RowAction = 'open' | 'start' | 'ask' | 'export' | 'skip' | 'bringBack';

export function rowActions(d: DocumentSummary): RowAction[] {
  const actions: Array<[RowAction, boolean]> = [
    ['open', d.latestVersionNo !== null],
    ['start', d.may.start],
    ['ask', d.may.ask],
    ['export', d.may.export],
    ['bringBack', d.may.bringBack],
    ['skip', d.may.skip],
  ];
  return actions.filter(([, on]) => on).map(([a]) => a);
}

export function emptySectionsLine(empty: readonly string[]): string | null {
  if (empty.length === 0) return null;
  return `${empty.length === 1 ? 'This section is' : 'These sections are'} still empty: ${empty.join(', ')}. You can ask for approval anyway.`;
}

/** The version the page opens on: the newest for a writer, the waiting one for an approver, the approved one for others. */
export function versionToRead(d: Pick<DocumentSummary, 'latestVersionNo' | 'approvedVersionNo' | 'pendingVersionNo'> & { may: Pick<DocumentMay, 'write'> }, approver: boolean): number | null {
  if (d.may.write) return d.latestVersionNo;
  return (approver ? d.pendingVersionNo : null) ?? d.approvedVersionNo ?? d.latestVersionNo;
}

export const exportVersion = (d: Pick<DocumentSummary, 'latestVersionNo' | 'approvedVersionNo'>): number | null => d.approvedVersionNo ?? d.latestVersionNo;
export const exportPath = (projectId: string, key: string, versionNo: number, format: 'docx' | 'pdf'): string =>
  `/projects/${projectId}/documents/${key}/versions/${versionNo}/export?format=${format}`;

const EVENT_TEXT: Readonly<Record<string, string>> = {
  started: 'Started',
  saved: 'Saved',
  approval_requested: 'Approval asked for',
  approved: 'Approved',
  superseded: 'Replaced by a later approved version',
  skipped: 'Skipped',
  brought_back: 'Brought back',
  restricted: 'Made Restricted',
  unrestricted: 'No longer Restricted',
};
export const eventText = (e: Pick<DocumentEvent, 'kind' | 'versionNo'>): string =>
  `${EVENT_TEXT[e.kind] ?? e.kind.replaceAll('_', ' ')}${e.versionNo === null ? '' : `, version ${e.versionNo}`}`;

export const TEMPLATE_LIMITS = { sections: 20, heading: 80, help: 500, reason: 1000 } as const;

/** What the server would refuse, said before it is sent. */
export function templateProblems(sections: readonly { heading: string; hint: string; example: string }[]): string[] {
  if (sections.length === 0 || sections.length > TEMPLATE_LIMITS.sections) return [`Give 1 to ${TEMPLATE_LIMITS.sections} sections.`];
  const problems = sections.flatMap((s, i) => (s.heading.trim() === '' ? [`Section ${i + 1} needs a heading.`] : []));
  const named = sections.map((s) => s.heading.trim().toLowerCase()).filter((h) => h !== '');
  if (new Set(named).size !== named.length) problems.push('Two sections have the same heading.');
  return problems;
}
