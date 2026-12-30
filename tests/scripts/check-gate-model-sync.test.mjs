import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/check-gate-model-sync.mjs', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
const loopPath = 'plugins/review-loop/skills/review-loop/scripts/loop.mjs';
const skillPath = '.claude/skills/check-gate-model/SKILL.md';
const loop = `function pendingSkip() {
  return 1;
}

function commitLandedSince() {
  return 2;
}

function reviewVerdict() {
  return 3;
}

function commitVerdict() {
  return 4;
}

function gate() {
  return 5;
}

function gateVerdicts() {
  return 6;
}

function readGate() {
  return 7;
}

function gateDecision() {
  return 8;
}

function commitsIndex() {
  return 9;
}

function copyRealIndex() {
  return 14;
}

function stagedTree() {
  return 10;
}

function skipsHooks() {
  return 11;
}

function addStaging() {
  return 12;
}

function headReflog() {
  return 13;
}

function reportNotice() {
  return 'old';
}
`;
const coverage = `- \`${loopPath}\`: \`pendingSkip\`, \`commitLandedSince\`, \`reviewVerdict\`, \`commitVerdict\`, \`gate\`, \`gateVerdicts\`, \`readGate\`, \`gateDecision\`, \`commitsIndex\`, \`copyRealIndex\`, \`stagedTree\`, \`skipsHooks\`, \`addStaging\`, \`headReflog\`.`;
const skill = (sync, bullet = coverage) => `# Model\n\n${bullet}\n\nSync blob: \`${sync}\`. Confirmed here.\n`;
const { LIM_MAIN_REMOTE, ...parentEnv } = process.env;
const run = (cwd, { env = {} } = {}) => spawnSync(process.execPath, [script, cwd], { encoding: 'utf8', env: { ...parentEnv, ...env } });

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'gate-sync-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  const write = (file, content) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), content);
  };
  const commitLoop = (content) => {
    write(loopPath, content);
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'change');
    return git('rev-parse', `HEAD:${loopPath}`);
  };
  git('init', '-q', '-b', 'main');
  const sync = commitLoop(loop);
  write(skillPath, skill(sync.slice(0, 7)));
  git('add', '-A');
  git('commit', '-q', '-m', 'pin');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { cwd, git, write, commitLoop, sync };
}

for (const [label, from, to, name] of [
  ['pendingSkip', '  return 1;', '  return 9;', 'pendingSkip'],
  ['commitLandedSince', '  return 2;', '  return 9;', 'commitLandedSince'],
  ['reviewVerdict', '  return 3;', '  return 9;', 'reviewVerdict'],
  ['commitVerdict', '  return 4;', '  return 9;', 'commitVerdict'],
  ['gate', '  return 5;', '  return 0;', 'gate'],
  ['gateVerdicts', '  return 6;', '  return 0;', 'gateVerdicts'],
  ['readGate', '  return 7;', '  return 0;', 'readGate'],
  ['gateDecision', '  return 8;', '  return 0;', 'gateDecision'],
  ['commitsIndex', '  return 9;', '  return 0;', 'commitsIndex'],
  ['copyRealIndex', '  return 14;', '  return 0;', 'copyRealIndex'],
  ['stagedTree', '  return 10;', '  return 0;', 'stagedTree'],
  ['skipsHooks', '  return 11;', '  return 0;', 'skipsHooks'],
  ['addStaging', '  return 12;', '  return 0;', 'addStaging'],
  ['headReflog', '  return 13;', '  return 0;', 'headReflog'],
]) {
  test(`an edit to ${label} fails`, (t) => {
    const { cwd, commitLoop } = fixture(t);
    commitLoop(loop.replace(from, to));
    const result = run(cwd);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, new RegExp(`changed since [0-9a-f]+: ${name}\\.`));
    assert.match(result.stderr, /node scripts\/check-gate-model\.mjs/);
  });
}

test('an edit to uncovered reportNotice passes and names it', (t) => {
  const { cwd, commitLoop } = fixture(t);
  commitLoop(loop.replace("return 'old';", "return 'new';"));
  const result = run(cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /no covered name touched/);
  assert.match(result.stdout, /reportNotice/);
});

test('a sync blob equal to the loop.mjs blob at HEAD passes with no drift', (t) => {
  const { cwd, sync } = fixture(t);
  const result = run(cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, `Gate-model sync OK (no covered loop.mjs drift since ${sync.slice(0, 7)}).\n`);
});

test('a pin to an intermediate branch blob fails before the squash', (t) => {
  const { cwd, git, write, commitLoop } = fixture(t);
  git('checkout', '-q', '-b', 'edit');
  const intermediate = commitLoop(loop.replace('  return 1;', '  return 8;'));
  write(skillPath, skill(intermediate.slice(0, 7)));
  git('add', '-A');
  git('commit', '-q', '-m', 'pin the intermediate blob');
  commitLoop(loop.replace('  return 1;', '  return 9;'));
  const result = run(cwd);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /neither the loop\.mjs blob at HEAD nor a loop\.mjs blob on origin\/main/);
});

test('a blob missing from a shallow clone exits 2 and says to fetch full history', (t) => {
  const { cwd, git, write, commitLoop, sync } = fixture(t);
  commitLoop(loop.replace("return 'old';", "return 'new';"));
  write(skillPath, skill(sync));
  git('add', '-A');
  git('commit', '-q', '-m', 'keep the old pin');
  const shallow = mkdtempSync(path.join(tmpdir(), 'gate-sync-shallow-'));
  t.after(() => rmSync(shallow, { recursive: true, force: true }));
  execFileSync('git', ['clone', '-q', '--depth', '1', pathToFileURL(cwd).href, shallow]);
  const result = run(shallow);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /shallow clone/);
  assert.match(result.stderr, /unshallow/);
});

test('this repository has no covered drift past its sync blob when the clone has full history', (t) => {
  if (execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root, encoding: 'utf8' }).trim() === 'true') {
    t.skip('shallow clone, such as the one-commit clone on the Windows CI job');
    return;
  }
  const result = run(root, { env: LIM_MAIN_REMOTE ? { LIM_MAIN_REMOTE } : {} });
  assert.equal(result.status, 0, result.stderr);
});

test('every covered name in the skill exists as a column-0 definition in loop.mjs', () => {
  const skillText = readFileSync(path.join(root, skillPath), 'utf8');
  const loopText = readFileSync(path.join(root, loopPath), 'utf8');
  const bullet = skillText.split(/\r?\n/).find((line) => line.startsWith(`- \`${loopPath}\`:`));
  assert.ok(bullet);
  const covered = [...bullet.matchAll(/`([^`]+)`/g)].map((match) => match[1]).filter((token) => token !== loopPath);
  const definitions = [
    /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/,
    /^(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=/,
  ];
  const defined = new Set();
  for (const line of loopText.split(/\r?\n/)) {
    for (const definition of definitions) {
      const name = definition.exec(line)?.[1];
      if (name) defined.add(name);
    }
  }
  assert.deepEqual(covered.filter((name) => !defined.has(name)), []);
});
