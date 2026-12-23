import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { reasonProblem } from '../leadership.ts';
import { type Provider, type SignInView, codesOffBlock, connectionState, startTestUrl, visibleTestResult } from '../signInSettings.ts';
import { PageHeader } from '../ui/PageHeader.tsx';
import { SettingsPage } from '../ui/SettingsPage.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import type { Meaning } from '../ui/meanings.ts';
import { SettingField, useSettingShown } from '../ui/SettingField.tsx';
import { Button, ButtonLink } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');
const STATE_MEANING: Record<string, Meaning> = { 'Set up': 'ok', 'Not set up': 'off', Failing: 'failing' };

/**
 * A form that asks for a reason, runs one change, and shows the server's plain refusal if there is one. Each
 * form has its own entry on the page (D192), so what is typed in one is never lost by saving another (audit L27).
 */
function Reasoned({ label, submit, done, children, danger }: { label: string; submit: (reason: string) => Promise<unknown>; done: () => void; children?: ReactNode; danger?: boolean }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const p = reasonProblem(reason);
    if (p) return setError(p);
    setBusy(true);
    try {
      await submit(reason.trim());
      done();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={(e) => void go(e)} aria-label={label}>
      {children}
      <label>
        Reason for the change
        <textarea required rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" variant={danger ? 'danger' : 'main'} disabled={busy}>{label}</Button>
    </form>
  );
}

/** The address to paste into the provider's app registration, with a Copy button. */
function RedirectAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied('Copied.');
    } catch {
      setCopied('Could not copy. Select the address and copy it.');
    }
  }
  return (
    <div className="stack">
      <span>Redirect address to paste into the app registration</span>
      <div className="inline-form">
        <code className="redirect-address">{address}</code>
        <Button type="button" onClick={() => void copy()}>
          Copy<span className="visually-hidden"> the redirect address</span>
        </Button>
      </div>
      {/* Always mounted, so a screen reader announces the text when it appears. */}
      <StatusRegion>{copied && <Notice tone="success" live={false}>{copied}</Notice>}</StatusRegion>
    </div>
  );
}

function TestButton({ provider }: { provider: Provider }) {
  return (
    <p>
      <ButtonLink variant="main" href={startTestUrl(provider)}>
        {provider === 'microsoft' ? 'Test Microsoft sign-in' : 'Test Google sign-in'}
      </ButtonLink>
      <span className="hint">
        {provider === 'microsoft'
          ? 'A real sign-in: you go to Microsoft and come back signed in with it. That also lets you turn everyday emailed codes Off.'
          : 'Checks the connection only: you go to Google, and Kainow tells you the address it saw. Nothing is linked and no session starts.'}
      </span>
    </p>
  );
}

/** Each part is opened by pressing its value; `saved` and `removed` both close it. */
function MicrosoftForms({ v, saved, removed }: { v: SignInView['microsoft']; saved: () => void; removed: () => void }) {
  const shown = useSettingShown();
  const [tenantId, setTenantId] = useState(v.tenantId ?? '');
  const [clientId, setClientId] = useState(v.clientId ?? '');
  const [other, setOther] = useState(v.acceptsOtherOrganisations);
  const [secret, setSecret] = useState('');
  const id = useId();
  return (
    <div className="stack">
      {shown('tenantId', 'clientId', 'other') && <Reasoned
        label="Save Microsoft details"
        done={saved}
        submit={(reason) => api.put('/admin/sign-in/microsoft', { tenantId: tenantId.trim(), clientId: clientId.trim(), acceptsOtherOrganisations: other, reason })}
      >
        <SettingField name="tenantId"><label>Tenant ID<input value={tenantId} onChange={(e) => setTenantId(e.target.value)} required autoComplete="off" /></label></SettingField>
        <SettingField name="clientId"><label>Application (client) ID<input value={clientId} onChange={(e) => setClientId(e.target.value)} required autoComplete="off" /></label></SettingField>
<SettingField name="other">
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={other} aria-describedby={`${id}-other`} onChange={(e) => setOther(e.target.checked)} />
            Accepts other organisations
          </label>
          <p id={`${id}-other`} className="hint">
            Off: the registration may be single-tenant, and the Microsoft button serves your staff only; external partners use Google. On: the registration must accept "accounts in any organisational directory and personal Microsoft accounts", and the one Microsoft button serves staff and external partners alike.
          </p>
        </div>
</SettingField>
      </Reasoned>}
      {shown('secret') && <Reasoned label="Replace Microsoft secret" done={() => { setSecret(''); saved(); }} submit={(reason) => api.put('/admin/sign-in/microsoft/secret', { clientSecret: secret, reason })}>
        <SettingField name="secret"><label>
          Client secret
          <input type="password" autoComplete="new-password" required value={secret} onChange={(e) => setSecret(e.target.value)} aria-describedby={`${id}-secret`} />
        </label></SettingField>
        <p id={`${id}-secret`} className="hint">The secret is stored encrypted and is never shown again. {v.hasSecret ? 'Typing a new one replaces the saved one.' : 'No secret is saved yet.'}</p>
      </Reasoned>}
      {shown('remove') && <>
      <Notice tone="warning" live={false}>Removing stops this sign-in method for everyone who uses it.</Notice>
      <Reasoned label="Remove Microsoft sign-in" danger done={removed} submit={(reason) => api.delete('/admin/sign-in/microsoft', { reason })} />
      </>}
    </div>
  );
}

