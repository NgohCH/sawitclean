#!/usr/bin/env node
/**
 * Signs the fingerprints of a release's ready-made images (theme G spec, section 2). Run from the repository root,
 * on main of a clone of the release repository, after the "Release images" workflow has finished for the release:
 *
 *   node scripts/release-images.mjs <X.Y.Z | X.Y.Z-rc.N> [--dry-run]
 *
 * Finds the workflow's successful run on the commit vX.Y.Z points at (with gh), downloads its list images-vX.Y.Z.txt,
 * checks it as the updater does (app/src/updater/images.ts, parseImagesList) and that all four images are there, pulls
 * each image by fingerprint without signing in (as a server will), shows the list and asks before making the
 * SSH-signed annotated tag images/vX.Y.Z on the release commit (its message the list), verifying it against the
 * release-signers files of this release and of the previous one, and pushing it to origin.
 * --dry-run does every check and stops before the question. gh and docker are taken from PATH.
 * No dependencies. Exit 0 ok, 1 refused or failed (or not confirmed), 2 usage.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, extname, join } from 'node:path';
import readline from 'node:readline';

const PRINCIPAL = 'kainow-release';
const NAMESPACE = 'git';
const SIGNERS = 'release/release-signers';
const GOOD = new RegExp(`^Good "${NAMESPACE}" signature for ${PRINCIPAL} with \\S+ key \\S+`, 'm');
const WORKFLOW = 'release-images.yml';

// The same rules as app/src/updater/images.ts (this plain script cannot import TypeScript).
const IMAGE_REGISTRY = 'ghcr.io/ngohch';
const IMAGE_NAMES = ['kainow-app', 'kainow-ops', 'kainow-updater', 'kainow-proxy'];
const COMMIT_LINE = /^commit ([0-9a-fA-F]{40}(?:[0-9a-fA-F]{24})?)$/;
const IMAGE_LINE = /^(\S+) ghcr\.io\/ngohch\/(\S+)@sha256:[0-9a-f]{64}$/;

// X.Y.Z or X.Y.Z-rc.N (N >= 1, no leading zeros); the same pattern as scripts/release.mjs.
const VERSION_RE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-rc\.([1-9][0-9]*))?$/;

class Refusal extends Error {}
const refuse = (m) => {
  throw new Refusal(m);
};

/**
 * The file to run for a command found on PATH. On Windows a stand-in may be a .cmd file, which Node runs only through
 * the shell; elsewhere the command name is enough.
 */
function resolveCommand(cmd) {
  if (process.platform !== 'win32') return { file: cmd, shell: false };
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const exts = (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  for (const dir of (process.env[pathKey] ?? '').split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const file = join(dir, cmd + ext);
      if (existsSync(file)) return { file, shell: /^\.(bat|cmd)$/i.test(extname(file)) };
    }
  }
  return { file: cmd, shell: false };
}

