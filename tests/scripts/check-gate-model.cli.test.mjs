import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { copyRealIndex, gateDecision } from '../../plugins/review-loop/skills/review-loop/scripts/loop.mjs';
import { temporaryFolder } from '../temp-folders.mjs';

const loopScript = fileURLToPath(new URL('../../plugins/review-loop/skills/review-loop/scripts/loop.mjs', import.meta.url));

function writeFiles(root, files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
}

function git(root, ...args) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function createRepository() {
  const root = temporaryFolder('gate-cli-');
  git(root, 'init', '-q');
  writeFiles(root, { 'src/a.js': 'export const a = 1;\n', 'src/b.js': 'export const b = 1;\n' });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  return root;
}

function loop(root, args, review) {
  const input = review === undefined ? '' : JSON.stringify(review);
  return JSON.parse(execFileSync(process.execPath, [loopScript, ...args], { cwd: root, input, encoding: 'utf8' }));
}

function review(root) {
  loop(root, ['start']);
  loop(root, ['record'], { findings: [] });
}

function verdict(root, command = 'git commit -m x') {
  return gateDecision({ cwd: root, command });
}

test('CLI skip-once is used up once a commit lands and stays used after reset', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  loop(root, ['gate', '--skip-once']);
  assert.equal(verdict(root, 'git commit -am x').decision, 'ask');
  git(root, 'commit', '-qam', 'skip');
  git(root, 'reset', '-q', '--soft', 'HEAD~1');
  const after = verdict(root, 'git commit -am x');
  assert.equal(after.decision, 'deny');
  assert.equal(loop(root, ['status']).gate.skipOnce, false);
});

test('CLI declined skip prompt leaves skip-once pending', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  loop(root, ['gate', '--skip-once']);
  assert.equal(verdict(root, 'git commit -am x').decision, 'ask');
  assert.equal(verdict(root, 'git commit -am x').decision, 'ask');
  assert.equal(loop(root, ['status']).gate.skipOnce, true);
});

test('CLI denies reuse after HEAD moves past the review', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  review(root);
  git(root, 'commit', '-qam', 'reviewed');
  writeFiles(root, { 'src/a.js': 'export const a = 3;\n' });
  const result = verdict(root, 'git commit -am x');
  assert.equal(result.decision, 'deny');
  assert.match(result.reason, /HEAD moved/);
});

test('CLI denies a file that the review did not include', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  review(root);
  writeFiles(root, { 'src/b.js': 'export const b = 2;\n' });
  const result = verdict(root, 'git commit -am x');
  assert.equal(result.decision, 'deny');
  assert.match(result.reason, /src\/b\.js/);
});

test('CLI asks when a git add of some paths stages only part of the review', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n', 'src/b.js': 'export const b = 2;\n' });
  review(root);
  const result = verdict(root, 'git add src/a.js && git commit -m x');
  assert.equal(result.decision, 'ask');
  assert.match(result.reason, /only part of the reviewed change/);
});

test('CLI denies a plain commit whose staged tree is short of a later review', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  review(root);
  git(root, 'add', '-A');
  writeFiles(root, { 'src/b.js': 'export const b = 2;\n' });
  review(root);
  const result = verdict(root, 'git commit -m x');
  assert.equal(result.decision, 'deny');
  assert.match(result.reason, /staged content/);
  assert.match(result.reason, /src\/b\.js/);
});

test('CLI --no-verify leaves a deny as deny', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  const result = verdict(root, 'git commit --no-verify -am x');
  assert.equal(result.decision, 'deny');
});

test('CLI skip-once covers only the first of two commits in one command', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  loop(root, ['gate', '--skip-once']);
  assert.equal(verdict(root, 'git commit -am one && git commit -am two').decision, 'deny');
});

test('CLI gate --off drops skip-once and ignores the commit', () => {
  const root = createRepository();
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  assert.equal(verdict(root, 'git commit -am x'), null);
  loop(root, ['gate', '--on']);
  loop(root, ['gate', '--skip-once']);
  loop(root, ['gate', '--off']);
  loop(root, ['gate', '--on']);
  assert.equal(loop(root, ['status']).gate.skipOnce, false);
  assert.equal(verdict(root, 'git commit -am x').decision, 'deny');
});