function GoogleForms({ v, saved, removed }: { v: SignInView['google']; saved: () => void; removed: () => void }) {
  const shown = useSettingShown();
  const [clientId, setClientId] = useState(v.clientId ?? '');
  const [secret, setSecret] = useState('');
  const id = useId();
  return (
    <div className="stack">
      {shown('clientId') && <Reasoned label="Save Google details" done={saved} submit={(reason) => api.put('/admin/sign-in/google', { clientId: clientId.trim(), reason })}>
        <SettingField name="clientId"><label>Client ID<input value={clientId} onChange={(e) => setClientId(e.target.value)} required autoComplete="off" /></label></SettingField>
      </Reasoned>}
      {shown('secret') && <Reasoned label="Replace Google secret" done={() => { setSecret(''); saved(); }} submit={(reason) => api.put('/admin/sign-in/google/secret', { clientSecret: secret, reason })}>
        <SettingField name="secret"><label>
          Client secret
          <input type="password" autoComplete="new-password" required value={secret} onChange={(e) => setSecret(e.target.value)} aria-describedby={`${id}-secret`} />
        </label></SettingField>
        <p id={`${id}-secret`} className="hint">The secret is stored encrypted and is never shown again. {v.hasSecret ? 'Typing a new one replaces the saved one.' : 'No secret is saved yet.'}</p>
      </Reasoned>}
      {shown('remove') && <>
      <Notice tone="warning" live={false}>Removing stops this sign-in method for everyone who uses it.</Notice>
      <Reasoned label="Remove Google sign-in" danger done={removed} submit={(reason) => api.delete('/admin/sign-in/google', { reason })} />
      </>}
    </div>
  );
}

function CodesForm({ v, microsoftSetUp, done }: { v: SignInView; microsoftSetUp: boolean; done: () => void }) {
  const [everyday, setEveryday] = useState(v.emailCodesEveryday);
  const id = useId();
  const block = codesOffBlock({ microsoftSetUp, everyday: v.emailCodesEveryday, sessionMethod: v.sessionMethod });
  return (
    <Reasoned label="Save emailed codes" done={done} submit={(reason) => api.put('/admin/sign-in/email-codes', { everyday, reason })}>
      <fieldset className="plain-fieldset">
        <legend>Everyday sign-in with emailed codes</legend>
        <label className="check"><input type="radio" name={`${id}-codes`} checked={everyday} onChange={() => setEveryday(true)} />On</label>
        <label className="check">
          <input type="radio" name={`${id}-codes`} checked={!everyday} disabled={block !== null} aria-describedby={block ? `${id}-block` : undefined} onChange={() => setEveryday(false)} />
          Off
        </label>
        {block && <p id={`${id}-block`} className="hint">{block}</p>}
        <p className="hint">While Off, codes still work for setup and recovery. To turn them Off you must have signed in to this session with Microsoft. External partners never use emailed codes.</p>
      </fieldset>
    </Reasoned>
  );
}

