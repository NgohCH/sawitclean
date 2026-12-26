/**
 * The Overview's "Manage this project" actions and the History tab's rows (D175, spec 7.2). Which actions to offer mirrors
 * what the Overview offered before; the server still decides every change and explains any refusal.
 */
import type { NeededDocument, StagePeriod, Transition } from './api.ts';
import { formatDay, formatWhen } from './format.ts';
import { type HistoryLine, historyLineText } from './history.ts';
import { eventLine } from './imports.ts';
import { markOfField, personLabel } from './person.ts';
import { OUTCOME_LABEL, STATUS_LABEL, type TransitionOption } from './projects.ts';
import { ACCEPTED_BY_PM, REJECTED_BY_PM } from './records.ts';
import { kindWord } from './ui/corrections.ts';
import { STOPPED_LABEL } from './ui/graphics.ts';

/**
 * One action in "Manage this project". `form` opens its form at the top of the main column; `link` and `danger-link` go to
 * `href` (the Closing page); `action` acts at once (taking back the Project Manager's permission to close).
 */
export type ManageAction = { key: string; label: string; kind: 'form' | 'link' | 'action' | 'danger-link'; href?: string; transition?: TransitionOption };

export interface ManageInput {
  projectId: string;
  /** `transitionsFor(status, roles, isAdmin)`. */
  transitions: TransitionOption[];
  /** The Project Manager of an Active project may change its stage. */
  mayChangeStage: boolean;
  mayPrepare: boolean;
  /** An Owner or Sponsor of a project that can still close may let the Project Manager close it (or take that back). */
  mayDelegate: boolean;
  /** The Project Manager already may close it: the action takes that back. */
  delegated?: boolean;
  mayArchive: boolean;
  archived: boolean;
}

/**
 * The actions in order: the moves that do not close, Change stage, Prepare closure, letting the PM close it, Archive or
 * Unarchive, and last each move that closes, as a danger link to the Closing page. Empty when there is nothing to offer.
 */
export function manageActions(input: ManageInput): ManageAction[] {
  const closing = `#/projects/${input.projectId}/closing`;
  const out: ManageAction[] = input.transitions
    .filter((t) => t.to !== 'closed')
    .map((t) => ({ key: `to-${t.to}`, label: t.label, kind: 'form', transition: t }));
  if (input.mayChangeStage) out.push({ key: 'change-stage', label: 'Change stage', kind: 'form' });
  if (input.mayPrepare) out.push({ key: 'prepare-closure', label: 'Prepare closure', kind: 'link', href: closing });
  if (input.mayDelegate) {
    out.push(
      input.delegated
        ? { key: 'delegate-close', label: "Take back the Project Manager's permission to close", kind: 'action' }
        : { key: 'delegate-close', label: 'Let the PM close this project', kind: 'form' },
    );
  }
  if (input.mayArchive) out.push(input.archived ? { key: 'unarchive', label: 'Unarchive', kind: 'form' } : { key: 'archive', label: 'Archive', kind: 'form' });
  for (const t of input.transitions.filter((x) => x.to === 'closed')) {
    out.push({ key: `to-${t.to}`, label: `${t.label}…`, kind: 'danger-link', href: closing, transition: t });
  }
  return out;
}

/**
 * Whether the Overview shows "X may close this project. Allowed by …": while the Project Manager may close it, to
 * whoever the old "Closing and reviews" box showed to (the delegated PM, who may prepare the closure; anyone with
 * flagged items or tasks needing a new due date; an Owner or Sponsor while the project can still close).
 */
export function showDelegationLine(input: { delegated: boolean; mayPrepare: boolean; markedTasks: number; flags: number; ownerOrSponsor: boolean; closable: boolean }): boolean {
  return input.delegated && (input.mayPrepare || input.markedTasks > 0 || input.flags > 0 || (input.ownerOrSponsor && input.closable));
}

/** One line of the project's import history, or of what the Project Manager decided about AI proposals (`GET /projects/:id/history/events`). */
export interface ProjectEvent { id: string; kind: string; at: string; detail: Record<string, unknown>; reason: string | null; actor: string | null }

const DOCUMENT_NAME: Readonly<Record<NeededDocument, string>> = { charter: 'charter', scope: 'scope statement' };
const isNeeded = (key: unknown): key is NeededDocument => key === 'charter' || key === 'scope';

/** What to read before making a guided project Active without its charter or scope statement; null when nothing is missing. The server says the same. */
export function missingDocumentsWarning(missing: readonly NeededDocument[]): string | null {
  if (missing.length === 0) return null;
  if (missing.length > 1) return 'This project has no approved charter or scope statement. People may start work without agreeing why, or what is included.';
  return missing[0] === 'charter'
    ? 'This project has no approved charter. People may start work without agreeing why, or who decides.'
    : 'This project has no approved scope statement. People may start work without agreeing what is included.';
}

