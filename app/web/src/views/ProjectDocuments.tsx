import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { go } from '../App.tsx';
import { type DocumentDetail, type DocumentSummary, documentRows, documentsHref, rowActions, stateMeaning, stateWord } from '../documents.ts';
import { formatWhen } from '../format.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { Notice } from '../ui/Notice.tsx';
import { PersonName } from '../ui/PersonName.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { errText } from './ContractForms.tsx';
import { AskForm, ExportLinks, SkipForm } from './DocumentForms.tsx';
import { useReturnFocus } from './useReturnFocus.ts';

/** The Documents tab: each document, its state in words, and what this person may do with it. */
export function ProjectDocuments({ projectId, guideMode, onChanged }: { projectId: string; guideMode?: 'simplified' | 'complete'; onChanged: () => void }) {
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ kind: 'ask'; document: DocumentDetail } | { kind: 'skip'; document: DocumentSummary } | null>(null);
  const [adding, setAdding] = useState('');
  const { leaving } = useReturnFocus(form && `${form.kind}-${form.document.key}`);

  const load = useCallback(() => {
    api.get<{ documents: DocumentSummary[] }>(`/projects/${projectId}/documents`).then((r) => setDocuments(r.documents), (e) => setError(errText(e)));
  }, [projectId]);
  useEffect(load, [load]);

  const changed = (words: string) => {
    leaving('documents-heading');
    setForm(null);
    setNotice(words);
    load();
    onChanged();
  };
  /** One step from a row: a second press while it is sent does nothing. */
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (e) {
      setError(errText(e));
      // Someone else moved first: show where the document is now.
      if (e instanceof ApiError && e.status === 409) load();
    } finally {
      setBusy(false);
    }
  }
  const start = (key: string) => run(async () => {
    await api.post(`/projects/${projectId}/documents/${key}/start`);
    go(`${documentsHref(projectId, key)}?write=1`);
  });
  const ask = (key: string) => run(async () => {
    const { document } = await api.get<{ document: DocumentDetail }>(`/projects/${projectId}/documents/${key}`);
    setForm({ kind: 'ask', document });
  });
  const bringBack = (d: DocumentSummary) => run(async () => {
    await api.post(`/projects/${projectId}/documents/${d.key}/bring-back`);
    changed(`${d.title} is back.`);
    document.getElementById('documents-heading')?.focus();
  });

  const { shown, others } = documentRows(documents ?? [], guideMode);
  const of = (d: DocumentSummary) => <span className="visually-hidden"> {d.title}</span>;
  const columns: Column<DocumentSummary>[] = [
    {
      key: 'document',
      header: 'Document',
      cell: (d) => (
        <span className="label-stack">
          {d.latestVersionNo === null ? d.title : <a href={documentsHref(projectId, d.key)}>{d.title}</a>}
          {d.restricted && <StatusLabel meaning="off" word="Restricted" />}
        </span>
      ),
    },
    {
      key: 'state',
      header: 'State',
      cell: (d) => (
        <span>
          <StatusLabel meaning={stateMeaning(d.state)} word={stateWord(d)} />
          {d.skipped?.reason && <span className="hint">{d.skipped.reason}</span>}
        </span>
      ),
    },
    {
      key: 'edited',
      header: 'Last change',
      cell: (d) => (d.skipped ? <>Skipped by <PersonName person={d.skipped.by} />, {formatWhen(d.skipped.at)}</> : d.lastEditedBy && d.lastEditedAt ? <><PersonName person={d.lastEditedBy} />, {formatWhen(d.lastEditedAt)}</> : '—'),
    },
    {
      key: 'actions',
      header: 'Actions',
      wide: true,
      cell: (d) => {
        const actions = rowActions(d).filter((a) => a !== 'open');
        if (actions.length === 0) return d.latestVersionNo === null ? '—' : <a href={documentsHref(projectId, d.key)}>Open{of(d)}</a>;
        return (
          <div className="actions">
            {actions.map((a) =>
              a === 'export' ? <ExportLinks key={a} projectId={projectId} document={d} />
                : a === 'start' ? <Button key={a} size="small" disabled={busy} onClick={() => void start(d.key)}>Start writing{of(d)}</Button>
                  : a === 'ask' ? <Button key={a} size="small" disabled={busy} data-opener={`ask-${d.key}`} onClick={() => void ask(d.key)}>Ask for approval{of(d)}</Button>
                    : a === 'skip' ? <Button key={a} size="small" variant="quiet" data-opener={`skip-${d.key}`} onClick={() => { setNotice(null); setForm({ kind: 'skip', document: d }); }}>Skip{of(d)}</Button>
                      : <Button key={a} size="small" disabled={busy} onClick={() => void bringBack(d)}>Bring back{of(d)}</Button>,
            )}
          </div>
        );
      },
    },
  ];

  return (
    <Box labelledBy="documents-heading">
      <h2 id="documents-heading" className="box-title" tabIndex={-1}>Documents</h2>
      <p className="meta">What the project agrees in writing. An Owner or Sponsor approves a version, and every earlier version is kept.</p>
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {error && <Notice tone="error">{error}</Notice>}
      {form?.kind === 'ask' && <AskForm key={form.document.key} projectId={projectId} document={form.document} onDone={changed} onCancel={() => setForm(null)} />}
      {form?.kind === 'skip' && <SkipForm key={form.document.key} projectId={projectId} document={form.document} onDone={changed} onCancel={() => setForm(null)} />}
      <DataTable caption="The project's documents" captionHidden columns={columns} rows={shown} rowKey={(d) => d.key} loading={documents === null && !error} empty="There are no documents you can read." />
      {others.length > 0 && (
        <form
          className="change-form stack"
          aria-label="Add another document"
          onSubmit={(e) => {
            e.preventDefault();
            if (adding) void start(adding);
          }}
        >
          <label>
            Add another document
            <select required value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">Choose a document</option>
              {others.map((d) => <option key={d.key} value={d.key}>{d.title}</option>)}
            </select>
          </label>
          <div className="actions"><Button type="submit" disabled={busy}>Start writing</Button></div>
        </form>
      )}
    </Box>
  );
}
