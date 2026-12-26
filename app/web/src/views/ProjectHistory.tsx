import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, api, type Project } from '../api.ts';
import { formatDay, formatWhen } from '../format.ts';
import { historyEmptyText, historyLineTitle, listDeletions, type HistoryLine } from '../history.ts';
import { HISTORY_KINDS, type HistoryKind, type HistoryRow, type ProjectEvent, historyRows } from '../manage.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { RestoreAction } from './DeleteRestore.tsx';
import { Notice } from '../ui/Notice.tsx';

/**
 * The History tab (spec 7.2): the project's status changes, stages, deletions and restorations, imports, skipped documents and what the Project Manager decided about AI proposals as one table,
 * newest first, with a filter by kind. Deletions show their title and Restore only to whom the server sends them; someone
 * who may not see deletions (a 404) sees the rest.
 */
export function ProjectHistory({ project }: { project: Project }) {
  const [deletions, setDeletions] = useState<HistoryLine[] | null>(null);
  const [deletionsError, setDeletionsError] = useState<string | null>(null);
  // Deletions are offered as a kind only once they were read: someone who may not see them (a 404) never sees them named.
  const [deletionsRead, setDeletionsRead] = useState(false);
  const [events, setEvents] = useState<ProjectEvent[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [kind, setKind] = useState<HistoryKind | 'all'>('all');
  const filterId = useId();
  // After a Restore its row loses the button: say what happened and put focus on the message, not on nothing.
  const [restored, setRestored] = useState<{ text: string; n: number } | null>(null);
  const restoredRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (restored) restoredRef.current?.focus();
  }, [restored]);
  const loadDeletions = useCallback(() => {
    listDeletions(project.id).then(
      (l) => {
        setDeletions(l);
        setDeletionsError(null);
        setDeletionsRead(true);
      },
      (e) => {
        setDeletions([]);
        setDeletionsRead(false);
        setKind((k) => (k === 'Deletion' ? 'all' : k));
        setDeletionsError(e instanceof ApiError && e.status === 404 ? null : e instanceof ApiError ? e.message : 'Could not load the deletions and restorations.');
      },
    );
  }, [project.id]);
  useEffect(loadDeletions, [loadDeletions]);
  const onRestored = useCallback(
    (message: string) => {
      setRestored((r) => ({ text: message, n: (r?.n ?? 0) + 1 }));
      loadDeletions();
    },
    [loadDeletions],
  );
  useEffect(() => {
    let stale = false;
    api.get<{ events: ProjectEvent[] }>(`/projects/${project.id}/history/events`).then(
      (r) => {
        if (stale) return;
        setEvents(r.events);
        setEventsError(null);
      },
      (e) => {
        if (stale) return;
        setEvents([]);
        setEventsError(e instanceof ApiError ? e.message : "Could not load the imports and the Project Manager's decisions.");
      },
    );
    return () => {
      stale = true;
    };
  }, [project.id]);

  const rows = historyRows({ stages: project.stagePeriods, statusChanges: project.transitions, deletions: deletions ?? [], events });
  const shown = kind === 'all' ? rows : rows.filter((r) => r.kind === kind);
  const columns: Column<HistoryRow>[] = [
    { key: 'when', header: 'When', sortValue: (r) => Date.parse(r.at), cell: (r) => formatWhen(r.at) },
    { key: 'kind', header: 'Kind', sortValue: (r) => r.kind, cell: (r) => r.kind },
    { key: 'what', header: 'What', wide: true, cell: (r) => <HistoryWhat row={r} onRestored={onRestored} /> },
    { key: 'who', header: 'Who', sortValue: (r) => r.who.toLowerCase() || null, cell: (r) => r.who },
    { key: 'details', header: 'Details', wide: true, cell: (r) => r.details },
  ];

  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading" className="t-section">History</h2>
      <div className="table-filters">
        <label htmlFor={filterId}>
          Kind
          <select id={filterId} value={kind} onChange={(e) => setKind(e.target.value as HistoryKind | 'all')}>
            <option value="all">All</option>
            {HISTORY_KINDS.filter((k) => k !== 'Deletion' || deletionsRead).map((k) => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
        </label>
      </div>
      {restored && <Notice tone="success" focusRef={restoredRef}>{restored.text}</Notice>}
      {deletionsError && <Notice tone="error">{deletionsError}</Notice>}
      {eventsError && <Notice tone="error">{eventsError}</Notice>}
      <DataTable caption="History" captionHidden columns={columns} rows={shown} rowKey={(r) => r.key} loading={deletions === null} empty={historyEmptyText(kind, eventsError !== null)} />
    </section>
  );
}

/** A row's words; a deletion adds its title link and Restore when the server sends them. */
function HistoryWhat({ row, onRestored }: { row: HistoryRow; onRestored: (message: string) => void }) {
  const l = row.deletion;
  const t = l ? historyLineTitle(l) : null;
  return (
    <>
      {row.what}
      {t && (
        <>
          {' — '}
          <a href={t.href}>{t.title}</a>
        </>
      )}
      {l?.restore && (
        <>
          {' '}
          {/* A source goes to /sources/<id>/...; its kind here only picks the route and the wording. */}
          <RestoreAction kind={l.restore.kind === 'source' ? (l.kind as 'note' | 'minutes' | 'summary') : l.restore.kind} id={l.restore.id} label={`the ${l.kind === 'minutes' ? 'minutes' : l.kind} deleted on ${formatDay(l.at)}`} onDone={onRestored} />
        </>
      )}
    </>
  );
}
