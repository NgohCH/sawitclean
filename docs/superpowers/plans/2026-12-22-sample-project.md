# Built-in sample project Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every person of the organisation gets a tutorial project for 30 days in which they can really change things, on a private copy that resets when their session ends.

**Architecture:** The migrate step builds a database schema `kainow_sample` from the same migrations, owned by a role that has no right on any real table. The API starts a second quiet instance of itself on that schema on first use, and a gateway controller passes allowed requests to it as one of the copy's dummy people. The web app uses its ordinary project pages, with a banner, a "what you changed" line and a tooltip tour loaded only in the sample.

**Tech Stack:** NestJS, PostgreSQL 16, React/Vite, TypeScript, `node --test`. No new packages.

**Spec:** [2026-12-22-sample-project-design.md](../specs/2026-12-22-sample-project-design.md)

## Global Constraints

- No real organisation name, abbreviation or web domain anywhere; dummies are Example Organisation and example.org.
- No new packages, containers or scheduled jobs. No change to figures, lists, reminders or exports.
- 30 days, day 1 = the first day signed in while the sample is On, days counted in UTC+8; ends 00:00 UTC+8 after day 30.
- At most 200 changes in one copy, at most 50 live copies, at most 5 database connections, instance stops after 30 minutes without use.
- Limits: under 15 MB more memory while used, under 30 MB disk, opening under 1 second, under 3 KB (compressed) more at web start.
- Sample refusal text starts "Not available in the sample project."
- Commit as NgohCH <255026049+NgohCH@users.noreply.github.com>, by path; never push to `sawitclean`; never merge.
- One test process per database; own database on `kainow-testdb`. Runs over 2 minutes go in the background.
- Tasks 1-5 (server) start now. Tasks 6-8 (web) start after `feat/look-and-feel` and click-to-edit settings are on main and merged here; `app/web/src/styles.css` gets only an own block at its end.

## Review Focus

- A migration or query in the sample area that names a table missing there must fail, never fall back to the real one (Task 1).
- A tab left open after the session ended or Kainow restarted: the next action says the sample was reset and offers "Open it again", never a raw error (Tasks 4, 6).
- Two tabs of one session, one pressing Start again: the other tab's old project answers "reset", not someone else's copy (Task 4).
- A person opening a real project straight from the sample: every request goes to the real data from the first one (Task 6).
- A tour step whose target is not on the page (small screen, already done, data changed): the tooltip shows centred with its text, and Next works (Task 7).

## Decisions the spec left open

- **Marking a request:** the web app puts `/sample/as/<role>` in front of the path (`pm`, `owner`, `member`). Download addresses then work the same way and are refused by the same list.
- **Clearing:** a reset copy is unreachable at once. Its rows are removed when no live copy is left, when the instance stops and when it starts: the area is emptied in one statement and its reference rows (stage templates and the like) put back. The audit protections stop single rows being deleted, by design.
- **Build safety:** migrations run in the area *as the sample role*, which can read nothing in `public`, so a wrong table name stops the build instead of touching real data.
- **A failed build** is logged and leaves the sample unavailable. It never stops Kainow starting.

---

### Task 1: The temporary area

**Files:** Create `app/src/sample/area.ts`, test `app/src/sample/area.db.test.ts`. Modify `app/src/db/migrate-cli.ts` (after `ensureAppRole`, and in the no-password branch), `app/src/ops/backup.ts` (dump arguments).

**Interfaces — Produces:**
- `SAMPLE_SCHEMA = 'kainow_sample'`, `SAMPLE_ROLE = 'kainow_sample'`
- `buildSampleArea(pool: Pool, databaseUrl: string, migrationsDir: string): Promise<'built' | 'current'>` (as the owning superuser)
- `sampleDatabaseUrl(databaseUrl: string): string` adds `options=-c jit=off -c role=kainow_sample -c search_path=kainow_sample,public`
- `emptySampleArea(pool: Pool): Promise<void>` (on a sample pool)

