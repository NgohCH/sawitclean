# Release images built once on GitHub, pulled by fingerprint: design

Theme G of `docs/performance/2026-12-review.md` (finding 1, long term). Status: draft for the Product Owner's approval.

## Why

Today every install and every update compiles Kainow on the customer's server (`docker compose build`, and the updater's
`build` step in `app/src/updater/prepare.ts`). That compile is the largest memory peak in Kainow's life on a server
(about 0.6–0.8 GB above the running app after fix F) and the slowest part of an update. It is what keeps the smallest
workable server at 4 GB; without it, 2 GB (plus swap) should do for up to 200 people.

The Product Owner wants the smallest possible server for adopters, **without weakening how updates are trusted**.

## Goals

- Installs and updates download ready-made images instead of compiling them.
- The release key that signs releases today vouches for the exact images: an image that differs by one byte is refused.
- Nothing new to install or trust on the server: no new signing tool, no new key, no new account.
- Updates get faster on small servers (minutes of compile become a download).

## Non-goals

- Images for other processors (arm64). Kainow runs on x86-64 VMs; arm64 can come later with the same mechanism.
- Byte-for-byte reproducible builds that let anyone rebuild and compare. Worth having later; not needed for this.
- A private registry, or registry credentials on servers. The images are public, like the source.

## Anti-goals (it fails even if it works)

- Any path where the server runs an image the release key did not vouch for.
- An installation that can no longer install or update without internet access to the image registry.
- More steps or secrets on the PO's PC than a release needs today, beyond one short extra command.

## Constraints

- The release key stays on the PO's PC; GitHub never holds it (`docs/operations/releasing.md`).
- Releases are published from `NgohCH/sawitclean`; the release script makes the "Release vX.Y.Z" commit and its signed
  tag together on the PO's PC, so images can only be built from that commit after the tag is pushed.
- The updater's trust check (`verifyCandidate` in `app/src/updater/git.ts`): an annotated tag, an SSH signature good
  for `kainow-release` in the installation's `release/release-signers` (namespace `git`), the approved commit, the version.
- No real organisation name or domain anywhere, dummy names in examples.

## Approaches considered

**Who builds the images (decided by the PO, 18 December 2026): GitHub's build servers.** The PO signs the fingerprints
of images that GitHub built. The other option, building and uploading from the PO's PC, kept everything under the PO's
key alone but costs a slow build and a large upload per release.

**How the fingerprints are signed (my call):**

1. **A second signed tag (chosen).** After GitHub has built and published the images, the PO runs one more command that
   makes a signed annotated tag `images/vX.Y.Z` on the *same commit* as `vX.Y.Z`, whose message lists the four image
   fingerprints. The updater checks it with the code that checks release tags today (same key, same namespace, same
   commit). The release flow itself is unchanged; a release whose images tag never comes is still installable by
   building.
2. Fingerprints inside the release tag's own message. One signature instead of two, but the release script would have
   to push the commit, wait 10–20 minutes for GitHub to build, then sign and push the tag: the release commit would sit
   untagged on `main` meanwhile, and a failed build would block the release.
3. Keyless signing by GitHub's workflow identity (Sigstore/cosign). Rejected: a new trust root (GitHub's identity and a
   public log) and a new tool on every server, against the goals.

## The design

### 1. Publishing (GitHub Actions, in the repository releases come from)

- A new workflow `release-images.yml` runs when a release tag `vX.Y.Z` or `vX.Y.Z-rc.N` is pushed. It refuses a tag
  that is not annotated and SSH-signed by a key in the repository's own `release/release-signers` (the same check, run
  with `git verify-tag`), so a stray tag never produces images.
- It builds the four images from the tag's commit with the repository's `app/Dockerfile` and `proxy/Dockerfile` (targets
  `runtime`, `ops`, `updater`; and the proxy), for `linux/amd64`, and pushes them to GitHub's public registry as
  `ghcr.io/ngohch/kainow-app`, `kainow-ops`, `kainow-updater`, `kainow-proxy`, tagged with the version.
- It scans each pushed image with the existing image scan (Trivy), and fails the run on the same findings CI fails on.
- It writes a small file `images-vX.Y.Z.txt` as the run's result (and into the run summary): one line per image,
  `kainow-app ghcr.io/ngohch/kainow-app@sha256:…`, plus the commit it was built from.

### 2. Signing the fingerprints (the PO, one command)

- `node scripts/release-images.mjs X.Y.Z` on the PO's PC, after the workflow has finished:
  - finds the workflow run for `vX.Y.Z` with `gh`, and refuses unless it succeeded on the commit `vX.Y.Z` points at;
  - downloads `images-vX.Y.Z.txt`, checks every line's form and that the four images are there;
  - pulls each image by fingerprint once, to confirm the registry serves exactly that content;
  - shows the list and asks `Sign and push images/vX.Y.Z? (yes/no)`;
  - on `yes`, makes the signed annotated tag `images/vX.Y.Z` on the release commit, its message the list, and pushes it.
