import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

/** The instructions of a Dockerfile, without its comments, one per logical line. */
function instructions(path: string): string[] {
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join('\n')
    .replace(/\\\n/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

const APP = join(process.cwd(), 'Dockerfile');
const PROXY = join(process.cwd(), '..', 'proxy', 'Dockerfile');

describe('building a release with the updater', () => {
  // The updater image has no Buildx, so an installed updater builds a new release with Docker's old builder.
  // v0.1.0-rc.1 could not build rc.2 because of one COPY --chmod.
  test('the Dockerfiles use nothing that only BuildKit can build', () => {
    for (const path of [APP, PROXY]) {
      for (const l of instructions(path)) {
        assert.doesNotMatch(l, /^(COPY|ADD)\s.*--(chmod|link|parents|exclude|checksum|keep-git-dir)\b/i, `${path}: ${l}`);
        assert.doesNotMatch(l, /^RUN\s+--(mount|network|security)\b/i, `${path}: ${l}`);
        assert.doesNotMatch(l, /^(RUN|COPY|ADD)\s.*<<-?\s*["']?[A-Za-z_]+/i, `${path}: ${l}`);
      }
      assert.doesNotMatch(readFileSync(path, 'utf8'), /^#\s*syntax=/m, path);
    }
  });
});