- [ ] **Step 1: Failing tests**, on an own database with real migrations and `ensureAppRole`:
  - `builds every table in the sample schema`: table names in `kainow_sample` equal those in `public`, less names starting `ref__`; result `'built'`, second call `'current'`.
  - `rebuilds after a new migration`: change the schema comment, call again, `'built'`.
  - `kainow_app cannot see the area without the role, and the sample connection cannot read a real table`: `SELECT 1 FROM kainow_sample.users` as `kainow_app` and `SELECT 1 FROM public.users` on the sample URL both reject with `permission denied`.
  - `kainow_app still owns nothing in public`: `connectionIsLimited` is true on both connections.
  - `a migration that names a table only public has fails`: a temporary migrations folder with one more file `9999_x.sql` = `UPDATE only_in_public SET a = 1`; rejects, `public.only_in_public` unchanged.
  - `emptying removes people and keeps reference rows`: insert a user and an audit event, empty, both counts 0; `stage_templates` count as before.
- [ ] **Step 2:** `npx tsc -p tsconfig.json && node --test dist/sample/area.db.test.js`; expected: fails to compile (no module).
- [ ] **Step 3: Implement.** Role `NOLOGIN NOSUPERUSER NOINHERIT`, `GRANT kainow_sample TO kainow_app` when that role exists, `GRANT USAGE ON SCHEMA public`. The marker is the schema's comment: `built:<sha256 of all migration names and contents>:<oid of pg_trgm>`, written last. When it differs: drop the schema, create it `AUTHORIZATION kainow_sample`, create an empty `schema_migrations` in it first (so `runMigrations` does not find the real one), run `runMigrations` on a pool with `sampleDatabaseUrl`, then copy every non-empty table except `schema_migrations` to `ref__<name>`. Emptying: disable the tables' own truncate triggers, one `TRUNCATE` naming every table except `schema_migrations` and `ref__*`, put reference rows back in table creation order, enable the triggers, all in one transaction. `backup.ts` adds `--exclude-schema=kainow_sample`.
- [ ] **Step 4:** Run the file again, then `dist/db/app-role.db.test.js`, `dist/ops/backup.db.test.js`, `dist/ops/restore.db.test.js`. Expected: all pass.
- [ ] **Step 5:** Commit "Sample project: a separate temporary database area".

### Task 2: Migration 0068, the 30 days and the switch

**Files:** Create `app/migrations/0068_sample_project.sql`, `app/src/sample/days.ts`, `app/src/sample/sample.service.ts`; tests `days.test.ts`, `sample.http.test.ts`. Modify the migration list in `app/src/db/migrate.test.ts`, `app/src/analytics/catalogue.ts` (audit names), `app/src/settings-summary/settings-summary.service.ts`.

**Interfaces — Produces:**
- Tables `sample_project_views (user_id uuid PRIMARY KEY REFERENCES users, first_day date NOT NULL, removed_at timestamptz)` and `sample_project_settings (id boolean PRIMARY KEY DEFAULT true CHECK (id), enabled boolean NOT NULL DEFAULT true, updated_by uuid REFERENCES users, updated_at timestamptz)`, one row.
- `daysLeft(firstDay: string, today: string): number` (30 on day 1, 1 on the last, 0 after); `lastDay(firstDay: string): string`
- `SampleService.view(user: AuthUser): Promise<SampleView>`; `type SampleView = { state: 'shown' | 'removed' | 'ended' | 'off'; daysLeft: number; lastDay: string | null; canCreateProject: boolean }`
- `SampleService.remove(user)`, `.restore(user)`, `.settings()`, `.setEnabled(user, enabled, reason)`
- Routes `GET /sample`, `POST /sample/remove`, `POST /sample/restore` (`@AnySignedInUser @NotForOutside`); `GET|PUT /admin/sample-project` `{ enabled, reason }` (`organisation.manage`)

