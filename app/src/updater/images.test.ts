import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IMAGE_NAMES, IMAGE_REGISTRY, imagesTagFor, parseImagesList } from './images';

const COMMIT = 'a'.repeat(40);
const digest = (c: string) => `sha256:${c.repeat(64)}`;
const line = (name: string, repo = name, d = digest('1')) => `${name} ghcr.io/ngohch/${repo}@${d}`;
const list = (lines: string[], commit = COMMIT) => [`Images for v1.0.2`, `commit ${commit}`, '', ...lines].join('\n');
const FOUR = [line('kainow-app', 'kainow-app', digest('1')), line('kainow-ops', 'kainow-ops', digest('2')),
  line('kainow-updater', 'kainow-updater', digest('3')), line('kainow-proxy', 'kainow-proxy', digest('4'))];

test('the constants name the registry, the four images and the images tag', () => {
  assert.equal(IMAGE_REGISTRY, 'ghcr.io/ngohch');
  assert.deepEqual([...IMAGE_NAMES], ['kainow-app', 'kainow-ops', 'kainow-updater', 'kainow-proxy']);
  assert.equal(imagesTagFor('v1.0.2'), 'images/v1.0.2');
  assert.equal(imagesTagFor('v1.0.2-rc.3'), 'images/v1.0.2-rc.3');
});

test('parseImagesList accepts the four-image list', () => {
  const m = parseImagesList(list(FOUR), COMMIT);
  assert.deepEqual(m, new Map([
    ['kainow-app', `ghcr.io/ngohch/kainow-app@${digest('1')}`],
    ['kainow-ops', `ghcr.io/ngohch/kainow-ops@${digest('2')}`],
    ['kainow-updater', `ghcr.io/ngohch/kainow-updater@${digest('3')}`],
    ['kainow-proxy', `ghcr.io/ngohch/kainow-proxy@${digest('4')}`],
  ]));
});

test('parseImagesList compares the commit case-insensitively and accepts a SHA-256 commit', () => {
  assert.equal(parseImagesList(list(FOUR, 'A'.repeat(40)), COMMIT)?.size, 4);
  const long = 'b'.repeat(64);
  assert.equal(parseImagesList(list(FOUR, long), long)?.size, 4);
});

test('parseImagesList accepts a list without kainow-proxy (the caller decides which are needed)', () => {
  const m = parseImagesList(list(FOUR.slice(0, 3)), COMMIT);
  assert.deepEqual([...(m?.keys() ?? [])], ['kainow-app', 'kainow-ops', 'kainow-updater']);
});

test('parseImagesList refuses a wrong or missing commit line', () => {
  assert.equal(parseImagesList(list(FOUR, 'c'.repeat(40)), COMMIT), null);
  assert.equal(parseImagesList(['Images for v1.0.2', '', ...FOUR].join('\n'), COMMIT), null);
});

test('parseImagesList refuses an upper-case digest', () => {
  assert.equal(parseImagesList(list([line('kainow-app', 'kainow-app', digest('A'))]), COMMIT), null);
});

test('parseImagesList refuses a :latest tag instead of a digest', () => {
  assert.equal(parseImagesList(list(['kainow-app ghcr.io/ngohch/kainow-app:latest']), COMMIT), null);
});

test('parseImagesList refuses another registry', () => {
  assert.equal(parseImagesList(list([`kainow-app ghcr.io/someone-else/kainow-app@${digest('1')}`]), COMMIT), null);
});

test('parseImagesList refuses a name that differs from the repository', () => {
  assert.equal(parseImagesList(list([line('kainow-app', 'kainow-ops')]), COMMIT), null);
});

test('parseImagesList refuses a repeated name', () => {
  assert.equal(parseImagesList(list([FOUR[0], FOUR[1], line('kainow-app', 'kainow-app', digest('9'))]), COMMIT), null);
});

test('parseImagesList refuses an unknown name', () => {
  assert.equal(parseImagesList(list([...FOUR, line('kainow-extra')]), COMMIT), null);
});

test('parseImagesList refuses extra words on an image line', () => {
  assert.equal(parseImagesList(list([`${FOUR[0]} extra`]), COMMIT), null);
});
