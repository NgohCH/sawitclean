import { BLOCKED_PREFIX } from './ai.ts';
import type { Run, RunParts } from './api.ts';
import { runFailureText } from './quarantine.ts';

/** What the note page says about its extraction runs, and about a long note, which is read in parts. */

const STATUS_TEXT: Record<Run['status'], string> = {
  queued: 'Waiting to start',
  running: 'Reading the notes',
  succeeded: 'Ready to review',
  failed: 'Failed',
  blocked: 'Not sent',
};

/** Shown before a long note is read; null for one read whole. */
export const longNoteHint = (partsNeeded: number): string | null =>
  partsNeeded > 1 ? `This note is long. Kainow will read it in about ${partsNeeded} parts. Each part, and looking for repeats, uses some of the AI allowance.` : null;

/** The state of a run in a few words. Between two parts it waits for its turn, but to the reader it is still reading. */
export function runWord(run: Run): string {
  if (run.resumable) return 'Stopped';
  if (run.parts && (run.status === 'queued' || run.status === 'running')) {
    return `${STATUS_TEXT.running} · part ${Math.min(run.parts.done + 1, run.parts.total)} of ${run.parts.total}`;
  }
  return STATUS_TEXT[run.status];
}

/** Why a run stopped partway, for one that can go on. */
export function stoppedText(run: Run): string {
  const said = runFailureText(run.failureCode, run.failureDetail);
  const why = said.startsWith(BLOCKED_PREFIX) ? said.slice(BLOCKED_PREFIX.length) : said;
  const reason = why === '' ? '' : `${why[0].toUpperCase()}${why.slice(1)}${why.endsWith('.') ? '' : '.'} `;
  return `Stopped after ${run.parts?.done} of ${run.parts?.total} parts. ${reason}What was found so far is kept.`;
}

const unfinished = (parts: RunParts | null): parts is RunParts => parts !== null && parts.done < parts.total;

/** Beside the count of proposals of a run that was opened before its end; null for any other. */
export const partsRead = (run: Run): string | null => (run.status === 'succeeded' && unfinished(run.parts) ? `read ${run.parts.done} of ${run.parts.total} parts` : null);

/** On the review page of such a run. */
export const incompleteText = (parts: RunParts | null): string | null =>
  unfinished(parts) ? `Kainow read only ${parts.done} of the ${parts.total} parts of this note, so there may be more to find. To read all of it, run the whole note again from its page.` : null;
