/**
 * People and access (D180): the one place an Enterprise Administrator sees everyone who can use Kainow, from the
 * organisation and outside it. These are the page's filters and counts, kept apart from the screen so they are tested.
 */

import { type GrantKind, type ProjectRole, accessLabel, roleLabel } from './projects.ts';

/** One role, or one Audit or Oversight access, in a project not yet Closed (D196). */
export interface PersonAccess {
  projectId: string;
  projectName: string;
  as: ProjectRole | GrantKind;
  state: 'active' | 'scheduled' | 'on_hold' | 'suspended';
}
export interface PersonLeadership {
  scopeKind: 'organisation' | 'departments' | 'projects';
  names: string[];
  state: 'active' | 'scheduled';
}

export interface AccessPerson {
  email: string;
  displayName: string;
  role: 'enterprise_administrator' | 'member';
  status: 'invited' | 'active' | 'disabled';
  outside?: boolean;
  department?: { name: string } | null;
  access?: PersonAccess[];
  leadership?: PersonLeadership[];
}

export type AccessFrom = 'all' | 'organisation' | 'outside';
export type AccessAccount = 'all' | 'active' | 'invited' | 'disabled';
export interface AccessFilter { from: AccessFrom; account: AccessAccount; text: string }
export const NO_ACCESS_FILTER: AccessFilter = { from: 'all', account: 'all', text: '' };

/** The people the filters keep: by where they are from, by account state, and by words in the name, email, department, projects or roles. */
export function filterPeople<P extends AccessPerson>(people: readonly P[], f: AccessFilter): P[] {
  const words = f.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return people.filter((p) => {
    if (f.from === 'organisation' && p.outside) return false;
    if (f.from === 'outside' && !p.outside) return false;
    if (f.account !== 'all' && p.status !== f.account) return false;
    const hay = `${p.displayName} ${p.email} ${p.department?.name ?? ''} ${accessWords(p)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The counts on the page's tiles. */
export function accessCounts(people: readonly AccessPerson[]): { organisation: number; outside: number; active: number; invited: number; disabled: number } {
  return {
    organisation: people.filter((p) => !p.outside).length,
    outside: people.filter((p) => p.outside).length,
    active: people.filter((p) => p.status === 'active').length,
    invited: people.filter((p) => p.status === 'invited').length,
    disabled: people.filter((p) => p.status === 'disabled').length,
  };
}

/** "Showing 3 of 12 people", or "12 people" when nothing is filtered out. */
export function shownText(shown: number, total: number): string {
  const noun = (n: number) => (n === 1 ? 'person' : 'people');
  return shown === total ? `${total} ${noun(total)}` : `Showing ${shown} of ${total} ${noun(total)}`;
}

const STATE_WORDS = { active: '', scheduled: 'starts later', on_hold: 'On Hold', suspended: 'suspended' } as const;
const withState = (text: string, state: keyof typeof STATE_WORDS): string => (STATE_WORDS[state] ? `${text}, ${STATE_WORDS[state]}` : text);

/** "Project Manager"; "Member, On Hold"; "Audit access, starts later". */
export const accessText = (a: PersonAccess): string => withState(a.as === 'audit' || a.as === 'oversight' ? accessLabel(a.as) : roleLabel(a.as), a.state);

/** "Leadership access to the whole organisation"; "Leadership access to projects: Alpha, Beta". */
export const leadershipText = (l: PersonLeadership): string =>
  withState(`Leadership access to ${l.scopeKind === 'organisation' ? 'the whole organisation' : `${l.scopeKind}: ${l.names.join(', ')}`}`, l.state);

const accessWords = (p: AccessPerson): string =>
  [...(p.access ?? []).map((a) => `${a.projectName} ${accessText(a)}`), ...(p.leadership ?? []).map(leadershipText)].join(' ');

/** How many projects not yet Closed the person has a role or access in. */
export const projectCount = (p: AccessPerson): number => new Set((p.access ?? []).map((a) => a.projectId)).size;

/** The Projects column before it is opened: "3", "Leadership", "3 and Leadership" or "None". */
export function projectsText(p: AccessPerson): string {
  const n = projectCount(p);
  if ((p.leadership ?? []).length === 0) return n === 0 ? 'None' : String(n);
  return n === 0 ? 'Leadership' : `${n} and Leadership`;
}
