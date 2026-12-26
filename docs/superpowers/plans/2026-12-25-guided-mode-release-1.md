# Part B: Plan

## Global constraints

- Follow the neighbouring code. Server: `app/src/projects/lessons.*` is the model for a small feature, `app/src/outputs/approval-handler.ts` for an approval. Web: `app/web/src/lessons.ts` and `views/Lessons.tsx`.
- Migrations are forward-only. Never edit a released one. Use `0070_project_documents.sql`, or the next free number.
- Every route declares its access decorator. Unknown or invisible things answer 404.
- User text passes `refuseSecretsIn` before it is saved. Every new text column is in `app/src/quarantine/registry.ts` or its `NO_USER_TEXT`.
- Dates and months are UTC+8. Use the injected `CLOCK`, never `new Date()` in a rule.
- Limits: body 100,000 characters; reasons use `readReason` (1,000).
- WCAG 2.2 AA: labelled fields, focus moved to the outcome, nothing shown by colour alone.
- Examples use `example.org` and invented names only.
- Decision numbers D198 onward and setting C142 onward, or the next free ones.
- Commit after each task on branch `feat/guided-mode`.

**Commands** (from `app/`, with a throwaway PostgreSQL 16 database):

```bash
npm run build
KAINOW_TEST_DATABASE_URL=postgres://... node --test --test-concurrency=1 dist/documents/<file>.test.js
npm --prefix web test && npm --prefix web run build
KAINOW_TEST_DATABASE_URL=postgres://... npm test     # everything
```

Database tests that **skip** have not passed.

## Review focus

1. A Restricted charter's approval request must not appear in a Member's Work tab, change list or Needs you.
2. Two people editing one document: the second save must be refused with their text kept on screen, never overwrite.
3. A reminder in a Draft project must actually be emailed. Today `mailDue` holds every notice while a project is not Active.
4. After a PM handover, the new PM gets the reminders and the checklist, and the old PM gets neither, including an email already queued.
5. Cleaning a suspected credential must reach saved document versions, although those rows are otherwise immutable.

## Files

| File | Responsibility |
| --- | --- |
| `app/migrations/0070_project_documents.sql` | Tables, guards, widened checks |
| `app/src/documents/catalogue.ts` | Document keys, titles, phases, shipped templates. Pure. |
| `app/src/documents/state.ts` | Body building, empty sections, document state. Pure. |
| `app/src/documents/access.ts` | Who may read and do what. Pure. |
| `app/src/documents/documents.service.ts`, `documents.controller.ts` | Documents |
| `app/src/documents/approval-handler.ts` | The `approve_document` change |
| `app/src/documents/templates.service.ts`, `templates.controller.ts` | Administrator's templates |
| `app/src/documents/guide-items.ts` | The 36 items and phase rules. Pure. |
| `app/src/documents/guide.service.ts`, `guide.controller.ts` | The guide |
| `app/src/documents/reminders.ts` | Weekly reminder |
| `app/src/documents/documents.module.ts` | Wiring |
| `app/web/src/documents.ts`, `app/web/src/guide.ts` | Pure web helpers |
| `app/web/src/views/ProjectDocuments.tsx`, `DocumentPage.tsx`, `PmGuide.tsx`, `DocumentTemplates.tsx` | Screens |

---

### Task 0: Check the ground, then stop

- [ ] Confirm the working repository's `main` contains `4b726be` or later. If this is the private `kainow` repository, confirm it matches `sawitclean`.
- [ ] Save Part A as `docs/superpowers/specs/<today>-guided-mode-design.md` and Part B as `docs/superpowers/plans/<today>-guided-mode-release-1.md`. Do not commit yet.
- [ ] Check that these still exist as described: `ChangeHandler` and `HANDLERS` (`changes/handlers.ts`), `kindAllowedIn` (`changes/rules.ts`), `listedRequestSql` (`changes/changes.service.ts`), `transitionWithin` (`projects/projects.service.ts`), `mailDue` and `checkFor` (`notifications/mailing.ts`), `recordTrigger` (`notifications/fire.ts`), `loadClosure` and `readinessOf` (`changes/closure.ts`).
- [ ] Run the full test suite and note the result as the baseline.
- [ ] Report to the Product Owner: what differs from this plan, the baseline, whether v0.1.0 has been released (this work is meant to follow it), and any question. **Stop and wait for "start building".**

---

