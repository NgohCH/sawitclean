import { useCallback, useEffect, useRef, useState } from 'react';
import { api, setSampleRoute } from './api.ts';
import { type OpenCopy, type SampleRole, type SampleRoute, type SampleView, isSamplePage, keepCopy, loosePage, nextSampleRole, readCopy } from './sample.ts';

const ROLE = 'kainow-sample-role';
const INSIDE = 'kainow-sample-inside';
const SEEN = 'kainow-sample-seen';
const kept = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string): void => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Storage is blocked: a reload starts from the Project Manager again.
  }
};
/** The copy's notes, runs and summaries opened in this tab. */
interface Seen { projectId: string | null; pages: string[] }
const keptSeen = (): Seen => {
  try {
    const s = JSON.parse(kept(SEEN) ?? 'null') as Seen | null;
    if (s && Array.isArray(s.pages)) return s;
  } catch {
    // Damaged: none.
  }
  return { projectId: null, pages: [] };
};

export interface Sample {
  /** Null until read, and always for someone who never has the sample (an external partner). */
  view: SampleView | null;
  setView: (v: SampleView) => void;
  /** Reads it again, after the organisation's switch. */
  reload: () => void;
  copy: OpenCopy | null;
  setCopy: (c: OpenCopy | null) => void;
  setRole: (r: SampleRole) => void;
  /** Set while the page on screen is the sample's. */
  route: SampleRoute;
}

/** Whether the person has the sample project, which copy is open, and whether this page belongs to it (D193). */
export function useSample(has: boolean, hash: string): Sample {
  const [view, setView] = useState<SampleView | null>(null);
  const [copy, setCopyState] = useState<OpenCopy | null>(() => readCopy(window.localStorage));
  const [role, setRoleState] = useState<SampleRole>(() => nextSampleRole(kept(ROLE)));
  const inside = useRef(kept(INSIDE) === '1');
  const [reads, setReads] = useState(0);
  const reload = useCallback(() => setReads((n) => n + 1), []);
  useEffect(() => {
    if (!has) return setView(null);
    let stale = false;
    api.get<SampleView>('/sample').then((v) => !stale && setView(v), () => undefined);
    return () => {
      stale = true;
    };
  }, [has, reads]);
  const setCopy = useCallback((c: OpenCopy | null) => {
    keepCopy(window.localStorage, c);
    setCopyState(c);
  }, []);
  const setRole = useCallback((r: SampleRole) => {
    keep(ROLE, r);
    setRoleState(r);
  }, []);

  const seen = useRef<Seen | null>(null);
  seen.current ??= keptSeen();
  if (copy && seen.current.projectId !== copy.projectId) seen.current = { projectId: copy.projectId, pages: [] };
  const now = isSamplePage(inside.current, copy, hash, seen.current.pages);
  const loose = now ? loosePage(hash) : null;
  if (loose && !seen.current.pages.includes(loose)) {
    seen.current.pages.push(loose);
    keep(SEEN, JSON.stringify(seen.current));
  }
  if (now !== inside.current) keep(INSIDE, now ? '1' : '0');
  inside.current = now;
  const route: SampleRoute = now && copy ? { projectId: copy.projectId, role } : null;
  // Set while drawing, before any page below starts to read: its first request already goes to the right place.
  setSampleRoute(route);
  return { view, setView, reload, copy, setCopy, setRole, route };
}
