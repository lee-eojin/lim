#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareTrace, replayTrace, repositoryLoop } from './gate-model/replay.mjs';

const root = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));
const spec = readFileSync(path.join(root, 'scripts', 'gate-model', 'CommitGate.tla'), 'utf8');
const cfg = readFileSync(path.join(root, 'scripts', 'gate-model', 'CommitGate.cfg'), 'utf8');
const traces = JSON.parse(readFileSync(path.join(root, 'scripts', 'gate-model', 'traces.json'), 'utf8'));
const checker = path.join(root, 'scripts', 'check-gate-model.mjs');
const loopPath = repositoryLoop;
const loopSource = readFileSync(loopPath, 'utf8');

export const MUTATIONS = [
  {
    name: 'pendingSkip ignores commitLandedSince',
    invariant: 'SkipOnceConsumedOnceACommitLands',
    apply: (text) => text.replace('PendingSkip == skipFile /\\ skipFresh /\\ ~CommitLandedSince', 'PendingSkip == skipFile /\\ skipFresh'),
  },
  {
    name: 'decline consumes the skip',
    invariant: 'DeclinedSkipStillPending',
    apply: (text) => text.replace(
      '  /\\ declinedWithSkip\' = lastUsedSkip\n  /\\ checked\' = FALSE\n  /\\ cmd\' = [name |-> "decline"]\n  /\\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,',
      '  /\\ declinedWithSkip\' = lastUsedSkip\n  /\\ skipFile\' = FALSE\n  /\\ skipFresh\' = FALSE\n  /\\ checked\' = FALSE\n  /\\ cmd\' = [name |-> "decline"]\n  /\\ UNCHANGED <<gateOn, landedSinceSkip, skipRequested, skipConsumed,',
    ),
  },
  {
    name: 'reviewVerdict skips the HEAD deny',
    invariant: 'HeadMoveDeniesReuse',
    apply: (text) => text.replace('  ELSE IF HeadMoved THEN "deny"\n', ''),
  },
  {
    name: 'reviewVerdict skips the unreviewed-file deny',
    invariant: 'UnreviewedFileDenies',
    apply: (text) => text.replace('  ELSE IF Unreviewed THEN "deny"\n', '  ELSE IF Unreviewed THEN "ask"\n'),
  },
  {
    name: 'partial git add does not ask',
    invariant: 'PartialStageAsks',
    apply: (text) => text.replace('       ELSE IF stagedInCommand = "some" THEN "ask"\n', '       ELSE IF stagedInCommand = "some" THEN "deny"\n'),
  },
  {
    name: 'gate off still judges the commit',
    invariant: 'GateOffIgnoresCommit',
    apply: (text) => text.replace('  IF ~gateOn THEN "ignored"\n  ELSE CommitVerdict(skipOnce, stagedInCommand, noVerify)', '  IF ~gateOn THEN CommitVerdict(skipOnce, stagedInCommand, noVerify)\n  ELSE CommitVerdict(skipOnce, stagedInCommand, noVerify)'),
  },
  {
    name: 'reviewVerdict skips the staging check',
    invariant: 'StagedMismatchDenies',
    apply: (text) => text.replace(
      `    LET staged == StagedTree(stagedInCommand)
    IN IF Same(staged, reviewedTree) THEN "ask"
       ELSE IF stagedInCommand = "some" THEN "ask"
       ELSE IF Same(staged, head) THEN "ask"
       ELSE "deny"`,
      '    "ask"',
    ),
  },
  {
    name: 'commitVerdict turns deny into ask on --no-verify',
    invariant: 'NoVerifyKeepsDeny',
    apply: (text) => text.replace('  IN IF noVerify /\\ decision # "deny" THEN "ask" ELSE decision', '  IN IF noVerify THEN "ask" ELSE decision'),
  },
  {
    name: 'one skip covers a second commit in the same command',
    invariant: 'SkipCoversOnlyFirstCommit',
    apply: (text) => text.replace('      second == GateDecision(FALSE, "all", FALSE)', '      second == GateDecision(firstSkip, "all", FALSE)'),
  },
  {
    name: 'reset restores a consumed skip',
    invariant: 'SkipOnceConsumedOnceACommitLands',
    apply: (text) => text.replace(
      `  /\\ head' = prevHead
  /\\ IdleCheck
  /\\ cmd' = [name |-> "reset"]
  /\\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,`,
      `  /\\ head' = prevHead
  /\\ skipFile' = TRUE
  /\\ skipFresh' = TRUE
  /\\ landedSinceSkip' = FALSE
  /\\ IdleCheck
  /\\ cmd' = [name |-> "reset"]
  /\\ UNCHANGED <<gateOn, skipRequested, skipConsumed,`,
    ),
  },
  {
    name: 'gate --off keeps the skip file',
    invariant: 'GateOffClearsSkip',
    apply: (text) => text.replace(
      '  /\\ gateOn\' = FALSE\n  /\\ skipFile\' = FALSE\n  /\\ skipFresh\' = FALSE\n  /\\ gateBumpedAfterSkip\' = (gateBumpedAfterSkip \\/ skipFile)',
      '  /\\ gateOn\' = FALSE\n  /\\ skipFile\' = skipFile\n  /\\ skipFresh\' = skipFresh\n  /\\ gateBumpedAfterSkip\' = (gateBumpedAfterSkip \\/ skipFile)',
    ),
  },
  {
    name: 'pendingSkip ignores gateUpdatedAt',
    invariant: 'SkipHonorsGateOff',
    apply: (text) => text.replace('PendingSkip == skipFile /\\ skipFresh /\\ ~CommitLandedSince', 'PendingSkip == skipFile /\\ ~CommitLandedSince'),
  },
  {
    name: 're-edit of a reviewed file denies',
    invariant: 'ReviewedEditAsks',
    apply: (text) => text.replace('  ELSE IF ReviewedEdit THEN "ask"\n', '  ELSE IF ReviewedEdit THEN "deny"\n'),
  },
  {
    name: 'AddAllCommit uses the index',
    invariant: 'AddAllCommitUsesWork',
    apply: (text) => text.replace('AddAllCommit == Check("addAllCommit", "all", TRUE, FALSE, index)', 'AddAllCommit == Check("addAllCommit", "none", FALSE, FALSE, index)'),
  },
  {
    name: 'plain commit uses the working tree',
    invariant: 'PlainCommitUsesIndex',
    apply: (text) => text.replace('CheckPlain == Check("checkPlain", "none", FALSE, FALSE, index)', 'CheckPlain == Check("checkPlain", "all", TRUE, FALSE, index)'),
  },
  {
    name: 'commit -a uses the index',
    invariant: 'CommitAllUsesWork',
    apply: (text) => text.replace('CheckAll == Check("checkAll", "all", TRUE, FALSE, index)', 'CheckAll == Check("checkAll", "none", FALSE, FALSE, index)'),
  },
  {
    name: 'empty-index plain commit denies',
    invariant: 'EmptyIndexPlainCommitAsks',
    apply: (text) => text.replace('       ELSE IF Same(staged, head) THEN "ask"\n', '       ELSE IF Same(staged, head) THEN "deny"\n'),
  },
];