function setFileTimesNs(file, atimeNs, mtimeNs) {
  const script = 'import os,sys; os.utime(sys.argv[1], ns=(int(sys.argv[2]), int(sys.argv[3])))';
  const args = [file, atimeNs.toString(), mtimeNs.toString()];
  try {
    execFileSync('python3', ['-c', script, ...args], { stdio: 'ignore' });
  } catch {
    try {
      execFileSync('python', ['-c', script, ...args], { stdio: 'ignore' });
    } catch {
      utimesSync(file, Number(atimeNs) / 1e9, Number(mtimeNs) / 1e9);
    }
  }
}

test('copyRealIndex never writes an atime or mtime later than the original', () => {
  const root = createRepository();
  const index = path.join(root, '.git', 'index');
  const target = path.join(root, 'copied.index');
  const second = 1_700_000_000n * 1_000_000_000n;
  const values = [second, second + 1n, second + 999_999_999n];
  for (let ms = 0; ms < 1000; ms += 1) values.push(second + BigInt(ms) * 1_000_000n);
  let seed = 562n;
  for (let i = 0; i < 2000; i += 1) {
    seed = (seed * 6364136223846793005n + 1n) & 0xffffffffffffffffn;
    values.push(second + (seed % 1_000_000_000n) + (seed % 97n) * 1_000_000_000n);
  }
  let checked = 0;
  for (const ns of values) {
    const atimeNs = ns;
    const mtimeNs = ns + (ns % 7n);
    setFileTimesNs(index, atimeNs, mtimeNs);
    const original = statSync(index, { bigint: true });
    assert.equal(copyRealIndex({ root }, target), true);
    const copied = statSync(target, { bigint: true });
    assert.ok(copied.mtimeNs <= original.mtimeNs, `${copied.mtimeNs} > ${original.mtimeNs}`);
    assert.ok(copied.atimeNs <= original.atimeNs, `${copied.atimeNs} > ${original.atimeNs}`);
    checked += 1;
  }
  assert.equal(checked, values.length);
  assert.ok(checked >= 2000);
});

test('CLI denies a plain commit when a reviewed file is edited in the same second as an index timestamp of X.999999', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  const stamp = 1_700_000_000.999999;
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n', 'src/b.js': 'export const b = 2;\n' });
  git(root, 'add', '-A');
  utimesSync(path.join(root, 'src/a.js'), stamp, stamp);
  utimesSync(path.join(root, 'src/b.js'), stamp, stamp);
  git(root, 'add', '-A');
  utimesSync(path.join(root, '.git', 'index'), stamp, stamp);
  writeFiles(root, { 'src/a.js': 'export const a = 3;\n' });
  utimesSync(path.join(root, 'src/a.js'), stamp, stamp);
  utimesSync(path.join(root, '.git', 'index'), stamp, stamp);
  review(root);
  const result = verdict(root, 'git commit -m x');
  assert.equal(result.decision, 'deny');
  assert.match(result.reason, /staged content/);
});

test('CLI asks when a reviewed file is edited again before a plain commit', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n', 'src/b.js': 'export const b = 2;\n' });
  review(root);
  git(root, 'add', '--', 'src/a.js');
  writeFiles(root, { 'src/a.js': 'export const a = 3;\n' });
  const result = verdict(root, 'git commit -m x');
  assert.equal(result.decision, 'ask');
});

test('CLI asks after add -A commit land edit review and git add of one path', () => {
  const root = createRepository();
  loop(root, ['gate', '--on']);
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  review(root);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'reviewed');
  writeFiles(root, { 'src/b.js': 'export const b = 2;\n' });
  review(root);
  git(root, 'add', '--', 'src/a.js');
  const result = verdict(root, 'git commit -m x');
  assert.equal(result.decision, 'ask');
});

test('CLI checkout away and back keeps skip-once', () => {
  const root = createRepository();
  git(root, 'checkout', '-q', '-b', 'side');
  writeFiles(root, { 'notes.md': 'side\n' });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'side');
  git(root, 'checkout', '-q', '-');
  loop(root, ['gate', '--on']);
  loop(root, ['gate', '--skip-once']);
  git(root, 'checkout', '-q', 'side');
  assert.equal(loop(root, ['status']).gate.skipOnce, true);
  git(root, 'checkout', '-q', '-');
  writeFiles(root, { 'src/a.js': 'export const a = 2;\n' });
  const result = verdict(root, 'git commit -am x');
  assert.equal(result.decision, 'ask');
  assert.match(result.reason, /skipped once/);
});
