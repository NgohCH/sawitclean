import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { type DocumentPerson, type TemplateSection, TEMPLATE_LIMITS as L, templateProblems } from '../documents.ts';
import { formatWhen } from '../format.ts';
import { Button } from '../ui/Button.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { Notice } from '../ui/Notice.tsx';
import { PersonName } from '../ui/PersonName.tsx';
import { SettingsPage, type SettingsPageItem } from '../ui/SettingsPage.tsx';
import { InlineForm, errText } from './ContractForms.tsx';

interface Template { key: string; title: string; mode: 'simplified' | 'complete'; sections: TemplateSection[]; changed: boolean; updatedBy: DocumentPerson | null; updatedAt: string | null }
interface Draft { key: number; heading: string; hint: string; example: string }
let nextKey = 1;

/** The sections in order, each with its hint and example, moved with buttons. */
function TemplateEditor({ template, onDone, close }: { template: Template; onDone: (words: string) => void; close: () => void }) {
  const [sections, setSections] = useState<Draft[]>(() => template.sections.map((s) => ({ key: nextKey++, heading: s.heading, hint: s.hint, example: s.example ?? '' })));
  const patch = (key: number, change: Partial<Draft>) => setSections((all) => all.map((s) => (s.key === key ? { ...s, ...change } : s)));
  const move = (i: number, by: -1 | 1) =>
    setSections((all) => {
      const next = [...all];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
  return (
    <InlineForm
      label={`Change the template of ${template.title}`}
      submitText="Save template"
      reasonLabel="Reason for the change"
      run={async (reason) => {
        const problems = templateProblems(sections);
        if (problems.length > 0) throw new ApiError(problems.join(' '), 400);
        await api.post(`/document-templates/${template.key}`, { sections: sections.map(({ heading, hint, example }) => ({ heading, hint, example })), reason });
        return 'Saved. Documents already started keep the sections they began with.';
      }}
      onDone={onDone}
      onCancel={close}
    >
      <ol className="stage-editor">
        {sections.map((s, i) => (
          <li key={s.key} className="stage-editor-item stack">
            <label>
              Section {i + 1} heading
              <input required maxLength={L.heading} value={s.heading} onChange={(e) => patch(s.key, { heading: e.target.value })} />
            </label>
            <label>
              Hint for section {i + 1} (optional)
              <textarea rows={2} maxLength={L.help} value={s.hint} onChange={(e) => patch(s.key, { hint: e.target.value })} />
            </label>
            <label>
              Example for section {i + 1} (optional)
              <textarea rows={2} maxLength={L.help} value={s.example} onChange={(e) => patch(s.key, { example: e.target.value })} />
            </label>
            <div className="actions">
              <Button size="small" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move section ${i + 1} up`}>Move up</Button>
              <Button size="small" disabled={i === sections.length - 1} onClick={() => move(i, 1)} aria-label={`Move section ${i + 1} down`}>Move down</Button>
              <Button size="small" variant="danger" disabled={sections.length === 1} onClick={() => setSections((all) => all.filter((x) => x.key !== s.key))} aria-label={`Remove section ${i + 1}`}>Remove section</Button>
            </div>
          </li>
        ))}
      </ol>
      <div><Button disabled={sections.length >= L.sections} onClick={() => setSections((all) => [...all, { key: nextKey++, heading: '', hint: '', example: '' }])}>Add a section</Button></div>
    </InlineForm>
  );
}

/** Document templates: what a new project document starts from. Enterprise Administrators only. */
export function DocumentTemplates() {
  const [list, setList] = useState<Template[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.get<{ templates: Template[] }>('/document-templates').then((r) => setList(r.templates), (e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  const columns: Column<Template>[] = [
    { key: 'document', header: 'Document', cell: (t) => t.title },
    { key: 'sections', header: 'Sections', cell: (t) => `${t.sections.length}: ${t.sections.map((s) => s.heading).join(', ')}` },
    { key: 'source', header: 'Comes from', cell: (t) => (t.changed ? 'Your organisation' : 'Kainow') },
    { key: 'changed', header: 'Last change', cell: (t) => (t.updatedBy && t.updatedAt ? <><PersonName person={t.updatedBy} />, {formatWhen(t.updatedAt)}</> : '—') },
  ];
  const items = (list ?? []).map((t): SettingsPageItem => ({
    key: t.key,
    title: t.title,
    current: <p>{t.sections.map((s) => s.heading).join(', ')}</p>,
    form: (close, saved) => {
      const done = (words: string) => {
        load();
        saved(words);
      };
      return (
        <>
          <TemplateEditor template={t} onDone={done} close={close} />
          {t.changed && (
            <>
              <h4>Go back to Kainow’s own template</h4>
              <InlineForm
                label={`Go back to Kainow's template of ${t.title}`}
                submitText="Use Kainow’s template"
                danger
                reasonLabel="Reason for going back"
                run={async (reason) => {
                  await api.post(`/document-templates/${t.key}/reset`, { reason });
                  return 'Kainow’s own template is in use again.';
                }}
                onDone={done}
                onCancel={close}
              />
            </>
          )}
        </>
      );
    },
  }));

  return (
    <main className="page">
      <SettingsPage
        header={{ crumbs: [{ text: 'Settings', href: '#/settings' }], title: 'Document templates', intro: 'The sections, hints and examples each project document starts from. A change applies to documents started afterwards.' }}
        glance={
          <>
            {error && <Notice tone="error">{error}</Notice>}
            <DataTable caption="Document templates" captionHidden columns={columns} rows={list ?? []} rowKey={(t) => t.key} loading={list === null && !error} empty="No templates." />
          </>
        }
        settings={items}
      />
    </main>
  );
}
