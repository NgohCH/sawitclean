import { useCallback, useEffect, useState } from 'react';
import { type Project, api } from '../api.ts';
import { type Guide, type GuideItem, type GuidePhase, countLine, earlierPhase, itemPlace, itemsLeft, modeWord, nextPhase, phaseMark, sideNote } from '../guide.ts';
import { mayUseGuide, setupHref } from '../projectSetup.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { InlineForm, errText } from './ContractForms.tsx';
import { GuideModeForm } from './GuideModeForm.tsx';
import { useReturnFocus } from './useReturnFocus.ts';

const MARK = { done: '✓', current: '●', later: '○' } as const;
const MARK_WORD = { done: 'behind you', current: 'now', later: 'later' } as const;

/** The PM guide: the phase the project is in, with what to produce and what to see to before moving on. */
export function PmGuide({ project, onMode }: { project: Project; onMode: (words: string, on: boolean) => void }) {
  const base = `/projects/${project.id}/guide`;
  const [guide, setGuide] = useState<Guide | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** `mode`, or the key of the item being marked Not needed. */
  const [open, setOpen] = useState<string | null>(null);
  const { leaving } = useReturnFocus(open);

  const load = useCallback(() => {
    api.get<{ guide: Guide }>(base).then((r) => setGuide(r.guide), (e) => setError(errText(e)));
  }, [base]);
  useEffect(load, [load]);

  /** One change; the answer is the whole guide as it now stands. */
  async function send(path: string, body: object, words: string): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setGuide((await api.post<{ guide: Guide }>(`${base}/${path}`, body)).guide);
      setNotice(words);
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const move = async (to: GuidePhase) => {
    if (await send('phase', { phase: to.key }, `The guide is at ${to.label}.`)) document.getElementById('guide-phase')?.focus();
  };

  if (!guide || !guide.phase) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;
  const { phases, phase: current, may } = guide;
  const now = phases.find((p) => p.key === current) as GuidePhase;
  const next = nextPhase(phases, current);
  const earlier = earlierPhase(phases, current, guide.suggestedPhase);
  const left = itemsLeft(now);

  const row = (i: GuideItem) => {
    const place = itemPlace(i, project.id);
    const note = sideNote(i);
    const mine = i.kind !== 'auto' && may.change && i.state !== 'not_needed';
    const mayDrop = may.change && i.state === 'open' && !i.required && !i.document;
    const mayReturn = may.change && i.state === 'not_needed' && !i.document;
    return (
      <li key={i.key} className="guide-item">
        <div className="guide-item-line">
          {mine ? (
            <label className="check">
              <input type="checkbox" checked={i.state === 'done'} disabled={busy} onChange={(e) => void send(`items/${i.key}`, { state: e.target.checked ? 'ticked' : 'open' }, e.target.checked ? `Ticked: ${i.text}.` : `Open again: ${i.text}.`)} /> {i.text}
            </label>
          ) : (
            <>
              <StatusLabel meaning={i.state === 'done' ? 'ok' : i.state === 'open' ? 'draft' : 'off'} word={i.state === 'done' ? 'Done' : i.state === 'open' ? 'To do' : 'Not needed'} />
              <span>{i.text}</span>
            </>
          )}
          {note && <span className="meta">{note}</span>}
          {place && i.state !== 'not_needed' && <a href={place.href}>{place.text}<span className="visually-hidden">, for {i.text}</span></a>}
          {mayDrop && <Button variant="quiet" size="small" data-opener={i.key} onClick={() => { setNotice(null); setOpen(i.key); }}>Not needed…<span className="visually-hidden"> {i.text}</span></Button>}
          {mayReturn && <Button variant="quiet" size="small" disabled={busy} onClick={() => void send(`items/${i.key}`, { state: 'open' }, `Open again: ${i.text}.`)}>Needed after all<span className="visually-hidden">: {i.text}</span></Button>}
        </div>
        {open === i.key && (
          <div className="change-form">
            <InlineForm
              label={`${i.text}: not needed`}
              submitText="Mark Not needed"
              reasonLabel="Why it is not needed (optional)"
              reasonRequired={false}
              run={async (reason) => {
                setGuide((await api.post<{ guide: Guide }>(`${base}/items/${i.key}`, { state: 'not_needed', reason })).guide);
                return `Not needed: ${i.text}.`;
              }}
              onDone={(words) => {
                leaving('guide-phase');
                setOpen(null);
                setNotice(words);
              }}
              onCancel={() => setOpen(null)}
            />
          </div>
        )}
      </li>
    );
  };
  const lists = (p: GuidePhase, Heading: 'h4' | 'p') => {
    const produce = p.items.filter((i) => i.document);
    const before = p.items.filter((i) => !i.document);
    return [{ title: 'To produce', items: produce }, { title: 'Before moving on', items: before }]
      .filter((g) => g.items.length > 0)
      .map((g) => (
        <div key={g.title}>
          <Heading className="guide-group">{g.title}</Heading>
          <ul className="plain">{g.items.map(row)}</ul>
        </div>
      ));
  };

  return (
    <Box labelledBy="guide-heading">
      <div className="settings-box-head">
        <h2 id="guide-heading" className="box-title">PM guide</h2>
        <span className="label-stack">
          Mode: {modeWord(guide.mode)}
          {may.change && <Button size="small" data-opener="mode" aria-expanded={open === 'mode'} onClick={() => setOpen(open === 'mode' ? null : 'mode')}>Change<span className="visually-hidden"> the PM guide’s mode</span></Button>}
        </span>
      </div>
      <p className="meta">Advice for the Project Manager. Only the Project Manager and Deputies see it{may.change ? '.' : ', and only the Project Manager changes it.'}</p>
      {open === 'mode' && (
        <GuideModeForm
          projectId={project.id}
          mode={guide.mode}
          onDone={(mode, words) => {
            setOpen(null);
            onMode(words, mode !== null);
            if (mode !== null) load();
          }}
          onCancel={() => setOpen(null)}
        />
      )}
      <ol className="guide-phases" aria-label="Phases">
        {phases.map((p) => {
          const mark = phaseMark(phases, p.key, current);
          return (
            <li key={p.key} className={mark} aria-current={mark === 'current' ? 'step' : undefined}>
              <span aria-hidden="true">{MARK[mark]}</span> {p.label}<span className="visually-hidden">, {MARK_WORD[mark]}</span>
            </li>
          );
        })}
      </ol>
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {error && <Notice tone="error">{error}</Notice>}

      <h3 id="guide-phase" className="box-title" tabIndex={-1}>{countLine(now)}</h3>
      {current === 'initiating' && mayUseGuide(project) && (
        <p>The setup steps are still here: <a href={setupHref(project.id, 2)}>Assign responsibility</a> and <a href={setupHref(project.id, 3)}>First commitments</a>.</p>
      )}
      {lists(now, 'h4')}
      {may.change && (next || earlier) && (
        <div className="actions">
          {next && <Button variant="main" disabled={busy} onClick={() => void move(next)}>Go to {next.label}</Button>}
          {next && left && <span className="meta">{left}</span>}
          {earlier && <Button variant="quiet" disabled={busy} onClick={() => void move(earlier)}>Back to {earlier.label}</Button>}
        </div>
      )}
      <h3 className="box-title">The other phases</h3>
      {phases.filter((p) => p.key !== current).map((p) => (
        <details key={p.key} className="guide-other">
          <summary>{countLine(p)}</summary>
          {lists(p, 'p')}
        </details>
      ))}
    </Box>
  );
}
