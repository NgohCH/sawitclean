/** The sample project's words (D193). Loaded with its banner, not with the app. */
import type { OpenCopy, SampleChange, SampleRole } from './sample.ts';

export const SAMPLE_NAME = 'Sample project: Library refurbishment';
export const ONLY_YOURS = 'This is only in your sample and resets when you sign out.';
export const ROLE_NAME: Record<SampleRole, string> = { pm: 'Project Manager', owner: 'Owner', member: 'Member' };

export const daysLabel = (days: number): string => (days <= 1 ? 'Last day' : `${days} days left`);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayAndMonth = (day: string): string => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
export const removeQuestion = (lastDay: string | null): string =>
  `Remove the sample project from your view? You can bring it back from My profile${lastDay ? ` until ${dayAndMonth(lastDay)}` : ''}.`;
export const START_AGAIN_QUESTION = 'Start again with a fresh copy? What you changed in the sample is cleared.';

export interface Said { text: string; href: string | null }

/** What a change did and where to see it. */
export function changeSentence(change: SampleChange, copy: OpenCopy): Said {
  const { path } = change;
  const project = `#/projects/${copy.projectId}`;
  const body = (change.body ?? {}) as { assigneeId?: string };
  const data = (change.data ?? {}) as { record?: { kind?: string; id?: string; title?: string } };
  const is = (pattern: RegExp): boolean => pattern.test(path);

  if (is(/^\/(?:extractions\/[^/]+\/items|proposals)\/[^/]+\/authorise$/)) {
    const { kind, id, title } = data.record ?? {};
    const what = title ? `“${title}”` : 'it';
    if (kind !== 'task') return { text: `You authorised ${what}. It is now one of the project’s records.`, href: `${project}/work` };
    const who = copy.people.find((p) => p.userId === body.assigneeId)?.name.split(' ')[0];
    return { text: `You authorised ${what}. It is now a task${who ? ` for ${who}` : ''} on the Work board.`, href: `${project}/work/${id}` };
  }
  const task = /^\/records\/tasks\/([^/]+)\/(start|complete|block|unblock)$/.exec(path);
  if (task) {
    const did = { start: 'started the task. It moved to In progress', complete: 'completed the task. The project’s progress went up', block: 'blocked the task. The Project Manager now sees it under Needs attention', unblock: 'unblocked the task. Work can go on' }[task[2]];
    return { text: `You ${did}.`, href: `${project}/work/${task[1]}` };
  }
  if (is(/^\/projects\/[^/]+\/(?:reschedule|changes)$/)) return { text: 'You asked for new dates. Nothing moves until the Owner approves them.', href: `${project}/work` };
  if (is(/^\/changes\/(?:batch\/)?[^/]+\/approve$/)) return { text: 'You approved the change. It took effect at once, and the history shows who approved it.', href: null };
  if (is(/^\/threads\/[^/]+\/messages$/)) return { text: 'Your message is in the discussion. AI can later propose tasks and decisions from it.', href: null };
  if (is(/^\/records\/questions\/[^/]+\/answer$/)) return { text: 'You answered the question. The answer stays with it, so nobody has to ask again.', href: null };
  return { text: 'Done, in your sample only.', href: null };
}