/** "Skipped the charter: <reason>" or "Brought back the charter"; null for any other event. */
export function documentLine(e: ProjectEvent): string | null {
  if (!isNeeded(e.detail.key)) return null;
  if (e.kind === 'document_skipped') return `Skipped the ${DOCUMENT_NAME[e.detail.key]}${e.reason ? `: ${e.reason}` : ''}`;
  return e.kind === 'document_brought_back' ? `Brought back the ${DOCUMENT_NAME[e.detail.key]}` : null;
}

export type HistoryKind = 'Status' | 'Stage' | 'Deletion' | 'Import' | 'Document' | 'Proposal';
export const HISTORY_KINDS: HistoryKind[] = ['Status', 'Stage', 'Deletion', 'Import', 'Document', 'Proposal'];

/** A row of the History tab. `deletion` is the line it came from, for its title link and Restore button. */
export interface HistoryRow { key: string; at: string; kind: HistoryKind; what: string; who: string; details: string; deletion?: HistoryLine }

const stageWhat = (s: StagePeriod): string =>
  `${s.stage}${s.substage ? `: ${s.substage}` : ''} — from ${formatWhen(s.startedAt)}${s.endedAt ? ` to ${formatWhen(s.endedAt)}` : ' (current)'}${s.stopped ? ` (${STOPPED_LABEL[s.stopped].toLowerCase()})` : ''}`;

/** A deletion's sentence without the day in front: the When column carries it. */
const deletionWhat = (l: HistoryLine): string => {
  const text = historyLineText(l);
  const prefix = `${formatDay(l.at)} — `;
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
};

const PM_DECISION: Record<string, string> = { proposal_accepted_by_pm: ACCEPTED_BY_PM, proposal_rejected_by_pm: REJECTED_BY_PM };
const RECORD_WORDS: Record<string, string> = { task: 'Task', shared_item: 'Shared item' };

/** "Accepted by the Project Manager: Decision, “Ship on Friday”"; the server leaves the wording out when it is not to be shown. */
const proposalWhat = (e: ProjectEvent): string => {
  const type = String(e.detail.type ?? '');
  return `${PM_DECISION[e.kind]}: ${RECORD_WORDS[type] ?? kindWord(type)}${typeof e.detail.text === 'string' ? `, “${e.detail.text}”` : ''}`;
};

/**
 * The project's history as one list, newest first: status changes, stages, deletions and restorations, imports, a charter
 * or scope statement that was skipped or brought back, and the Project Manager's decisions about AI proposals.
 * Rows at the same moment keep that order.
 */
export function historyRows(input: { stages: StagePeriod[]; deletions: HistoryLine[]; statusChanges: Transition[]; events?: ProjectEvent[] }): HistoryRow[] {
  const rows: HistoryRow[] = [
    ...input.statusChanges.map((t, i): HistoryRow => ({
      key: `status-${i}`,
      at: t.at,
      kind: 'Status',
      what: `${STATUS_LABEL[t.from]} → ${STATUS_LABEL[t.to]}${t.fastTrack ? ' (fast track)' : ''}${t.outcome ? `, ${OUTCOME_LABEL[t.outcome]}` : ''}${t.missingDocuments?.length ? `, without an approved ${t.missingDocuments.map((k) => DOCUMENT_NAME[k]).join(' or ')}` : ''}`,
      who: t.actor,
      details: t.reason ?? '',
    })),
    ...input.stages.map((s, i): HistoryRow => ({ key: `stage-${i}`, at: s.startedAt, kind: 'Stage', what: stageWhat(s), who: '', details: s.reason ?? '' })),
    ...input.deletions.map((l, i): HistoryRow => ({
      key: `deletion-${i}`,
      at: l.at,
      kind: 'Deletion',
      what: deletionWhat(l),
      who: l.actor ? personLabel(markOfField(l, 'actor')) : l.kind === 'ai_connection' ? 'Kainow' : '',
      details: '',
      deletion: l,
    })),
    ...(input.events ?? []).map((e): HistoryRow => {
      const row = { key: `event-${e.id}`, at: e.at, who: e.actor ?? '' };
      if (e.kind in PM_DECISION) return { ...row, kind: 'Proposal', what: proposalWhat(e), details: e.reason ?? '' };
      const line = documentLine(e);
      return { ...row, kind: line === null ? 'Import' : 'Document', what: line ?? eventLine(e), details: '' };
    }),
  ];
  // Array.prototype.sort is stable, so rows at the same moment keep the order above.
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