### Task 1: Catalogue and pure rules

**Files:** create `documents/catalogue.ts`, `documents/state.ts`, `documents/state.test.ts`.

**Produces:**

```ts
export type DocumentKey = 'charter' | 'scope' | 'closing_report' | 'stakeholders' | 'communications' | 'quality' | 'changes' | 'procurement' | 'acceptance';
export type GuideMode = 'simplified' | 'complete';
export type Phase = 'initiating' | 'planning' | 'executing' | 'closing';
export const PHASES: readonly Phase[];
export interface Section { heading: string; hint: string; example?: string }
export interface DocumentDef { key: DocumentKey; title: string; mode: GuideMode; phase: Phase; dueFrom: Phase; sections: readonly Section[] }
export const DOCUMENTS: readonly DocumentDef[];              // order of A3
export const definition: (key: string) => DocumentDef | undefined;

// state.ts
export function startingBody(sections: readonly Section[], filled: Readonly<Record<string, string>>): string;
export function emptySections(body: string, sections: readonly Section[]): string[];
export type DocumentState = 'not_started' | 'draft' | 'waiting' | 'approved' | 'skipped';
export function documentState(d: { versions: number; hasApproved: boolean; pending: boolean; skipped: boolean }): DocumentState;
export const isSettled: (d: { hasApproved: boolean; skipped: boolean }) => boolean;
```

`documentState` precedence: skipped, approved, waiting, draft, not started. A project with an approved version stays `approved` while a later draft exists.

- [ ] **Step 1: Write the failing tests**

