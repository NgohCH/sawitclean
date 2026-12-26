/** Repeated proposals on the review page: the rows, the words and what is sent. Pure; ProposalGroup and Review only draw it. */
import type { Comparison, Group, Item, Project } from './api.ts';
import { inSample } from './api.ts';
import { mayDraftSummary } from './assist.ts';
import { type EditFields, editFormFrom, formatSpan } from './due.ts';
import { plural } from './format.ts';

export type Row = { group: Group; members: Item[] } | { item: Item };

/** The list as it is shown: a group stands at its first member, and its members are nowhere else. */
export function rowsOf(items: Item[], groups: Group[]): Row[] {
  const groupOf = new Map<string, { group: Group; members: Item[] }>();
  for (const group of groups) {
    const members = items.filter((i) => group.memberIds.includes(i.id));
    if (members.length >= 2) for (const m of members) groupOf.set(m.id, { group, members });
  }
  return items.flatMap((item): Row[] => {
    const row = groupOf.get(item.id);
    if (!row) return [{ item }];
    return row.members[0] === item ? [row] : [];
  });
}

export const tallyText = (counts: { pending: number; approved: number; rejected: number }, groups: number): string =>
  `${counts.pending} to review, ${counts.approved} approved, ${counts.rejected} rejected${groups > 0 ? ` · ${plural(groups, 'group')} of repeats` : ''}`;

/** The combined wording a group offers: never when its mentions may disagree, or when only the wording was compared. */
export const combinedOf = (g: Group): Group['combined'] => (g.mayDisagree || g.method === 'wording' ? null : g.combined);

export const firstChoice = (g: Group): string | null => (combinedOf(g) ? 'combined' : null);

/** What is chosen in a group: what the person picked while it is there, else what is offered beforehand to one who may decide. */
export function choiceOf(g: Group, members: string[], picked: string | undefined, mayReview: boolean): string | null {
  if (picked === 'combined') return combinedOf(g) ? picked : null;
  if (picked !== undefined && members.includes(picked)) return picked;
  return mayReview ? firstChoice(g) : null;
}

export const keepText = (members: number): string => `Keep this one, reject the other ${members === 2 ? 'one' : members - 1}`;

export const settledText = (no: number, members: number): string =>
  `Kept proposal ${no}, which is still to review. The other ${members === 2 ? 'one was rejected as a repeat' : `${members - 1} were rejected as repeats`} of it.`;

/** How the search for repeats stands; null when there is nothing to say. Without a method nothing was compared, so its note stands alone. */
export function comparisonLine(c: Comparison): string | null {
  if (c.state === 'looking') return 'Looking for repeats';
  if (c.state === 'none' || c.note === null) return null;
  return c.method === null ? c.note[0].toUpperCase() + c.note.slice(1) : `Compared by wording only: ${c.note}`;
}

/** Whether the latest search compared the proposals and found no repeats. */
export const foundNothing = (c: Comparison, groups: Group[]): boolean => c.state === 'done' && c.method !== null && !c.found && groups.length === 0;

