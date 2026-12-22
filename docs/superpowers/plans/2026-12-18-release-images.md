# Release images (theme G) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Installs and updates download release images that GitHub built and the release key signed (by fingerprint), instead of compiling Kainow on the server.

**Architecture:** A GitHub workflow builds and pushes the four images on a signed release tag and lists their fingerprints. The PO signs that list as a second annotated tag `images/vX.Y.Z` on the release commit (`scripts/release-images.mjs`). The updater gets a new preparation step `images` between `compatibility` and `build` that verifies that tag with the release-tag checks, pulls by fingerprint and tags locally; it falls back to building. First installs and hand updates use `scripts/use-release-images.sh`.

**Tech Stack:** TypeScript (Node 22, node:test) in `app/src/updater`, plain Node `.mjs` scripts with node:test, POSIX sh, GitHub Actions, Docker buildx, GHCR, Trivy.

**Spec:** `docs/superpowers/specs/2026-12-18-release-images-design.md` (approved 18 December 2026, images built on GitHub).

## Global Constraints

- The release key never leaves the PO's PC; GitHub never holds it. No new key, signing tool or account on servers.
- Every check of a signed tag reuses the release-tag rules: annotated, SSH signature `Good "git" signature for kainow-release`, against the installation's trusted `release-signers` (never the candidate's), pointing at the verified release commit.
- Image names: `ghcr.io/ngohch/kainow-app`, `kainow-ops`, `kainow-updater`, `kainow-proxy`, platform `linux/amd64` only.
- Images tag name: `images/vX.Y.Z` or `images/vX.Y.Z-rc.N`, on the same commit as `vX.Y.Z`.
- `KAINOW_RELEASE_IMAGES` = `pull` (default) | `pull-only` | `build`.
- Retry: every 5 minutes, for up to 40 of the preparation's 60 minutes, then fall back to building (`pull-only`: end instead).
- `kainow-app`, `kainow-ops`, `kainow-updater` are always pulled; `kainow-proxy` only when the proxy is in use.
- Failure codes: `images_signature_invalid`, `images_incomplete` (both `refused`), and `images_unavailable` (`failed_before_install`, `pull-only` only).
- Free-space check and recommended size (2 vCPU / 4 GB) unchanged.
- No real organisation names or domains (dummy names only); plain language; short messages.
- Commit as the GitHub no-reply address with trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push to `NgohCH/sawitclean`. Every Actions step pinned by commit, as in `.github/workflows/security.yml`.
- Updater tests on a database use your own test database only (`KAINOW_TEST_DATABASE_URL`), one test process per database.

## Review Focus

1. **GHCR packages start private.** The first push makes private packages; servers then cannot pull and silently build every time. `release-images.mjs` pulls with an empty Docker config (anonymous) and refuses to sign, naming the package visibility setting, if that fails (Task 5 test).
2. **Pulled images must not pile up on disk.** `docker pull repo@sha256:…` leaves a `ghcr.io/…@sha256` reference that the updater's `tidy` (which removes only `kainow-*:<version>`) never removes, so old releases would stay on disk forever. After tagging, the step removes the registry reference (Task 3 test).
3. **A cancel during the 40-minute wait** must stop within one retry, remove the staging checkout and record nothing more (Task 3 test).
4. **A typo in `KAINOW_RELEASE_IMAGES`** (e.g. `pul`) is read as `pull` and logged, never as `build` or an error (Task 3 test).
5. **A pulled image that does not carry the release's version** (a faulty signed list) ends the update like a faulty build, `build_failed`, never installed (Task 3 test).

---

### Task 1: Read and verify a signed images tag

**Files:**
- Create: `app/src/updater/images.ts`, `app/src/updater/images.test.ts`
- Modify: `app/src/updater/git.ts`, `app/src/updater/git.test.ts`

**Interfaces:**
- Produces (images.ts):
  - `export const IMAGE_REGISTRY = 'ghcr.io/ngohch'`
  - `export const IMAGE_NAMES = ['kainow-app', 'kainow-ops', 'kainow-updater', 'kainow-proxy'] as const; export type ImageName = typeof IMAGE_NAMES[number]`
  - `export const imagesTagFor = (tag: string): string => \`images/${tag}\``
  - `export function parseImagesList(message: string, commit: string): Map<ImageName, string> | null` — the list format, the same in all three tools:
    ```
    Images for vX.Y.Z
    commit <40 or 64 hex>

    kainow-app ghcr.io/ngohch/kainow-app@sha256:<64 hex>
    kainow-ops ghcr.io/ngohch/kainow-ops@sha256:<64 hex>
    kainow-updater ghcr.io/ngohch/kainow-updater@sha256:<64 hex>
    kainow-proxy ghcr.io/ngohch/kainow-proxy@sha256:<64 hex>
    ```
    Null when: the `commit` line is missing or differs from `commit` (case-insensitive); any non-blank line after it is not exactly `<name> ghcr.io/ngohch/<same name>@sha256:<64 lowercase hex>`; a name repeats or is unknown. It does not require all four (the caller decides which are needed).