```ts
test('nine documents, three of them simplified', () => {
  assert.equal(DOCUMENTS.length, 9);
  assert.deepEqual(DOCUMENTS.filter((d) => d.mode === 'simplified').map((d) => d.key), ['charter', 'scope', 'closing_report']);
  assert.equal(definition('acceptance')?.phase, 'executing');
  assert.equal(definition('acceptance')?.dueFrom, 'closing');
});
test('a starting body holds headings and filled text, never a hint or example', () => {
  const charter = definition('charter')!;
  const body = startingBody(charter.sections, { Purpose: 'Replace the portal.' });
  assert.match(body, /^## Purpose\n\nReplace the portal\.\n/);
  for (const s of charter.sections) {
    assert.ok(body.includes(`## ${s.heading}`));
    assert.ok(!body.includes(s.hint));
    if (s.example) assert.ok(!body.includes(s.example));
  }
});
test('empty sections: blank or removed headings count, case is ignored', () => {
  const s = [{ heading: 'Purpose', hint: 'x' }, { heading: 'Budget', hint: 'x' }, { heading: 'Risks', hint: 'x' }];
  assert.deepEqual(emptySections('## purpose\n\nText\n\n## Budget\n\n  \n', s), ['Budget', 'Risks']);
});
test('state', () => {
  const base = { versions: 0, hasApproved: false, pending: false, skipped: false };
  assert.equal(documentState(base), 'not_started');
  assert.equal(documentState({ ...base, versions: 2 }), 'draft');
  assert.equal(documentState({ ...base, versions: 2, pending: true }), 'waiting');
  assert.equal(documentState({ ...base, versions: 3, hasApproved: true, pending: true }), 'approved');
  assert.equal(documentState({ ...base, versions: 1, skipped: true }), 'skipped');
});
```

- [ ] **Step 2:** Run them. Expected: they fail to compile.
- [ ] **Step 3:** Write both files, with A3's words copied exactly.
- [ ] **Step 4:** Run them. Expected: pass.
- [ ] **Step 5:** Commit `feat(documents): catalogue and document rules`.

---

### Task 2: Database

**Files:** create the migration and `app/src/db/project-documents-schema.test.ts`; modify `app/src/quarantine/registry.ts` (and its cleaning code if a guard needs it).

**Produces:**

| Table | Columns |
| --- | --- |
| `projects` (added) | `guide_mode` null or `simplified`, `complete`; `guide_phase` null or a phase; `guide_set_at timestamptz` |
| `project_transitions` (added) | `missing_documents text[] NOT NULL DEFAULT '{}'` |
| `project_documents` | `id`, `project_id`, `key` (the nine), `sections jsonb` (the template as it was when started, null until started), `restricted boolean DEFAULT false`, `created_by`, `created_at`, `skipped_at`, `skipped_by`, `skip_reason`; unique `(project_id, key)`; the three skip columns all set or all null |
| `project_document_versions` | `id`, `document_id`, `version_no`, `body`, `status` (`draft`, `approved`, `superseded`), `approval_request_id`, `created_by`, `created_at`; unique `(document_id, version_no)` |
| `project_document_events` | `id`, `document_id`, `version_id` null, `kind` (`started`, `saved`, `approval_requested`, `approved`, `superseded`, `skipped`, `brought_back`, `restricted`, `unrestricted`), `actor_id`, `at`, `reason`, `detail jsonb`; append-only |
| `guide_items` | `project_id`, `key`, `state` (`ticked`, `not_needed`), `month` null or `YYYY-MM`, `reason`, `by_id`, `at`; primary key `(project_id, key)` |
| `document_templates` | `key` primary key, `sections jsonb`, `updated_by`, `updated_at`. A row exists only where the Administrator changed Kainow's version. |

- `body` and reason length checks let a cleaned value through, in the form of `0061_lessons.sql`.
- Version rows are never deleted; only `status` and `approval_request_id` change. Copy the guard of `output_versions` in 0031, and make it allow credential cleaning the way 0027 does with `kainow.quarantine_write`.
- Widen `change_requests` with kind `approve_document` and target `document_version`, using the union `DO` block at the end of 0031.

- [ ] **Step 1: Write the failing schema tests:** a half-filled skip is refused; a second `charter` in one project is refused; changing a version's `body` is refused; changing its `status` is allowed; deleting an event is refused; a change request of kind `approve_document` is accepted, and so is every kind that existed before.
- [ ] **Step 2: Add a cleaning test** beside the existing ones in `app/src/quarantine/`: a credential reported in a note is also cleaned from a saved document version, a skip reason and a guide reason in that project. (Review focus 5.)
- [ ] **Step 3:** Run them. Expected: fail.
- [ ] **Step 4:** Write the migration and the registry entries: `project_documents` (`skip_reason`, `sections`), `project_document_versions` (`body`), `project_document_events` (`reason`, `detail`), `guide_items` (`reason`). Organisation-level `document_templates` and the enum columns go in `NO_USER_TEXT`.
- [ ] **Step 5:** Run them, plus `registry.db.test.js` and `upgrade.db.test.js`. Expected: pass.
- [ ] **Step 6:** Commit `feat(documents): tables and credential cleaning`.

---

### Task 3: Read, write, restrict and skip documents

**Files:** create `access.ts`, `documents.service.ts`, `documents.controller.ts`, `documents.module.ts`, `documents.http.test.ts`; modify `projects/matrix.ts` and its test, and the application module.

**Produces:**

```ts
// access.ts
export const readsDocument: (ctx: ProjectContext, d: { restricted: boolean }) => boolean; // canReadContent, and RESTRICTED_ROLES when restricted
// documents.service.ts
export async function loadDocumentStates(db: Pool | PoolClient, projectId: string): Promise<Array<{
  key: DocumentKey; title: string; id: string | null; state: DocumentState; settled: boolean; restricted: boolean; latestVersionNo: number | null; approvedVersionNo: number | null }>>; // all nine, A3 order
