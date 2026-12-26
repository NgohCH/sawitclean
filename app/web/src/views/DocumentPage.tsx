import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { type DocumentDetail, type DocumentVersion, type TemplateSection, VERSION_STATE, documentsHref, eventText, stateMeaning, stateWord, versionToRead } from '../documents.ts';
import { formatWhen } from '../format.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { DetailLayout } from '../ui/DetailLayout.tsx';
import { Notice } from '../ui/Notice.tsx';
import { PersonName } from '../ui/PersonName.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { UNSAVED, useLeaveGuard } from '../ui/useLeaveGuard.ts';
import { leaveGuard } from '../ui/leaveGuard.ts';
import { STACKED_MEDIA, useMedia } from '../ui/useMedia.ts';
import { ChangeRequestPanel, useRequests } from './ChangeRequest.tsx';
import { errText } from './ContractForms.tsx';
import { AskForm, ExportLinks, SkipForm } from './DocumentForms.tsx';
import { Markdown } from './Markdown.tsx';
import { useReturnFocus } from './useReturnFocus.ts';

const HEADING = 'document-heading';
const never = () => undefined;
const Text = ({ body }: { body: string }) => <Markdown markdown={body} idPrefix="document" known={() => false} onMarker={never} headingLevel={3} />;

/** One project document: read it, write it, ask for its approval, and see every earlier version. */
export function DocumentPage({ projectId, documentKey, approves, onChanged }: { projectId: string; documentKey: string; /** An Owner or Sponsor. */ approves: boolean; onChanged: () => void }) {
  const base = `/projects/${projectId}/documents/${documentKey}`;
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [form, setForm] = useState<'ask' | 'skip' | null>(null);
  // The version on screen; null follows the one this person comes for.
  const [picked, setPicked] = useState<{ no: number; body: string } | null>(null);
  const { requests, reload: reloadRequests } = useRequests(projectId);
  const { leaving } = useReturnFocus(form ?? (writing ? 'write' : null));
  const focusHeading = () => requestAnimationFrame(() => document.getElementById(HEADING)?.focus());

  const load = useCallback(async () => {
    try {
      setDoc((await api.get<{ document: DocumentDetail }>(base)).document);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setGone(true);
      else setError(errText(e));
    }
    reloadRequests();
  }, [base, reloadRequests]);
  const first = useRef(true);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!doc || !first.current) return;
    first.current = false;
    // "Start writing" on the list lands here with the text open.
    if (/[?&]write=1/.test(window.location.hash) && doc.may.write) {
      setWriting(true);
      // Used once: reloading the page later shows the document, not the open text.
      window.history.replaceState(null, '', window.location.hash.replace(/[?&]write=1/, ''));
    } else focusHeading();
  }, [doc]);

  const back = <p><a href={documentsHref(projectId)}>All documents</a></p>;

  // The version to read is not always sent with the document: the one waiting may be neither the newest nor the approved.
  const wanted = doc && !picked ? versionToRead(doc, approves) : null;
  const sent = doc && [doc.latest, doc.approved].find((v) => v?.versionNo === wanted);
  const read = useCallback(async (no: number) => {
    setError(null);
    try {
      setPicked({ no, body: (await api.get<{ version: { body: string } }>(`${base}/versions/${no}`)).version.body });
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    }
  }, [base]);
  useEffect(() => {
    if (wanted !== null && !sent) void read(wanted);
  }, [wanted, sent, read]);

  if (gone) return <Box label="Document">{back}<p role="status">This document was not found, or you cannot read it.</p></Box>;
  if (!doc) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;

  const shown = picked ?? (sent ? { no: sent.versionNo, body: sent.body } : null);
  const shownVersion = doc.versions.find((v) => v.versionNo === shown?.no);
  const waiting = requests.filter((r) => r.kind === 'approve_document' && r.status === 'pending' && r.document?.key === documentKey);

  const settled = (words: string) => {
    leaving(HEADING);
    setForm(null);
    setNotice(words);
    // Only once the document is read again: until then the version that waited would be fetched once more, and stay.
    void load().then(() => setPicked(null));
    onChanged();
  };
  async function act(path: string, body: object, words: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setDoc((await api.post<{ document: DocumentDetail }>(`${base}/${path}`, body)).document);
      setNotice(words);
      onChanged();
      if (path === 'start') setWriting(true);
      else focusHeading();
    } catch (e) {
      setError(errText(e));
      if (e instanceof ApiError && e.status === 409) void load();
    } finally {
      setBusy(false);
    }
  }
  const open = (what: 'ask' | 'skip') => {
    setNotice(null);
    setForm(what);
  };

  if (writing && doc.latest) {
    return (
      <Writer
        base={base}
        document={doc}
        onSaved={(d) => {
          leaving(HEADING);
          setDoc(d);
          setPicked(null);
          setWriting(false);
          setNotice(d.latestVersionNo === doc.latestVersionNo ? 'Nothing had changed, so there is no new version.' : `Saved as version ${d.latestVersionNo}.`);
          onChanged();
        }}
        onClose={() => {
          setWriting(false);
          void load();
        }}
      />
    );
  }

  const columns: Column<DocumentVersion>[] = [
    { key: 'version', header: 'Version', nowrap: true, cell: (v) => `Version ${v.versionNo}` },
    { key: 'state', header: 'State', cell: (v) => (v.versionNo === doc.pendingVersionNo ? <StatusLabel meaning="review" word="Waiting for approval" /> : <StatusLabel meaning={VERSION_STATE[v.status].meaning} word={VERSION_STATE[v.status].word} />) },
    { key: 'by', header: 'Written by', cell: (v) => <><PersonName person={v.createdBy} />, {formatWhen(v.createdAt)}</> },
    {
      key: 'read',
      header: 'Text',
      cell: (v) => (v.versionNo === shown?.no ? 'Shown above' : (
        <Button size="small" variant="quiet" onClick={() => void read(v.versionNo).then((ok) => ok && focusHeading())}>Read<span className="visually-hidden"> version {v.versionNo}</span></Button>
      )),
    },
  ];

  return (
    <section aria-labelledby={HEADING}>
      {back}
      <Box as="div">
        <div className="settings-box-head">
          <h2 id={HEADING} className="box-title" tabIndex={-1}>{doc.title}</h2>
          <span className="label-stack">
            <StatusLabel meaning={stateMeaning(doc.state)} word={stateWord(doc)} />
            {doc.restricted && <StatusLabel meaning="off" word="Restricted" />}
          </span>
        </div>
        {doc.restricted && <p className="meta">Only the Project Manager, Deputies, Owner and Sponsors can read it.</p>}
        {doc.skipped && (
          <p className="meta">
            Skipped by <PersonName person={doc.skipped.by} />, {formatWhen(doc.skipped.at)}{doc.skipped.reason ? `: ${doc.skipped.reason}` : '.'}
          </p>
        )}
        <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="actions">
          {doc.may.start && <Button variant="main" disabled={busy} onClick={() => void act('start', {}, 'Version 1 is ready to write.')}>Start writing</Button>}
          {doc.may.write && <Button data-opener="write" onClick={() => { setNotice(null); setForm(null); setWriting(true); }}>Write</Button>}
          {doc.may.ask && <Button variant="main" data-opener="ask" onClick={() => open('ask')}>Ask for approval</Button>}
          {doc.may.bringBack && <Button disabled={busy} onClick={() => void act('bring-back', {}, `${doc.title} is back.`)}>Bring back</Button>}
          {doc.may.restrict && (
            <Button disabled={busy} onClick={() => void act('restricted', { restricted: !doc.restricted }, doc.restricted ? 'Everyone who reads the project can read it now.' : 'Only the Project Manager, Deputies, Owner and Sponsors can read it now.')}>
              {doc.restricted ? 'Let the whole project read it' : 'Make it Restricted'}
            </Button>
          )}
          {doc.may.skip && <Button variant="quiet" data-opener="skip" onClick={() => open('skip')}>Skip</Button>}
          {doc.may.export && <ExportLinks projectId={projectId} document={doc} versionNo={shown?.no} />}
        </div>
        {form === 'ask' && <AskForm projectId={projectId} document={doc} onDone={settled} onCancel={() => setForm(null)} />}
        {form === 'skip' && <SkipForm projectId={projectId} document={doc} onDone={settled} onCancel={() => setForm(null)} />}
      </Box>

      {waiting.length > 0 && (
        <Box labelledBy="document-approval">
          <h3 id="document-approval" className="box-title">Waiting for approval</h3>
          {waiting.map((r) => <ChangeRequestPanel key={`${r.id}:${r.version}`} request={r} projectId={projectId} level={4} onChanged={(words) => { settled(words); focusHeading(); }} />)}
        </Box>
      )}

      {shown && shownVersion && (
        <Box labelledBy="document-text">
          <h3 id="document-text" className="box-title">Version {shown.no}, {VERSION_STATE[shownVersion.status].word.toLowerCase()}</h3>
          <div className="document-text"><Text body={shown.body} /></div>
        </Box>
      )}
      {doc.latestVersionNo === null && !doc.skipped && doc.sections && (
        <Box labelledBy="document-plan">
          <h3 id="document-plan" className="box-title">What it covers</h3>
          <Hints sections={doc.sections} open />
        </Box>
      )}

      {doc.versions.length > 0 && (
        <Box labelledBy="document-versions">
          <h3 id="document-versions" className="box-title">Versions</h3>
          <DataTable caption={`Versions of ${doc.title}`} captionHidden columns={columns} rows={doc.versions} rowKey={(v) => String(v.versionNo)} empty="No versions." />
        </Box>
      )}
      {doc.events.length > 0 && (
        <Box labelledBy="document-history">
          <h3 id="document-history" className="box-title">History</h3>
          <ol className="plain">
            {doc.events.map((e, i) => (
              <li key={i}>{formatWhen(e.at)} — {eventText(e)}, by <PersonName person={e.actor} />{e.reason ? `: ${e.reason}` : ''}</li>
            ))}
          </ol>
        </Box>
      )}
    </section>
  );
}

