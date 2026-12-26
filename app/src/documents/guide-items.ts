/** The PM guide's checklist and phases (guided mode, spec A4). Pure: what Kainow can tick by itself is loaded in guide.service.ts. */
import type { ProjectStatus } from '../projects/matrix';
import { type DocumentKey, type GuideMode, PHASES, type Phase } from './catalogue';

export interface GuideItem {
  key: string;
  phase: Phase;
  /** `simplified` items are in both modes. */
  mode: GuideMode;
  text: string;
  /** `auto`: Kainow ticks it. `manual`: the PM. `monthly`: the PM, and it opens again on the first of the month, UTC+8. */
  kind: 'auto' | 'manual' | 'monthly';
  /** One of Kainow's own gates: it cannot be marked Not needed. */
  required?: true;
  document?: DocumentKey;
}

const item = (mode: GuideMode) => (key: string, phase: Phase, text: string, kind: GuideItem['kind'], required?: true): GuideItem => ({ key, phase, mode, text, kind, ...(required ? { required } : {}) });
const document = (mode: GuideMode) => (key: DocumentKey, phase: Phase, text: string): GuideItem => ({ key: `doc.${key}`, phase, mode, text, kind: 'auto', document: key });
const s = item('simplified');
const sd = document('simplified');
const c = item('complete');
const cd = document('complete');

export const GUIDE_ITEMS: readonly GuideItem[] = [
  sd('charter', 'initiating', 'Charter approved'),
  s('roles', 'initiating', 'Required roles accepted', 'auto', true),
  sd('scope', 'planning', 'Scope statement approved'),
  s('tasks', 'planning', 'Work broken into tasks, with the first ones authorised', 'auto'),
  s('milestones', 'planning', 'Milestones set', 'auto'),
  s('risks', 'planning', 'Main risks recorded', 'auto'),
  s('budget', 'planning', 'Budget approved', 'auto'),
  s('status_report', 'executing', 'Status report shared', 'monthly'),
  s('on_track', 'executing', 'No task overdue or blocked', 'auto'),
  s('risk_review', 'executing', 'Risks reviewed', 'monthly'),
  s('accepted', 'executing', 'Deliverables accepted', 'manual'),
  s('open_items', 'closing', 'Every open item settled', 'auto', true),
  sd('closing_report', 'closing', 'Closing report approved'),
  s('lessons', 'closing', 'Lessons learned recorded', 'auto'),
  s('handover', 'closing', 'Handover done', 'manual'),
  s('closed', 'closing', 'Outcome chosen and project closed', 'auto', true),
  cd('stakeholders', 'initiating', 'Stakeholder list approved'),
  c('earlier_lessons', 'initiating', 'Lessons from earlier projects read', 'manual'),
  c('contract_needs', 'initiating', 'Contract needs checked', 'manual'),
  c('resources', 'planning', 'People and resources planned', 'auto'),
  c('estimates', 'planning', 'Effort estimated for every open task', 'auto'),
  cd('communications', 'planning', 'Communications plan approved'),
  cd('quality', 'planning', 'Quality plan approved'),
  cd('changes', 'planning', 'Change plan approved'),
  cd('procurement', 'planning', 'Procurement plan approved'),
  c('kick_off', 'planning', 'Kick-off meeting held', 'manual'),
  c('spending', 'executing', 'Spending checked against the budget', 'monthly'),
  c('forecast', 'executing', 'Forecast finish checked against the planned end', 'monthly'),
  c('scope_changes', 'executing', 'Changes to scope went through approval', 'monthly'),
  c('quality_checks', 'executing', 'Quality checked against the plan', 'monthly'),
  c('stakeholders_informed', 'executing', 'Stakeholders kept informed', 'monthly'),
  c('team', 'executing', "Team's needs and workload reviewed", 'monthly'),
  cd('acceptance', 'executing', 'Acceptance record approved'),
  c('suppliers_closed', 'closing', 'Contracts and suppliers closed out', 'manual'),
  c('outcome_told', 'closing', 'Stakeholders told the outcome', 'manual'),
  c('released', 'closing', 'People and resources released', 'manual'),
];

export const itemsFor = (mode: GuideMode): readonly GuideItem[] => GUIDE_ITEMS.filter((i) => mode === 'complete' || i.mode === 'simplified');

/** The phase the project's own state speaks for; null while it is Deferred. */
export function suggestedPhase(status: ProjectStatus, charterSettled: boolean): Phase | null {
  switch (status) {
    case 'draft':
      return charterSettled ? 'planning' : 'initiating';
    case 'planned':
      return 'planning';
    case 'active':
      return 'executing';
    case 'closed':
      return 'closing';
    default:
      return null;
  }
}

/** The later of the suggested phase and the one the PM moved to. */
export function currentPhase(status: ProjectStatus, charterSettled: boolean, saved: Phase | null): Phase {
  const at = (p: Phase | null) => (p === null ? 0 : PHASES.indexOf(p));
  return PHASES[Math.max(at(suggestedPhase(status, charterSettled)), at(saved))];
}

export interface StoredTick {
  state: 'ticked' | 'not_needed';
  month: string | null;
}

/** `month` is the current one (UTC+8). What Kainow sees done stays done, whatever was marked before. */
export function itemState(item: GuideItem, facts: { auto: boolean; stored: StoredTick | null; skipped: boolean; month: string }): 'done' | 'open' | 'not_needed' {
  if (item.kind === 'auto' && facts.auto) return 'done';
  if (facts.skipped || facts.stored?.state === 'not_needed') return 'not_needed';
  if (item.kind === 'auto' || facts.stored === null) return 'open';
  return item.kind === 'manual' || facts.stored.month === facts.month ? 'done' : 'open';
}
