import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { describeTrace, readConfig, tlcCommand } from '../../scripts/check-gate-model.mjs';
import { TLA_TOOLS } from '../../scripts/check-loop-model.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const script = path.join(root, 'scripts', 'check-gate-model.mjs');

test('CommitGate.cfg names the invariants the script checks', () => {
  const config = readConfig(readFileSync(path.join(root, 'scripts', 'gate-model', 'CommitGate.cfg'), 'utf8'));
  assert.deepEqual(config.invariants, [
    'SkipOnceConsumedOnceACommitLands',
    'DeclinedSkipStillPending',
    'HeadMoveDeniesReuse',
    'UnreviewedFileDenies',
    'PartialStageAsks',
    'StagedMismatchDenies',
    'NoVerifyKeepsDeny',
    'SkipCoversOnlyFirstCommit',
    'GateOffClearsSkip',
    'SkipHonorsGateOff',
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
    { cmd: { name: 'init' }, gateOn: false, skipFile: false, skipFresh: false, landedSinceSkip: false, skipConsumed: false, headMoved: false, work: ['a'], index: [], lastDecision: 'none' },
    { cmd: { name: 'gateOn' }, gateOn: true, skipFile: false, skipFresh: false, landedSinceSkip: false, skipConsumed: false, headMoved: false, work: ['a'], index: [], lastDecision: 'none' },
    { cmd: { name: 'skipOnce' }, gateOn: true, skipFile: true, skipFresh: true, landedSinceSkip: false, skipConsumed: false, headMoved: false, work: ['a'], index: [], lastDecision: 'none' },
    { cmd: { name: 'checkPlain' }, gateOn: true, skipFile: true, skipFresh: true, landedSinceSkip: false, skipConsumed: false, headMoved: false, work: ['a'], index: [], lastDecision: 'ask' },
    { cmd: { name: 'land' }, gateOn: true, skipFile: true, skipFresh: true, landedSinceSkip: true, skipConsumed: true, headMoved: true, work: ['a'], index: [], lastDecision: 'ask' },
  ];
  assert.deepEqual(describeTrace(trace, 'SkipOnceConsumedOnceACommitLands'), [
    '1. gate --on. Now gate on, no skip, HEAD at the review, work {a}, index {}, last none.',
    '2. gate --skip-once. Now gate on, skip pending, HEAD at the review, work {a}, index {}, last none.',
    '3. git commit (index). Now gate on, skip pending, HEAD at the review, work {a}, index {}, last ask.',
    '4. the commit lands. Now gate on, skip file still present after a commit landed, HEAD moved, work {a}, index {}, last ask.',
    'Broken: a commit landed after skip-once, and pendingSkip still treats the skip as pending.',
  ]);
});

const javaMissing = spawnSync('java', ['-version']).status !== 0;
const skipModelRun = (javaMissing && 'needs java') || (!existsSync(TLA_TOOLS.path) && 'needs .tools/tla2tools.jar, which node scripts/check-gate-model.mjs downloads');

test('the gate model check passes on the real spec', { skip: skipModelRun }, () => {
  const onSpec = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
  assert.equal(onSpec.status, 0, onSpec.stdout + onSpec.stderr);
  assert.match(onSpec.stdout, /^PASS SkipOnceConsumedOnceACommitLands/m);
  assert.match(onSpec.stdout, /^PASS StagedMismatchDenies/m);
});

test('each of the 11 gate-model mutations fails its named invariant', { skip: skipModelRun }, () => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'check-gate-model-mutations.mjs')], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal([...result.stdout.matchAll(/^CAUGHT /gm)].length, 11);
  assert.doesNotMatch(result.stdout, /^MISSED /m);
});