// What cmd.exe changes even inside quotes (a quote ends them; % and ! expand variables) or cannot carry (a line break).
const SHELL_UNSAFE = /["%!\r\n]/;

function run(cmd, args, cwd, opts = {}) {
  const { file, shell } = resolveCommand(cmd);
  // Through the shell every part is quoted, so none may hold a character the shell would still change.
  if (shell) {
    const bad = [file, ...args].find((x) => SHELL_UNSAFE.test(String(x)));
    if (bad !== undefined) refuse(`An argument for ${cmd} holds a character the Windows shell would change (", %, ! or a line break): ${bad}`);
  }
  const [f, a] = shell ? [`"${file}"`, args.map((x) => `"${x}"`)] : [file, args];
  const r = spawnSync(f, a, { cwd, encoding: 'utf8', windowsHide: true, shell, ...opts, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...opts.env } });
  return { code: r.error ? 127 : (r.status ?? 1), stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
const git = (cwd, args) => run('git', args, cwd);
function must(cwd, args) {
  const r = git(cwd, args);
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed (${r.code}): ${r.stderr.trim()}`);
  return r.stdout.trim();
}
const slash = (p) => p.replace(/\\/g, '/');

/**
 * The list rebuilt in its fixed form (title, commit, blank line, the four images in order), or a refusal sentence.
 * Parsing follows parseImagesList; here all four images must be listed.
 */
function checkList(text, tag, commit) {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const at = lines.findIndex((l) => l.startsWith('commit '));
  const c = at === -1 ? null : COMMIT_LINE.exec(lines[at]);
  if (!c) return { error: `The list for ${tag} has no "commit" line.` };
  if (c[1].toLowerCase() !== commit.toLowerCase()) return { error: `The list for ${tag} is for commit ${c[1]}, not ${commit}.` };
  const images = new Map();
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === '') continue;
    const m = IMAGE_LINE.exec(line);
    if (!m || m[1] !== m[2] || !IMAGE_NAMES.includes(m[1]) || images.has(m[1])) {
      return { error: `The list for ${tag} has a line that is not "<name> ${IMAGE_REGISTRY}/<name>@sha256:<fingerprint>" for a new Kainow image: ${line}` };
    }
    images.set(m[1], line.slice(m[1].length + 1));
  }
  const missing = IMAGE_NAMES.filter((n) => !images.has(n));
  if (missing.length) return { error: `The list for ${tag} does not name ${missing.join(', ')}.` };
  const text2 = `Images for ${tag}\ncommit ${c[1].toLowerCase()}\n\n${IMAGE_NAMES.map((n) => `${n} ${images.get(n)}`).join('\n')}\n`;
  return { images, text: text2 };
}

function checks(repo, version, temp) {
  const tag = `v${version}`;
  const imagesTag = `images/${tag}`;
  if (git(repo, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]).code !== 0) refuse(`${tag} is not a tag in this repository. Fetch the tags first.`);
  const commit = must(repo, ['rev-parse', `${tag}^{commit}`]);
  if (git(repo, ['rev-parse', '--verify', '--quiet', `refs/tags/${imagesTag}`]).code === 0) refuse(`${imagesTag} already exists in this repository.`);
  const remote = git(repo, ['ls-remote', '--tags', 'origin', `refs/tags/${imagesTag}`]);
  if (remote.code !== 0) refuse(`Cannot reach origin to check for ${imagesTag}: ${remote.stderr.trim()}`);
  if (remote.stdout.trim() !== '') refuse(`${imagesTag} already exists on origin.`);

  const list = run('gh', ['run', 'list', '--workflow', WORKFLOW, '--limit', '100', '--json', 'databaseId,headSha,conclusion,event,headBranch'], repo);
  if (list.code !== 0) refuse(`gh could not list the runs of ${WORKFLOW}: ${list.stderr.trim()}`);
  let runs;
  try {
    runs = JSON.parse(list.stdout);
  } catch {
    runs = null;
  }
  if (!Array.isArray(runs)) refuse(`gh did not give a list of the runs of ${WORKFLOW}.`);
  // Only a run the tag push started (the workflow's only trigger), never one started by hand.
  const good = runs.find(
    (r) => r && r.event === 'push' && r.headBranch === tag && r.conclusion === 'success' && String(r.headSha).toLowerCase() === commit.toLowerCase(),
  );
  if (!good) refuse(`${WORKFLOW} has no successful run for ${tag} on commit ${commit}. Wait for it to finish, or look at why it failed.`);
  if (!Number.isSafeInteger(good.databaseId) || good.databaseId <= 0) refuse(`The run of ${WORKFLOW} for ${tag} has no valid run number.`);

  const name = `images-${tag}`;
  const dir = join(temp, 'artifact');
  mkdirSync(dir, { recursive: true });
  const dl = run('gh', ['run', 'download', String(good.databaseId), '-n', name, '-D', dir], repo);
  const file = join(dir, `${name}.txt`);
  if (dl.code !== 0 || !existsSync(file)) refuse(`Cannot download ${name} from run ${good.databaseId}: ${dl.stderr.trim()}`);
  const checked = checkList(readFileSync(file, 'utf8'), tag, commit);
  if (checked.error) refuse(checked.error);

  // As a server will: no sign-in. A private package (as GitHub makes it at the first push) would fail here.
  for (const [image, ref] of checked.images) {
    const config = mkdtempSync(join(temp, 'docker-config-'));
    const p = run('docker', ['pull', ref], repo, { env: { DOCKER_CONFIG: config } });
    if (p.code !== 0) {
      refuse(`${image} could not be downloaded without signing in. Make the package public on GitHub (Package settings, Change visibility), then run this again.`);
    }
  }
  return { tag, imagesTag, commit, text: checked.text, previous: previousRelease(repo, version) };
}

/** [major, minor, patch, rc]; rc is Infinity for a final, so a final sorts after its candidates (as scripts/release.mjs). */
const parseV = (s) => {
  const m = VERSION_RE.exec(s);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? Infinity : Number(m[4])] : null;
};
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || (a[3] === b[3] ? 0 : a[3] < b[3] ? -1 : 1);

/** The highest release tag below vX.Y.Z (the release installations update from), or null when there is none. */
function previousRelease(repo, version) {
  const want = parseV(version);
  const below = must(repo, ['tag', '-l', 'v*'])
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => t.startsWith('v'))
    .map((t) => ({ t, v: parseV(t.slice(1)) }))
    .filter((x) => x.v && cmp(x.v, want) < 0)
    .sort((a, b) => cmp(a.v, b.v));
  return below.length ? below.at(-1).t : null;
}

/** The new tag verified as an installation does, against the given signers file. */
function verifies(repo, tagName, signersFile) {
  const v = git(repo, [
    '-c', 'gpg.format=ssh',
    '-c', `gpg.ssh.allowedSignersFile=${slash(signersFile)}`,
    '-c', 'gpg.ssh.program=ssh-keygen',
    'verify-tag', '--raw', tagName,
  ]);
  return v.code === 0 && GOOD.test(`${v.stdout}\n${v.stderr}`);
}

function ask(question) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let answered = false;
    rl.question(`${question} `, (a) => {
      answered = true;
      rl.close();
      res(a.trim().toLowerCase());
    });
    rl.on('close', () => {
      if (!answered) res('');
    });
  });
}

async function main(argv) {
  const args = argv.slice(2);
  const dry = args.includes('--dry-run');
  const rest = args.filter((a) => a !== '--dry-run');
  if (rest.length !== 1 || !VERSION_RE.test(rest[0])) {
    console.error('Usage: node scripts/release-images.mjs <X.Y.Z | X.Y.Z-rc.N> [--dry-run]');
    return 2;
  }
  const version = rest[0];
  const top = run('git', ['rev-parse', '--show-toplevel'], process.cwd());
  if (top.code !== 0) {
    console.error('Run this from inside the Kainow repository.');
    return 2;
  }
  const repo = top.stdout.trim();
  const temp = mkdtempSync(join(tmpdir(), 'kainow-release-images-'));
  try {
    const { tag, imagesTag, commit, text, previous } = checks(repo, version, temp);
    console.log(`The images for ${tag}, built from ${commit} and downloadable without signing in:\n\n${text}`);
    if (dry) {
      console.log(`Dry run: ${imagesTag} was not made and nothing was pushed.`);
      return 0;
    }
    const answer = await ask(`Sign and push ${imagesTag}? (yes/no)`);
    if (answer !== 'yes') {
      console.log(`Not signed. ${imagesTag} was not made.`);
      return 1;
    }
    const signingKey = git(repo, ['config', '--get', 'user.signingkey']).stdout.trim();
    if (!signingKey) refuse('git user.signingkey is not set.');
    const message = join(temp, 'message.txt');
    writeFileSync(message, text);
    must(repo, ['-c', 'gpg.format=ssh', '-c', `user.signingkey=${signingKey}`, 'tag', '-s', '--cleanup=verbatim', '-F', message, imagesTag, `${tag}^{commit}`]);
    // As an installation verifies it (app/src/updater/git.ts): a new installation trusts this release's signers file, and
    // one updating to it trusts the file of the release it runs, so the previous release's file too (as scripts/release.mjs).
    for (const [at, file] of [[tag, 'release-signers'], ...(previous ? [[previous, 'previous-signers']] : [])]) {
      const shown = git(repo, ['show', `${at}:${SIGNERS}`]);
      // A previous release without the file is skipped, as scripts/release.mjs does; this release must have it.
      if (shown.code !== 0 && at === previous) continue;
      const signers = join(temp, file);
      if (shown.code === 0) writeFileSync(signers, shown.stdout);
      if (shown.code !== 0 || !verifies(repo, imagesTag, signers)) {
        git(repo, ['tag', '-d', imagesTag]);
        refuse(
          `The new tag ${imagesTag} does not verify against ${SIGNERS} of ${at}` +
            (at === previous ? `, which installations on ${previous} trust. Sign it with a key listed there too.` : '.') +
            ' It was removed and nothing was pushed.',
        );
      }
    }
    must(repo, ['push', 'origin', `refs/tags/${imagesTag}`]);
    console.log(`Signed and pushed ${imagesTag}.`);
    return 0;
  } catch (e) {
    console.error(e instanceof Refusal ? `Refused: ${e.message}` : `Failed: ${e.message}`);
    return 1;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

process.exitCode = await main(process.argv);
