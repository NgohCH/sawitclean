import { Fragment, type MouseEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { go } from '../../App.tsx';
import { api, onSample } from '../../api.ts';
import type { OpenCopy, SampleRole, SampleView } from '../../sample.ts';
import { ONLY_YOURS, ROLE_NAME, SAMPLE_NAME, START_AGAIN_QUESTION, type Said, changeSentence, daysLabel } from '../../sampleText.ts';
import { TOUR, type TourState, doneBy, noteChange, readTour, tourButton } from '../../sampleTour.ts';
import { Button } from '../../ui/Button.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { StatusRegion } from '../../ui/StatusRegion.tsx';
import { removeSample, sampleError } from './SampleCard.tsx';
import { Tour } from './Tour.tsx';

const TOUR_KEY = 'kainow-sample-tour';
function keptTour(of: string): TourState {
  try {
    return readTour(sessionStorage.getItem(TOUR_KEY), of);
  } catch {
    return readTour(null, of);
  }
}
/** Kept for the browser tab, so a reload goes on where it was. */
export function keepTour(state: TourState): void {
  try {
    sessionStorage.setItem(TOUR_KEY, JSON.stringify(state));
  } catch {
    // Storage is blocked: a reload starts the tour again.
  }
}

/** Refusals after which the page below cannot go on. */
const STOPS = new Set(['sample_reset', 'sample_not_shown', 'sample_closed', 'sample_unavailable']);

/**
 * Around every page of the sample project (D193): the banner that says it is a tutorial and lets the person act as one of
 * its people, what their last change did, and the page itself, which is Kainow's ordinary one.
 */
export function SampleFrame({ view, copy, role, onRole, onCopy, onView, children }: {
  view: SampleView | null; copy: OpenCopy; role: SampleRole;
  onRole: (r: SampleRole) => void; onCopy: (c: OpenCopy | null) => void; onView: (v: SampleView) => void; children: ReactNode;
}) {
  const [said, setSaid] = useState<Said | null>(null);
  const [stopped, setStopped] = useState<{ code: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tour, setTourState] = useState(() => keptTour(copy.projectId));
  /** The change that did what the tour's step asks. */
  const [done, setDone] = useState<Said | null>(null);
  const tourNow = useRef(tour);
  const setTour = useCallback((s: TourState) => {
    tourNow.current = s;
    keepTour(s);
    setTourState(s);
  }, []);
  const moveTour = useCallback((at: number) => {
    const s = { ...tourNow.current, at, on: true };
    setDone(null);
    setSaid(null);
    setTour(s);
    onRole(TOUR[at].role);
    go(TOUR[at].href(copy, s));
  }, [copy, onRole, setTour]);
  const leaveTour = useCallback(() => {
    setTour({ ...tourNow.current, on: false });
    setDone(null);
    // Its button comes back once the tooltip is gone.
    setTimeout(() => document.getElementById('sample-tour')?.focus(), 0);
  }, [setTour]);
  // Opened with "Start the tour": go to its first place. On a page of the sample again after leaving it, the tour waits to be asked.
  const first = useRef(true);
  useEffect(() => {
    if (first.current && tourNow.current.on && tourNow.current.at === 0) moveTour(0);
    first.current = false;
  }, [moveTour]);

  useEffect(() => onSample((e) => {
    if ('change' in e) {
      setError(null);
      const what = changeSentence(e.change, copy);
      setSaid(what);
      const t = tourNow.current;
      if (t.on && doneBy(t, e.change)) {
        setTour(noteChange(t, e.change, copy));
        setDone(what);
      }
    } else if (STOPS.has(e.code)) setStopped(e);
  }), [copy, setTour]);
  useEffect(() => {
    setStopped(null);
    setSaid(null);
  }, [copy.projectId]);

  const open = (path: '/sample/open' | '/sample/start-again') => {
    setBusy(true);
    setError(null);
    api.post<OpenCopy>(path).then(
      (c) => {
        onCopy(c);
        setStopped(null);
        setDone(null);
        setTour({ at: 0, on: false, of: c.projectId });
        go(`#/projects/${c.projectId}`);
      },
      (e) => setError(sampleError(e)),
    ).finally(() => setBusy(false));
  };
  const remove = () => {
    removeSample(view).then((v) => {
      if (!v) return;
      onView(v);
      onCopy(null);
      go('#/projects');
    }, (e) => setError(sampleError(e)));
  };
  // A file or export opens at an address of its own: say why it is not here instead of showing the server's bare answer.
  const onClick = (e: MouseEvent<HTMLElement>) => {
    const href = (e.target as Element).closest?.('a')?.getAttribute('href') ?? '';
    const inside = href.indexOf(`/sample/in/${copy.projectId}/${role}/`);
    if (inside < 0) return;
    e.preventDefault();
    api.get(href.slice(inside)).then(() => undefined, (err) => setError(sampleError(err)));
  };

  return (
    <div className={tour.on ? 'sample sample-touring' : 'sample'} onClickCapture={onClick}>
      <section className="sample-banner" aria-label="Sample project">
        <div>
          <p className="sample-head"><span className="sample-tag">Tutorial</span> <strong>{SAMPLE_NAME}</strong>{view && view.daysLeft > 0 && <span className="meta">{daysLabel(view.daysLeft)}</span>}</p>
          <p>Try anything. Only you see your changes, and they reset when you sign out.</p>
        </div>
        <div className="sample-controls">
          <label>
            You are
            <select value={role} onChange={(e) => onRole(e.target.value as SampleRole)}>
              {copy.people.map((p) => <option key={p.role} value={p.role}>{p.name.split(' ')[0]}, {ROLE_NAME[p.role]}</option>)}
            </select>
          </label>
          {!tour.on && <Button id="sample-tour" size="small" onClick={() => moveTour(tourButton(tour) === 'Start the tour' ? 0 : tour.at)}>{tourButton(tour)}</Button>}
          <Button size="small" disabled={busy} onClick={() => window.confirm(START_AGAIN_QUESTION) && open('/sample/start-again')}>Start again</Button>
          <Button size="small" variant="quiet" onClick={remove}>Remove from my view</Button>
        </div>
        <StatusRegion>
          {said && <Notice tone="success" live={false}>{said.text} {said.href && <a href={said.href}>Show me</a>}<br />{ONLY_YOURS}</Notice>}
        </StatusRegion>
        {error && <Notice tone="error">{error}</Notice>}
      </section>
      {stopped ? (
        <main className="page">
          <Notice tone="info">{stopped.message}</Notice>
          <div className="actions">
            {stopped.code !== 'sample_not_shown' && <Button variant="main" disabled={busy} onClick={() => open('/sample/open')}>Open it again</Button>}
            <a href="#/projects">Projects</a>
          </div>
        </main>
      ) : (
        <div className="sample-page"><Fragment key={`${copy.projectId}:${role}`}>{children}</Fragment></div>
      )}
      {tour.on && !stopped && <Tour state={tour} copy={copy} said={done} canCreate={view?.canCreateProject === true} onMove={moveTour} onLeave={leaveTour} />}
    </div>
  );
}
