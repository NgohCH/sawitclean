/** The PM guide (guided mode): what the screen shows and offers. Pure: no fetching, no React. */
import { type DocumentState, documentsHref } from './documents.ts';

export type GuideMode = 'simplified' | 'complete';
export type PhaseKey = 'initiating' | 'planning' | 'executing' | 'closing';

export interface GuideItem {
  key: string;
  text: string;
  /** `auto`: Kainow ticks it. `monthly`: the PM, again each month. */
  kind: 'auto' | 'manual' | 'monthly';
  required: boolean;
  document: string | null;
  documentState: DocumentState | null;
  state: 'open' | 'done' | 'not_needed';
  reason: string | null;
}
export interface GuidePhase { key: PhaseKey; label: string; items: GuideItem[] }

/** GET /projects/:id/guide */
export interface Guide {
  mode: GuideMode | null;
  phase: PhaseKey | null;
  suggestedPhase: PhaseKey | null;
  phases: GuidePhase[];
  may: { change: boolean };
}

export const guideHref = (projectId: string): string => `#/projects/${projectId}/guide`;

export const GUIDE_CHOICES: readonly { value: GuideMode | 'off'; word: string; text: string }[] = [
  { value: 'simplified', word: 'Simplified', text: 'A short checklist and three documents: charter, scope statement and closing report.' },
  { value: 'complete', word: 'Complete', text: 'A longer checklist and nine documents, for larger projects.' },
  { value: 'off', word: 'No guide', text: 'You run the project your own way. The documents are still there.' },
];
export const modeWord = (mode: GuideMode | null): string => (mode === null ? 'Off' : mode === 'simplified' ? 'Simplified' : 'Complete');

/** The New project form's choice: what the person picked, else Simplified in the setup guide and for a first-time PM. */
export const chosenGuide = (picked: GuideMode | 'off' | null, o: { guided: boolean; newToThis: boolean }): GuideMode | 'off' => picked ?? (o.guided || o.newToThis ? 'simplified' : 'off');

const openItems = (p: GuidePhase) => p.items.filter((i) => i.state === 'open').length;

export function countLine(p: GuidePhase): string {
  const needed = p.items.filter((i) => i.state !== 'not_needed').length;
  return needed === 0 ? `${p.label}: nothing to do` : `${p.label}: ${needed - openItems(p)} of ${needed} done`;
}

/** Said beside the button to the next phase: open items never stop anyone. */
export function itemsLeft(p: GuidePhase): string | null {
  const n = openItems(p);
  return n === 0 ? null : `${n === 1 ? '1 item is' : `${n} items are`} still open. You can go on.`;
}

const at = (phases: readonly GuidePhase[], key: PhaseKey) => phases.findIndex((p) => p.key === key);

export function phaseMark(phases: readonly GuidePhase[], key: PhaseKey, current: PhaseKey): 'done' | 'current' | 'later' {
  const by = at(phases, key) - at(phases, current);
  return by < 0 ? 'done' : by === 0 ? 'current' : 'later';
}

export const nextPhase = (phases: readonly GuidePhase[], current: PhaseKey): GuidePhase | null => phases[at(phases, current) + 1] ?? null;

/** The phase to go back to; none when the project's own state already puts it at least here. */
export const earlierPhase = (phases: readonly GuidePhase[], current: PhaseKey, suggested: PhaseKey | null): GuidePhase | null =>
  at(phases, current) > Math.max(0, suggested ? at(phases, suggested) : 0) ? phases[at(phases, current) - 1] : null;

const PLACES: Readonly<Record<string, { tab: string; text: string }>> = {
  roles: { tab: 'people', text: 'People' },
  tasks: { tab: 'work', text: 'Work' },
  milestones: { tab: 'work', text: 'Work' },
  risks: { tab: 'proposals', text: 'Proposals' },
  budget: { tab: 'resources', text: 'Resources' },
  on_track: { tab: 'work', text: 'Work' },
  resources: { tab: 'resources', text: 'Resources' },
  estimates: { tab: 'work', text: 'Work' },
  open_items: { tab: 'closing', text: 'Closing' },
  lessons: { tab: 'closing', text: 'Closing' },
  closed: { tab: 'closing', text: 'Closing' },
};

/** Where an automatic item is settled. */
export function itemPlace(i: Pick<GuideItem, 'key' | 'document'>, projectId: string): { href: string; text: string } | null {
  if (i.document) return { href: documentsHref(projectId, i.document), text: 'Open' };
  const place = PLACES[i.key];
  return place ? { href: `#/projects/${projectId}/${place.tab}`, text: place.text } : null;
}

const DOCUMENT_NOTE: Record<DocumentState, string | null> = { not_started: 'Not started', draft: 'Draft', waiting: 'Waiting for approval', approved: null, skipped: 'Skipped' };

export function sideNote(i: GuideItem): string | null {
  if (i.documentState) return DOCUMENT_NOTE[i.documentState];
  if (i.state === 'not_needed') return i.reason;
  return i.kind === 'auto' ? 'Kainow ticks this' : i.kind === 'monthly' ? 'Every month' : null;
}