/** Each section's hint and example, in a fold. */
function Hints({ sections, open }: { sections: TemplateSection[]; open: boolean }) {
  return (
    <>
      {sections.map((s) => (
        <details key={s.heading} className="document-hint" open={open}>
          <summary>{s.heading}</summary>
          {s.hint && <p>{s.hint}</p>}
          {s.example && <p className="meta">For example: {s.example}</p>}
        </details>
      ))}
    </>
  );
}

/** The text, with each section's hint beside it. Nothing typed is lost: leaving asks first, and a refused save keeps it. */
function Writer({ base, document: opened, onSaved, onClose }: { base: string; document: DocumentDetail; onSaved: (d: DocumentDetail) => void; onClose: () => void }) {
  // What this text is based on stays the version it was opened from, whatever the page reads afterwards.
  const [from] = useState(() => ({ no: opened.latestVersionNo, body: opened.latest?.body ?? '' }));
  const [text, setText] = useState(from.body);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stacked = useMedia(STACKED_MEDIA);
  const errorBox = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const unsaved = text !== from.body;
  useLeaveGuard(unsaved);
  useEffect(() => area.current?.focus(), []);
  useEffect(() => {
    if (error) errorBox.current?.focus();
  }, [error]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      onSaved((await api.post<{ document: DocumentDetail }>(`${base}/versions`, { body: text, basedOn: from.no })).document);
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }

  return (
    // Not a labelled section: the hints beside the text are a landmark of their own.
    <div>
      <h2 id={HEADING} className="box-title">{opened.title}: writing from version {from.no}</h2>
      <DetailLayout
        panelLabel="What each section is for"
        panel={
          <>
            <h3 className="box-title">What each section is for</h3>
            <Hints sections={opened.sections ?? []} open={!stacked} />
          </>
        }
        main={
          <form className="stack" onSubmit={(e) => void save(e)}>
            {error && <Notice tone="error" focusRef={errorBox}>{error}</Notice>}
            {preview ? (
              <div className="document-text" role="region" aria-label="Preview"><Text body={text} /></div>
            ) : (
              <label>
                The document’s text
                <span className="hint">Start a heading with ##, a list with -, and put ** around words to make them bold.</span>
                <textarea ref={area} className="document-writer" required maxLength={100_000} value={text} onChange={(e) => setText(e.target.value)} />
              </label>
            )}
            <div className="actions">
              <Button type="submit" variant="main" disabled={busy}>Save a new version</Button>
              <Button aria-pressed={preview} onClick={() => setPreview((v) => !v)}>Preview</Button>
              <Button variant="quiet" disabled={busy} onClick={() => (!unsaved || leaveGuard.mayDiscard(UNSAVED)) && onClose()}>Close without saving</Button>
            </div>
          </form>
        }
      />
    </div>
  );
}