export async function documentEvent(c: PoolClient, e: { documentId: string; versionId?: string; kind: string; actorId: string; at: Date; reason?: string | null; detail?: object }): Promise<void>;
```

New matrix actions, all in Draft, Planned and Active: `document.write` (`pm`, `deputy_pm`), `document.manage` (`pm`: restrict, skip, bring back), `document.approve_request` (`pm`, `deputy_pm`).

| Route | Body | Result |
| --- | --- | --- |
| `GET projects/:id/documents` | | All nine the viewer may read, with state, versions, last editor, and what the viewer may do |
| `GET projects/:id/documents/:key` | | The document: sections with hints for those who may write, newest version, approved version, version list, events, empty sections |
| `GET projects/:id/documents/:key/versions/:n` | | One version |
| `POST …/:key/start` | | Version 1 from the template in force and A3's filled text |
| `POST …/:key/versions` | `{ body, basedOn }` | The next version. 409 with the stale-save text when `basedOn` is not the newest. |
| `POST …/:key/restricted` | `{ restricted }` | |
| `POST …/:key/skip` | `{ reason }` | Also withdraws a waiting approval request |
| `POST …/:key/bring-back` | | |

The skip reason is returned only to the PM and Deputies. A Restricted document is left out of the list and answers 404 for people who may not read it. Audit actions: `document.started`, `document.saved`, `document.restricted`, `document.skipped`, `document.brought_back`. Audit detail carries the key and version, never text or a reason.

- [ ] **Step 1: Write the failing HTTP tests**, with `startTestApp`, `seedUser` and `seedProject` as in `lessons.http.test.ts`, and people `pm`, `deputy`, `owner`, `sponsor`, `ann` (Member), `out` (external partner Member), `auditor` (Audit grant), `stranger`:
  - Starting the charter gives version 1 with the project's purpose, `- Project Manager: …` and the planned end.
  - The Deputy can start and save. Owner, Sponsor and Member get 403. A stranger and an Administrator with no role get 404.
  - Two saves with the same `basedOn`: 201, then 409 with the stale-save text, and the version list grows by one. (Review focus 2.)
  - After Restricted: `ann`, `out` and `auditor` get 404 for the charter and do not see it listed; the Owner still reads it.
  - Skip needs a reason; the Deputy gets 403; the Member sees `skipped` with no reason; the Deputy reads the reason; bring back returns it to `draft`.
  - Skipping an approved document gives 409 with A5's text (seed the approved version in SQL).
  - Text holding a credential is refused and nothing is saved.
  - A parent project and a sub-project give 409 with A5's text. Deferred, Closed and archived projects: reading works, every change gives 409.
  - Duplicating a project copies no documents.
- [ ] **Step 2:** Run them. Expected: 404 everywhere.
- [ ] **Step 3:** Implement. Lock the project, then the document row, in every write.
- [ ] **Step 4:** Run them and the matrix tests. Expected: pass.
- [ ] **Step 5:** Commit `feat(documents): write, restrict and skip`.

---

### Task 4: Approval

**Files:** create `documents/approval-handler.ts`, `documents/approval.http.test.ts`; modify `changes/rules.ts`, `changes/handlers.ts`, `changes/changes.service.ts` (`KINDS`, `TARGET_KINDS`, `NOUN`, `TARGET_SQL`, `listedRequestSql`), `dashboards/personal.service.ts` (approval label and link), `web/src/changes.ts`, `web/src/views/ChangeRequest.tsx`.

**Produces:** `approveDocumentHandler: ChangeHandler` (kind `approve_document`, target `document_version`) and `endDocumentApprovalRequests(c, documentId, by, at, opts?)`, both modelled on `outputs/approval-handler.ts`.

- Asked for through the existing `POST projects/:id/changes`. The noun is `document`.
- `kindAllowedIn('approve_document', …)`: Draft, Planned and Active, to submit and to approve.
- `validate` refuses, with 409: a skipped document; a version that is not a draft; a version that is not the newest. Asking for a newer version ends the older waiting request as superseded.
- `apply`: approve the version, mark the earlier approved one Superseded, write both events and the audit entry.
- `listedRequestSql` hides requests about a Restricted document from everyone except active holders of `RESTRICTED_ROLES`. Use `activeManagerSql`.

- [ ] **Step 1: Write the failing tests:**
  - In a **Draft** project the PM asks and the Owner approves; the charter is `approved`.
  - With a required count of 2, one approval leaves it `waiting`.
  - Approving version 3 makes version 1 `superseded`; version 1 stays approved until that moment.
  - The Deputy can ask; a Member cannot; the PM cannot approve.
  - With a Restricted charter waiting, Member `ann` finds nothing about it in the change list, Needs you or Reviews. The Owner finds it in all three. (Review focus 1.)
  - Skipping ends the waiting request as withdrawn, and the Owner's Needs you item goes away.
  - A project with no active Owner or Sponsor: asking works, and the request says why nobody can approve yet.
- [ ] **Step 2:** Run them. Expected: fail.
- [ ] **Step 3:** Implement. The compiler's exhaustive `Record` types will show each place that lists kinds.
- [ ] **Step 4:** Run them, and every `dist/changes/*.test.js`, `dist/outputs/*.test.js` and `dist/dashboards/*.test.js`. Expected: pass.
- [ ] **Step 5:** Commit `feat(documents): approval through the project's approval count`.

---

### Task 5: Export

**Files:** modify `outputs/render/header.ts`, `documents.controller.ts`, `documents.service.ts`; test in `outputs/render/render.test.ts` and `documents/export.http.test.ts`.

**Produces:** `GET projects/:id/documents/:key/versions/:n/export?format=docx|pdf`; an optional `statusLine?: string` on `DocumentHeader`, defaulting to today's `Draft — not approved`.

- Allowed for active `pm`, `deputy_pm`, `owner` and `sponsor`, and also under the existing export switch and roles (`assertMayExport`).
- Status line: `Approved on 5 January 2027` for an approved version, `Superseded` for a superseded one, otherwise the default. The report type shows the document's title.
- Build with `parseBlocks`, `loadDocumentHeader`, and `renderDocx` or `renderPdf`. Audit as `document.exported`.
- File name: project name, document title and version, made safe the way output downloads are.

- [ ] **Step 1: Write the failing tests:** outputs' own header is unchanged; an approved charter's DOCX text contains `Approved on` and no hint or example; a draft says `Draft — not approved`; a Member gets 403; with exports switched off the PM gets the existing refusal; `format=txt` gives 400.
- [ ] **Step 2:** Run, expect failure. **Step 3:** Implement. **Step 4:** Run, expect pass.
- [ ] **Step 5:** Commit `feat(documents): Word and PDF export`.

---

### Task 6: Administrator's templates

**Files:** create `templates.service.ts`, `templates.controller.ts`, `templates.http.test.ts`.

**Produces:** `sectionsInForce(db, key): Promise<readonly Section[]>`, used by `start` from now on; `GET document-templates`; `POST document-templates/:key { sections, reason }`; `POST document-templates/:key/reset { reason }`.

- Enterprise Administrators only. 1 to 20 sections; headings 1 to 80 characters and unique ignoring case; hint up to 500; example up to 500; no line breaks in a heading.
- Audit `document_template.changed` with the previous and new sections, and `document_template.reset`.
- A3's filled text goes only into sections that still have the same heading.

- [ ] **Step 1: Write the failing tests:** a change reaches documents started afterwards and not those already started; reset brings Kainow's version back; a PM gets 403; duplicate headings give 400; a charter whose Purpose heading was renamed still starts without error.
- [ ] **Step 2:** Run, expect failure. **Step 3:** Implement. **Step 4:** Run, expect pass.
- [ ] **Step 5:** Commit `feat(documents): the organisation's own starter templates`.

---

### Task 7: Guide rules and service

**Files:** create `guide-items.ts`, `guide-items.test.ts`, `guide.service.ts`, `guide.controller.ts`, `guide.http.test.ts`; modify `projects/projects.service.ts` (`create`, `insertNew`, `detail`).

**Produces:**

```ts
// guide-items.ts
export interface GuideItem { key: string; phase: Phase; mode: GuideMode; text: string; kind: 'auto' | 'manual' | 'monthly'; required?: true; document?: DocumentKey }
export const GUIDE_ITEMS: readonly GuideItem[];                      // the 36 of A4
export const itemsFor: (mode: GuideMode) => readonly GuideItem[];    // 16 or 36
export function suggestedPhase(status: ProjectStatus, charterSettled: boolean): Phase | null; // null while Deferred
export function currentPhase(status: ProjectStatus, charterSettled: boolean, saved: Phase | null): Phase; // the later one; Deferred: saved or initiating
export function itemState(item: GuideItem, facts: { auto: boolean; stored: { state: 'ticked' | 'not_needed'; month: string | null } | null; skipped: boolean; month: string }): 'done' | 'open' | 'not_needed';
```

| Route | Body |
| --- | --- |
| `GET projects/:id/guide` | |
| `POST projects/:id/guide/mode` | `{ mode: 'simplified' \| 'complete' \| 'off' }` |
| `POST projects/:id/guide/phase` | `{ phase }` |
| `POST projects/:id/guide/items/:key` | `{ state: 'ticked' \| 'open' \| 'not_needed', reason? }` |

- GET: active PM or Deputy, else 404. POST: active PM; a Deputy gets 403; anyone else 404.
- `POST projects` accepts `guideMode: 'simplified' | 'complete'`, refused for a parent project. Turning the guide on sets `guide_set_at`.
- Project detail gains `guide: { mode } | null`, sent **only** to the PM and Deputies and left out entirely for others.
- Write **no** audit entry or History line for mode, phase, ticks or reasons.

- [ ] **Step 1: Write the failing pure tests:** 16 and 36 items; per-phase counts 2, 5, 4, 5 and 5, 12, 11, 8; keys unique; `suggestedPhase('draft', false)` is `initiating` and with `true` is `planning`; `currentPhase('planned', true, 'executing')` is `executing`; a monthly tick from `2026-12` is `open` in `2027-01`; a skipped document's item is `not_needed`.
- [ ] **Step 2: Write the failing HTTP tests:**
  - One test per automatic rule in A4, open first and done after the smallest change that should tick it.
  - `on_track` is open when the project has no tasks.
  - Owner, Sponsor, Member, auditor, external partner and Administrator all get 404 from every guide route, and their project detail has no `guide` key.
  - After ticks, a mode change and a Not needed reason, the project's History, audit rows, search and exports contain none of it.
  - The A5 refusals for automatic, required and document items.
  - Complete to Simplified and back keeps the ticks.
  - After a completed handover the new PM reads the same ticks and the old PM gets 404. (Review focus 4.)
- [ ] **Step 3:** Run, expect failure. **Step 4:** Implement; load the automatic facts in one query where practical. **Step 5:** Run, expect pass.
- [ ] **Step 6:** Commit `feat(guide): the PM guide's checklist and phases`.

---

### Task 8: The warning before Active, and skips in History

**Files:** modify `projects/projects.service.ts` (`TransitionInput`, `transition`, `transitionWithin`, `detail`), the project history reader, `web/src/manage.ts`, `web/src/views/ProjectManage.tsx`, `web/src/views/ProjectHistory.tsx`; test `documents/going-active.http.test.ts`, `web/src/manage.test.ts`.

**Produces:** `POST projects/:id/transition` accepts `withoutDocuments: true`. Project detail gains `missingDocuments: Array<'charter' | 'scope'>` for people who may make the project Active, always empty when the guide is off.

- Applies only when a guided project moves from Draft or Planned to Active and the charter or scope statement is not settled. Check it after `checkTransition` allows the move, in the same transaction.
- Without `withoutDocuments`: 409 with A5's warning. With it but no reason: 409 `A reason is required.` With both: the move goes ahead and `missing_documents` is stored.
- History shows the move, its reason, and "without an approved charter" (or scope statement, or both).
- History also shows "Skipped the charter: <reason>" and "Brought back the charter", for the charter and scope statement only.
- The web form shows the warning **before** submitting, from `missingDocuments`, with the reason required and A5's buttons. Fast-track uses its one reason for both.

- [ ] **Step 1: Write the failing tests:** each case above; a skipped charter and an approved scope give no warning; waiting for approval still warns; an unguided project moves as today; Resume and Reopen never warn; the missing-roles refusal comes first; a Member reads the reason in History; skipping the stakeholder list leaves no History line.
- [ ] **Step 2:** Run, expect failure. **Step 3:** Implement. **Step 4:** Run, with `lifecycle` tests, expect pass.
- [ ] **Step 5:** Commit `feat(guide): ask for a reason when going Active without a charter or scope`.

---

### Task 9: Reminders

**Files:** create `documents/reminders.ts`, `documents/reminders.db.test.ts`; modify `worker/schedules.ts`, `worker/queues.ts`, `worker/main.ts`, `notifications/fire.ts`, `notifications/mailing.ts`, `email/relevance.ts`, `dashboards/personal.service.ts`, `web/src/ui/attention.ts`.

**Produces:**

```ts
export function dueDocuments(input: { mode: GuideMode; phase: Phase; states: Array<{ key: DocumentKey; state: DocumentState; settled: boolean }> }): Array<{ key: DocumentKey; title: string; state: 'not_started' | 'draft' }>;
export function reminderText(projectName: string, due: ReturnType<typeof dueDocuments>): string;
export function weekSlot(cal: Calendar, today: string): { monday: string; day: string } | null; // first working day of the Monday-to-Sunday week, null when there is none
export async function remindDocuments(pool: Pool, now: Date): Promise<number>;
```

- A document is due when its mode applies, the current phase has reached `dueFrom`, and it is neither settled nor waiting for approval.
- A daily job at 09:00 UTC+8, wired like `contracts` and skipped in protective mode. For each guided ordinary project in Draft, Planned or Active: act when today is on or after the week's slot day, `guide_set_at` is before that slot, and no trigger with key `documents_due:<projectId>:<monday>` exists. Running later in the week catches up a missed day, and never sends twice.
- Use `recordTrigger` with kind `documents_due`, record kind `project`, not urgent, link `#/projects/<id>/documents`, and the active PM as the only recipient. With nothing due, or no active PM, record nothing.
- `mailDue` must let this kind through in Draft and Planned. Give it its own `Relevance`: `{ kind: 'documents_due'; projectId; userId }`, still true only while the project is Draft, Planned or Active, the person is its active PM, and something is still due.
- Needs you: kind `document`, urgency 3, one item per project for the PM, labelled as the reminder without the project's name. It goes in the `dueSoon` group, and is not counted among reviews.

- [ ] **Step 1: Write the failing tests:**
  - A5's two reminder texts, exactly.
  - Simplified in Draft with nothing started: only the charter is due. Once it is approved: only the scope statement. The closing report is not due while Executing.
  - One reminder a week; a second run the same week adds nothing; the next week sends again.
  - Monday is a holiday in the project's calendar: it goes on Tuesday. The worker was off on the slot day: it goes the next day.
  - The guide turned on after this week's slot: nothing until next week.
  - In a **Draft** project the email is written to the outbox and still judged worth sending by the dispatcher's check. (Review focus 3.)
  - Preference Off: bell only. Away: as other notices.
  - Handover after queueing: the old PM's email is not sent, and the new PM is reminded next week. (Review focus 4.)
  - Approved, skipped, waiting, guide off, Deferred and Closed: nothing. Deputies, Owner and Sponsor never get one.
- [ ] **Step 2:** Run, expect failure. **Step 3:** Implement. **Step 4:** Run with every `dist/notifications/*.test.js`, `dist/worker/*.test.js` and `dist/email/*.test.js`, expect pass.
- [ ] **Step 5:** Commit `feat(guide): weekly reminder of unfinished documents`.

**Stop here and show the Product Owner the server working before the screens are built.**

---

### Task 10: Documents screens

**Files:** create `web/src/documents.ts`, `web/src/documents.test.ts`, `web/src/views/ProjectDocuments.tsx`, `web/src/views/DocumentPage.tsx`, `web/src/views/DocumentTemplates.tsx`; modify `web/src/ui/projectTabs.ts` (tab and address pattern), `web/src/ui/moreTabs.ts`, `web/src/views/ProjectPage.tsx`, `web/src/api.ts`, the Settings hub.

**Produces:** the **Documents** tab (`documents`, after Outputs, for those who read content, not on parents or sub-projects) and the page `#/projects/<id>/documents/<key>`.

```
Documents
  Charter               Approved, version 2        Open   Export
  Scope statement       Draft, version 1           Open   Ask for approval
  Closing report        Not started                Start
  Stakeholder list      Skipped                    Bring back
```

- An unguided or Simplified project lists the three essentials, then any others already started, then **Add another document**. Complete lists all nine.
- Editor: one Markdown text area, with a panel listing each section's hint and example. On a narrow screen each hint is a fold. **Preview** uses `Markdown.tsx`.
- On a 409 stale save the typed text stays in the box and the message takes focus.
- Leaving with unsaved text asks first.
- **Ask for approval** shows A5's empty-section line when needed, and sends either way.
- State is always a word, never a colour alone.

- [ ] **Step 1: Write failing helper tests** in `documents.test.ts`: state words, which rows show in each mode, which buttons each role gets, the empty-section line, and `parseProjectHash` for the new addresses.
- [ ] **Step 2:** Run, expect failure. **Step 3:** Implement helpers and screens. **Step 4:** Run web tests and build, expect pass.
- [ ] **Step 5:** Run the app and check by eye at 1200 px and 375 px, Light and Dark, as PM, Owner and Member. Save screenshots for the Product Owner.
- [ ] **Step 6:** Commit `feat(web): project documents`.

---

### Task 11: PM guide screen and starting a guided project

**Files:** create `web/src/guide.ts`, `web/src/guide.test.ts`, `web/src/views/PmGuide.tsx`; modify `NewProjectForm.tsx`, `ProjectSetup.tsx`, `projectSetup.ts`, `projectTabs.ts`, `ProjectPage.tsx`, `api.ts`.

```
PM guide                                   Mode: Simplified  [Change]
Initiating ✓     Planning ●     Executing ○     Closing ○

Planning: 3 of 5 done
  To produce
    ✓ Scope statement approved      Open
    ○ Main risks recorded           Add a risk
  Before moving on
    ○ Budget approved               Kainow ticks this   Not needed…
  [Go to Executing]   2 items are still open. You can go on.
```

- The tab **PM guide** (`guide`) sits second, after Overview, for the PM and Deputies of a guided project. The Deputy sees no controls.
- Document items sit under **To produce**, all others under **Before moving on**. Not needed items do not count as open.
- Each automatic item links to the place that settles it.
- The New project form gains **PM guide**: Simplified, Complete or No guide. Simplified is preselected in the setup guide and for anyone who has never been a PM; otherwise No guide. It is hidden when **Parent of sub-projects** is ticked.
- The existing setup steps stay. In a guided project **Finish setup** opens the PM guide instead of the Overview, and Initiating links back to setup steps 2 and 3.
- The PM of an open, unguided project can turn the guide on under Settings.

- [ ] **Step 1: Write failing helper tests:** the count line, item grouping, the default choice for new and experienced PMs, where Finish setup goes, and tab visibility for every role.
- [ ] **Step 2:** Run, expect failure. **Step 3:** Implement. **Step 4:** Run web tests and build, expect pass.
- [ ] **Step 5:** Check by eye as in Task 10, as PM, Deputy, Owner and Member. The Owner and Member must see no sign of the guide.
- [ ] **Step 6:** Commit `feat(web): the PM guide`.

---

### Task 12: Sample project, manual and records

**Files:** modify `sample/story.ts`, `sample/allowed.ts` and tests; `docs/user-guide/` (new `27-documents-and-pm-guide.md`, plus pages 05, 06, 18, 19, 21, 24, the PM quick start and glossary); the permission matrix, configuration catalogue, lifecycle rules and decision register; `CHANGELOG.md`; `README.md`; `tests/a11y/walkthrough.mjs`.

- [ ] Give "Library refurbishment" a guide in Simplified mode, an approved charter and scope statement with every section written, and a closing report not started. Write them about the library, not as placeholders.
- [ ] Allow the document and guide routes in the sample; export stays refused with its usual explanation. Test both.
- [ ] Add the new pages to the accessibility walkthrough and run it. Expected: no new violations.
- [ ] Record the decisions from D198: guided mode; document approval; reminders before Active; the warning; the sample's documents. Mark the choices listed under "For the Product Owner to check" as builder's calls.
- [ ] Write the user guide pages, run `npm run check`, retake changed screenshots and rebuild the PDF.
- [ ] Add a plain-language `Unreleased` entry to the changelog.
- [ ] Commit `docs: guided mode`.

---

### Task 13: Final check

- [ ] Run the full server and web suites with a database, the build, and `npm audit --omit=dev --audit-level=high`. No test may skip for want of a database.
- [ ] Walk through one project by hand: create it in Simplified, write the charter, ask, approve as Owner, skip the scope statement, make it Active, confirm no warning, check History as a Member, hand over to a new PM, and close it.
- [ ] Repeat to Active with nothing written, and confirm the warning, the reason and the History line.
- [ ] Confirm each line of **Review focus** has a passing test, and name it.
- [ ] Get a fresh review of the whole branch against Part A.
- [ ] Report the results, the screenshots and anything left out. **Do not push or merge. Wait for the Product Owner.**

## For the Product Owner to check

These calls were made while writing the plan. Each is easy to change before Task 1:

1. **Restricted is yes or no.** It limits a document to the PM, Deputies, Owner and Sponsors, not to a chosen list of names.
2. **The acceptance record is chased only at closing.**
3. **Projects without the guide also get the Documents page**, with no reminders or warning.
4. **Turning the guide on midweek** means the first reminder comes the following week.
5. **A suspected credential inside a document** is cleaned when it is reported elsewhere in the project, but a document has no "report" button of its own yet.
6. **The checklist is based on good practice, not checked line by line against PMBOK.** Someone with a licensed copy should review the 36 items.

## Decided when the build started (25 December 2026)

The Product Owner said "Start building" before v0.1.0, with these answers to the questions from Task 0:

1. The skip lines of a Restricted charter or scope statement show in History only to people who may read that document.
2. Closing report reminders start when the Project Manager moves the guide to Closing, as planned. The page where a project is closed also gets a note about an unfinished closing report.
3. "Effort estimated for every open task" stays ticked once every task is finished: it needs at least one live task, and no unfinished live task without an estimate.
4. The branch is `feat/guided-mode`.