- [ ] **Step 1: Failing tests.** `days.test.ts`: first day `2026-12-16` gives 30 on that day, 24 on `2026-12-22`, 1 on `2027-01-14`, 0 on `2027-01-15`; `lastDay` is `2027-01-14`. `sample.http.test.ts`: the first `GET /sample` starts the count and a later one does not move it; the count changes at 16:00 UTC; while Off the state is `off` and no row is made, and turned On the first visit is day 1; remove then restore keeps the day; restore after day 30 answers 409; an external partner gets 403; switching without a reason answers 400; with one, an audit row `sample_project.switched` holds from, to and reason; a Member gets 403 on `/admin/sample-project`.
- [ ] **Step 2:** Run both; expected: fail. **Step 3:** Implement; follow `organisation/task-settings.service.ts` for the reason, lock and audit. In protective mode `view` writes nothing. **Step 4:** Run both, `migrate.test`, `golive`, `analytics` catalogue and `settings-summary` tests; expected: pass.
- [ ] **Step 5:** Commit "Sample project: 30 days for each person, and the organisation's switch (C141)".

### Task 3: The story

**Files:** Create `app/src/sample/story.ts`, test `app/src/sample/story.db.test.ts`.

**Interfaces — Consumes:** Task 1. **Produces:**
- `writeBase(pool: Pool, now: Date): Promise<void>`: Example Organisation registered, departments Facilities and Learning Services, an administrator, the catalogue item "Book trolley".
- `writeCopy(pool: Pool, now: Date, sessions: CopySessions): Promise<StoryCopy>` in one transaction; `type SampleRole = 'pm' | 'owner' | 'member'`; `type CopySessions = Record<SampleRole, { tokenHash: string }>`; `type StoryCopy = { projectId: string; people: Record<SampleRole, { userId: string; sessionId: string; name: string }>; marks: StoryMarks }`
- `type StoryMarks = { noteId; runId; carpetItemId; signsTaskId; blockedTaskId; lateTaskId; questionId; threadId; meetingId; answerId; decisionId; riskId; outputId: string }` (the tour's places)

Content: "Library refurbishment", purpose, minutes, people (Priya Manager, Omar Owner, Mei Member, plus Tom and Sam), discussion, meeting, drafted minutes, resources, budget and output from `docs/user-guide/build/seed.mjs`, plus: about 25 tasks in all with subtasks, three milestones and one repeating task; two lessons; an AI answer with sources; one output waiting for the Owner's approval. The late shelving order moves the forecast. All dates are offsets from `now` in UTC+8. Names have no number; emails are `priya.<6 letters>@example.org`, unique for each copy.

- [ ] **Step 1: Failing tests.** `a copy is complete`: 24-28 tasks, at least 4 subtasks, 3 milestones, 1 blocked, 1 repeating, 1 open question, 5 proposals of which `carpetItemId` is undecided, every mark set. `two copies share no person or project`. `the dates follow the day`: written at two dates 40 days apart, `due_on - today` is equal for each title. `a copy takes under a second` (measured, asserted under 1000 ms).
- [ ] **Step 2:** Run; expected: fail. **Step 3:** Implement with one helper `insert(table, row)`; AI results are written as finished runs, as the seed does. **Step 4:** Run; expected: pass. **Step 5:** Commit "Sample project: the Library refurbishment story".

### Task 4: Running it: instance, copies, gateway

**Files:** Create `app/src/sample/runner.ts`, `app/src/sample/allowed.ts`, `app/src/sample/sample.controller.ts`, `app/src/sample/sample.module.ts`; tests `allowed.test.ts`, extend `sample.http.test.ts`. Modify `app/src/app.module.ts` (import `SampleModule` unless `options.insideSample`), `app/src/config.ts` and `app/src/db/database.module.ts` (optional `dbMaxConnections`), `app/src/auth/auth.service.ts` (`onSessionsEnded(cb)`, called by `signOut` and `signOutAll`), `app/src/testing/http.ts` (`sample: true` builds the area).

**Interfaces — Produces:**
- `allowed(method: string, path: string): { ok: true } | { ok: false; message: string }`: a list, everything else refused
- `SampleRunner.open(sessionId): Promise<StoryCopy>` (the same live copy again), `.startAgain(sessionId)`, `.end(sessionIds: string[])`, `.handle(sessionId, role, req, res)`, `.stop()`
- `POST /sample/open` and `/sample/start-again` answer `{ projectId, marks, people: { role, userId, name }[], changesLeft }`; `@All('sample/as/:role/*path')` passes on. Both need `SampleView.state === 'shown'`.
- Refusals: 403 `not_in_sample`; 410 `sample_reset` "The sample was reset. Open it again to carry on."; 409 `sample_full` "You have made 200 changes in this sample. Start again for a fresh copy."; 503 `sample_busy` "Many people are trying the sample right now. Try again in a few minutes."; 503 `sample_closed` "The sample project is closed while Kainow is read-only."; 503 `sample_unavailable` "The sample project is not available right now."

- [ ] **Step 1: Failing tests.** `allowed.test.ts`: every tour action and project page read is allowed; AI requests, invitations, uploads, exports, duplicate, `/users`, `/admin/*`, `/auth/*`, `/me/*`, `/search` are refused, each of the first five with its own sentence. `sample.http.test.ts`:
  - `each step of the tour works for real`: as `owner` authorise `carpetItemId`, the task is in `GET /projects/:id/records`; as `member` start it; as `pm` send a Reschedule, as `owner` approve it, the due date moved; post a message; answer the question; approve the output.
  - `every project page opens for all three roles`: each GET the project pages use answers 200.
  - `nothing real changes`: row counts and `max(xmin::text::bigint)` of every `public` table except `sample_project_views`, `sessions` and `audit_events` are the same before and after the tour.
  - `ends with the session`: after sign-out, after idle and after 12 hours the old copy answers 401 or 410 and a new sign-in gets a different project; Start again makes the old project id answer 410 for both tabs.
  - `two people cannot reach each other's copy`: 404 or 403 for the other's project id.
  - `limits`: the 201st change is refused with `sample_full`; the 51st copy with `sample_busy`; when the last copy ends the area holds no project.
  - `no anti-forgery token, no change`; external partner 403; Off, ended or removed 403; protective mode `sample_closed`; no area `sample_unavailable`.
- [ ] **Step 2:** Run; expected: fail.
- [ ] **Step 3: Implement.** The instance is `createApp` from a dynamic import of `../bootstrap` (which avoids a circular import), with `insideSample: true`, no-op queues, nudges and meeting hook, a code sender and storage factory that throw, no logger, the outer clock, `idleMinutes: 0`, `dbMaxConnections: 5`; `init()`, never `listen()`. `handle` checks the list, sets `req.url`, the copy's cookie and anti-forgery header, deletes `req.auth`, and calls the instance's Express handler with the body already read. A finished change with a status under 400 is counted. One unreferenced 60-second timer runs only while the instance does: it ends copies whose real session has ended and stops the instance after 30 minutes without use.
- [ ] **Step 4:** Run both files, then the `auth` and `ops` HTTP suites; expected: pass. **Step 5:** Commit "Sample project: private copies that run Kainow's own rules and reset".

### Task 5: Server limits measured

**Files:** Create `app/src/sample/bench-cli.ts`; modify `app/package.json` (`bench-sample`).

- [ ] **Step 1:** It prints memory before, with the instance, with 10 copies and after stopping; database size of the area empty and with 50 copies; milliseconds to open first and next. **Step 2:** Run against the own database. Expected: under 15 MB, under 30 MB, under 1000 ms; if one is over, fix it before going on. **Step 3:** Commit "Sample project: measure memory, disk and opening time".
- [ ] **Step 4:** Run the whole server suite in the background, on the own database. Expected: pass.

### Task 6: Web: card, menu, Home box, banner, change line

**Files:** Create `app/web/src/sample.ts` (pure, in the main bundle), `app/web/src/sampleText.ts`, `app/web/src/views/sample/SampleFrame.tsx`, `SampleCard.tsx`; test `sample.test.ts`. Modify `app/web/src/api.ts`, `App.tsx`, `ui/SideMenu.tsx`, `views/Projects.tsx`, `views/Home.tsx`, `views/MyProfile.tsx`, `styles.css` (own block at the end).

**Interfaces — Produces:**
- `type SampleRoute = { projectId: string; role: SampleRole } | null`; `nextSampleRoute(current: SampleRoute, copy: OpenCopy | null, hash: string): SampleRoute`: On for the copy's project, kept for note, run, summary and thread pages, off for everything else
- `samplePath(route: SampleRoute, path: string): string`: the prefix for project data, unchanged for `/sample`, `/auth`, `/me`, `/notifications`, `/dashboard/me`, `/organisation`, `/operations`
- `setSampleRoute(route)` and `onSampleChange(cb: (c: { method; path; data }) => void)` in `api.ts`
- `changeSentence(change): { text: string; href: string | null }`

- [ ] **Step 1: Failing tests** for the four functions: the route follows the address in every case above, an address of another project is off at once; the main actions give the spec's sentence ("You authorised "…". It is now a task for Mei on the Work board."), any other "Done, in your sample only. It resets when you sign out."; the label reads "24 days left", "Last day".
- [ ] **Step 2:** `npm --prefix web test`; expected: fail.
- [ ] **Step 3: Implement** with the spec's words. The route is set before the page renders and clears shared reads. `ProjectPage`, `Thread` and `RunInProject` get the dummy person's id as `meId`, and in the sample preferences stay in memory. The banner has the role menu, Start again (one question) and Remove from my view (one question, with the last day). `sample_reset` shows its sentence with "Open it again". The frame, card texts and tour load with `lazyView`.
- [ ] **Step 4:** Web tests and build; compare the start bundle's compressed size with main: under 3 KB more. **Step 5:** Commit "Sample project: tutorial card, banner and what you changed".

### Task 7: Web: the guided tour

**Files:** Create `app/web/src/sampleTour.ts` (steps and state, pure), `app/web/src/views/sample/Tour.tsx`; test `sampleTour.test.ts`. Modify the pages to carry `data-tour="<name>"` on the places.

**Interfaces — Produces:** `TOUR: readonly TourStop[]` (`{ step: 1-8; role: SampleRole; href(copy): string; target: string; title; text; done?(change): boolean }`), `tourNext`, `tourBack`, `tourAfterChange(state, change)`; `placeTooltip(target: Rect | null, view: Size, tip: Size): { left; top; side: 'above' | 'below' | 'centre' | 'sheet' }`

- [ ] **Step 1: Failing tests:** eight steps in the spec's order with the spec's titles; only the matching change moves a step on; skipping and going back; the state is kept for the session; `placeTooltip` stays inside the screen, gives `sheet` under 600 px wide and `centre` without a target; the last step offers "Create your own project" or "Ask a Project Manager to add you to their project." by `canCreateProject`.
- [ ] **Step 2:** Run; expected: fail. **Step 3:** Implement: `role="dialog"` with label and description, focus in and back, Escape leaves, the target scrolled into view and outlined and still usable, no movement under `prefers-reduced-motion`. **Step 4:** Tests and build; expected: pass. **Step 5:** Commit "Sample project: an eight-step tour with tooltips".

### Task 8: Settings and documents

**Files:** Modify `app/web/src/ui/settings.ts`, the Work rules settings (click-to-edit pattern), `docs/user-guide/` chapters 1, 3, 5, 24, 25, the four quick starts, `docs/user-guide/build/screenshots.mjs`, `INSTALL.md`, `CHANGELOG.md`, `docs/Kainow-V1.0-Configuration-Catalogue.md` (C141), the Decision Register (D193), Product Summary, Permission Matrix.

- [ ] **Step 1:** A "Sample project" On/Off setting under Work rules that asks for a reason; its test in `settings.test.ts`. **Step 2:** Recheck that D193, C141 and 0068 are still free on main. **Step 3:** Write the documents; run `docs/user-guide/build/check-guide.mjs`; expected: no problems. **Step 4:** Commit "Sample project: setting, user guide and registers".

### Task 9: Whole check and pull request

- [ ] **Step 1:** Serve the build from a copy outside the worktree on a free port with an own database; go through all eight steps as a new person at 1440 and 390 px, Light and Dark; keep screenshots of the card, Home box, banner and steps. **Step 2:** Run the accessibility check over the sample's pages and tooltips. **Step 3:** Whole server suite in the background, web tests, build, `bench-sample`; expected: pass and inside the limits. **Step 4:** One fresh review of the branch; fix what it finds. **Step 5:** Check the diff for real organisation names; push; open the pull request on `NgohCH/kainow` with the measured numbers and screenshots; do not merge.
