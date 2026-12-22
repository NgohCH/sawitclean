// Tests for scripts/use-release-images.sh. Throwaway ed25519 keys and temp repositories only: a bare "origin" holding
// the tags and a clone of it as the Kainow folder. `docker` is a small sh stub put first on PATH that logs every call to
// calls.log and succeeds, so no real image is ever pulled. Skipped when sh, git or ssh-keygen is missing.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'use-release-images.sh');
const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';
const BASE_ENV = { ...process.env, GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
delete BASE_ENV.COMPOSE_PROFILES;
const slash = (p) => p.replace(/\\/g, '/');
const NAMES = ['kainow-app', 'kainow-ops', 'kainow-updater', 'kainow-proxy'];
const NOT_SIGNED = 'The images tag for v1.0.0 is not signed by the release key. Do not use it.';

function sh(cmd, args, cwd, input, env = BASE_ENV) {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', input, windowsHide: true });
  return { code: r.error ? 127 : (r.status ?? 1), stdout: r.stdout ?? '', stderr: r.stderr ?? '', missing: r.error?.code === 'ENOENT' };
}
function git(cwd, ...args) {
  const r = sh('git', args, cwd);
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function toolsMissing() {
  if (sh('sh', ['-c', 'exit 0']).missing) return 'sh is not installed';
  if (sh('git', ['--version']).missing) return 'git is not installed';
  const dir = mkdtempSync(join(tmpdir(), 'kainow-use-probe-'));
  try {
    const k = sh('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(dir, 'k')]);
    if (k.missing) return 'ssh-keygen is not installed';
    return k.code === 0 ? null : 'ssh-keygen cannot make an ed25519 key';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const skip = toolsMissing() ?? false;

const digest = (i) => String(i).repeat(64).slice(0, 64);
const ref = (name) => `ghcr.io/ngohch/${name}@sha256:${digest(NAMES.indexOf(name) + 1)}`;
/** The list as scripts/release-images.mjs signs it. */
function list(commit, names = NAMES) {
  return `Images for v1.0.0\ncommit ${commit}\n\n${names.map((n) => `${n} ${ref(n)}`).join('\n')}\n`;
}
/** The docker calls a good run makes for `names`, in order. */
const expected = (names) => names.flatMap((n) => [`pull ${ref(n)}`, `tag ${ref(n)} ${n}:1.0.0`, `image rm ${ref(n)}`]);

// Records each call's arguments, one call a line, and succeeds.
const DOCKER_STUB = '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$(dirname "$0")/calls.log"\nexit 0\n';

describe('scripts/use-release-images.sh', { skip }, () => {
  let root;
  let n = 0;
  let good;
  let other;
  before(() => {
    root = mkdtempSync(join(tmpdir(), 'kainow-use-'));
    good = newKey('good');
    other = newKey('other');
  });
  after(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function newKey(name) {
    const priv = join(root, name);
    const r = sh('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', priv]);
    assert.equal(r.code, 0, r.stderr);
    const [type, b64] = readFileSync(`${priv}.pub`, 'utf8').trim().split(/\s+/);
    return { priv: slash(priv), line: `kainow-release namespaces="git" ${type} ${b64}` };
  }

  /**
   * A bare origin with release tag v1.0.0 and a later commit on main, and the Kainow folder: a clone of it at v1.0.0
   * with the trusted release-signers (the good key) at its top. `images` makes the images tag in the maker repo before
   * it is pushed; the clone then drops its local images tags so the script must fetch them.
   */
  function setup(images) {
    const id = ++n;
    const origin = join(root, `origin${id}.git`);
    const maker = join(root, `maker${id}`);
    const folder = join(root, `kainow${id}`);
    const bin = join(root, `bin${id}`);
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', maker);
    for (const [k, v] of [
      ['user.name', 'Release Test'],
      ['user.email', 'release@example.org'],
      ['core.autocrlf', 'false'],
      ['commit.gpgsign', 'false'],
      ['tag.gpgsign', 'false'],
    ]) git(maker, 'config', k, v);
    writeFileSync(join(maker, 'compose.yaml'), 'services: {}\n');
    git(maker, 'add', '-A');
    git(maker, 'commit', '-q', '-m', 'Release v1.0.0');
    git(maker, 'tag', '-a', '-m', 'notes', 'v1.0.0');
    writeFileSync(join(maker, 'later.txt'), 'after the release\n');
    git(maker, 'add', '-A');
    git(maker, 'commit', '-q', '-m', 'later work');
    const commit = git(maker, 'rev-parse', 'v1.0.0^{commit}');
    const later = git(maker, 'rev-parse', 'HEAD');
    const sign = (key, name, message, target) => {
      const file = join(root, `msg${id}-${name.replace(/\W/g, '_')}`);
      writeFileSync(file, message);
      git(maker, '-c', 'gpg.format=ssh', '-c', `user.signingkey=${key.priv}`, 'tag', '-s', '--cleanup=verbatim', '-F', file, name, target);
    };
    images?.({ maker, commit, later, sign });
    git(maker, 'remote', 'add', 'origin', slash(origin));
    git(maker, 'push', '-q', '--tags', 'origin', 'main');

    git(root, 'clone', '-q', slash(origin), folder);
    git(folder, '-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', 'v1.0.0');
    for (const t of git(folder, 'tag', '-l', 'images/*').split('\n').filter(Boolean)) git(folder, 'tag', '-d', t);
    writeFileSync(join(folder, 'release-signers'), good.line + '\n');

    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'docker'), DOCKER_STUB);
    chmodSync(join(bin, 'docker'), 0o755);
    const pathKey = Object.keys(BASE_ENV).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
    const calls = () => (existsSync(join(bin, 'calls.log')) ? readFileSync(join(bin, 'calls.log'), 'utf8').split('\n').filter(Boolean) : []);
    const runIt = (args, extraEnv = {}) =>
      sh('sh', [slash(SCRIPT), ...args], folder, '', { ...BASE_ENV, [pathKey]: `${bin}${delimiter}${BASE_ENV[pathKey] ?? ''}`, ...extraEnv });
    return { folder, commit, later, calls, runIt };
  }

  const goodTag = ({ commit, sign }) => sign(good, 'images/v1.0.0', list(commit), commit);

  it('a good signed images tag: pulls, names and unregisters app, ops and updater, and says they are in place', () => {
    const s = setup(goodTag);
    const r = s.runIt(['v1.0.0']);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^Ready-made images for v1\.0\.0 are in place\.$/m);
    assert.deepEqual(s.calls(), expected(NAMES.slice(0, 3)));
  });

  it('the proxy image too when COMPOSE_PROFILES holds proxy, in the environment or in .env', () => {
    const a = setup(goodTag);
    const ra = a.runIt(['v1.0.0'], { COMPOSE_PROFILES: 'proxy' });
    assert.equal(ra.code, 0, ra.stdout + ra.stderr);
    assert.deepEqual(a.calls(), expected(NAMES));

    const b = setup(goodTag);
    writeFileSync(join(b.folder, '.env'), 'POSTGRES_PASSWORD=abc\nCOMPOSE_PROFILES="ops,proxy"\n');
    const rb = b.runIt(['v1.0.0']);
    assert.equal(rb.code, 0, rb.stdout + rb.stderr);
    assert.deepEqual(b.calls(), expected(NAMES));

    // A commented line, or a profile that only contains the word, does not count.
    const c = setup(goodTag);
    writeFileSync(join(c.folder, '.env'), '# COMPOSE_PROFILES=proxy\nCOMPOSE_PROFILES=ops,noproxy\n');
    const rc = c.runIt(['v1.0.0']);
    assert.equal(rc.code, 0, rc.stdout + rc.stderr);
    assert.deepEqual(c.calls(), expected(NAMES.slice(0, 3)));
  });

  it('no images tag: says to build instead, exit 3, no docker call', () => {
    const s = setup();
    const r = s.runIt(['v1.0.0']);
    assert.equal(r.code, 3, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /No ready-made images for v1\.0\.0; build instead: docker compose up -d --build/);
    assert.deepEqual(s.calls(), []);
  });

  it('signed by another key: exit 1 with the warning, no docker call', () => {
    const s = setup(({ commit, sign }) => sign(other, 'images/v1.0.0', list(commit), commit));
    const r = s.runIt(['v1.0.0']);
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.ok((r.stdout + r.stderr).includes(NOT_SIGNED), r.stdout + r.stderr);
    assert.deepEqual(s.calls(), []);
  });

  it('a tag on another commit, an unsigned tag, a lightweight tag or another internal name: exit 1, no docker call', () => {
    const cases = [
      ({ commit, later, sign }) => sign(good, 'images/v1.0.0', list(commit), later),
      ({ commit, maker }) => {
        writeFileSync(join(maker, 'm.txt'), list(commit));
        git(maker, 'tag', '-a', '--cleanup=verbatim', '-F', 'm.txt', 'images/v1.0.0', commit);
      },
      ({ commit, maker }) => git(maker, 'tag', 'images/v1.0.0', commit),
      ({ commit, maker, sign }) => {
        sign(good, 'images/v1.0.1', list(commit), commit);
        git(maker, 'tag', 'images/v1.0.0', git(maker, 'rev-parse', 'images/v1.0.1'));
        git(maker, 'tag', '-d', 'images/v1.0.1');
      },
    ];
    for (const make of cases) {
      const s = setup(make);
      const r = s.runIt(['v1.0.0']);
      assert.equal(r.code, 1, r.stdout + r.stderr);
      assert.ok((r.stdout + r.stderr).includes(NOT_SIGNED), r.stdout + r.stderr);
      assert.deepEqual(s.calls(), []);
    }
  });

  it('a signed list that breaks the list rules: exit 1, no docker call', () => {
    const lists = [
      (c) => list(c).replace(`kainow-app ${ref('kainow-app')}`, 'kainow-app ghcr.io/ngohch/kainow-app:latest'),
      (c) => list(c).replace('kainow-ops ghcr.io/ngohch/kainow-ops', 'kainow-ops ghcr.io/ngohch/kainow-app'),
      (c) => list(c).replace(digest(2), digest(2).toUpperCase().replace(/2/g, 'A')),
      (c) => `${list(c)}kainow-app ${ref('kainow-app')}\n`,
      (c) => `${list(c)}kainow-extra ghcr.io/ngohch/kainow-extra@sha256:${digest(5)}\n`,
      (c) => list(c).replace(`commit ${c}`, `commit ${'0'.repeat(40)}`),
      (c) => list(c).replace(`commit ${c}\n`, ''),
    ];
    for (const make of lists) {
      const s = setup(({ commit, sign }) => sign(good, 'images/v1.0.0', make(commit), commit));
      const r = s.runIt(['v1.0.0']);
      assert.equal(r.code, 1, r.stdout + r.stderr);
      assert.ok((r.stdout + r.stderr).includes(NOT_SIGNED), r.stdout + r.stderr);
      assert.deepEqual(s.calls(), []);
    }
  });

  it('a commit line in capitals is accepted', () => {
    const s = setup(({ commit, sign }) => sign(good, 'images/v1.0.0', list(commit).replace(`commit ${commit}`, `commit ${commit.toUpperCase()}`), commit));
    const r = s.runIt(['v1.0.0']);
    assert.equal(r.code, 0, r.stdout + r.stderr);
  });

  it('a signed list without an image this server needs: exit 1 naming it, no docker call', () => {
    const s = setup(({ commit, sign }) => sign(good, 'images/v1.0.0', list(commit, ['kainow-app', 'kainow-updater']), commit));
    const r = s.runIt(['v1.0.0']);
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /kainow-ops/);
    assert.deepEqual(s.calls(), []);
  });

  it('a malformed version, or a folder without release-signers: exit 2, no docker call', () => {
    const s = setup(goodTag);
    for (const args of [[], ['1.0.0'], ['v1.0'], ['v1.0.0-rc.0'], ['v1.0.0', 'extra']]) {
      assert.equal(s.runIt(args).code, 2, args.join(' '));
    }
    rmSync(join(s.folder, 'release-signers'));
    assert.equal(s.runIt(['v1.0.0']).code, 2);
    assert.deepEqual(s.calls(), []);
  });
});
