import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../../api.ts';
import { formatWhen } from '../../format.ts';
import { reasonProblem } from '../../leadership.ts';
import { Button } from '../../ui/Button.tsx';
import { type Column, DataTable } from '../../ui/DataTable.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { PageHeader } from '../../ui/PageHeader.tsx';
import { SettingField } from '../../ui/SettingField.tsx';
import { SettingsPage } from '../../ui/SettingsPage.tsx';
import { StatTile } from '../../ui/StatTile.tsx';
import { sampleError } from './SampleCard.tsx';

interface Change { id: string; at: string; reason: string; actor: string | null; next: boolean }
interface Loaded { enabled: boolean; changes: Change[] }

const onOff = (b: boolean): string => (b ? 'On' : 'Off');
const COLUMNS: Column<Change>[] = [
  { key: 'when', header: 'When', sortValue: (c) => c.at, cell: (c) => formatWhen(c.at) },
  { key: 'who', header: 'Who', sortValue: (c) => (c.actor ?? '').toLowerCase(), cell: (c) => c.actor ?? '' },
  { key: 'what', header: 'What changed', cell: (c) => `Turned ${onOff(c.next)}` },
  { key: 'reason', header: 'Reason', cell: (c) => c.reason },
];

function SwitchForm({ enabled, onSaved }: { enabled: boolean; onSaved: (d: Loaded) => void }) {
  const [next, setNext] = useState(enabled);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    const problem = reasonProblem(reason);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      onSaved(await api.put<Loaded>('/admin/sample-project', { enabled: next, reason: reason.trim() }));
    } catch (err) {
      setError(sampleError(err));
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={save} aria-label="Sample project">
      <SettingField name="enabled">
        <label>
          Sample project
          <select value={onOff(next)} onChange={(e) => setNext(e.target.value === 'On')}>
            <option>On</option>
            <option>Off</option>
          </select>
        </label>
      </SettingField>
      <p className="hint">Off takes it away from everyone at once. Turned On again, people see it for the days they have left.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <label>
        Reason for the change
        <textarea required rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <Button variant="main" type="submit" disabled={busy || next === enabled}>Save</Button>
    </form>
  );
}

/** Settings › Sample project (C141): the organisation's switch. */
export function SampleSettings({ onSwitched }: { onSwitched: () => void }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.get<Loaded>('/admin/sample-project').then(setData, (e) => setError(sampleError(e)));
  }, []);
  useEffect(load, [load]);
  const header = {
    crumbs: [{ text: 'Settings', href: '#/settings' }],
    title: 'Sample project',
    intro: 'Everyone from the organisation can try Kainow on a made-up project for their first 30 days. What they change is only theirs and resets when they sign out. External partners never see it.',
  };
  if (!data) {
    return (
      <main className="page">
        <PageHeader {...header} />
        {error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>}
      </main>
    );
  }
  return (
    <main className="page">
      <SettingsPage
        header={header}
        glance={
          <>
            <div className="stat-grid"><StatTile label="Sample project" value={onOff(data.enabled)} note="Default On" /></div>
            <DataTable caption="Change history" columns={COLUMNS} rows={data.changes} rowKey={(c) => c.id} empty="No changes yet." />
          </>
        }
        settings={[{
          key: 'sample',
          title: 'Sample project',
          rows: [{ key: 'enabled', label: 'Sample project', value: onOff(data.enabled) }],
          form: (_close, saved) => <SwitchForm enabled={data.enabled} onSaved={(d) => { setData(d); onSwitched(); saved(); }} />,
        }]}
      />
    </main>
  );
}
