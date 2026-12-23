/**
 * The guided tour of the sample project (D193): eight steps, each with one or more places on the real pages. The places
 * are found by the names the pages already carry, so no page knows about the tour. Loaded with the sample's banner.
 */
import type { OpenCopy, SampleChange, SampleRole } from './sample.ts';

export const STEP_TITLES = ['Start with the meeting', 'See what AI proposed', 'Authorise', 'Follow the work', 'See what a delay does', 'Talk it through', 'Keep the answers', 'Finish and hand over'] as const;

/** `at`: the place in TOUR; `on`: showing now; `taskId`: the task the person authorised for Mei; `of`: the copy it is in. */
export interface TourState { at: number; on: boolean; of: string; taskId?: string }
/** Something on the page: the first one shown that matches, and says `word` when it is one of several. */
export interface Place { css: string; word?: string }
export interface TourStop {
  step: number;
  role: SampleRole;
  href: (copy: OpenCopy, state: TourState) => string;
  /** In the order to look: a form that opened comes before the button that opens it. */
  places: (copy: OpenCopy) => Place[];
  text: string;
  /** What the person does here; without it the place is only to look at. */
  does?: RegExp;
}

const page = (copy: OpenCopy, rest = ''): string => `#/projects/${copy.projectId}${rest}`;
const APPROVE = /^\/changes\/(?:batch\/)?[^/]+\/approve$/;

export const TOUR: readonly TourStop[] = [
  { step: 1, role: 'pm', href: (c) => `#/notes/${c.marks.noteId}/v/1`, places: () => [{ css: 'section[aria-label="Notes text"]' }],
    text: 'These are the minutes of the kick-off meeting, just as someone pasted them in. Kainow starts from what people already write down.' },
  { step: 2, role: 'pm', href: (c) => `#/runs/${c.marks.runId}/${c.marks.carpetItemId}`, places: (c) => [{ css: `#item-${c.marks.carpetItemId}` }],
    text: 'AI read the minutes and proposed this task, with the name and date it found. The exact words it came from are marked in the minutes, so you can check it.' },
  { step: 3, role: 'owner', href: (c) => `#/runs/${c.marks.runId}/${c.marks.carpetItemId}`,
    places: (c) => [{ css: `#item-${c.marks.carpetItemId} form[aria-label="Authorise this proposal"]` }, { css: `#item-${c.marks.carpetItemId} button`, word: 'Authorise' }, { css: `#item-${c.marks.carpetItemId}` }],
    text: 'AI only proposes; a person decides. Press Authorise, check who does it and by when, and confirm. Leave it with Mei: you will be Mei next.',
    does: /^\/extractions\/[^/]+\/items\/[^/]+\/authorise$/ },
  { step: 4, role: 'member', href: (c) => page(c, `/work/${c.marks.blockedTaskId}`), places: (c) => [{ css: `#item-${c.marks.blockedTaskId}` }, { css: '.task-panel' }],
    text: 'Every task has one person and one date. This one is blocked, and the reason stands where everyone can see it.' },
  { step: 4, role: 'member', href: (c, s) => page(c, `/work/${s.taskId ?? c.marks.startTaskId}`), places: () => [{ css: '.task-panel button', word: 'Start' }, { css: '.task-panel' }],
    text: 'This one is yours. Press Start, and everyone sees it move to In progress.', does: /^\/records\/tasks\/[^/]+\/start$/ },
  { step: 5, role: 'pm', href: (c) => page(c, '/timeline'), places: () => [{ css: '.gantt-scroll' }],
    text: 'The shelving comes a week late. Kainow shows each task that has to wait for it, how late it becomes, and whether the project can still finish on time.' },
  { step: 5, role: 'pm', href: (c) => page(c, '/timeline'), places: () => [{ css: 'form[aria-labelledby="reschedule-heading"]' }, { css: '.reschedule button', word: 'Reschedule' }],
    text: 'Press Reschedule, then Send for approval. Nothing moves until the Owner agrees.', does: /^\/projects\/[^/]+\/reschedule$/ },
  { step: 5, role: 'owner', href: (c) => page(c, '/timeline'), places: () => [{ css: '.reschedule .settings-box-head button', word: 'Approve' }],
    text: 'The Owner sees each new date and why. Press Approve, and the plan moves for everyone.', does: APPROVE },
  { step: 6, role: 'pm', href: (c) => page(c, `/threads/${c.marks.meetingId}`), places: () => [{ css: 'aside.minutes' }],
    text: 'AI drafted these minutes from what was said in the meeting. A person reads them, corrects them and publishes them.' },
  { step: 6, role: 'member', href: (c) => page(c, `/threads/${c.marks.threadId}`), places: () => [{ css: '.composer' }],
    text: 'Talk stays with the project, not in someone’s inbox. Write a message and press Post.', does: /^\/threads\/[^/]+\/messages$/ },
  { step: 7, role: 'pm', href: (c) => page(c, `/threads/${c.marks.threadId}`), places: (c) => [{ css: `#answer-${c.marks.answerId}` }],
    text: 'Anyone can ask Kainow about the project. Its answer names its sources: select one to see the words it used.' },
  { step: 7, role: 'pm', href: (c) => page(c, `/work/${c.marks.decisionId}`), places: (c) => [{ css: `#item-${c.marks.decisionId}` }],
    text: 'What was decided stays easy to find, with who authorised it. The risks are listed below it.' },
  { step: 7, role: 'pm', href: (c) => page(c, `/work/${c.marks.questionId}`), places: (c) => [{ css: `#item-${c.marks.questionId} form` }, { css: `#item-${c.marks.questionId} button`, word: 'Answer' }],
    text: 'This question is still open. Press Answer and write what you like.', does: /^\/records\/questions\/[^/]+\/answer$/ },
  { step: 8, role: 'owner', href: (c) => page(c, '/resources'), places: () => [{ css: 'section[aria-labelledby="finance-heading"]' }],
    text: 'What the project may spend and what it has spent, beside the people and things it needs.' },
  { step: 8, role: 'owner', href: (c) => page(c), places: () => [{ css: '.box-title', word: 'Lessons learned' }],
    text: 'What the team learned is kept here, and offered to the next project.' },
  { step: 8, role: 'owner', href: (c) => page(c, `/outputs/${c.marks.outputId}`), places: () => [{ css: 'section[aria-labelledby="output-approvals"] button', word: 'Approve' }],
    text: 'The finished floor plan waits for you, the Owner. Press Approve to accept it.', does: APPROVE },
  { step: 8, role: 'pm', href: (c) => page(c), places: () => [],
    text: 'That is the whole way from a meeting to a finished result. Look around as long as you like: nothing here is real.' },
];