- `--dry-run` as the release script has. `docs/operations/releasing.md` gets a step 5.
- The tag name `images/vX.Y.Z` is not a release tag (`parseTag` refuses it), so release checks never offer it as an update.

### 3. Updates (the updater)

- Step `verify` is unchanged. Then, before `build`, a new step **`images`**:
  - fetch `images/vX.Y.Z`; if there is none, or `KAINOW_RELEASE_IMAGES=build` is set in `.env`, go on to `build` as today;
  - verify it with `verifyCandidate`'s checks: annotated, signed by a trusted key, its own name, **and pointing at the
    same commit as the verified release tag**; any failure ends the update as `refused` (`images_signature_invalid`),
    never a silent fall back to building, because a bad signature means tampering;
  - read the lines. **`kainow-app`, `kainow-ops` and `kainow-updater` are always pulled**, whatever Compose profiles are
    active, because cron and backups run `ops` and `updater` later and would otherwise compile them then; `kainow-proxy`
    is pulled when the `proxy` profile is in use. A signed list without one of the images that must be pulled ends the
    update as `refused` (`images_incomplete`): the release itself is faulty (my call);
  - `docker pull` each by fingerprint (Docker refuses content that does not match it), then `docker tag` it as the name
    Compose expects (`kainow-app:X.Y.Z` and so on), so `staleKainowImages` and everything after are unchanged;
  - **if the images tag is not there yet or a pull fails, wait and try again** every 5 minutes, for up to 40 of the
    preparation's 60 minutes: an Administrator may approve an update before the PO has signed its images, and a
    registry outage is usually short. Only then fall back to `build`, logging why (my call). On a 4 GB server that build
    works as today; on a smaller one it may fail as `build_failed`, which ends the update with nothing changed, as any
    failed build does now. `KAINOW_RELEASE_IMAGES=pull-only` makes it end there instead of building.
- The audit event and the log say which way the images came: `pulled` or `built`.

### 4. First installs (INSTALL.md)

- "Install" keeps "Get the code at a signed release" and its tag check. A new step, before `docker compose up -d`,
  `scripts/use-release-images.sh vX.Y.Z` (POSIX shell; needs only git, ssh-keygen and docker, which the guide already
  installs): verifies `images/vX.Y.Z` against `release/release-signers` and the release commit, pulls by fingerprint and
  tags locally. Then `docker compose up -d` without `--build`. If the script says no images tag exists, the guide's
  current `--build` path is used.
- The Windows-VM path runs the same script inside its Ubuntu distribution.
- **Every other place INSTALL.md builds** uses the script too, with `--build` kept as the fallback (my call: otherwise a
  small server still compiles at these moments): "Updating by hand" (`--profile ops --profile updater build`), "Restore
  from a backup" (`up -d --build`), and moving a candidate installation onto a release tag. The script works for any
  signed release tag and pulls the same images as the updater.

### 5. Settings

- `KAINOW_RELEASE_IMAGES` in `.env`: `pull` (default: pull when a signed images tag exists, otherwise build), `pull-only`
  (never build on this server: for small servers), or `build` (always build from source, for installations that cannot
  reach the registry or want to build themselves).
- The free-space check before preparing (step `space`) stays as it is (my call): images need about the same disk as a
  build's result, and the check is a safety margin, not a size the pull needs.

### 6. When it starts

- The workflow and the PO's command can serve any release from their first commit on `main`.
- An installation pulls only once it runs an updater that has step `images`: the first update **to** the release after
  the one that ships this change still builds; every update after that pulls. First installs pull from the release that
  ships the script.

## Risks and how they are covered

| Risk | Cover |
|---|---|
| Registry tampering or a swapped image | Pull by fingerprint: Docker refuses other content. |
| A forged images tag | Signature check against the installation's own signers file; must point at the verified release commit. |
| GitHub's build servers compromised during a build | The PO signs only after the run succeeded on the right commit and the scan passed; this trust in GitHub is the accepted cost of the PO's choice. Reproducible builds (non-goal) would remove it later. |
| Registry unreachable | Fall back to building; `KAINOW_RELEASE_IMAGES=build` for permanent offline use. |
| Images tag missing (the PO forgot step 5) | Updates build, as today; release notes or the Operations page need not change. |

## What this does not change yet

- The recommended size stays 2 vCPU / 4 GB (INSTALL.md). Saying 2 GB is enough waits until it has run on the test VM
  with pulled images, as the review proposes.

## Left to the builder

- The workflow's exact actions and caching; the file format details beyond "one line per image".
- The new failure code's wording in `FAILURE_TEXT`, following the existing ones.
- Tests: the updater's `images` step through the same fake runner and git fixtures the `verify` and `build` tests use
  (a signed images tag in a fixture repository; a tag on another commit; a missing tag; a failed pull falling back).
- Whether `scripts/release-images.mjs` shares code with `scripts/release.mjs`.
