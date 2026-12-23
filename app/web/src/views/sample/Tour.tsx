import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { OpenCopy } from '../../sample.ts';
import { ONLY_YOURS, ROLE_NAME, type Said } from '../../sampleText.ts';
import { type Rect, SHEET_BELOW, STEP_TITLES, TOUR, type TourState, placeTooltip, stepAfter } from '../../sampleTour.ts';
import { Button, ButtonLink } from '../../ui/Button.tsx';

const LOOK_EVERY_MS = 200;
const TOP_ROOM = 80;

/** The first of the stop's places that is on the page and shown. */
function find(state: TourState, copy: OpenCopy): Element | null {
  for (const p of TOUR[state.at].places(copy)) {
    const el = [...document.querySelectorAll(`.sample-page ${p.css}`)].find((e) => e.getClientRects().length > 0 && (!p.word || e.textContent?.trim().startsWith(p.word)));
    if (el) return el;
  }
  return null;
}

/**
 * One tooltip of the tour. It points at the real place and leaves it usable: the rest of the page is only dimmed. After
 * the person did what the step asks, it says what that changed and waits for Next. A place that is not there (a small
 * screen, already done) leaves the tooltip in the middle, and Next still works.
 */
export function Tour({ state, copy, said, canCreate, onMove, onLeave }: {
  state: TourState; copy: OpenCopy; said: Said | null; canCreate: boolean; onMove: (at: number) => void; onLeave: () => void;
}) {
  const stop = TOUR[state.at];
  const last = state.at === TOUR.length - 1;
  const box = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<Rect | null>(null);
  const [tip, setTip] = useState({ width: 360, height: 180 });
  const [view, setView] = useState({ width: window.innerWidth, height: window.innerHeight });

  // The page loads and changes under the tooltip, so the place is looked for again a few times a second while the tour is on.
  useEffect(() => {
    let shown: Element | null = null;
    // The page may scroll by itself just after it opened: for the first second or so the place is brought back into view.
    let settling = 0;
    const look = () => {
      const el = find(state, copy);
      if (el !== shown) settling = 6;
      const now = el?.getBoundingClientRect();
      if (el && now && (el !== shown || (settling-- > 0 && (now.top < 0 || now.top > window.innerHeight - TOP_ROOM)))) {
        shown = el;
        const r = now;
        const room = window.innerHeight - r.height;
        const top = window.innerWidth < SHEET_BELOW || room < 400 ? TOP_ROOM : room / 2;
        window.scrollTo({ top: window.scrollY + r.top - top, behavior: 'instant' });
      }
      const r = el?.getBoundingClientRect();
      setTarget((was) => (!r ? null : was && was.left === r.left && was.top === r.top && was.width === r.width && was.height === r.height ? was : { left: r.left, top: r.top, width: r.width, height: r.height }));
      setView((was) => (was.width === window.innerWidth && was.height === window.innerHeight ? was : { width: window.innerWidth, height: window.innerHeight }));
    };
    look();
    const timer = setInterval(look, LOOK_EVERY_MS);
    window.addEventListener('scroll', look, { passive: true });
    window.addEventListener('resize', look);
    return () => {
      clearInterval(timer);
      window.removeEventListener('scroll', look);
      window.removeEventListener('resize', look);
    };
  }, [state, copy]);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && (el.offsetWidth !== tip.width || el.offsetHeight !== tip.height)) setTip({ width: el.offsetWidth, height: el.offsetHeight });
  });
  // A new place, or what the last action did: read out from the top.
  useEffect(() => box.current?.focus({ preventScroll: true }), [state.at, said]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]');
      if (e.key !== 'Escape' || e.defaultPrevented || typing || document.querySelector('dialog[open]')) return;
      onLeave();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onLeave]);

  const spot = placeTooltip(target, view, tip);
  const person = copy.people.find((p) => p.role === stop.role);
  const changed = state.at > 0 && TOUR[state.at - 1].role !== stop.role;
  const next = said || !stop.does ? state.at + 1 : stepAfter(state.at);
  return (
    <>
      {target && <div className="tour-light" aria-hidden="true" style={{ left: target.left - 6, top: target.top - 6, width: target.width + 12, height: target.height + 12 }} />}
      <div ref={box} role="dialog" aria-labelledby="tour-title" aria-describedby="tour-text" tabIndex={-1} className={`tour-tip tour-${spot.side}`} style={spot.side === 'sheet' && view.width < SHEET_BELOW ? undefined : { left: spot.left, top: spot.top }}>
        <p id="tour-title" className="tour-title">Step {stop.step} of {STEP_TITLES.length} · {STEP_TITLES[stop.step - 1]}</p>
        <div id="tour-text">
          {said ? <p>{said.text} {ONLY_YOURS}</p> : (
            <>
              <p>{stop.text}</p>
              {changed && !last && person && <p><strong>You are now {person.name.split(' ')[0]}, {stop.role === 'member' ? 'a' : 'the'} {ROLE_NAME[stop.role]}.</strong></p>}
              {last && !canCreate && <p>Ask a Project Manager to add you to their project.</p>}
            </>
          )}
        </div>
        <div className="actions">
          {state.at > 0 && <Button size="small" onClick={() => onMove(state.at - 1)}>Back</Button>}
          {last
            ? canCreate && <ButtonLink size="small" variant="main" href="#/projects?new=plain">Create your own project</ButtonLink>
            : <Button size="small" variant={said || !stop.does ? 'main' : 'plain'} onClick={() => onMove(next)}>{said || !stop.does ? 'Next' : 'Skip this step'}</Button>}
          <Button size="small" variant="quiet" onClick={onLeave}>{last ? 'Finish' : 'Leave the tour'}</Button>
        </div>
      </div>
    </>
  );
}
