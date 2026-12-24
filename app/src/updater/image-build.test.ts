import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

/** Which services of a compose file use each Kainow image, and which of them build it (`<<: *kainow` brings x-kainow's lines). */
function imageBuilders(path: string): Map<string, { uses: string[]; builds: string[] }> {
  const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  const shared = /^x-kainow:.*\n((?:[ #].*\n|\n)*)/m.exec(text)![1]!.replace(/^ {2}/gm, '    ');
  const services = /^services:\n((?:[ #].*\n|\n)*)/m.exec(text)![1]!;
  const images = new Map<string, { uses: string[]; builds: string[] }>();
  for (const block of services.split(/^(?= {2}[a-z][a-z-]*:$)/m)) {
    const name = /^ {2}([a-z][a-z-]*):$/m.exec(block)?.[1];
    const merged = /^ {4}<<: \*kainow$/m.test(block) ? shared : '';
    const image = (/^ {4}image: (kainow-[a-z]+):/m.exec(block) ?? /^ {4}image: (kainow-[a-z]+):/m.exec(merged))?.[1];
    if (!name || !image) continue;
    const entry = images.get(image) ?? { uses: [], builds: [] };
    entry.uses.push(name);
    if (/^ {4}build:/m.test(block + merged)) entry.builds.push(name);
    images.set(image, entry);
  }
  return images;
}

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

  // Without Buildx, `docker compose build` builds every service on its own and at the same time. Two services that build
  // the same image then name it at the same moment, and Docker can refuse the second. The updater of an older release
  // builds with this file, so the rule is kept here and not in the updater.
  test('each image of compose.yaml is built by exactly one service', () => {
    const images = imageBuilders(join(process.cwd(), '..', 'compose.yaml'));
    assert.deepEqual([...images.keys()].sort(), ['kainow-app', 'kainow-ops', 'kainow-proxy', 'kainow-updater']);
    assert.deepEqual(images.get('kainow-app')?.uses, ['migrate', 'api', 'worker']);
    for (const [image, { builds }] of images) assert.equal(builds.length, 1, `${image} is built by: ${builds.join(', ') || 'no service'}`);
  });
});
