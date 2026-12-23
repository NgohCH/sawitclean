/**
 * The sample project in the web app (D193). Its pages are Kainow's ordinary project pages; while one is open, their
 * requests go to the session's own copy as one of its three people. Loaded with the app, so only what decides that is
 * here; the words, the banner and the tour load when the sample is opened (views/sample).
 */
export type SampleRole = 'pm' | 'owner' | 'member';
export const SAMPLE_HREF = '#/sample';

/** GET /sample */
export interface SampleView {
  state: 'shown' | 'removed' | 'ended' | 'off';
  daysLeft: number;
  lastDay: string | null;
  canCreateProject: boolean;
}

/** POST /sample/open and /sample/start-again */
export interface OpenCopy {
  projectId: string;
  marks: Record<string, string>;
  people: { role: SampleRole; userId: string; name: string }[];
  changesLeft: number;
}

export type SampleRoute = { projectId: string; role: SampleRole } | null;
/** A change that went through in the sample. */
export interface SampleChange { method: string; path: string; body: unknown; data: unknown }

export const nextSampleRole = (kept: string | null): SampleRole => (kept === 'owner' || kept === 'member' ? kept : 'pm');

/**
 * Whether the page at this address is the sample's. Notes, runs and summaries have addresses without a project, so they
 * belong to the project the person came from, or to the sample when they were open in it before (`seen`: Back). Any other page is Kainow's own from its first request.
 */
export function isSamplePage(was: boolean, copy: OpenCopy | null, hash: string, seen: readonly string[] = []): boolean {
  if (!copy) return false;
  const project = /^#\/projects\/([^/?]+)/.exec(hash);
  if (project) return project[1] === copy.projectId;
  const loose = loosePage(hash);
  return loose !== null && (was || seen.includes(loose));
}

/** A page whose address names no project: which note, run or summary it is. */
export const loosePage = (hash: string): string | null => /^#\/(?:notes|runs|summaries)\/[^/?]+/.exec(hash)?.[0] ?? null;

/** A request that only shows what a change would do; nothing is saved by it. */
export const isTrial = (path: string, body: unknown): boolean => /\/(?:preview|check)$/.test(path) || (body as { preview?: unknown } | null | undefined)?.preview === true;

/** The person's own things and the organisation's, which the page around the sample keeps reading. */
const OWN = /^\/(?:resources\/catalogue\/me|dashboard\/home|(?:sample|auth|me|notifications|organisation|operations|contracts|leadership|security|search|ai|go-live|health|about)(?:\/.*)?)$/;

/** Anything not named above goes to the copy, which refuses what it does not know: a mistake never reaches real work. */
export function samplePath(route: SampleRoute, path: string): string {
  return !route || OWN.test(path.split('?')[0]) ? path : `/sample/in/${route.projectId}/${route.role}${path}`;
}

// --- Which copy is open: kept in the browser, so a reload and a new tab find it. It holds ids and made-up names only. ---
const KEY = 'kainow-sample';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function readCopy(store: Pick<Store, 'getItem'>): OpenCopy | null {
  try {
    const c = JSON.parse(store.getItem(KEY) ?? 'null') as OpenCopy | null;
    return c && typeof c.projectId === 'string' && Array.isArray(c.people) && c.people.length === 3 && c.marks ? c : null;
  } catch {
    return null;
  }
}

export function keepCopy(store: Store, copy: OpenCopy | null): void {
  try {
    if (copy) store.setItem(KEY, JSON.stringify(copy));
    else store.removeItem(KEY);
  } catch {
    // Storage is blocked: the sample works until the page is reloaded.
  }
}
