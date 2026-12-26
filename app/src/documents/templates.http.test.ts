import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { DOCUMENTS, definition } from './catalogue';

describe("the organisation's own starter templates (guided mode)", { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let pm: Client;
  let project: string;

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    const pmId = await seedUser(t.pool, 'pm@example.org');
    project = await seedProject(t.pool, { status: 'draft', name: 'Harbour survey', members: [{ userId: pmId, role: 'pm' }] });
    await t.pool.query(`UPDATE projects SET purpose = 'Map the harbour floor.' WHERE id = $1`, [project]);
    admin = await t.signIn('admin@example.org');
    pm = await t.signIn('pm@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const templates = async () => (await admin.request('GET', '/document-templates')).body.templates as any[];
  const template = async (key: string) => (await templates()).find((x) => x.key === key);
  const change = (sections: unknown, key = 'charter', reason: unknown = 'Our own headings', who = admin) => who.request('POST', `/document-templates/${key}`, { sections, reason });
  const start = async (key: string) => {
    const r = await pm.request('POST', `/projects/${project}/documents/${key}/start`, {});
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.document;
  };
  const doc = async (key: string) => (await pm.request('GET', `/projects/${project}/documents/${key}`)).body.document;
  const OURS = [{ heading: '  Why we do this ', hint: 'One paragraph.', example: '' }, { heading: 'Key people', hint: '' }];

  test("all nine templates are listed, Kainow's own until changed", async () => {
    const all = await templates();
    assert.deepEqual(all.map((x) => [x.key, x.title, x.changed]), DOCUMENTS.map((d) => [d.key, d.title, false]));
    assert.deepEqual(all[0].sections, definition('charter')!.sections);
  });

  test('a change reaches documents started afterwards, not those already started, and a renamed heading only stays empty', async () => {
    await start('scope');
    assert.equal((await change([{ heading: 'Ours', hint: 'x' }], 'scope')).status, 200);
    const before = await doc('scope');
    assert.deepEqual([before.sections[0].heading, before.latest.body.startsWith('## Deliverables')], ['Deliverables', true]);

    const r = await change(OURS);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual((await doc('charter')).sections.map((s: any) => s.heading), ['Why we do this', 'Key people'], 'the hints shown before starting are the ones in force');
    const charter = await start('charter');
    assert.equal(charter.latest.body, '## Why we do this\n\n## Key people\n\n- Project Manager: pm\n');
    assert.deepEqual(charter.sections, [{ heading: 'Why we do this', hint: 'One paragraph.' }, { heading: 'Key people', hint: '' }]);

    const mine = await template('charter');
    assert.deepEqual([mine.changed, mine.updatedBy.displayName], [true, 'admin']);
  });

  test("reset brings back Kainow's own; each change and reset is in the audit with its reason, before and after", async () => {
    await change(OURS);
    await change([{ heading: 'Second', hint: '' }]);
    const r = await admin.request('POST', '/document-templates/charter/reset', { reason: 'Back to normal' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const now = await template('charter');
    assert.deepEqual([now.changed, now.sections], [false, definition('charter')!.sections]);
    assert.equal((await start('charter')).sections.length, 9);
    const rows = (await t.pool.query(`SELECT action, detail FROM audit_events WHERE action LIKE 'document_template.%' ORDER BY occurred_at, id`)).rows;
    const headings = (s: any) => s && s.map((x: any) => x.heading);
    const all = definition('charter')!.sections.map((s) => s.heading);
    const told = rows.map((x) => [x.action, x.detail.reason, headings(x.detail.before), headings(x.detail.after)]);
    assert.deepEqual(told.sort(), [
      ['document_template.changed', 'Our own headings', all, ['Why we do this', 'Key people']],
      ['document_template.changed', 'Our own headings', ['Why we do this', 'Key people'], ['Second']],
      ['document_template.reset', 'Back to normal', ['Second'], all],
    ].sort());
    const again = await admin.request('POST', '/document-templates/charter/reset', { reason: 'x' });
    assert.equal(again.status, 409);
  });

  test('only an Enterprise Administrator reads or changes them', async () => {
    assert.equal((await pm.request('GET', '/document-templates')).status, 403);
    assert.equal((await change(OURS, 'charter', 'x', pm)).status, 403);
    assert.equal((await pm.request('POST', '/document-templates/charter/reset', { reason: 'x' })).status, 403);
  });

  test('what is refused', async () => {
    const h = (heading: unknown, hint: unknown = '', example?: unknown) => ({ heading, hint, ...(example === undefined ? {} : { example }) });
    const bad: Array<[string, unknown]> = [
      ['none', []],
      ['not a list', 'x'],
      ['too many', Array.from({ length: 21 }, (_, i) => h(`S${i}`))],
      ['no heading', [h(' ')]],
      ['long heading', [h('x'.repeat(81))]],
      ['line break', [h('One\nTwo')]],
      ['same heading twice', [h('Purpose'), h('PURPOSE ')]],
      ['long hint', [h('A', 'x'.repeat(501))]],
      ['long example', [h('A', '', 'x'.repeat(501))]],
      ['hint not text', [h('A', 5)]],
    ];
    for (const [what, sections] of bad) assert.equal((await change(sections)).status, 400, what);
    assert.equal((await change(OURS, 'charter', ' ')).status, 400, 'a reason is required');
    assert.equal((await change([h('A', 'password: Tr0ub4dor&3xyz')])).status, 400, 'a credential');
    assert.equal((await change(OURS, 'nonsense')).status, 404);
    assert.equal((await t.pool.query(`SELECT 1 FROM document_templates`)).rowCount, 0);
    assert.equal((await change([h('x'.repeat(80), 'y'.repeat(500), 'z'.repeat(500)), ...Array.from({ length: 19 }, (_, i) => h(`S${i}`))])).status, 200, 'the limits themselves');
  });
});