- Produces (git.ts):
  - `fetchImagesTag(repoDir: string, tag: string): Promise<{ ok: true; tagObject: string } | { ok: false }>` — fetches `+refs/tags/images/<tag>` into `refs/kainow/candidate-images/<tag>`; `tag` must pass `parseTag`. A missing tag and a failed fetch are both `{ ok: false }`.
  - `verifyImagesTag(repoDir, tag, tagObject, signersFile, commit): Promise<{ ok: true; images: Map<ImageName, string> } | { ok: false }>` — annotated, internal name `images/<tag>`, SSH signature good per `signersFile`, points at `commit`, message parses with `parseImagesList`. Any failure is `{ ok: false }` (the caller ends `images_signature_invalid`).
  - Refactor: steps 2–4 of `verifyCandidate` move into a private `checkSignedTag(repoDir, name, tagObject, signersFile, commit)` that both use; `verifyCandidate`'s results and codes do not change (its existing tests stay green unchanged).

- [ ] **Step 1: Write the failing tests.** In `images.test.ts`: `parseImagesList` accepts the four-line example; accepts it without `kainow-proxy`; returns null for a wrong commit line, an upper-case digest, a `:latest` tag instead of a digest, another registry (`ghcr.io/someone-else/kainow-app@…`), a name that differs from the repository's (`kainow-app ghcr.io/ngohch/kainow-ops@…`), a repeated name, an unknown name. In `git.test.ts`, with `makeReleaseRepos` fixtures (`r.tag('images/v1.0.2', { key, message })`, `r.pushTag`): a signed images tag on the release commit verifies and returns the map; signed by `otherKey` → `{ ok: false }`; unsigned → `{ ok: false }`; on another commit → `{ ok: false }`; internal name `images/v1.0.3` fetched as `images/v1.0.2` → `{ ok: false }`; no such tag → `fetchImagesTag` gives `{ ok: false }`.
- [ ] **Step 2: Run, expect failures:** `cd app && npx tsc -p tsconfig.json && node --test dist/updater/images.test.js dist/updater/git.test.js` → FAIL (`parseImagesList` and `fetchImagesTag` not exported).
- [ ] **Step 3: Implement** as in Interfaces. Check `fixtures` support a tag name with a slash; if `r.tag` builds paths from the name, fix the helper in `app/src/testing/git-releases.ts`.
- [ ] **Step 4: Run, expect PASS**, all of `git.test.js` included.
- [ ] **Step 5: Commit** `Updater: read and verify a signed images tag (theme G)`.

### Task 2: Failure codes and the step's words

**Files:**
- Modify: `app/src/updater/states.ts`, `app/src/updater/states.test.ts`, `app/web/src/operations.ts`, `app/web/src/operations.test.ts`

**Interfaces:**
- Produces: `FailureCode` gains `'images_signature_invalid' | 'images_incomplete' | 'images_unavailable'`, with `FAILURE_TEXT`:
  - `images_signature_invalid`: `The signature on the release's ready-made images could not be verified.`
  - `images_incomplete`: `The release's signed list of ready-made images is missing an image this server needs.`
  - `images_unavailable`: `The release's ready-made images could not be downloaded, and this server is set not to build them.`
- `STEP_WORDS.images = 'Ready-made images downloaded'`.

