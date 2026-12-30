---
name: check-gate-model
description: Model-check review-loop's commit gate with TLA+ after any change to plugins/review-loop/skills/review-loop/scripts/loop.mjs that touches pendingSkip, commitLandedSince, reviewVerdict, commitVerdict, or gate. Use it also when a change edits scripts/gate-model/ or scripts/check-gate-model.mjs.
---

# Check the commit-gate model

**What it verifies.** A one-time skip is used up once a commit lands and stays pending when the prompt is declined. After HEAD moves, the gate does not reuse the last review. An unreviewed file denies the commit. A git add of some paths asks. When the gate is off, a commit is not judged.

**The harm.** A user commits unreviewed work, or a skip that should have been used up still lets a later commit through, because the gate's skip, HEAD, tree, or staging check took a path the unit tests did not write.

## Run it

```bash
node scripts/check-gate-model.mjs
```

It needs Java 11 or later. It downloads `.tools/tla2tools.jar` (TLA+ tools v1.7.4, sha256 checked, ignored by git) when missing, using the same pin as `scripts/check-loop-model.mjs`. It runs TLC once per invariant in `scripts/gate-model/CommitGate.cfg` in a temp folder and prints `PASS`, `FAIL` with a numbered list of gate steps, or `ERROR`. Exit 0 is all pass, 1 is a violation, 2 is a tool or modeling error.

- `--invariant <name>` runs one invariant.
- `--model <folder>` reads `CommitGate.tla` and `CommitGate.cfg` from another folder, for a mutation of the spec.

## Expected result at the sync blob

| Invariant | Gate path it checks | Result |
| --- | --- | --- |
| `SkipOnceConsumedOnceACommitLands` | `pendingSkip` after `commitLandedSince` | PASS, 800 distinct states |
| `DeclinedSkipStillPending` | a declined prompt leaves skip-once pending | PASS, 800 distinct states |
| `HeadMoveDeniesReuse` | `reviewVerdict` when `headTree !== state.baseTree` | PASS, 800 distinct states |
| `UnreviewedFileDenies` | `reviewVerdict` when a file outside the review changed | PASS, 800 distinct states |
| `PartialStageAsks` | `reviewVerdict` when `stagedInCommand` is `some` | PASS, 800 distinct states |
| `GateOffIgnoresCommit` | `gateVerdicts` when the gate is off | PASS, 800 distinct states |

`pendingSkip` ignores `commitLandedSince` fails `SkipOnceConsumedOnceACommitLands`. `reviewVerdict` skips the `headTree !== state.baseTree` deny fails `HeadMoveDeniesReuse`.

The shell parser is not modeled. Parser cases stay in `tests/review-loop/loop.test.mjs`.

## Read a result

- `ERROR` is a modeling or tool problem, not a bug in the gate. Typical causes are a TLA+ parse error or TLC running out of workers.
- `FAIL` lists one shortest sequence of steps. To decide whether the failure is real, replay the steps on the real CLI in a temp repo, the way the commit-gate tests in `tests/review-loop/loop.test.mjs` do. If the CLI reaches the same state, the bug is real. Report it with the numbered steps and do not weaken the invariant. If a step throws or ends in a different state, the action modeling that step is wrong. Fix that action.

## Update the model when a change is intended

- For `pendingSkip`, `commitLandedSince`, `reviewVerdict`, `commitVerdict`, or `gate`, edit the operator or action whose comment names it.
- If the property changes on purpose, change the invariant in `CommitGate.tla` and the table above, and say so in the pull request.
- After an edit, show the check failing on a broken copy of the spec, then passing on the real spec. Run `node --test tests/scripts/check-gate-model.test.mjs`. It skips the TLC run when Java or the jar is missing.

## Bounds and assumptions

- One skip, one landed commit, HEAD moved or not, one reviewed tree, one extra unreviewed file, staged match, base, partial, or other.
- A finished review has proof and no pending decisions. Those denials stay in the loop model.
- Delegation, push, `--no-verify` upgrading ask, and the command parser are out of this check, except `commitVerdict` still leaves a deny as deny when hooks are skipped.
- Each step runs alone. Two processes writing skip-once.json at once are out of scope.

## Not covered

The gate's command parser. `gate --skip-once` in a worktree other than the one that commits. Ambiguous folders. Aliases. Push. Cards and unfinished loops, which the loop model already denies. Report text. Liveness.

## Coverage record

- `plugins/review-loop/skills/review-loop/scripts/loop.mjs`: `pendingSkip`, `commitLandedSince`, `reviewVerdict`, `commitVerdict`, `gate`.
- `scripts/gate-model/CommitGate.tla`, `scripts/gate-model/CommitGate.cfg`, `scripts/check-gate-model.mjs`, `tests/scripts/check-gate-model.test.mjs`.

Sync blob: `f56f95f`. The model was last confirmed against this `loop.mjs` blob: `pendingSkip` drops the skip once `commitLandedSince` is true, `commitLandedSince` reads the reflog for a commit after the skip, `reviewVerdict` denies when HEAD moved or an unreviewed file changed and asks when a partial git add staged only some paths, `commitVerdict` keeps a deny when hooks are skipped, and `gate` writes or clears skip-once.

To see what changed in covered code since then, run `git diff f56f95f HEAD:plugins/review-loop/skills/review-loop/scripts/loop.mjs | grep '^@@'`. Git names the enclosing function in each hunk header. Move the sync blob forward only after you have read every changed covered function against its action and the check gives the expected result. Use `git rev-parse --short HEAD:plugins/review-loop/skills/review-loop/scripts/loop.mjs` for the new value, in the same pull request as the `loop.mjs` change. `node scripts/check-gate-model-sync.mjs` fails when a function in the coverage record changed after the sync blob. It also fails when the sync blob is neither the `loop.mjs` blob at HEAD nor a `loop.mjs` blob on `origin/main`: a squash merge keeps only the final files, so a blob from an earlier commit of the pull request is gone from `main` afterwards.
