#!/bin/sh
# Puts the ready-made images of a signed release in place, so that `docker compose up -d` needs no build on this
# server (theme G; INSTALL.md, "Install", step 2). Run it in the Kainow folder, after the release tag was checked:
#
#   sh scripts/use-release-images.sh vX.Y.Z
#
# It checks the images tag `images/vX.Y.Z` exactly as the updater does (app/src/updater/git.ts, verifyImagesTag): an
# annotated tag named images/vX.Y.Z, SSH-signed by kainow-release per this installation's own trusted release-signers,
# on the commit of vX.Y.Z, whose message is a valid list (app/src/updater/images.ts, parseImagesList). It then pulls
# each image by fingerprint (Docker refuses other content), names it kainow-<name>:X.Y.Z as compose.yaml expects, and
# removes the registry reference, which nothing would ever tidy away. It never starts anything: it says what to run.
#
# Exit codes: 0 images in place (run `docker compose up -d`); 3 no images tag (build instead); 4 a download failed
# (try again later, or build instead); 1 the images tag failed a check (do not use it); 2 wrong usage or wrong folder.
# It does not check the images' version label, because the list is signed (the updater checks it when preparing).
# Needs only git, ssh-keygen and docker.
set -eu

usage() {
  echo 'Usage, in the Kainow folder: sh scripts/use-release-images.sh vX.Y.Z' >&2
  exit 2
}

[ "$#" -eq 1 ] || usage
tag=$1
case $tag in
  *[!0-9A-Za-z.-]*) usage ;;
esac
printf '%s\n' "$tag" | grep -Eq '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-rc\.[1-9][0-9]*)?$' || usage
version=${tag#v}
images_tag="images/$tag"

if [ ! -f release-signers ]; then
  echo 'There is no release-signers file here. Run this in the Kainow folder, after "Get the code at a signed release" in INSTALL.md.' >&2
  exit 2
fi
if ! commit=$(git rev-parse --verify --quiet "refs/tags/$tag^{commit}"); then
  echo "The release tag $tag is not in this folder. Fetch it first: git fetch --tags origin" >&2
  exit 2
fi

refuse() {
  echo "The images tag for $tag is not signed by the release key. Do not use it." >&2
  exit 1
}

# Fetched into a private ref, forced, as the updater does, so a local tag of the same name is never trusted or changed.
private="refs/kainow/use-images/$tag"
trap 'git update-ref -d "$private" >/dev/null 2>&1 || true' EXIT
if ! git fetch --quiet --no-tags --no-write-fetch-head origin "+refs/tags/$images_tag:$private" >/dev/null 2>&1; then
  echo "No ready-made images for $tag; build instead: docker compose up -d --build"
  exit 3
fi
object=$(git rev-parse --verify --quiet "$private^{object}") || refuse

# An annotated tag whose own name is images/vX.Y.Z (the first of each header counts, as in the updater).
[ "$(git cat-file -t "$object")" = tag ] || refuse
raw=$(git cat-file tag "$object") || refuse
header() {
  printf '%s\n' "$raw" | awk -v k="$1" '$0 == "" { exit } index($0, k " ") == 1 { print substr($0, length(k) + 2); exit }'
}
[ "$(header tag)" = "$images_tag" ] || refuse

# An SSH signature (never PGP), good for kainow-release in the trusted file. The signature is the last block, so a
# marker line quoted inside the message cannot cut it short.
body=$(printf '%s\n' "$raw" | awk 'started { print } $0 == "" { started = 1 }')
last=$(printf '%s\n' "$body" | grep -E '^-----BEGIN (SSH|PGP) SIGNATURE-----$' | tail -n 1) || true
[ "$last" = '-----BEGIN SSH SIGNATURE-----' ] || refuse
verified=$(git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=release-signers -c gpg.ssh.program=ssh-keygen \
  verify-tag --raw "$object" 2>&1) || refuse
printf '%s\n' "$verified" | grep -Eq '^Good "git" signature for kainow-release with [^ ]+ key [^ ]+' || refuse

# On the release commit.
[ "$(header type)" = commit ] || refuse
[ "$(header object | tr 'A-F' 'a-f')" = "$commit" ] || refuse

# The list: lines before `commit` are the title; `commit` must be the release commit; every later non-blank line is
# exactly `<name> ghcr.io/ngohch/<same name>@sha256:<64 lowercase hex>`, for one of the four names, each at most once.
message=$(printf '%s\n' "$body" | awk '
  { line[NR] = $0 }
  /^-----BEGIN (SSH|PGP) SIGNATURE-----$/ { mark = NR }
  END { for (i = 1; i < mark; i++) print line[i] }')
images=$(printf '%s\n' "$message" | awk -v commit="$commit" '
  { sub(/\r$/, "") }
  !seen {
    if (index($0, "commit ") != 1) next
    seen = 1
    c = substr($0, 8)
    if (c !~ /^[0-9a-fA-F]+$/ || (length(c) != 40 && length(c) != 64) || tolower(c) != tolower(commit)) bad = 1
    next
  }
  /^[ \t]*$/ { next }
  {
    sp = index($0, " ")
    name = sp ? substr($0, 1, sp - 1) : ""
    if (name != "kainow-app" && name != "kainow-ops" && name != "kainow-updater" && name != "kainow-proxy") { bad = 1; next }
    if (name in got) { bad = 1; next }
    ref = substr($0, sp + 1)
    prefix = "ghcr.io/ngohch/" name "@sha256:"
    digest = substr(ref, length(prefix) + 1)
    if (substr(ref, 1, length(prefix)) != prefix || length(digest) != 64 || digest !~ /^[0-9a-f]+$/) { bad = 1; next }
    got[name] = 1
    print name " " ref
  }
  END { if (!seen || bad) exit 1 }') || refuse

# App, ops and updater always (cron and backups run ops and updater later, and would build them then); the proxy only
# when Compose starts it: COMPOSE_PROFILES in the environment, else the last such line in .env.
profiles=${COMPOSE_PROFILES-}
if [ -z "$profiles" ] && [ -f .env ]; then
  profiles=$(sed -n 's/^[[:space:]]*COMPOSE_PROFILES[[:space:]]*=[[:space:]]*//p' .env | tail -n 1 | tr -d "\"' \r")
fi
set -- kainow-app kainow-ops kainow-updater
case ",$(printf '%s' "$profiles" | tr -d ' ')," in
  *,proxy,*) set -- "$@" kainow-proxy ;;
esac

refof() {
  printf '%s\n' "$images" | awk -v n="$1" '$1 == n { print $2 }'
}
for name in "$@"; do
  if [ -z "$(refof "$name")" ]; then
    echo "The images tag for $tag does not list $name. Do not use it." >&2
    exit 1
  fi
done

for name in "$@"; do
  ref=$(refof "$name")
  if ! docker pull "$ref"; then
    echo "Could not download $name for $tag. Try again later, or build instead: docker compose up -d --build" >&2
    exit 4
  fi
  if ! docker tag "$ref" "$name:$version"; then
    echo "Could not name $ref $name:$version. Try again later, or build instead: docker compose up -d --build" >&2
    exit 4
  fi
  # Only the registry reference goes; the image stays under its release name.
  docker image rm "$ref" >/dev/null || echo "Could not remove the reference $ref; the image itself is kept." >&2
done

echo "Ready-made images for $tag are in place."