export const LOOP_MUTATIONS = [
  {
    name: 'commitsIndex treats a plain commit as all files',
    apply: (text) => text.replace('  return !takesWorkingFiles;', '  return false;'),
  },
  {
    name: 'commitsIndex treats commit -a as the index',
    apply: (text) => text.replace('  return !takesWorkingFiles;', '  return true;'),
  },
  {
    name: 'gateVerdicts judges a commit when the gate is off',
    apply: (text) => text.replace('      if (!gateSettings.enabled) continue;', '      if (false && !gateSettings.enabled) continue;'),
  },
  {
    name: 'pendingSkip ignores gateUpdatedAt',
    apply: (text) => text.replace(
      '  if (skip.requestedAt >= gateUpdatedAt && !commitLandedSince(repository.root, skip)) return true;',
      '  if (!commitLandedSince(repository.root, skip)) return true;',
    ),
  },
  {
    name: 'reviewVerdict drops the empty-index ask',
    apply: (text) => text.replace('    if (staged !== state.baseTree) {', '    if (true) {'),
  },
  {
    name: 'reviewVerdict denies a re-edit of a reviewed file',
    apply: (text) => text.replace(
      "    return verdict('ask', 'review-loop: reviewed files or checked rule drafts changed after the last review, for example fixes and rules chosen in the decision step. Commit them without another review?');",
      "    return verdict('deny', 'review-loop: reviewed files or checked rule drafts changed after the last review, for example fixes and rules chosen in the decision step. Commit them without another review?');",
    ),
  },
];

