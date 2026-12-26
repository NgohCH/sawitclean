/**
 * How the Overview words its counts (U03, U15): every count says what it counts, and work waiting on someone else is
 * plain text rather than the review colour, so it never reads as the viewer's job.
 */
import type { Meaning } from './meanings.ts';

export interface CountLook { label: string; meaning?: Meaning; word?: string }

/** Proposals waiting in the project: those the viewer may decide (as the server counts them), or all of them when there are none. */
export function waitingCount({ waiting, mayDecide }: { waiting: number; mayDecide: number }): CountLook & { value: string } {
  if (mayDecide === 0) return { label: 'Proposals waiting for authorisation', value: String(waiting) };
  return { label: 'Waiting for your authorisation', value: String(mayDecide), meaning: 'review', word: 'Needs review' };
}

/** The project's labels, each with its scope in the words. */
export const OVERVIEW_LABELS = {
  overdue: 'Overdue in this project',
  dueTiles: 'Due in the next 14 days',
  needsYou: 'Needs you in this project',
  dueSoon: 'Due within 7 days',
} as const;
