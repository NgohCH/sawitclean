// Tests for scripts/release-images.mjs. Throwaway ed25519 keys and temp repositories only; nothing is pushed anywhere
// except to a temp bare "origin". `gh` and `docker` are small node stubs put first on PATH (a sh wrapper, or a .cmd
// wrapper on Windows), driven by a stub.json next to them and logging every call to calls.log.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'release-images.mjs');
const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';
const BASE_ENV = { ...process.env, GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const slash = (p) => p.replace(/\\/g, '/');
const NAMES = ['kainow-app', 'kainow-ops', 'kainow-updater', 'kainow-proxy'];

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
  if (sh('git', ['--version']).missing) return 'git is not installed';
  const dir = mkdtempSync(join(tmpdir(), 'kainow-img-probe-'));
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
/** The list as the workflow writes it. */
function list(version, commit, names = NAMES) {
  const lines = names.map((n, i) => `${n} ghcr.io/ngohch/${n}@sha256:${digest(i + 1)}`);
  return `Images for v${version}\ncommit ${commit}\n\n${lines.join('\n')}\n`;
}

// gh: `run list ...` prints stub.json's runs; `run download <id> -n <name> -D <dir>` writes <dir>/<name>.txt from stub.json's list.
const GH_STUB = `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(readFileSync(join(here, 'stub.json'), 'utf8'));
const args = process.argv.slice(2);
appendFileSync(join(here, 'calls.log'), JSON.stringify({ tool: 'gh', args }) + '\\n');
if (args[0] === 'run' && args[1] === 'list') { process.stdout.write(JSON.stringify(cfg.runs)); process.exit(0); }
if (args[0] === 'run' && args[1] === 'download') {
  const name = args[args.indexOf('-n') + 1];
  const d = args.indexOf('-D');
  const dir = d === -1 ? process.cwd() : args[d + 1];
  if (cfg.list === null || String(cfg.downloadId) !== args[2]) { process.stderr.write('no artifact'); process.exit(1); }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name + '.txt'), cfg.list);
  process.exit(0);
}
process.exit(3);
`;
// docker: `pull <ref>` records the ref, DOCKER_CONFIG and whether that folder was empty; fails for stub.json's pullFail names.
const DOCKER_STUB = `import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(readFileSync(join(here, 'stub.json'), 'utf8'));
const args = process.argv.slice(2);
const conf = process.env.DOCKER_CONFIG ?? null;
const empty = conf !== null && existsSync(conf) && readdirSync(conf).length === 0;
appendFileSync(join(here, 'calls.log'), JSON.stringify({ tool: 'docker', args, dockerConfig: conf, empty }) + '\\n');
if (args[0] === 'pull') {
  const name = /ghcr\\.io\\/ngohch\\/([^@]+)@/.exec(args[1] ?? '')?.[1];
  if ((cfg.pullFail ?? []).includes(name)) { process.stderr.write('unauthorized'); process.exit(1); }
  process.exit(0);
}
process.exit(3);
`;

describe('scripts/release-images.mjs', { skip }, () => {
  let root;
  let n = 0;
  before(() => {
    root = mkdtempSync(join(tmpdir(), 'kainow-img-'));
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

  function stubs(dir) {
    mkdirSync(dir, { recursive: true });
    for (const [tool, code] of [['gh', GH_STUB], ['docker', DOCKER_STUB]]) {
      writeFileSync(join(dir, `${tool}.mjs`), code);
      if (process.platform === 'win32') {
        writeFileSync(join(dir, `${tool}.cmd`), `@"${process.execPath}" "%~dp0${tool}.mjs" %*\r\n`);
      } else {
        writeFileSync(join(dir, tool), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/${tool}.mjs" "$@"\n`);
        chmodSync(join(dir, tool), 0o755);
      }
    }
  }

  /**
   * A bare origin and a work clone on main whose release commit carries tag v1.0.0 (pushed), the signing key configured,
   * and stubs answering for a successful run on that commit with a good list, unless `stub` changes it.
   */
  function setup(stub = {}, opts = {}) {
    const id = ++n;
    const key = newKey(`k${id}`);
    const origin = join(root, `origin${id}.git`);
    const work = join(root, `work${id}`);
    const bin = join(root, `bin${id}`);
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', work);
    for (const [k, v] of [
      ['user.name', 'Release Test'],
      ['user.email', 'release@example.org'],
      ['core.autocrlf', 'false'],
      ['commit.gpgsign', 'false'],
      ['tag.gpgsign', 'false'],
      ['user.signingkey', key.priv],
    ]) git(work, 'config', k, v);
    git(work, 'remote', 'add', 'origin', slash(origin));
    mkdirSync(join(work, 'release'), { recursive: true });
    // An earlier release whose signers file is given (installations on it trust that file, not v1.0.0's).
    if (opts.previousSigners) {
      writeFileSync(join(work, 'release/release-signers'), opts.previousSigners(key) + '\n');
      git(work, 'add', '-A');
      git(work, 'commit', '-q', '-m', 'Release v0.9.0');
      git(work, 'tag', '-a', '-m', 'notes', 'v0.9.0');
    }
    writeFileSync(join(work, 'release/release-signers'), key.line + '\n');
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'Release v1.0.0');
    git(work, 'tag', '-a', '-m', 'notes', 'v1.0.0');
    writeFileSync(join(work, 'later.txt'), 'after the release\n');
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'later work');
    git(work, 'push', '-q', 'origin', 'main', 'v1.0.0');
    const commit = git(work, 'rev-parse', 'v1.0.0^{commit}');
    const later = git(work, 'rev-parse', 'HEAD');
    stubs(bin);
    const cfg = {
      runs: [{ databaseId: 42, headSha: commit, conclusion: 'success', event: 'push', headBranch: 'v1.0.0' }],
      downloadId: 42,
      list: list('1.0.0', commit),
      pullFail: [],
      ...(typeof stub === 'function' ? stub({ commit, later }) : stub),
    };
    writeFileSync(join(bin, 'stub.json'), JSON.stringify(cfg));
    const pathKey = Object.keys(BASE_ENV).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
    const env = { ...BASE_ENV, [pathKey]: `${bin}${delimiter}${BASE_ENV[pathKey] ?? ''}` };
    const calls = () =>
      existsSync(join(bin, 'calls.log'))
        ? readFileSync(join(bin, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
        : [];
    const runIt = (args, input = '', extraEnv = {}) => sh('node', [SCRIPT, ...args], work, input, { ...env, ...extraEnv });
    return { key, origin, work, commit, later, cfg, calls, runIt };
  }

  const tagsOn = (repo) => sh('git', ['tag', '-l', 'images/*'], repo).stdout.trim();

  it('a good run and list: after yes, images/v1.0.0 is a signed annotated tag on the release commit, its message the list, pushed', () => {
    const s = setup();
    const r = s.runIt(['1.0.0'], 'yes\n');
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Sign and push images\/v1\.0\.0\? \(yes\/no\)/);
    for (const name of NAMES) assert.match(r.stdout, new RegExp(`${name} ghcr\\.io/ngohch/${name}@sha256:`));

    assert.equal(git(s.work, 'cat-file', '-t', 'images/v1.0.0'), 'tag');
    assert.equal(git(s.work, 'rev-parse', 'images/v1.0.0^{commit}'), s.commit);
    const raw = git(s.work, 'cat-file', 'tag', 'images/v1.0.0');
    assert.match(raw, /^tag images\/v1\.0\.0$/m);
    const message = raw.slice(raw.indexOf('\n\n') + 2, raw.indexOf('-----BEGIN SSH SIGNATURE-----'));
    assert.equal(message, s.cfg.list);

    const signers = join(s.work, 'release/release-signers');
    const v = sh('git', ['-c', 'gpg.format=ssh', '-c', `gpg.ssh.allowedSignersFile=${slash(signers)}`, 'verify-tag', '--raw', 'images/v1.0.0'], s.work);
    assert.equal(v.code, 0, v.stderr);
    assert.match(v.stdout + v.stderr, /Good "git" signature for kainow-release/);

    assert.equal(tagsOn(s.origin), 'images/v1.0.0');
    assert.equal(git(s.origin, 'rev-parse', 'images/v1.0.0'), git(s.work, 'rev-parse', 'images/v1.0.0'));

    // Every image was pulled by fingerprint, anonymously: DOCKER_CONFIG a new, empty folder.
    const pulls = s.calls().filter((c) => c.tool === 'docker');
    assert.deepEqual(pulls.map((c) => c.args), NAMES.map((name, i) => ['pull', `ghcr.io/ngohch/${name}@sha256:${digest(i + 1)}`]));
    for (const p of pulls) {
      assert.ok(p.dockerConfig, 'DOCKER_CONFIG is set');
      assert.equal(p.empty, true, 'DOCKER_CONFIG is an empty folder');
    }
    const ghCalls = s.calls().filter((c) => c.tool === 'gh').map((c) => c.args);
    assert.deepEqual(ghCalls[0].slice(0, 4), ['run', 'list', '--workflow', 'release-images.yml']);
    assert.ok(ghCalls[0].includes('databaseId,headSha,conclusion,event,headBranch'));
    assert.deepEqual(ghCalls[1].slice(0, 5), ['run', 'download', '42', '-n', 'images-v1.0.0']);
  });

  it('a successful run on another commit is refused, and no tag is made', () => {
    const s = setup(({ later }) => ({
      runs: [{ databaseId: 42, headSha: later, conclusion: 'success', event: 'push', headBranch: 'v1.0.0' }],
    }));
    const r = s.runIt(['1.0.0'], 'yes\n');
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /^Refused: .*release-images\.yml.*v1\.0\.0/m);
    assert.equal(tagsOn(s.work), '');
    assert.equal(tagsOn(s.origin), '');
  });

  it('a failed run is refused', () => {
    const s = setup(({ commit }) => ({
      runs: [{ databaseId: 42, headSha: commit, conclusion: 'failure', event: 'push', headBranch: 'v1.0.0' }],
    }));
    const r = s.runIt(['1.0.0'], 'yes\n');
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /^Refused: /m);
    assert.equal(tagsOn(s.work), '');
  });

  it('a list without kainow-proxy is refused', () => {
    const s = setup(({ commit }) => ({ list: list('1.0.0', commit, NAMES.slice(0, 3)) }));
    const r = s.runIt(['1.0.0'], 'yes\n');
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /^Refused: .*kainow-proxy/m);
    assert.equal(tagsOn(s.work), '');
  });

  it('a list for another commit, or with a malformed line, is refused', () => {
    const a = setup(({ later }) => ({ list: list('1.0.0', later) }));
    const ra = a.runIt(['1.0.0'], 'yes\n');
    assert.equal(ra.code, 1, ra.stdout + ra.stderr);
    assert.match(ra.stderr, /^Refused: /m);
    const b = setup(({ commit }) => ({ list: list('1.0.0', commit).replace('kainow-ops ghcr.io/ngohch/kainow-ops', 'kainow-ops ghcr.io/ngohch/kainow-app') }));
    const rb = b.runIt(['1.0.0'], 'yes\n');
    assert.equal(rb.code, 1, rb.stdout + rb.stderr);
    assert.equal(tagsOn(b.work), '');
  });

  it('an image that cannot be pulled anonymously is refused with the package visibility sentence', () => {
    const s = setup({ pullFail: ['kainow-ops'] });
    const r = s.runIt(['1.0.0'], 'yes\n');
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(
      r.stderr,
      /kainow-ops could not be downloaded without signing in\. Make the package public on GitHub \(Package settings, Change visibility\), then run this again\./,
    );
    assert.doesNotMatch(r.stdout, /Sign and push/);
    assert.equal(tagsOn(s.work), '');
  });

  it('--dry-run checks everything, makes no tag and pushes nothing', () => {
    const s = setup();
    const r = s.runIt(['1.0.0', '--dry-run'], 'yes\n');
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /Sign and push/);
    assert.equal(s.calls().filter((c) => c.tool === 'docker').length, 4);
    assert.equal(tagsOn(s.work), '');
    assert.equal(tagsOn(s.origin), '');
  });

  it('answering no makes no tag', () => {
    const s = setup();
    const r = s.runIt(['1.0.0'], 'no\n');
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /Sign and push images\/v1\.0\.0\? \(yes\/no\)/);
    assert.equal(tagsOn(s.work), '');
    assert.equal(tagsOn(s.origin), '');
  });

  it('refuses when v1.0.0 is not a local tag, or images/v1.0.0 exists locally or on origin', () => {
    const s = setup();
    const none = s.runIt(['1.0.1', '--dry-run']);
    assert.equal(none.code, 1);
    assert.match(none.stderr, /^Refused: .*v1\.0\.1/m);

    git(s.work, 'tag', 'images/v1.0.0', 'v1.0.0^{commit}');
    const local = s.runIt(['1.0.0', '--dry-run']);
    assert.equal(local.code, 1);
    assert.match(local.stderr, /^Refused: .*images\/v1\.0\.0/m);

    git(s.work, 'push', '-q', 'origin', 'images/v1.0.0');
    git(s.work, 'tag', '-d', 'images/v1.0.0');
    const remote = s.runIt(['1.0.0', '--dry-run']);
    assert.equal(remote.code, 1);
    assert.match(remote.stderr, /^Refused: .*images\/v1\.0\.0.*origin/m);
    assert.equal(s.calls().filter((c) => c.tool === 'gh').length, 0, 'refused before asking GitHub');
  });

  it('a tag the previous release\'s signers file does not trust is removed and refused; nothing is pushed', () => {
    const other = newKey('other');
    const s = setup({}, { previousSigners: () => other.line });
    const r = s.runIt(['1.0.0'], 'yes\n');
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /^Refused: The new tag images\/v1\.0\.0 does not verify against release\/release-signers of v0\.9\.0/m);
    assert.equal(tagsOn(s.work), '');
    assert.equal(tagsOn(s.origin), '');

    // Listed in the previous release's file too (a key rotation signs with both): signed and pushed.
    const t = setup({}, { previousSigners: (key) => `${other.line}\n${key.line}` });
    const ok = t.runIt(['1.0.0'], 'yes\n');
    assert.equal(ok.code, 0, ok.stdout + ok.stderr);
    assert.equal(tagsOn(t.origin), 'images/v1.0.0');
  });

  it('only a push run with a whole positive run number is used', () => {
    const manual = setup(({ commit }) => ({
      runs: [{ databaseId: 42, headSha: commit, conclusion: 'success', event: 'workflow_dispatch', headBranch: 'v1.0.0' }],
    }));
    const rm = manual.runIt(['1.0.0', '--dry-run']);
    assert.equal(rm.code, 1, rm.stdout + rm.stderr);
    assert.match(rm.stderr, /^Refused: .*release-images\.yml has no successful run/m);

    for (const databaseId of ['42" & echo x', -1, 0, 1.5, 2 ** 53]) {
      const s = setup(({ commit }) => ({ runs: [{ databaseId, headSha: commit, conclusion: 'success', event: 'push', headBranch: 'v1.0.0' }] }));
      const r = s.runIt(['1.0.0', '--dry-run']);
      assert.equal(r.code, 1, `${databaseId}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /^Refused: The run of release-images\.yml for v1\.0\.0 has no valid run number/m, String(databaseId));
      assert.ok(!s.calls().some((c) => c.tool === 'gh' && c.args[1] === 'download'), 'nothing is downloaded');
    }
  });

  it('an argument the Windows shell would change is refused, never run', { skip: process.platform !== 'win32' && 'only Windows runs a stand-in through the shell' }, () => {
    const s = setup();
    const temp = join(root, `tmp%PATH%${n}`);
    mkdirSync(temp, { recursive: true });
    const r = s.runIt(['1.0.0', '--dry-run'], '', { TEMP: temp, TMP: temp });
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /^Refused: An argument for gh holds a character the Windows shell would change/m);
    assert.ok(!s.calls().some((c) => c.tool === 'gh' && c.args[1] === 'download'), 'nothing is downloaded');
  });

  it('a malformed version is a usage error', () => {
    const s = setup();
    assert.equal(s.runIt(['v1.0.0', '--dry-run']).code, 2);
    assert.equal(s.runIt(['1.0.0-rc.0', '--dry-run']).code, 2);
    assert.equal(s.runIt([]).code, 2);
  });
});