- [ ] **Step 1: Failing tests:** add the three codes to `CODES` in `states.test.ts`; add `'images'` after `'compatibility'` in `STEP_NAMES` in `operations.test.ts`, and assert `stepWords('images') === 'Ready-made images downloaded'`. If a web map of failure codes exists (`grep -rn image_version_mismatch app/web/src`), add the three codes there with the same sentences.
- [ ] **Step 2: Run** `cd app && npx tsc -p tsconfig.json && node --test dist/updater/states.test.js` and `cd app/web && npx vitest run src/operations.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run both, expect PASS.**
- [ ] **Step 5: Commit** `Updater: failure codes and words for ready-made images`.

### Task 3: The `images` step in preparation

**Files:**
- Modify: `app/src/updater/prepare.ts`, `app/src/updater/prepare.test.ts`, `app/src/updater/updater-cli.ts`, `compose.yaml` (updater service `environment:` gains `KAINOW_RELEASE_IMAGES: ${KAINOW_RELEASE_IMAGES:-pull}`)

**Interfaces:**
- Consumes: Task 1 `fetchImagesTag`, `verifyImagesTag`, `imagesTagFor`, `ImageName`; Task 2 codes.
- Produces:
  - `PrepareStep` gains `'images'`, run between `compatibility` and `build`.
  - `PrepareGit` gains `fetchImagesTag` and `verifyImagesTag` (tests replace them).
  - `PrepareDeps` gains `imagesMode: ImagesMode` and `sleep?: (ms: number) => Promise<void>` (default `setTimeout` promise).
  - `export type ImagesMode = 'pull' | 'pull-only' | 'build'`; `export function imagesModeFrom(value: string | undefined, log: (l: string) => void): ImagesMode` — trims and lower-cases; empty → `pull`; unknown → `pull` with the log line `KAINOW_RELEASE_IMAGES "<value>" is not pull, pull-only or build; using pull.`
  - `export const IMAGES_RETRY_MS = 5 * 60_000; export const IMAGES_WAIT_MS = 40 * 60_000;` (the wait counts from the start of preparation, `deadline - PREPARE_LIMIT_MS`).
  - The `step` helper's body may return `'skipped'`, which ends the step `skipped` instead of `passed`.
  - `updater-cli.ts` passes `imagesMode: imagesModeFrom(process.env.KAINOW_RELEASE_IMAGES, log)`.

The step, in order:
1. `build` mode: log `KAINOW_RELEASE_IMAGES=build: building from source.`, end `skipped`, go on to `build`.
2. Needed images: app, ops, updater; plus proxy when `docker image inspect kainow-proxy:<fromVersion>` answers 0 (the proxy profile was built here).
3. Attempt: `fetchImagesTag`; not ok → "not available". Ok → `verifyImagesTag(installDir, u.tag, obj, join(installDir, TRUSTED_SIGNERS), u.commit)`; not ok → `Stop('refused', 'images_signature_invalid')` at once. A needed name missing from the map → `Stop('refused', 'images_incomplete')` at once. For each needed image: `docker pull <ref>` (timeout `min(remaining(), 20 min)`), then `docker tag <ref> <name>:<toVersion>`, then `docker image rm <ref>` (only the registry reference goes; a failure here is logged, not fatal). A failed pull or tag → "not available".
4. Not available: if `now + IMAGES_RETRY_MS` is still within `IMAGES_WAIT_MS` of the start, log `The ready-made images for <tag> are not available yet; trying again in 5 minutes.`, `sleep(IMAGES_RETRY_MS)`, check `store.stillPreparing` (else `Cancelled`), and attempt again. Otherwise: `pull-only` → `Stop('failed_before_install', 'images_unavailable')` (add the code to `BUILD_CODES`); `pull` → log `Building <tag> from source: its ready-made images were not available.`, end `skipped`, go on to `build`.
5. Pulled: run the version check that `build` runs today on `kainow-app:<toVersion>` (move it into one helper both use; mismatch → `build_failed`), log `Downloaded the signed ready-made images for <tag>.`, end `passed`, and do not start the `build` step.

- [ ] **Step 1: Failing tests** in `prepare.test.ts`, extending the existing `git` fake and `docker()` helper (add a `pulls` option and record calls):
  - signed list, all pulls ok → steps end `[... 'compatibility' passed, 'images' passed]`, no `build` step, no `compose ... build` call, `docker pull`/`tag`/`image rm` in that order per image, outcome `ready`;
  - proxy image present (`image inspect kainow-proxy:1.0.0` → 0) and the list lacks it → `refused`, `images_incomplete`; proxy absent → proxy not pulled;
  - `verifyImagesTag` not ok → `refused`, `images_signature_invalid`, no pull, no build;
  - no images tag, mode `pull`, fake `sleep` advancing `now` by 5 minutes → 9 attempts (0, 5 … 40 min), then `images` `skipped` and `build` passed;
  - same with `pull-only` → `failed_before_install`, `images_unavailable`, no build;
  - first pull fails once, then succeeds on the next attempt → `images` passed after one sleep;
  - mode `build` → `images` skipped, no fetch of the images tag;
  - cancel during the wait (store state set to `cancelled` inside `sleep`) → outcome `cancelled`, staging removed, no `finish` row;
  - pulled `kainow-app` reports version `1.0.9` → `failed_before_install`, `build_failed`;
  - `imagesModeFrom('pul', log)` → `pull` and the log line; `imagesModeFrom(' Pull-Only ')` → `pull-only`; `imagesModeFrom(undefined)` → `pull`.
- [ ] **Step 2: Run** `cd app && npx tsc -p tsconfig.json && node --test dist/updater/prepare.test.js` → FAIL.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run** `prepare.test.js`, then with your own test database `prepare.db.test.js` and `tick.db.test.js` → PASS. Check `docker compose config -q` against `compose.yaml` with a throwaway `.env` from `.env.example` still resolves.
- [ ] **Step 5: Commit** `Updater: download signed ready-made images before building (theme G)`.

### Task 4: Say how the images came, in the audit

**Files:**
- Modify: `app/src/updater/install.ts`, `app/src/updater/install.db.test.ts`

**Interfaces:**
- `ops.update_succeeded`'s `detail` becomes `{ tag, images: 'pulled' | 'built' }`: `pulled` when the update's latest `images` step passed, else `built` (also for updates prepared before this change).

- [ ] **Step 1: Failing tests** in `install.db.test.ts`: a successful install whose update has an `images` step `passed` writes `images: 'pulled'`; one with `images` `skipped` and one with no `images` row write `built`. If the analytics catalogue test lists audit detail keys, add `images` there.
- [ ] **Step 2: Run** with your own test database → FAIL.
- [ ] **Step 3: Implement** in `succeed` (one query in the same transaction).
- [ ] **Step 4: Run** `install.db.test.js` → PASS.
- [ ] **Step 5: Commit** `Updater: the audit says whether images were downloaded or built`.

### Task 5: Building and signing the images (workflow and the PO's command)

**Files:**
- Create: `.github/workflows/release-images.yml`, `scripts/release-images.mjs`, `scripts/release-images.test.mjs`
- Modify: `docs/operations/releasing.md`

**Interfaces:**
- Workflow `release-images.yml`:
  - `on: push: tags: ['v*']`; `permissions: contents: read, packages: write`; one job on `ubuntu-latest`, `timeout-minutes: 60`.
  - Refuses (fails) unless the tag matches `^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-rc\.[1-9][0-9]*)?$`, is annotated, and `git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=release/release-signers verify-tag --raw <tag>` prints `Good "git" signature for kainow-release`.
  - For each image: `docker buildx build --platform linux/amd64 --provenance=false --sbom=false [--target runtime|ops|updater] -t ghcr.io/ngohch/<name>:<X.Y.Z> --metadata-file <name>.json --push app` (proxy: context `proxy`, no target); the digest is `containerimage.digest` in the metadata file. Login with `GITHUB_TOKEN` via `docker login ghcr.io --password-stdin`.
  - Scans each `ghcr.io/ngohch/<name>@<digest>` with the Trivy action pinned exactly as in `security.yml` (same settings, `exit-code: '1'`).
  - Writes `images-vX.Y.Z.txt` in the format of Task 1, uploads it as artifact `images-vX.Y.Z`, and appends it to `$GITHUB_STEP_SUMMARY`.
  - Only `actions/checkout`, `actions/upload-artifact` and the Trivy action, each pinned by commit (look up the commit of the current release tag with `gh api`).
- `node scripts/release-images.mjs <X.Y.Z | X.Y.Z-rc.N> [--dry-run]`, run on `main` of a clone of the release repository, refusing (with one plain sentence each) when:
  - `vX.Y.Z` is not a local tag, or `images/vX.Y.Z` already exists locally or on `origin`;
  - `gh run list --workflow release-images.yml --json databaseId,headSha,conclusion,event,headBranch` has no run for `vX.Y.Z` with conclusion `success` whose `headSha` is the commit `vX.Y.Z^{commit}`;
  - the artifact (`gh run download <id> -n images-vX.Y.Z`) does not parse with the same rules as `parseImagesList`, or lacks any of the four images, or its commit line differs;
  - any `docker pull <ref>` with `DOCKER_CONFIG` set to a new empty folder fails: `<name> could not be downloaded without signing in. Make the package public on GitHub (Package settings, Change visibility), then run this again.`
  - then shows the list and asks `Sign and push images/vX.Y.Z? (yes/no)`; on `yes`, `git tag -s -m <list> images/vX.Y.Z vX.Y.Z^{commit}` and `git push origin images/vX.Y.Z`. `--dry-run` does everything up to the question and pushes nothing.
  - `gh` and `docker` are found on PATH, so tests can stand stubs in (as `docs/operations/verify-update.md` does for `gh`).
- `releasing.md`: one-time setup step 6 (after the first image run, make the four packages public); "Making a release" step 5 (wait for the workflow, then the command; a release without it still installs by building).

- [ ] **Step 1: Failing tests** in `release-images.test.mjs`, reusing the temp-repo and throwaway-key pattern of `release.test.mjs`, with stub `gh` and `docker` scripts on PATH: a good run and list → after `yes`, `images/v1.0.0` is an annotated tag on the release commit, verifies with the throwaway key, and its message equals the list; a run on another commit → refused, no tag; the run failed → refused; list missing `kainow-proxy` → refused; anonymous pull fails → refused with the visibility sentence; `--dry-run` → no tag, nothing pushed; answer `no` → no tag.
- [ ] **Step 2: Run** `node --test scripts/release-images.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the script, the workflow and the doc steps. Share small helpers with `release.mjs` only if both already have them in the same shape; otherwise keep the script standalone.
- [ ] **Step 4: Run** the test → PASS; `node --test scripts/release.test.mjs` still passes; check the workflow with `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:latest -color` → no findings. The workflow's first real run is the next release; note that in the PR.
- [ ] **Step 5: Commit** `Release: build images on GitHub and sign their fingerprints (theme G)`.

