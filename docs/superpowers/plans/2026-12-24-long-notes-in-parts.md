# Reading long notes in parts: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI extraction works on notes of any accepted length by reading them in parts within one run.

**Architecture:** `extraction_parts` holds one row per part; the row's id is that part's spend `request_id`, and `extraction_runs.attempts` counts the current part's tries. The runner reads one part per job and answers `next`; the worker sends the job again. When no part is left, the kept answers are merged and saved as proposals in one transaction.

**Tech stack:** NestJS, pg-boss, PostgreSQL, React/Vite, node:test.

**Spec:** `docs/superpowers/specs/2026-12-24-long-notes-in-parts-design.md`

## Global constraints

- Short notes: same request id (the run id), prompt and cost. `EXTRACTION_SYSTEM_PROMPT` is not changed.
- No real AI calls. No real organisation names. Own test database; one test process per database server.
- Same look; plain, simple English.

## Review focus

- The text is cleaned of a secret between parts: start again on the clean text, never mix old places with new text (task 2).
- Two jobs for one run, or Continue pressed twice: one set of parts, one payment (tasks 2 and 3).
- A worker that dies after the answer was kept but before the job is sent again: the next delivery reads the next part (task 2).
- One very long line without spaces, or emoji at the cut: parts still cover the text and no character is broken (task 1).
- Two different actions quoted from the same table row by two parts: both stay (task 1).

### Task 1: The rules, without a database

**Files:** create `app/src/extraction/parts.ts`, `parts.test.ts`; modify `extraction/model.ts`, `ai/anthropic-model.ts`, `extraction/prompt.ts`.

**Produces:**
- `WHOLE_MAX = 50_000`, `PART_CHARS = 30_000`, `NOTE_OVERLAP = 1_500`, `DISCUSSION_OVERLAP = 10_000`, `SPLITTABLE_FROM = 4_001`
- `interface Part { overlapStart: number; start: number; end: number }`
- `partsNeeded(charCount: number): number`
- `planParts(text: string, spans: Span[] | null): Part[]` (one entry: read whole)
- `splitPart(text, part, spans): [Part, Part] | null`; `wholePart(text, spans): Part`
- `partInput(text, part, spans): string`
- `mergeParts(text, parts: Array<Part & { answer: ModelAnswer }>, spans): { items: PlacedItem[]; repeated: number; meetingDate: string | null }`
- `class ModelAnswerTooLong extends ModelBadResponse`; `partPreamble(k, n, discussion)`

- [ ] Tests: cover without gaps; exact counts for 170,000 (6) and 500,000 (17); cuts at blank lines, headings; surrogate pairs; discussion cuts at message headers; overlap; split halves; repeats merged and different ones kept; repeated quote placed inside its part; meeting date one / differing. See them fail, implement, see them pass, commit.

### Task 2: Reading part by part

**Files:** create `app/migrations/0069_extraction_parts.sql`, `app/src/extraction/parts-store.ts`, `parts-runner.test.ts`; modify `runner.ts`, `ai/guarded-call.ts`, `worker/ai-worker.ts`, `analysis/analysis-runner.ts`, `db/migrate.test.ts`.

**Produces:** `RunOutcome` gains `'next'`; `GuardedCallInput.splitTooLong?: boolean` and outcome `{ kind: 'too_long' }`; store functions `ensureParts`, `liveParts`, `keepAnswer`, `replaceWithHalves`, `saveFromParts`.

- [ ] Tests with a fake model: more than 200 items in total; each part's own spend entry; a try repeated for one part only; budget out midway keeps parts; a restart pays nothing twice; cut-off split of a short and a long note; a cut-off small part fails; a swept text starts again; held or deleted between parts stops; a long discussion; through the real worker and queue. Then the existing runner, worker and analysis tests unchanged. Commit.

### Task 3: Continue and Review what was found

**Files:** modify `extraction.service.ts`, `extraction.controller.ts`, `analytics/catalogue.ts`, `sample/allowed.ts`; tests in `parts.http.test.ts`.

**Produces:** `POST /extractions/:runId/continue` (202), `POST /extractions/:runId/review-found` (200); a run's `parts: { done, total } | null` and `resumable: boolean`; `aboutParts` beside `runs` in the version's list; audit `extraction.continued`.

- [ ] Tests: both routes, permission, wrong state, second press, incomplete mark. Commit.

### Task 4: Secret cleaning and other places that list tables

**Files:** modify `quarantine/registry.ts`, `quarantine/clean.ts`, `projects/duplicate.http.test.ts`; test in `parts-runner.test.ts` and `registry.db.test.ts`.

- [ ] Tests: a kept answer holding a reported secret is cleaned; a part's spend note is found; a repeated quote keeps its place after cleaning. Commit.

### Task 5: Note page

**Files:** create `app/web/src/extractionRuns.ts`, `extractionRuns.test.ts`; modify `api.ts`, `views/NoteDetail.tsx`, `views/Review.tsx`.

**Produces:** `longNoteHint(n)`, `runLine(run)`, `stoppedText(run)`, `incompleteText(parts)`.

- [ ] Tests on the exact words, then the pages, then a look in the browser on a database of its own. Commit.

### Task 6: Documents and the full check

- [ ] User guide chapter 11, `rules-you-will-meet.md`, `CHANGELOG.md`, decision D195. Affected server tests, web tests, build. Commit.
