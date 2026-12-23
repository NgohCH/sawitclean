import { useEffect, useState, type ReactNode } from 'react';
import { useReturnFocus } from '../views/useReturnFocus.ts';
import { PageHeader, type PageHeaderProps } from './PageHeader.tsx';
import { Box } from './Box.tsx';
import { BoxGrid } from './BoxGrid.tsx';
import { Button } from './Button.tsx';
import { Notice } from './Notice.tsx';
import { SettingEdit, focusSetting } from './SettingField.tsx';
import { StatusRegion } from './StatusRegion.tsx';
import { rowOpener, rowsOpenedBy, type SettingRow } from './settingRows.ts';

/**
 * One box. With `rows`, each value is pressed to edit it in place (D192), and `current` holds only what else the box
 * has to say. Without them, `current` is the value and a button opens the form: for lists and actions, such as adding a
 * person. `opener` names that button; it also stays, under the rows, when it names something the rows do not do.
 * `readOnly` gives no button at all. A form calls `close` when it is cancelled, or `saved` to close and say so.
 */
export interface SettingsPageItem {
  key: string;
  title: string;
  rows?: SettingRow[];
  current?: ReactNode;
  form: (close: () => void, saved: (words?: string) => void) => ReactNode;
  opener?: string;
  readOnly?: boolean;
}

/** What is open: a box's form (`row` null) or the entry behind one of its values. */
interface Open { box: string; row: string | null; opener: string }

/**
 * Template for a setting's own page: header, "At a glance", then "Settings" boxes, two a row on a wide page. Without
 * `header` it sits inside a page that already has its heading (a project's Settings tab).
 */
export function SettingsPage({ header, glance, settings }: { header?: PageHeaderProps; glance: ReactNode; settings: SettingsPageItem[] }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [done, setDone] = useState<{ box: string; words: string } | null>(null);
  useReturnFocus(open?.opener ?? null);
  useEffect(() => {
    if (open === null) return;
    const form = document.getElementById(`setting-form-${open.box}`);
    const pressed = open.row === null ? null : form?.querySelector(`[data-setting="${open.row}"]`);
    if (!focusSetting(pressed ?? null)) focusSetting(form);
  }, [open]);
  const show = (next: Open | null) => {
    setDone(null);
    setOpen(next);
  };
  return (
    <>
      {header && <PageHeader {...header} />}
      <section aria-labelledby="at-a-glance" className="settings-area">
        <h2 id="at-a-glance">At a glance</h2>
        {glance}
      </section>
      <section aria-labelledby="settings-area" className="settings-area">
        <h2 id="settings-area">Settings</h2>
        <BoxGrid className="two-up">
          {settings.map((s) => {
            const here = !s.readOnly && open?.box === s.key ? open : null;
            const rows = s.rows ?? [];
            const formId = `setting-form-${s.key}`;
            // Keeps the words of a save: a form may say it saved, then close.
            const close = () => setOpen(null);
            const saved = (words = 'Saved.') => {
              setOpen(null);
              setDone({ box: s.key, words });
            };
            const editing = here?.row != null ? rowsOpenedBy(rows, here.row) : [];
            const names = rows.filter((r) => editing.includes(r.key)).map((r) => r.label).join(', ');
            const wholeForm = here !== null && here.row === null;
            const button = !s.readOnly && (rows.length === 0 || s.opener !== undefined) && (
              <Button data-opener={s.key} aria-expanded={wholeForm} aria-controls={formId} onClick={() => show(wholeForm ? null : { box: s.key, row: null, opener: s.key })}>
                {wholeForm ? 'Close' : (s.opener ?? 'Change')}<span className="visually-hidden"> {s.title}</span>{wholeForm ? '' : '…'}
              </Button>
            );
            return (
              <Box key={s.key} className="settings-box" labelledBy={`setting-${s.key}`}>
                <div className="settings-box-head">
                  <h3 id={`setting-${s.key}`} className="box-title">{s.title}</h3>
                  {button}
                </div>
                {rows.length > 0 && (
                  <ul className="setting-rows" role="list">
                    {rows.map((r) => {
                      if (here && editing.includes(r.key)) {
                        // The entry stands where the first of its values stood; the others of the group are inside it.
                        if (r.key !== editing[0]) return null;
                        return (
                          <li key={r.key}>
                            <div id={formId} className="setting-entry" role="group" aria-label={`Change ${names}`}>
                              <div className="setting-entry-head">
                                <span className="meta">{editing.length > 1 ? 'These settings affect each other, so they are changed together.' : ''}</span>
                                <Button variant="quiet" onClick={close}>Close<span className="visually-hidden"> without saving</span></Button>
                              </div>
                              <SettingEdit.Provider value={{ only: editing, focus: here.row }}>{s.form(close, saved)}</SettingEdit.Provider>
                            </div>
                          </li>
                        );
                      }
                      const words = <><span className="setting-row-label">{r.label}</span><span className="setting-row-value">{r.value}</span></>;
                      if (s.readOnly || r.readOnly) return <li key={r.key}><div className="setting-row">{words}</div></li>;
                      const opener = rowOpener(s.key, rows, r.key);
                      return (
                        <li key={r.key}>
                          <button type="button" className="setting-row" data-opener={opener} onClick={() => show({ box: s.key, row: r.key, opener })}>
                            {words}
                            <span className="setting-row-edit">{r.verb ?? 'Edit'}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {s.current && <div className="settings-current">{s.current}</div>}
                <StatusRegion>{done?.box === s.key && <Notice tone="success" live={false}>{done.words}</Notice>}</StatusRegion>
                {wholeForm && (
                  <div id={formId} className="settings-form" role="group" aria-labelledby={`setting-${s.key}`}>
                    {s.form(close, saved)}
                  </div>
                )}
              </Box>
            );
          })}
        </BoxGrid>
      </section>
    </>
  );
}