### Task 6: Ready-made images for first installs and hand updates

**Files:**
- Create: `scripts/use-release-images.sh`, `scripts/use-release-images.test.mjs`
- Modify: `INSTALL.md`, `docs/Kainow-V1.0-Configuration-Catalogue.md`, `CHANGELOG.md`

**Interfaces:**
- `scripts/use-release-images.sh vX.Y.Z` (POSIX sh, `set -eu`; needs only git, ssh-keygen and docker), run in the Kainow folder:
  - fetches `refs/tags/images/vX.Y.Z`; none → prints `No ready-made images for vX.Y.Z; build instead: docker compose up -d --build` and exits 3;
  - verifies it with `release-signers` in the folder (the trusted file, as the guide's tag check uses), the `Good "git" signature for kainow-release` line, internal name, and that it points at `vX.Y.Z^{commit}`; any failure → exit 1 with `The images tag for vX.Y.Z is not signed by the release key. Do not use it.`;
  - parses the list with the Task 1 rules; pulls app, ops, updater (and proxy when `COMPOSE_PROFILES` in `.env` or the environment contains `proxy`), tags each `kainow-<name>:X.Y.Z`, removes the registry reference; exits 0 with `Ready-made images for vX.Y.Z are in place.`
- INSTALL.md: in "Install", a step before "Build and start" that runs the script, with `docker compose up -d` when it says the images are in place and the existing `--build` line otherwise (Windows-VM path: the same, inside its Ubuntu distribution); the same in "Updating by hand" (before the `build` line), "Restore from a backup", and moving a candidate installation onto a release tag; the "Preparing" paragraph of "Updates" says the signed ready-made images are downloaded when available and built otherwise; `KAINOW_RELEASE_IMAGES` documented with its three values.
- Catalogue: `C140 | Where release images come from (theme G) | pull by default; pull-only; build. Set in .env by the server operator...`.
- CHANGELOG `## Unreleased`: one entry for the whole theme.

- [ ] **Step 1: Failing tests** in `use-release-images.test.mjs` (skipped when `sh` is missing), with `makeReleaseRepos`-style temp repos built in plain git and a stub `docker` on PATH that records its arguments: good signed tag → exit 0 and pull/tag/rm calls for three images; `COMPOSE_PROFILES=proxy` → four; no tag → exit 3; signed by another key → exit 1 and no docker call; tag on another commit → exit 1; a list with `:latest` → exit 1.
- [ ] **Step 2: Run** `node --test scripts/use-release-images.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the script and the documents.
- [ ] **Step 4: Run** the test → PASS; `sh -n scripts/use-release-images.sh`; read the changed INSTALL.md sections once through in order.
- [ ] **Step 5: Commit** `Install: use the signed ready-made images when a release has them (theme G)`.

### Finally

- [ ] Full server tests (`cd app && npm test` with your own test database, in the background, status every 30 minutes) and web tests; then a whole-branch review. Push and the PR only with the user's go-ahead.
