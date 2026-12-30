import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repositoryRoot = realpathSync.native(fileURLToPath(new URL('../..', import.meta.url)));
export const repositoryLoop = realpathSync.native(path.join(repositoryRoot, 'plugins', 'review-loop', 'skills', 'review-loop', 'scripts', 'loop.mjs'));

const CHECKS = {
  checkPlain: 'git commit -m x',
  checkAll: 'git commit -am x',
  partialAddCommit: 'git add src/a.js && git commit -m x',
  addAllCommit: 'git add -A && git commit -m x',
  noVerifyCommit: 'git commit --no-verify -m x',
  noVerifyAll: 'git commit -a --no-verify -m x',
  twoCommits: 'git commit -am one && git commit -am two',
};

function writeFiles(root, files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
}

function git(root, ...args) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function loop(loopScript, root, args, review) {
  const input = review === undefined ? '' : JSON.stringify(review);
  return JSON.parse(execFileSync(process.execPath, [loopScript, ...args], { cwd: root, input, encoding: 'utf8' }));
}

function decisionOf(result) {
  if (result == null) return 'ignored';
  return result.decision;
}

export function createRepository(root) {
  git(root, 'init', '-q');
  writeFiles(root, { 'src/a.js': 'export const a = 0;\n', 'src/b.js': 'export const b = 0;\n' });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  return { versions: { a: 0, b: 0 }, lastCmd: 'init' };
}

export async function loadGate(loopPath = repositoryLoop) {
  if (typeof loopPath !== 'string' || !path.isAbsolute(loopPath)) {
    throw new Error('loop.mjs path must be absolute');
  }
  const resolved = realpathSync.native(loopPath);
  return import(pathToFileURL(resolved).href);
}

export async function replayTrace(root, steps, { loopScript }) {
  const { gateDecision } = await loadGate(loopScript);
  const session = createRepository(root);
  const observed = [];
  for (const step of steps) {
    const name = typeof step === 'string' ? step : step.cmd;
    if (name === 'gateOn') loop(loopScript, root, ['gate', '--on']);
    else if (name === 'gateOff') loop(loopScript, root, ['gate', '--off']);
    else if (name === 'skipOnce') loop(loopScript, root, ['gate', '--skip-once']);
    else if (name === 'review') {
      const started = loop(loopScript, root, ['start']);
      if (started.status === 'nothing-to-review') throw new Error('review with nothing to review');
      loop(loopScript, root, ['record'], { findings: [] });
    } else if (name === 'editA' || name === 'editB') {
      const file = name === 'editA' ? 'a' : 'b';
      session.versions[file] += 1;
      writeFiles(root, { [`src/${file}.js`]: `export const ${file} = ${session.versions[file]};\n` });
    } else if (name === 'stageAll') git(root, 'add', '-A');
    else if (name === 'stagePartial') git(root, 'add', '--', 'src/a.js');
    else if (name === 'stageBase') git(root, 'restore', '--staged', '--', 'src/a.js', 'src/b.js');
    else if (CHECKS[name]) {
      const result = gateDecision({ cwd: root, command: CHECKS[name] });
      observed.push({ cmd: name, decision: decisionOf(result) });
      session.lastCmd = name;
    } else if (name === 'decline') {
      session.lastCmd = 'decline';
    } else if (name === 'land') {
      const command = CHECKS[session.lastCmd];
      if (!command) throw new Error(`land after ${session.lastCmd}`);
      if (session.lastCmd === 'partialAddCommit') git(root, 'add', '--', 'src/a.js');
      if (session.lastCmd === 'addAllCommit') git(root, 'add', '-A');
      if (session.lastCmd === 'checkAll' || session.lastCmd === 'noVerifyAll' || session.lastCmd === 'twoCommits') git(root, 'commit', '-qam', 'land');
      else if (session.lastCmd === 'noVerifyCommit') git(root, 'commit', '-qm', 'land', '--no-verify');
      else git(root, 'commit', '-qm', 'land');
    } else if (name === 'reset') git(root, 'reset', '-q', '--soft', 'HEAD~1');
    else throw new Error(`unknown step ${name}`);
  }
  return observed;
}

export function compareTrace(expected, observed) {
  if (expected.length !== observed.length) {
    return `expected ${expected.length} checks, replay saw ${observed.length}`;
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (expected[index].cmd !== observed[index].cmd || expected[index].decision !== observed[index].decision) {
      return `step ${index + 1} ${expected[index].cmd}: model ${expected[index].decision}, CLI ${observed[index].decision}`;
    }
  }
  return null;
}
