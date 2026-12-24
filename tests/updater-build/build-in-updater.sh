#!/bin/sh
# Builds this checkout's images from inside an updater image, as the updater does on a server (app/src/updater/prepare.ts):
# not root, read-only, no extra rights, and only the Docker tools the image itself has. It fails when the image cannot build
# a release, as v0.1.0-rc.1's could not build rc.2. Nothing is started.
#
#   sh tests/updater-build/build-in-updater.sh <updater image>
set -eu
image="${1:?usage: build-in-updater.sh <updater image>}"
root="$(cd "$(dirname "$0")/../.." && pwd -P)"
socket=/var/run/docker.sock
# The passwords only satisfy compose.yaml's checks: no container uses them.
exec docker run --rm \
  --user "$(id -u):$(id -g)" --group-add "$(stat -c %g "$socket")" \
  --cap-drop ALL --security-opt no-new-privileges:true --read-only --tmpfs /tmp --tmpfs /home/kainow \
  -e HOME=/home/kainow -e POSTGRES_PASSWORD=not-used -e KAINOW_APP_DB_PASSWORD=not-used-not-used-not-used \
  -e AUTH_SECRET=not-used-not-used-not-used-not-used \
  -v "$socket:$socket" -v "$root:$root:ro" -w "$root" \
  "$image" docker compose --project-name kainow-build-check --profile updater --profile ops build
