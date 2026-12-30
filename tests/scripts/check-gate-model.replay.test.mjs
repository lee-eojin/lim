import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareTrace, loadGate, replayTrace, repositoryLoop } from '../../scripts/gate-model/replay.mjs';
import { temporaryFolder } from '../temp-folders.mjs';

const root = realpathSync.native(fileURLToPath(new URL('../..', import.meta.url)));
const loopScript = repositoryLoop;
const traces = JSON.parse(readFileSync(path.join(root, 'scripts', 'gate-model', 'traces.json'), 'utf8'));
const tlc15 = traces.traces.find((trace) => trace.name === 'tlc-15');

function loopHash() {
  return createHash('sha256').update(readFileSync(loopScript)).digest('hex');
}

function mutatedLoopSource() {
  const source = readFileSync(loopScript, 'utf8');
  const next = source.replace('  return !takesWorkingFiles;', '  return false;');
  if (next === source) throw new Error('commitsIndex mutation did not change loop.mjs');
  return next;
}

async function replayTlc15() {
  const folder = temporaryFolder('gate-replay-');
  const observed = await replayTrace(folder, tlc15.steps, { loopScript });
  return compareTrace(tlc15.checks, observed);
}

function runMutations() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'check-gate-model-mutations.mjs')], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('each committed TLC trace matches the real loop.mjs gate', async () => {
  assert.equal(traces.traces.length, 300);
  assert.equal(path.isAbsolute(loopScript), true);
  assert.equal(loopScript, realpathSync.native(loopScript));
  const { gateDecision } = await loadGate(loopScript);
  assert.equal(typeof gateDecision, 'function');
  for (const trace of traces.traces) {
    const folder = temporaryFolder('gate-replay-');
    const observed = await replayTrace(folder, trace.steps, { loopScript });
    assert.equal(compareTrace(trace.checks, observed), null, `${trace.name}: ${trace.steps.join(' ')}`);
  }
});

test('replay still matches tlc-15 when cwd holds a mutated loop.mjs', async () => {
  const cwd = temporaryFolder('gate-mut-cwd-');
  writeFileSync(path.join(cwd, 'loop.mjs'), mutatedLoopSource());
  const previous = process.cwd();
  process.chdir(cwd);
  try {
    await assert.rejects(() => loadGate('loop.mjs'), /absolute/);
    const loaded = await loadGate(loopScript);
    const folder = temporaryFolder('gate-replay-');
    const observed = await replayTrace(folder, tlc15.steps, { loopScript });
    assert.equal(compareTrace(tlc15.checks, observed), null);
    assert.equal(typeof loaded.gateDecision, 'function');
    assert.equal(await replayTlc15(), null);
  } finally {
    process.chdir(previous);
  }
});

test('mutation run leaves the repository loop.mjs unchanged while replay still matches', async () => {
  const before = loopHash();
  const mutations = runMutations();
  assert.equal(await replayTlc15(), null);
  assert.equal(loopHash(), before);
  const result = await mutations;
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(await replayTlc15(), null);
  assert.equal(loopHash(), before);
  const copies = readdirSync(root, { recursive: true })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => file.endsWith('loop.mjs'));
  assert.deepEqual(copies, ['plugins/review-loop/skills/review-loop/scripts/loop.mjs']);
  assert.equal(loopScript.startsWith(`${root}${path.sep}`), true);
});
