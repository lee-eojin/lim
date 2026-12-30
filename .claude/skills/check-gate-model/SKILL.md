---
name: check-gate-model
description: Model-check review-loop's commit gate with TLA+ after any change to plugins/review-loop/skills/review-loop/scripts/loop.mjs that touches pendingSkip, commitLandedSince, reviewVerdict, commitVerdict, gate, gateVerdicts, readGate, gateDecision, or commitsIndex. Use it also when a change edits scripts/gate-model/ or scripts/check-gate-model.mjs.
---

# Check the commit-gate model

**What it verifies.** A one-time skip is used up once a commit lands and stays pending when the prompt is declined. After HEAD moves, the gate does not reuse the last review. An unreviewed file denies the commit. A git add of some paths asks. A staged tree that differs from the review denies a plain commit. `--no-verify` leaves a deny as deny. One skip covers only the first commit in a command. `gate --off` drops the skip. When the gate is off, a commit is not judged.

**The harm.** A user commits unreviewed work, or a skip that should have been used up still lets a later commit through, because the gate's skip, HEAD, tree, or staging check took a path the unit tests did not write.

## Run it

```bash
node scripts/check-gate-model.mjs
node scripts/check-gate-model-mutations.mjs
```

It needs Java 11 or later. It downloads `.tools/tla2tools.jar` (TLA+ tools v1.7.4, sha256 checked, ignored by git) when missing, using the same pin as `scripts/check-loop-model.mjs`. It runs TLC once per invariant in `scripts/gate-model/CommitGate.cfg` in a temp folder and prints `PASS`, `FAIL` with a numbered list of gate steps, or `ERROR`. Exit 0 is all pass, 1 is a violation, 2 is a tool or modeling error.

- `--invariant <name>` runs one invariant.
- `--model <folder>` reads `CommitGate.tla` and `CommitGate.cfg` from another folder, for a mutation of the spec.
- `node scripts/check-gate-model-mutations.mjs` applies the 11 mutations below to a temp copy of the spec and expects each to fail its named invariant.

## Expected result at the sync blob

| Invariant | Gate path it checks | Result |
| --- | --- | --- |
| `SkipOnceConsumedOnceACommitLands` | `pendingSkip` after `commitLandedSince`, including reset | PASS, 10107 distinct states |
| `DeclinedSkipStillPending` | a declined prompt leaves skip-once pending | PASS, 10107 distinct states |
| `HeadMoveDeniesReuse` | `reviewVerdict` when `headTree !== state.baseTree` | PASS, 10107 distinct states |
| `UnreviewedFileDenies` | `reviewVerdict` when a file outside the review changed | PASS, 10107 distinct states |
| `PartialStageAsks` | `reviewVerdict` when `stagedInCommand` is `some` | PASS, 10107 distinct states |
| `StagedMismatchDenies` | a plain commit whose staged tree differs from the review | PASS, 10107 distinct states |
| `NoVerifyKeepsDeny` | `commitVerdict` leaves deny as deny with `--no-verify` | PASS, 10107 distinct states |
| `SkipCoversOnlyFirstCommit` | `gateVerdicts` uses skip on the first commit only | PASS, 10107 distinct states |
| `GateOffClearsSkip` | `gate --off` removes skip-once | PASS, 10107 distinct states |
| `SkipHonorsGateOff` | `pendingSkip` honors `gateUpdatedAt` after `gate --off` | PASS, 10107 distinct states |
| `GateOffIgnoresCommit` | `gateVerdicts` when the gate is off | PASS, 10107 distinct states |

Mutations that must fail:

| Mutation | Invariant |
| --- | --- |
| `pendingSkip` ignores `commitLandedSince` | `SkipOnceConsumedOnceACommitLands` |
| decline consumes the skip | `DeclinedSkipStillPending` |
| `reviewVerdict` skips the HEAD deny | `HeadMoveDeniesReuse` |
| `reviewVerdict` skips the unreviewed-file deny | `UnreviewedFileDenies` |
| partial git add does not ask | `PartialStageAsks` |
| gate off still judges the commit | `GateOffIgnoresCommit` |
| `reviewVerdict` skips the staging check | `StagedMismatchDenies` |
| `commitVerdict` turns deny into ask on `--no-verify` | `NoVerifyKeepsDeny` |
| one skip covers a second commit in the same command | `SkipCoversOnlyFirstCommit` |
| reset restores a consumed skip | `SkipOnceConsumedOnceACommitLands` |
| `gate --off` keeps the skip file and `pendingSkip` ignores `gateUpdatedAt` | `SkipHonorsGateOff` |

