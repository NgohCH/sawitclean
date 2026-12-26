import { useState } from 'react';
import { api } from '../api.ts';
import { type DocumentDetail, emptySectionsLine, exportPath, exportVersion } from '../documents.ts';
import { APPROVAL_NOTICE } from '../outputs.ts';
import { saveBlob } from '../saveBlob.ts';
import { Box } from '../ui/Box.tsx';
import { Notice } from '../ui/Notice.tsx';
import { InlineForm, errText } from './ContractForms.tsx';

interface FormProps { projectId: string; onDone: (notice: string) => void; onCancel: () => void }

/** Asks for approval of the newest version. Empty sections are named, and do not stop it. */
export function AskForm({ projectId, document: d, onDone, onCancel }: FormProps & { document: DocumentDetail }) {
  const empty = emptySectionsLine(d.emptySections);
  return (
    <Box as="div" className="change-form">
      <h3 className="form-box-title">Ask for approval of {d.title}, version {d.latestVersionNo}</h3>
      <InlineForm
        label={`Ask for approval of ${d.title}`}
        submitText="Ask for approval"
        run={async () => {
          await api.post(`/projects/${projectId}/changes`, { kind: 'approve_document', targetKind: 'document_version', targetId: d.latest?.id, terms: {} });
          return `Approval of ${d.title} was asked for.`;
        }}
        onDone={onDone}
        onCancel={onCancel}
      >
        <p>An Owner or Sponsor approves this exact version.</p>
        {empty && <Notice tone="warning" live={false}>{empty}</Notice>}
        <Notice tone="warning" live={false}>{APPROVAL_NOTICE}</Notice>
      </InlineForm>
    </Box>
  );
}

export function SkipForm({ projectId, document: d, onDone, onCancel }: FormProps & { document: { key: string; title: string } }) {
  return (
    <Box as="div" className="change-form">
      <h3 className="form-box-title">Skip {d.title}</h3>
      <InlineForm
        label={`Skip ${d.title}`}
        submitText="Skip this document"
        reasonLabel="Why the project does not need it"
        run={async (reason) => {
          await api.post(`/projects/${projectId}/documents/${d.key}/skip`, { reason });
          return `${d.title} is skipped.`;
        }}
        onDone={onDone}
        onCancel={onCancel}
      >
        <p>Kainow stops asking for it. What was written is kept, and it can be brought back.</p>
      </InlineForm>
    </Box>
  );
}

/** The approved version as a file, or the newest when none is approved. */
export function ExportLinks({ projectId, document: d, versionNo }: { projectId: string; document: { key: string; title: string; latestVersionNo: number | null; approvedVersionNo: number | null }; versionNo?: number }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const no = versionNo ?? exportVersion(d);
  if (no === null) return null;
  // Fetched here rather than by the browser, so that a refusal is read on the page.
  const save = async (format: 'docx' | 'pdf') => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const file = await api.file(exportPath(projectId, d.key, no, format), `${d.title}.${format}`);
      saveBlob(file.blob, file.name);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const link = (format: 'docx' | 'pdf', word: string) => (
    <a href={api.url(exportPath(projectId, d.key, no, format))} download onClick={(e) => { e.preventDefault(); void save(format); }}>
      {word}<span className="visually-hidden"> file of {d.title}, version {no}</span>
    </a>
  );
  return (
    <>
      <span className="export-links">Export version {no}: {link('docx', 'Word')}{' · '}{link('pdf', 'PDF')}</span>
      {error && <Notice tone="error">{error}</Notice>}
    </>
  );
}
