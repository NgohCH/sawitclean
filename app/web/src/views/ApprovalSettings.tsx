import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { PM_REVIEWS_AI, pmReviewOffText, policyFieldLabel, projectChangeText, waitingRequestsText } from '../changes.ts';
import { formatWhen } from '../format.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { SettingsPage } from '../ui/SettingsPage.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { SettingField } from '../ui/SettingField.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

interface HistoryRow {
  id: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  reason: string;
  pendingChoice: string | null;
  actor: string;
  at: string;
}
interface OrgPolicy {
  required: number;
  projectsMayOverride: boolean;
  history: HistoryRow[];
}
interface ProjectPolicy {
  effective: number;
  own: number | null;
  mayEdit: boolean;
  pmReviewsAi: boolean;
  mayEditPmReview: boolean;
  history: HistoryRow[];
}

/** Choose to keep or restart the requests already waiting. Keep is preselected. */
function PendingChoice({ pending, value, onChange }: { pending: number | null; value: 'keep' | 'restart'; onChange: (v: 'keep' | 'restart') => void }) {
  return (
    <fieldset>
      <legend>Requests already waiting</legend>
      <p className="meta" role="status">{waitingRequestsText(pending)}</p>
      <label className="choice">
        <input type="radio" name="pending" checked={value === 'keep'} onChange={() => onChange('keep')} />
        Keep them as they are, with the approvals they have
      </label>
      <label className="choice">
        <input type="radio" name="pending" checked={value === 'restart'} onChange={() => onChange('restart')} />
        Restart them, so they need the new count from the beginning
      </label>
    </fieldset>
  );
}

function historyText(h: HistoryRow): string {
  return `${policyFieldLabel(h.field)} from ${h.oldValue ?? 'not set'} to ${h.newValue ?? 'not set'}${h.pendingChoice ? ` (waiting requests: ${h.pendingChoice === 'keep' ? 'kept' : 'restarted'})` : ''}`;
}

const HISTORY_COLUMNS: Column<HistoryRow>[] = [
  { key: 'when', header: 'When', sortValue: (h) => h.at, cell: (h) => formatWhen(h.at) },
  { key: 'who', header: 'Who', sortValue: (h) => h.actor.toLowerCase(), cell: (h) => h.actor },
  { key: 'what', header: 'What changed', cell: (h) => historyText(h) },
  { key: 'reason', header: 'Reason', cell: (h) => h.reason },
];

/** The form for the organisation's count and the override switch; it starts from what is in force each time it opens. */
function ApprovalForm({ policy, impact, onSaved }: { policy: OrgPolicy; impact: number | null; onSaved: () => void }) {
  const [required, setRequired] = useState(policy.required);
  const [override, setOverride] = useState(policy.projectsMayOverride);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState<'keep' | 'restart'>('keep');
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/approval-policy', { required, projectsMayOverride: override, reason, pending });
      onSaved();
    } catch (err) {
      setError(errText(err));
    }
  }

  const unchanged = policy.required === required && policy.projectsMayOverride === override;
  return (
    <form className="stack" onSubmit={save} aria-label="Approval count">
<SettingField name="required">
      <label>
        Approvals needed
        <select value={required} onChange={(e) => setRequired(Number(e.target.value))}>
          {[1, 2, 3].map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </label>
</SettingField>
<SettingField name="projectsMayOverride">
      <label className="check">
        <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
        Let a project's Owners and Sponsors set their own count
      </label>
</SettingField>
      <PendingChoice pending={impact} value={pending} onChange={setPending} />
      <label>
        Reason for the change
        <textarea required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      <Button variant="main" type="submit" disabled={unchanged}>Save</Button>
    </form>
  );
}

/** Settings › Approvals: the organisation's count and the override switch. */
export function ApprovalSettings() {
  const [policy, setPolicy] = useState<OrgPolicy | null>(null);
  const [impact, setImpact] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get<OrgPolicy>('/approval-policy').then(setPolicy, (e) => setError(errText(e)));
    api.get<{ pending: number }>('/approval-policy/impact').then((r) => setImpact(r.pending), () => setImpact(null));
  }, []);
  useEffect(load, [load]);

  const header = {
    crumbs: [{ text: 'Settings', href: '#/settings' }],
    title: 'Approvals',
    intro: 'How many Owners or Sponsors must approve a change before it is made.',
  };
  if (!policy) {
    return (
      <main className="page">
        <PageHeader {...header} />
        {error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>}
      </main>
    );
  }
  const glance = (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      {/* Always mounted, so a screen reader announces the text when it appears. */}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      <div className="stat-grid">
        <StatTile label="Approvals needed" value={String(policy.required)} note={policy.required === 1 ? 'One approval is enough' : `${policy.required} people must approve`} />
        <StatTile label="Projects set their own count" value={policy.projectsMayOverride ? 'Allowed' : 'Not allowed'} />
        <StatTile label="Requests waiting" value={impact === null ? 'Not known' : String(impact)} note="Waiting for an approval now" />
      </div>
      <DataTable caption="Change history" columns={HISTORY_COLUMNS} rows={policy.history} rowKey={(h) => h.id} empty="No changes yet." />
    </>
  );
  return (
    <main className="page">
      <SettingsPage
        header={header}
        glance={glance}
        settings={[
          {
            key: 'count',
            title: 'Approval count',
            rows: [
              { key: 'required', label: 'Approvals needed', value: String(policy.required) },
              { key: 'projectsMayOverride', label: 'Projects may set their own count', value: policy.projectsMayOverride ? 'Yes' : 'No' },
            ],
            form: (close) => (
              <ApprovalForm
                policy={policy}
                impact={impact}
                onSaved={() => {
                  setNotice('Saved.');
                  setError(null);
                  load();
                  close();
                }}
              />
            ),
          },
        ]}
      />
    </main>
  );
}