The shell parser is not modeled. Parser cases stay in `tests/review-loop/loop.test.mjs`. `tests/scripts/check-gate-model.cli.test.mjs` runs the real `loop.mjs` gate for each invariant scenario, including a later review after `git add -A` and an edit of a second file.

## Read a result

- `ERROR` is a modeling or tool problem, not a bug in the gate. Typical causes are a TLA+ parse error or TLC running out of workers.
- `FAIL` lists one shortest sequence of steps. To decide whether the failure is real, replay the steps on the real CLI in a temp repo, the way `tests/scripts/check-gate-model.cli.test.mjs` does. If the CLI reaches the same state, the bug is real. Report it with the numbered steps and do not weaken the invariant. If a step throws or ends in a different state, the action modeling that step is wrong. Fix that action.

## Update the model when a change is intended

- For a covered function, edit the operator or action whose comment names it.
- If the property changes on purpose, change the invariant in `CommitGate.tla` and the table above, and say so in the pull request.
- After an edit, run `node scripts/check-gate-model-mutations.mjs` and `node --test tests/scripts/check-gate-model.test.mjs tests/scripts/check-gate-model.cli.test.mjs`. The TLC tests skip when Java or the jar is missing.

## Bounds and assumptions

- Two files, one skip, one landed commit, HEAD moved or not, working tree, index, and reviewed tree as sets of those files.
- A finished review has proof and no pending decisions. Those denials stay in the loop model.
- Delegation, push, and the command parser are out of this check, except `commitVerdict` still leaves a deny as deny when hooks are skipped.
- Each step runs alone. Two processes writing skip-once.json at once are out of scope.

## Not covered

The gate's command parser. `gate --skip-once` in a worktree other than the one that commits. Ambiguous folders. Aliases. Push. Cards and unfinished loops, which the loop model already denies. Report text. Liveness.

## Coverage record

- `plugins/review-loop/skills/review-loop/scripts/loop.mjs`: `pendingSkip`, `commitLandedSince`, `reviewVerdict`, `commitVerdict`, `gate`, `gateVerdicts`, `readGate`, `gateDecision`, `commitsIndex`.
- `scripts/gate-model/CommitGate.tla`, `scripts/gate-model/CommitGate.cfg`, `scripts/check-gate-model.mjs`, `scripts/check-gate-model-mutations.mjs`, `tests/scripts/check-gate-model.test.mjs`, `tests/scripts/check-gate-model.cli.test.mjs`.

Sync blob: `f56f95f`. The model was last confirmed against this `loop.mjs` blob: `pendingSkip` drops the skip once `commitLandedSince` is true or `requestedAt` is before `gateUpdatedAt`, `readGate` passes `enabled` and `updatedAt`, `reviewVerdict` denies when HEAD moved, an unreviewed file changed, or the staged tree differs from the review, `commitVerdict` uses `commitsIndex` and keeps a deny when hooks are skipped, `gate` writes or clears skip-once, `gateVerdicts` ignores a disabled gate and uses skip on the first commit only, and `gateDecision` returns that verdict.

To see what changed in covered code since then, run `git diff f56f95f HEAD:plugins/review-loop/skills/review-loop/scripts/loop.mjs | grep '^@@'`. Git names the enclosing function in each hunk header. Move the sync blob forward only after you have read every changed covered function against its action and the check gives the expected result. Use `git rev-parse --short HEAD:plugins/review-loop/skills/review-loop/scripts/loop.mjs` for the new value, in the same pull request as the `loop.mjs` change. `node scripts/check-gate-model-sync.mjs` fails when a function in the coverage record changed after the sync blob. It also fails when the sync blob is neither the `loop.mjs` blob at HEAD nor a `loop.mjs` blob on `origin/main`: a squash merge keeps only the final files, so a blob from an earlier commit of the pull request is gone from `main` afterwards.
