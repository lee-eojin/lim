#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const spec = readFileSync(path.join(root, 'scripts', 'gate-model', 'CommitGate.tla'), 'utf8');
const cfg = readFileSync(path.join(root, 'scripts', 'gate-model', 'CommitGate.cfg'), 'utf8');
const checker = path.join(root, 'scripts', 'check-gate-model.mjs');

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
    apply: (text) => text.replace('  ELSE IF headMoved THEN "deny"\n', ''),
  },
  {
    name: 'reviewVerdict skips the unreviewed-file deny',
    invariant: 'UnreviewedFileDenies',
    apply: (text) => text.replace('         IF ~(work \\subseteq reviewedTree) THEN "deny" ELSE "ask"', '         IF ~(work \\subseteq reviewedTree) THEN "ask" ELSE "ask"'),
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
      `  ELSE
    LET stagedTree == IF stagedInCommand = "all" THEN reviewedTree ELSE index
    IN IF stagedTree = reviewedTree THEN "ask"
       ELSE IF stagedInCommand = "some" THEN "ask"
       ELSE IF stagedTree = {} THEN "ask"
       ELSE "deny"`,
      '  ELSE "ask"',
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
      `  /\\ headMoved' = FALSE
  /\\ work' = {"a"}
  /\\ index' = {}
  /\\ IdleCheck
  /\\ cmd' = [name |-> "reset"]
  /\\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,`,
      `  /\\ headMoved' = FALSE
  /\\ work' = {"a"}
  /\\ index' = {}
  /\\ skipFile' = TRUE
  /\\ skipFresh' = TRUE
  /\\ landedSinceSkip' = FALSE
  /\\ IdleCheck
  /\\ cmd' = [name |-> "reset"]
  /\\ UNCHANGED <<gateOn, skipRequested, skipConsumed,`,
    ),
  },
  {
    name: 'gate --off keeps the skip file and pendingSkip ignores gateUpdatedAt',
    invariant: 'SkipHonorsGateOff',
    apply: (text) => text
      .replace('PendingSkip == skipFile /\\ skipFresh /\\ ~CommitLandedSince', 'PendingSkip == skipFile /\\ ~CommitLandedSince')
      .replace('  /\\ skipFile\' = FALSE\n  /\\ skipFresh\' = FALSE\n  /\\ gateBumpedAfterSkip\' = (gateBumpedAfterSkip \\/ skipFile)', '  /\\ skipFile\' = skipFile\n  /\\ skipFresh\' = skipFresh\n  /\\ gateBumpedAfterSkip\' = (gateBumpedAfterSkip \\/ skipFile)'),
  },
];

export function applyMutation(mutation, text = spec) {
  const next = mutation.apply(text);
  if (next === text) throw new Error(`mutation ${mutation.name} did not change CommitGate.tla`);
  return next;
}

function runChecker(folder, invariant) {
  return spawnSync(process.execPath, [checker, '--model', folder, '--invariant', invariant], {
    cwd: root, encoding: 'utf8',
  });
}

function main() {
  if (process.argv.includes('--list')) {
    for (const mutation of MUTATIONS) console.log(`${mutation.invariant}\t${mutation.name}`);
    return;
  }
  let status = 0;
  for (const mutation of MUTATIONS) {
    const folder = mkdtempSync(path.join(tmpdir(), 'gate-mutation-'));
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

if (isEntryPoint()) main();