/**
 * The project's approval policy and the requests waiting, read once for the Settings tab's glance row, box and form.
 * The policy is the person's to see when the server answers it; otherwise it stays null and nothing shows.
 */
export function useProjectApprovals(projectId: string) {
  const [policy, setPolicy] = useState<ProjectPolicy | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    api.get<ProjectPolicy>(`/projects/${projectId}/approval-policy`).then(setPolicy, (e) => setError(errText(e)));
    api.get<{ requests: Array<{ status: string }> }>(`/projects/${projectId}/changes?status=pending`).then(
      (r) => setWaiting(r.requests.filter((x) => x.status === 'pending').length),
      () => setWaiting(null),
    );
  }, [projectId]);
  useEffect(load, [load]);
  return { projectId, policy, waiting, error, setError, notice, setNotice, load };
}
export type ProjectApprovalsState = ReturnType<typeof useProjectApprovals>;

/** Project Settings → Approvals, as it stands: the sentence, any message, and the change history. */
export function ProjectApprovalsCurrent({ state }: { state: ProjectApprovalsState }) {
  const { policy, error, notice } = state;
  if (!policy) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;
  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {policy.history.length > 0 && (
        <details>
          <summary>Change history ({policy.history.length})</summary>
          <ul className="plain">
            {policy.history.map((h) => (
              <li key={h.id}>
                {formatWhen(h.at)}: {h.actor} {projectChangeText(h)} — {h.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** The project's own count and its Project Manager switch. Each is given only to someone who may change it. */
export function ProjectApprovalsForm({ state, onDone }: { state: ProjectApprovalsState; onDone: () => void }) {
  const { policy } = state;
  return (
    <>
      {policy?.mayEdit && (
        <SettingField name="approvals">
          <ProjectCountForm state={state} onDone={onDone} />
        </SettingField>
      )}
      {policy?.mayEditPmReview && (
        <SettingField name="pmReview">
          <PmReviewForm state={state} onDone={onDone} />
        </SettingField>
      )}
    </>
  );
}

/** The project's own count, when the organisation allows it. */
function ProjectCountForm({ state, onDone }: { state: ProjectApprovalsState; onDone: () => void }) {
  const { policy, waiting, setError, setNotice, load } = state;
  const [choice, setChoice] = useState<string>(policy?.own == null ? '' : String(policy.own));
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState<'keep' | 'restart'>('keep');

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.post(`/projects/${state.projectId}/approval-policy`, { required: choice === '' ? null : Number(choice), reason, pending });
      setNotice('Saved.');
      load();
      onDone();
    } catch (err) {
      setError(errText(err));
    }
  }

  return (
    <Box>
      <form className="stack" onSubmit={save} aria-label="Approvals for this project">
        <label>
          Approvals needed in this project
          <select value={choice} onChange={(e) => setChoice(e.target.value)}>
            <option value="">Use the organisation's count</option>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
        <PendingChoice pending={waiting} value={pending} onChange={setPending} />
        <label>
          Reason for the change
          <textarea required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <Button variant="main" type="submit">Save</Button>
      </form>
    </Box>
  );
}

/** Whether the Project Manager may accept and reject AI proposals here. */
function PmReviewForm({ state, onDone }: { state: ProjectApprovalsState; onDone: () => void }) {
  const { policy, setError, setNotice, load } = state;
  const [allowed, setAllowed] = useState(policy?.pmReviewsAi ?? true);
  const [reason, setReason] = useState('');
  const hint = useId();
  const offText = pmReviewOffText(policy?.pmReviewsAi ?? true, allowed);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.post(`/projects/${state.projectId}/approval-policy/pm-review`, { allowed, reason });
      setNotice('Saved.');
      load();
      onDone();
    } catch (err) {
      setError(errText(err));
    }
  }

  return (
    <Box>
      <form className="stack" onSubmit={save} aria-label={PM_REVIEWS_AI}>
        <label className="check">
          <input type="checkbox" checked={allowed} aria-describedby={hint} onChange={(e) => setAllowed(e.target.checked)} />
          {PM_REVIEWS_AI}
        </label>
        <p id={hint} className="hint">What the Project Manager decides is marked so. People's proposals and imports stay with the Owner and Sponsors.</p>
        {/* Always mounted, so a screen reader announces the text when it appears. */}
        <StatusRegion>{offText && <p className="meta">{offText}</p>}</StatusRegion>
        <label>
          Reason for the change
          <textarea required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <Button variant="main" type="submit" disabled={allowed === policy?.pmReviewsAi}>Save</Button>
      </form>
    </Box>
  );
}