const sameMembers = (a: string[], b: string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

/**
 * A fresh answer while a form is open in the list: its proposals count at once, but the groups that arrived and the end of the
 * search wait, or a card would go and the form with it. `acting`: the group the answer is about, shown as it is now, or the new
 * group of the same proposals.
 */
export function holdGroups<V extends { items: Item[]; groups: Group[]; comparison: Comparison }>(was: V, fresh: V, acting: string | null): V {
  const waiting = new Set(fresh.items.filter((i) => i.reviewStatus === 'pending').map((i) => i.id));
  const groups = was.groups.flatMap((g) => {
    const now = fresh.groups.find((f) => f.id === g.id) ?? (g.id === acting ? fresh.groups.find((f) => sameMembers(f.memberIds, g.memberIds)) : undefined);
    return now ? [now] : g.id !== acting && g.memberIds.every((id) => waiting.has(id)) ? [g] : [];
  });
  return { ...fresh, groups, comparison: fresh.comparison.state === 'looking' ? fresh.comparison : was.comparison };
}

/** An open edit of a combined wording: the proposals of its group, the passage it is based on and the fields as typed. */
export interface Draft {
  memberIds: string[];
  base: string;
  /** What is chosen to keep meanwhile: 'combined', or a proposal. */
  choice: string;
  fields: EditFields;
  /** It was begun in a group that this one replaced. */
  carried?: true;
}

/**
 * The open edits, by group, after the groups on the page changed: one whose group was replaced moves to the new group of the same
 * proposals if that offers a combined wording, else it is lost. Without the right to review all are lost.
 * null when each still has its group.
 */
export function carryDrafts(drafts: Record<string, Draft>, groups: Group[], mayReview: boolean): { drafts: Record<string, Draft>; carried: Draft[]; lost: Draft[] } | null {
  const now: Record<string, Draft> = {};
  const [carried, lost]: Draft[][] = [[], []];
  for (const [id, draft] of Object.entries(drafts)) {
    const next = !mayReview ? undefined : groups.some((g) => g.id === id) ? null : groups.find((g) => combinedOf(g) && sameMembers(g.memberIds, draft.memberIds));
    if (next === null) now[id] = draft;
    else if (next) {
      now[next.id] = { ...draft, carried: true };
      carried.push(draft);
    } else lost.push(draft);
  }
  return carried.length + lost.length > 0 ? { drafts: now, carried, lost } : null;
}

/** A refusal after which the list was loaded again, or could not be. */
export const refusalText = (message: string, loaded: boolean): string =>
  loaded ? message : `${message.replace(' The list now shows them as they are.', '')} The list could not be loaded again. Load the page to see it as it is.`;

/** One passage in the "Based on passage" list. */
export const basedOnText = (no: number, text: string, last: boolean): string =>
  `${no}: ${last ? 'last mention' : text.length > 40 ? `${text.slice(0, 40).trimEnd()}…` : text}`;

/** The due of a proposal as the comparison read it: a reviewer's dates count before the wording. */
function comparedDue(item: Item): string | null {
  const { earliest, latest } = item.reviewerDue ?? {};
  if (!earliest) return item.due;
  return latest && latest > earliest ? `${earliest} to ${latest}` : earliest;
}

/**
 * The correction fields filled with a combined wording that will be saved on `base`. The dates a reviewer set on it stay only
 * when the combined due is the one in force there; beside another due they would win over the due shown. Cleared, they do not bring
 * back the AI's event, which they had set aside (as the server does, extraction/groups.service.ts).
 */
export function combinedForm(combined: NonNullable<Group['combined']>, base: Item): EditFields {
  const form = editFormFrom(base);
  const wording = { text: combined.text, owner: combined.owner ?? '' };
  if (combined.due === comparedDue(base)) return { ...form, ...wording };
  return { ...form, ...wording, due: combined.due ?? '', dueEarliest: '', dueLatest: '', dueEvent: '', ignoreModelEvent: form.ignoreModelEvent || form.dueEarliest !== '' || form.dueEvent !== '' };
}

/** The event a proposal is read as waiting on when the wording `due` gives no date; `base` is where it will stand, `members` tell how it reads. */
function eventFor(due: string, base: Item, modelEvent: string | null, members: Item[]): string | null {
  const reading = members.find((m) => m.due === due && !m.reviewerDue?.earliest && !m.reviewerDue?.event);
  if (!reading) return null;
  const { state, reason, event } = reading.dueReading;
  // The reason is the server's (extraction/due.ts): only wording it did not understand gives way to the event the AI named.
  if (modelEvent) return state === 'event' || reason === 'wording not understood' ? modelEvent : null;
  // Read as an event by its own words, not by the event of the other proposal.
  return state === 'event' && (!reading.dueEvent || reading.reviewerDue?.ignoreModelEvent || reading === base) ? event : null;
}

/** The due these fields give once saved on `base`, in the order Kainow reads them. */
export function savedDue(f: EditFields, base: Item, members: Item[]): string | null {
  if (f.dueEvent) return `Waits on: ${f.dueEvent}`;
  if (f.dueEarliest) return `Set by reviewer: ${formatSpan(f.dueEarliest, f.dueLatest || f.dueEarliest)}`;
  const modelEvent = f.ignoreModelEvent ? null : base.dueEvent;
  const event = f.due ? eventFor(f.due, base, modelEvent, members) : modelEvent;
  return event ? `Waits on: ${event}` : f.due ? `Due: “${f.due}”` : null;
}

/** What keeping one sends: the members as the reviewer saw them, and with a combined wording all its fields, so the due shown is the due saved. */
export const settleBody = (sourceVersionId: string, members: Item[], keep: string, combined: EditFields | null) => ({
  sourceVersionId,
  members: members.map((m) => ({ id: m.id, editId: m.editId })),
  keep,
  ...(combined ? { combined } : {}),
});

/** Who may run an extraction may look for repeats: the same people who may ask for a summary (the server decides again). Never in the sample, which runs no AI. */
export const mayLookForRepeats = (p: Pick<Project, 'myRoles' | 'status'>): boolean => !inSample() && mayDraftSummary(p.myRoles, ['draft', 'planned', 'active'].includes(p.status));