/** Settings > Sign-in (spec 6.4, 6.6), for Enterprise Administrators. */
export function SignInSettings({ hash }: { hash: string }) {
  const [data, setData] = useState<SignInView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  // Set by a save; a new test result (a new address) shows again (audit L29).
  const [savedSinceTest, setSavedSinceTest] = useState(false);
  useEffect(() => setSavedSinceTest(false), [hash]);
  const load = useCallback(() => {
    api.get<SignInView>('/admin/sign-in').then(setData, (e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);
  const result = visibleTestResult(hash, savedSinceTest);

  const header = {
    crumbs: [{ text: 'Settings', href: '#/settings' }],
    title: 'Sign-in',
    intro: "How people sign in to Kainow: your organisation's Microsoft account for staff, Microsoft or Google for external partners, and emailed codes for setup and recovery.",
  };
  if (!data) {
    return (
      <main className="page">
        <PageHeader {...header} />
        {error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>}
      </main>
    );
  }
  const ms = connectionState(data.microsoft);
  const g = connectionState(data.google);
  const saved = () => {
    setNotice('Saved.');
    setError(null);
    setSavedSinceTest(true);
    load();
  };
  const secretText = (has: boolean) => (has ? 'A secret is saved (never shown)' : 'No secret saved');

  const glance = (
    <>
      {result && <Notice tone={result.ok ? 'success' : 'error'}>{result.text}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {/* Always mounted, so a screen reader announces the text when it appears. */}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      <div className="stat-grid">
        <StatTile label="Microsoft" value={ms} meaning={STATE_MEANING[ms]} word={ms} />
        <StatTile label="Google" value={g} meaning={STATE_MEANING[g]} word={g} />
        <StatTile label="Everyday emailed codes" value={data.emailCodesEveryday ? 'On' : 'Off'} meaning={data.emailCodesEveryday ? 'attention' : 'ok'} word={data.emailCodesEveryday ? 'On until Microsoft is set up' : 'Off'} />
        <StatTile label="External partners" value={data.outsideMembersAllowed ? 'Allowed' : 'Not allowed'} href="#/access-settings" />
      </div>
      <p className="meta">
        The phone check for staff is made compulsory by your Microsoft administrator in Microsoft Entra (Conditional Access, or security defaults), for the Kainow application. Microsoft then enforces it on every staff sign-in, before Kainow sees anything.
      </p>
    </>
  );

  return (
    <main className="page">
      <SettingsPage
        header={header}
        glance={glance}
        settings={[
          {
            key: 'microsoft',
            title: 'Microsoft sign-in',
            rows: [
              { key: 'tenantId', group: 'application', label: 'Tenant ID', value: data.microsoft.tenantId ?? 'Not set' },
              { key: 'clientId', group: 'application', label: 'Application (client) ID', value: data.microsoft.clientId ?? 'Not set' },
              { key: 'other', group: 'application', label: 'Accepts other organisations', value: data.microsoft.acceptsOtherOrganisations ? 'On' : 'Off' },
              { key: 'secret', label: 'Client secret', value: secretText(data.microsoft.hasSecret) },
              ...(data.microsoft.clientId || data.microsoft.hasSecret ? [{ key: 'remove', label: 'Remove this sign-in method', value: '', verb: 'Remove' }] : []),
            ],
            current: (
              <>
                <p><StatusLabel meaning={STATE_MEANING[ms]} word={ms} /></p>
                <RedirectAddress address={data.microsoft.redirectUri} />
                <TestButton provider="microsoft" />
              </>
            ),
            form: (_close, ok) => <MicrosoftForms v={data.microsoft} saved={() => { saved(); ok(); }} removed={() => { saved(); ok('Removed.'); }} />,
          },
          {
            key: 'google',
            title: 'Google sign-in',
            rows: [
              { key: 'clientId', label: 'Client ID', value: data.google.clientId ?? 'Not set' },
              { key: 'secret', label: 'Client secret', value: secretText(data.google.hasSecret) },
              ...(data.google.clientId || data.google.hasSecret ? [{ key: 'remove', label: 'Remove this sign-in method', value: '', verb: 'Remove' }] : []),
            ],
            current: (
              <>
                <p><StatusLabel meaning={STATE_MEANING[g]} word={g} /></p>
                <RedirectAddress address={data.google.redirectUri} />
                <TestButton provider="google" />
              </>
            ),
            form: (_close, ok) => <GoogleForms v={data.google} saved={() => { saved(); ok(); }} removed={() => { saved(); ok('Removed.'); }} />,
          },
          {
            key: 'codes',
            title: 'Everyday emailed codes',
            rows: [{ key: 'codes', label: 'Everyday sign-in with emailed codes', value: data.emailCodesEveryday ? 'On' : 'Off' }],
            current: (
              <p className="meta">
                {data.emailCodesEveryday ? 'Turn it Off once Microsoft sign-in works for you.' : 'Codes still work for setup and recovery only.'}
              </p>
            ),
            form: (_close, ok) => <CodesForm v={data} microsoftSetUp={ms === 'Set up'} done={() => { saved(); ok(); }} />,
          },
        ]}
      />
    </main>
  );
}