export const doneBy = (state: TourState, change: SampleChange): boolean => TOUR[state.at].does?.test(change.path) ?? false;

/** Remembers the task just authorised when it is Mei's, who starts it in the next step. */
export function noteChange(state: TourState, change: SampleChange, copy: OpenCopy): TourState {
  const record = (change.data as { record?: { kind?: string; id?: string } } | null)?.record;
  const mei = copy.people.find((p) => p.role === 'member')?.userId;
  return record?.kind === 'task' && record.id && (change.body as { assigneeId?: string } | null)?.assigneeId === mei ? { ...state, taskId: record.id } : state;
}

/** The first place of the next step, or the last place of all. */
export function stepAfter(at: number): number {
  const next = TOUR.findIndex((s) => s.step > TOUR[at].step);
  return next < 0 ? TOUR.length - 1 : next;
}

/** Where the tour was in the copy `of`; a fresh copy starts it over, for nothing was done in it yet. */
export function readTour(kept: string | null, of: string): TourState {
  try {
    const s = JSON.parse(kept ?? 'null') as TourState | null;
    if (s && s.of === of && Number.isInteger(s.at) && s.at >= 0 && s.at < TOUR.length) return { at: s.at, on: s.on === true, of, ...(typeof s.taskId === 'string' && { taskId: s.taskId }) };
  } catch {
    // Damaged: from the start.
  }
  return { at: 0, on: false, of };
}

export const tourButton = (s: TourState): string => (s.at > 0 && s.at < TOUR.length - 1 ? 'Carry on with the tour' : 'Start the tour');

export interface Rect { left: number; top: number; width: number; height: number }
interface Size { width: number; height: number }
const GAP = 14;
const EDGE = 8;
/** Below this width the tooltip is a sheet at the bottom of the screen. */
export const SHEET_BELOW = 600;

/** Where the tooltip goes: under the place, else over it, else at the bottom of the screen; in the middle without a place. */
export function placeTooltip(target: Rect | null, view: Size, tip: Size): { left: number; top: number; side: 'above' | 'below' | 'centre' | 'sheet' } {
  const sheet = { left: Math.max(EDGE, view.width - tip.width - 24), top: view.height - tip.height - EDGE, side: 'sheet' as const };
  if (view.width < SHEET_BELOW) return { ...sheet, left: 0 };
  if (!target) return { left: (view.width - tip.width) / 2, top: Math.max(EDGE, (view.height - tip.height) / 2), side: 'centre' };
  const left = Math.min(Math.max(EDGE, target.left + target.width / 2 - tip.width / 2), view.width - tip.width - EDGE);
  const below = target.top + target.height + GAP;
  if (below + tip.height + EDGE <= view.height) return { left, top: below, side: 'below' };
  const above = target.top - GAP - tip.height;
  return above >= EDGE ? { left, top: above, side: 'above' } : sheet;
}