export function applyMutation(mutation, text = spec) {
  const next = mutation.apply(text);
  if (next === text) throw new Error(`mutation ${mutation.name} did not change CommitGate.tla`);
  return next;
}

export function applyLoopMutation(mutation, text = loopSource) {
  const next = mutation.apply(text);
  if (next === text) throw new Error(`mutation ${mutation.name} did not change loop.mjs`);
  return next;
}

function runChecker(folder, invariant) {
  return spawnSync(process.execPath, [checker, '--model', folder, '--invariant', invariant], {
    cwd: root, encoding: 'utf8',
  });
}

function tempFolder(prefix) {
  const folder = realpathSync.native(mkdtempSync(path.join(realpathSync.native(tmpdir()), prefix)));
  if (folder === root || folder.startsWith(`${root}${path.sep}`)) {
    rmSync(folder, { recursive: true, force: true });
    throw new Error(`${folder} is inside the repository`);
  }
  return folder;
}

function assertRepositoryLoopUnchanged() {
  if (readFileSync(loopPath, 'utf8') !== loopSource) throw new Error('repository loop.mjs changed');
}

async function replayAgainst(loopFile) {
  const mutated = realpathSync.native(loopFile);
  if (mutated === loopPath) throw new Error('mutation replay must not use the repository loop.mjs');
  for (const trace of traces.traces) {
    const folder = tempFolder('gate-loop-mutation-');
    try {
      const observed = await replayTrace(folder, trace.steps, { loopScript: mutated });
      const mismatch = compareTrace(trace.checks, observed);
      if (mismatch) return { trace: trace.name, mismatch };
    } catch (error) {
      return { trace: trace.name, mismatch: error.message };
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
  return null;
}

async function main() {
  if (process.argv.includes('--list')) {
    for (const mutation of MUTATIONS) console.log(`${mutation.invariant}\t${mutation.name}`);
    for (const mutation of LOOP_MUTATIONS) console.log(`loop.mjs\t${mutation.name}`);
    return;
  }
  let status = 0;
  for (const mutation of MUTATIONS) {
    const folder = tempFolder('gate-mutation-');
    try {
      writeFileSync(path.join(folder, 'CommitGate.tla'), applyMutation(mutation));
      writeFileSync(path.join(folder, 'CommitGate.cfg'), cfg);
      const result = runChecker(folder, mutation.invariant);
      const failed = result.status === 1 && new RegExp(`^FAIL ${mutation.invariant}\\b`, 'm').test(result.stdout);
      console.log(`${failed ? 'CAUGHT' : 'MISSED'} ${mutation.name} -> ${mutation.invariant}`);
      if (!failed) {
        status = 1;
        console.log(result.stdout);
        console.log(result.stderr);
      } else {
        for (const line of result.stdout.trim().split('\n')) console.log(`  ${line}`);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
  for (const mutation of LOOP_MUTATIONS) {
    const folder = tempFolder('gate-loop-src-');
    try {
      const mutated = path.join(folder, 'loop.mjs');
      writeFileSync(mutated, applyLoopMutation(mutation));
      assertRepositoryLoopUnchanged();
      const caught = await replayAgainst(mutated);
      assertRepositoryLoopUnchanged();
      console.log(`${caught ? 'CAUGHT' : 'MISSED'} ${mutation.name} -> loop.mjs`);
      if (!caught) status = 1;
      else console.log(`  ${caught.trace}: ${caught.mismatch}`);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
  assertRepositoryLoopUnchanged();
  process.exit(status);
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
