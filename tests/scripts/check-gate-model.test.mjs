import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { describeTrace, readConfig, tlcCommand } from '../../scripts/check-gate-model.mjs';
import { TLA_TOOLS } from '../../scripts/check-loop-model.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const script = path.join(root, 'scripts', 'check-gate-model.mjs');
const spec = path.join(root, 'scripts', 'gate-model', 'CommitGate.tla');

test('CommitGate.cfg names the invariants the script checks', () => {
  const config = readConfig(readFileSync(path.join(root, 'scripts', 'gate-model', 'CommitGate.cfg'), 'utf8'));
  assert.deepEqual(config.invariants, [
    'SkipOnceConsumedOnceACommitLands',
    'DeclinedSkipStillPending',
    'HeadMoveDeniesReuse',
    'UnreviewedFileDenies',
    'PartialStageAsks',
    'GateOffIgnoresCommit',
  ]);
});

test('each TLC run unpacks standard modules into its own temp folder inside the work folder', () => {
  const folder = path.join('work', 'gate-model');
  const runs = ['SkipOnceConsumedOnceACommitLands.cfg', 'HeadMoveDeniesReuse.cfg'].flatMap((config) => [1, 4].map((workers) =>
    tlcCommand('tla2tools.jar', folder, path.join(folder, config), workers, { TMPDIR: '/tmp' })));
  assert.equal(new Set(runs.map((run) => run.env.TMPDIR)).size, runs.length);
  for (const run of runs) {
    assert.equal(run.env.TMPDIR, run.tempFolder);
    assert.ok(run.tempFolder.startsWith(folder + path.sep));
    assert.ok(run.args.includes(`-Djava.io.tmpdir=${run.tempFolder}`));
    assert.ok(run.args.includes('CommitGate'));
  }
});

test('a TLC counterexample reads as the gate steps that produce it', () => {
  const trace = [
    { cmd: { name: 'init' }, gateOn: false, skipFile: false, landedSinceSkip: false, headMoved: false, work: 'unreviewed', staged: 'base', lastDecision: 'none' },
    { cmd: { name: 'gateOn' }, gateOn: true, skipFile: false, landedSinceSkip: false, headMoved: false, work: 'unreviewed', staged: 'base', lastDecision: 'none' },
    { cmd: { name: 'skipOnce' }, gateOn: true, skipFile: true, landedSinceSkip: false, headMoved: false, work: 'unreviewed', staged: 'base', lastDecision: 'none' },
    { cmd: { name: 'checkPlain' }, gateOn: true, skipFile: true, landedSinceSkip: false, headMoved: false, work: 'unreviewed', staged: 'base', lastDecision: 'ask' },
    { cmd: { name: 'land' }, gateOn: true, skipFile: true, landedSinceSkip: true, headMoved: true, work: 'match', staged: 'match', lastDecision: 'ask' },
  ];
  assert.deepEqual(describeTrace(trace, 'SkipOnceConsumedOnceACommitLands'), [
    '1. gate --on. Now gate on, no skip, HEAD at the review, work unreviewed, staged base, last none.',
    '2. gate --skip-once. Now gate on, skip pending, HEAD at the review, work unreviewed, staged base, last none.',
    '3. git commit (index). Now gate on, skip pending, HEAD at the review, work unreviewed, staged base, last ask.',
    '4. the commit lands. Now gate on, skip file still present after a commit landed, HEAD moved, work match, staged match, last ask.',
    'Broken: a commit landed after skip-once, and pendingSkip still treats the skip as pending.',
  ]);
});

const javaMissing = spawnSync('java', ['-version']).status !== 0;
const skipModelRun = (javaMissing && 'needs java') || (!existsSync(TLA_TOOLS.path) && 'needs .tools/tla2tools.jar, which node scripts/check-gate-model.mjs downloads');

test('the gate model check passes on the real spec and fails the two named mutations', { skip: skipModelRun }, () => {
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
  const onSpec = run();
  assert.equal(onSpec.status, 0, onSpec.stdout + onSpec.stderr);
  assert.match(onSpec.stdout, /^PASS SkipOnceConsumedOnceACommitLands/m);
  assert.match(onSpec.stdout, /^PASS HeadMoveDeniesReuse/m);

  const source = readFileSync(spec, 'utf8');
  const folder = mkdtempSync(path.join(tmpdir(), 'gate-model-mutation-'));
  try {
    writeFileSync(path.join(folder, 'CommitGate.cfg'), readFileSync(path.join(root, 'scripts', 'gate-model', 'CommitGate.cfg')));
    writeFileSync(path.join(folder, 'CommitGate.tla'), source.replace('PendingSkip == skipFile /\\ ~CommitLandedSince', 'PendingSkip == skipFile'));
    const skipMutant = run('--model', folder, '--invariant', 'SkipOnceConsumedOnceACommitLands');
    assert.equal(skipMutant.status, 1, skipMutant.stdout + skipMutant.stderr);
    assert.match(skipMutant.stdout, /^FAIL SkipOnceConsumedOnceACommitLands/m);

    writeFileSync(path.join(folder, 'CommitGate.tla'), source.replace('  ELSE IF headMoved THEN "deny"\n', ''));
    const headMutant = run('--model', folder, '--invariant', 'HeadMoveDeniesReuse');
    assert.equal(headMutant.status, 1, headMutant.stdout + headMutant.stderr);
    assert.match(headMutant.stdout, /^FAIL HeadMoveDeniesReuse/m);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
