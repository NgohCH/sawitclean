import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import mammoth from 'mammoth';
import { EXPORTS_OFF } from '../outputs/exports';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { definition } from './catalogue';

describe('exporting a project document (guided mode)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let project: string;

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'ann']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    project = await seedProject(t.pool, {
      status: 'draft',
      name: 'Harbour: survey/2026',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.deputy, role: 'deputy_pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.sponsor, role: 'sponsor' },
        { userId: ids.ann, role: 'member' },
      ],
    });
    for (const p of Object.keys(ids)) c[p] = await t.signIn(`${p}@example.org`);
    await t.pool.query(`UPDATE access_settings SET project_exports_allowed = true`);
    await t.pool.query(`INSERT INTO project_output_settings (project_id, export_roles, updated_by, updated_at) VALUES ($1, '{pm,deputy,owner,sponsor,member}', $2, now())`, [project, ids.pm]);
    assert.equal((await c.pm.request('POST', `${base()}/start`, {})).status, 201);
  });
  afterEach(async () => {
    await t?.close();
  });

  const base = () => `/projects/${project}/documents/charter`;
  const file = (who: Client, n: number, format = 'docx') => who.download('GET', `${base()}/versions/${n}/export?format=${format}`);
  const text = async (n: number) => {
    const r = await file(c.pm, n);
    assert.equal(r.status, 200, r.bytes.toString().slice(0, 300));
    return (await mammoth.extractRawText({ buffer: r.bytes })).value;
  };
  const approveNewest = async () => {
    const d = (await c.pm.request('GET', base())).body.document;
    const r = await c.pm.request('POST', `/projects/${project}/changes`, { kind: 'approve_document', targetKind: 'document_version', targetId: d.latest.id, terms: {} });
    assert.equal((await c.owner.request('POST', `/changes/${r.body.request.id}/approve`, { version: 1 })).status, 200);
  };

  test('the file says where the version stands, and holds no hint or example', async () => {
    assert.match(await text(1), /Draft — not approved/);
    t.clock.advanceSeconds(57 * 24 * 60 * 60);
    c.pm = await t.signIn('pm@example.org');
    c.owner = await t.signIn('owner@example.org');
    await t.pool.query(`UPDATE memberships SET expires_on = NULL WHERE project_id = $1`, [project]);
    await approveNewest();
    const approved = await text(1);
    assert.match(approved, /Approved on 5 January 2027/);
    assert.ok(!approved.includes('not approved'));
    assert.match(approved, /Harbour: survey\/2026 · Charter · Version 1/);
    assert.match(approved, /Key people/);
    for (const s of definition('charter')!.sections) for (const x of [s.hint, s.example]) if (x) assert.ok(!approved.includes(x), x);
    await c.pm.request('POST', `${base()}/versions`, { body: '## Purpose\n\nSecond.', basedOn: 1 });
    assert.match(await text(2), /Draft — not approved/);
    await approveNewest();
    assert.match(await text(1), /Superseded/);
    assert.match(await text(2), /Approved on 5 January 2027/);
  });

  test('Word and PDF, with a safe file name', async () => {
    const docx = await file(c.owner, 1);
    assert.equal(docx.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.match(docx.headers.get('content-disposition') as string, /^attachment; filename="Harbour.*survey.*2026 Charter v1\.docx"/);
    assert.ok(!/[:/]/.test(/filename="([^"]+)"/.exec(docx.headers.get('content-disposition') as string)![1]));
    const pdf = await file(c.deputy, 1, 'pdf');
    assert.equal(pdf.status, 200, pdf.bytes.toString().slice(0, 300));
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.equal(pdf.bytes.subarray(0, 5).toString(), '%PDF-');
    const audit = (await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'document.exported' ORDER BY occurred_at, id`)).rows.map((r) => r.detail);
    assert.deepEqual(audit.map((d) => [d.key, d.versionNo, d.format]).sort(), [['charter', 1, 'docx'], ['charter', 1, 'pdf']]);
  });

  test('a Member may not export, even where Members may export the project; nor anyone while exports are off', async () => {
    const may = async (who: Client) => {
      const one = (await who.request('GET', base())).body.document.may.export;
      // The list says the same of each document as its own page does.
      const row = (await who.request('GET', base().replace(/\/[a-z_]+$/, ''))).body.documents.find((d: { latestVersionNo: number | null }) => d.latestVersionNo !== null);
      assert.equal(row.may.export, one);
      return one;
    };
    assert.equal((await file(c.ann, 1)).status, 403);
    assert.deepEqual([await may(c.ann), await may(c.owner)], [false, true]);
    await t.pool.query(`UPDATE project_output_settings SET export_roles = '{pm}'`);
    assert.equal((await file(c.owner, 1)).status, 403);
    assert.equal((await file(c.pm, 1)).status, 200);
    await t.pool.query(`UPDATE access_settings SET project_exports_allowed = false`);
    const off = await c.pm.request('GET', `${base()}/versions/1/export?format=docx`);
    assert.deepEqual([off.status, off.body.message, await may(c.pm)], [403, EXPORTS_OFF, false]);
  });

  test('an unknown format is refused; an unknown version or a Restricted document is not found', async () => {
    assert.equal((await file(c.pm, 1, 'txt')).status, 400);
    assert.equal((await file(c.pm, 7)).status, 404);
    await c.pm.request('POST', `${base()}/restricted`, { restricted: true });
    assert.equal((await file(c.ann, 1)).status, 404);
    assert.equal((await file(c.sponsor, 1)).status, 200);
  });
});
