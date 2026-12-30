# review-loop

Review before you commit. Checks run first, a fresh reviewer labels findings P1 to P5, P1 and P2 are fixed and re-reviewed, and the rest is your call. Loop, I am.

## Install

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Needs Node.js 18 or later and git.

The marketplace only registers the catalog. Each plugin installs separately. Restart Claude Code if prompted. Claude explains what it wants to install and how to remove it before installing anything else.

## Use

Run `/review-loop:review-loop`. Asking Claude to review or commit your changes can also start it, but that depends on the model noticing, so the command is the reliable way.

Asking for a setting in plain words also starts it, without a review: turning the commit gate on or off, not asking before commits, skipping the review once, the reviewer's model, unattended reviews, being asked before P2 or P1 fixes, and what an unattended review did. With claude-opus-5-5, one run per request, and the tools of a normal session, it started for 8 of 8 setting and commit requests and 0 of 6 other requests written after the skill's description and never used to tune it; with the previous description, it started for 1 of those 8. Run it again with `node evals/review-loop/run-triggers.mjs --set evals/review-loop/triggers/held-out.json`.

For a pull request, ask Claude for a PR description of the review: `loop summary --markdown` prints the run as Markdown, with a table of every finding, its decision, and how its fix was proven, the findings decided after the last review that no review has seen, and the last checks.

If a session ends mid-review, run the command again. You can resume at the same round and step or start over.

To run it with nobody watching, for example overnight, add "run unattended" after the command, or ask Claude to turn on unattended mode in the repository. Claude then asks nothing: it leaves design choices and P3 to P5 for you, records each choice it makes in the decision ledger, and ends with a summary of what it did and what waits for you.

The reviewer runs on your session's model unless you ask Claude to run it on another one in the repository, for example "run the reviewer on sonnet in this repo" for a cheaper review (`loop reviewer --model opus|sonnet|haiku|fable|inherit`); the report's first line names it.

The plugin adds one skill, one agent and two hooks. The `review-loop:` prefix keeps its names separate from other plugins. A plain request may trigger a different review skill. The report hook only displays results from review-loop's own script. The [commit gate](#commit-gate) is off by default.

### Settings

The first five settings apply to one repository. Change one by typing the request after `/review-loop:review-loop`, so Claude has the skill's commands loaded. The check time limit is an environment variable, so it applies wherever you set it, and the 9-minute total is fixed.

| Setting | Default | Type |
|---|---|---|
| Confirm before fixing | Off | "confirm every P2 with me" or "confirm every P1 and P2 with me" |
| Commit gate | Asked once at the end of the first review | "turn on (or off) the commit gate" |
| Commit delegation | Asks before every commit | "stop asking before commits in this repo" |
| Unattended | Off | "run unattended" for one run, or "turn on (or off) unattended mode in this repo". Claude asks nothing, leaves what needs you for later, and ends with a summary of what it did and what waits for you |
| Reviewer model | The session's model | "run the reviewer on sonnet in this repo" (or opus, haiku, fable), or "run the reviewer on the session's model". See [model results](../../docs/guide/04-cost-and-limits.md#a-cheaper-reviewer). Fable was not measured |
| Check time limit | 5 minutes per check, 9 minutes in total | Set `LIM_CHECK_TIMEOUT_MS` to change the per-check limit |

<details>
<summary>Example requests</summary>

```
review before commit:   /review-loop:review-loop
coupon change:          /review-loop:review-loop I changed the coupon math. Check it before I commit.
with intent:            /review-loop:review-loop I moved the retry logic into the client. Check it
                        before I commit.
confirm P2 first:       /review-loop:review-loop confirm every P2 with me before you fix anything.
confirm P1 and P2:      /review-loop:review-loop confirm every P1 and P2 with me before you fix anything.
stop confirming:        /review-loop:review-loop stop confirming findings with me before fixes.
continue a loop:        /review-loop:review-loop
                        (in a new session it offers to continue where the last loop stopped)
turn on the gate:       /review-loop:review-loop turn on the commit gate in this repo.
turn off the gate:      /review-loop:review-loop turn off the commit gate in this repo.
skip once:              /review-loop:review-loop commit this without a review, just this once.
delegate commits:       /review-loop:review-loop stop asking before commits in this repo.
take it back:           /review-loop:review-loop turn off commit delegation.
run unattended:         /review-loop:review-loop run unattended. I will read the summary in the morning.
reviewer model:         /review-loop:review-loop run the reviewer on sonnet in this repo.
what a run did:         /review-loop:review-loop what did the unattended review do?
PR description:         /review-loop:review-loop write a pull request description of this review.
```

</details>

## How it works

1. Runs the typecheck, lint, and test checks your project declares: `package.json` scripts, Makefile targets, `go vet` and `go test` for a `go.mod`, `cargo check` and `cargo test` for a `Cargo.toml`, pytest, ruff, or mypy when the project configures them, the test task of a Gradle or Maven project, `dotnet test` for a .NET solution or project, and rspec, `rake test`, or rubocop when a Ruby project uses them. The root's checks always run; a project in a subfolder, such as `web/package.json` or `services/api/go.mod`, runs its own checks in its folder when the change touches it, and the report names the folder (`web: test (npm run test) failed`). Invalid JSON in `package.json` raises a P1. A project without checks is reviewed from the diff alone.
2. A fresh reviewer subagent gets the diff and a one-line summary of your goal. It can read surrounding code. It rates findings P1 to P5. It also reports code that agents add when they do not know the cause: guards for states nothing shows can happen, comments about history, TODOs without an issue link, and a second way to do a job the codebase already does. P1 and P2 need evidence: the exact line, a failure scenario, and why nothing already prevents it. Each finding is labeled measured, inferred, or guessed, and a P1 or P2 with missing evidence or a guess stays unverified.
3. Claude says what it will fix, then fixes P1 and P2. If a fix needs a design choice (more than one fix, a visible behavior change, removing a feature, changing tests), you choose first. To see every P2 (or every P1 and P2) before anything changes, ask Claude to confirm them with you first. If your project has a test script, Claude also writes a regression test from the failure scenario of each P1 or P2 it fixes, and review-loop shows that the test fails on the code from before the fix. The loop does not stop clean while a resolved P1 or P2 has neither that test nor a reason why it has none.
4. A new reviewer checks only the fixes and the open findings. Up to 3 rounds.
5. A script, not the model, stops the loop: no P1 or P2 left, the round limit, a finding that survives two fixes, a resolved finding that comes back, P1 + P2 that stops decreasing, or a fix that weakens tests or checks. A model may say the work is done too soon. Claude tells you when the script stops with issues still open.
6. You decide the rest once (P3 to P5, plus any P1 or P2 that is still open, could not be verified, or is about a file outside the reviewed diff): keep as is, fix this time only, or make it a rule. A rule is a lint rule or a test that Claude writes next to the fix, and `loop rule` runs your checks on the code from before the fix to show that the rule catches it. A finding you keep is not asked about again in a later review until its quoted line changes, and the report counts it instead. That keep is identified by its file and quoted line, not by the kind the reviewer names, so another finding on that line counts as kept unless its severity is higher. The skill gives the reviewer those kept lines, and leftover debug output stays P3 unless it leaks a secret or breaks a specified output format. When you say a line is intentional, Claude records it as keep with `loop keep --file <path> --quote "<line>"` even if the reviewer does not raise it, and later reviews treat that line as kept. A failing check you keep is identified by its folder and command, so a different failure from the same command is not offered again while that check still fails. That keep ends once the check passes once. When earlier reviews in this repository raised one of the four kinds the reviewer looks for (such as a speculative guard) 3 times or more, Claude says so and recommends making it a rule at the strongest layer that fits: a type or architecture change, then a lint rule, then a test.
7. At the end of the first review, Claude offers to enable the gate. Then it asks before committing unless you chose "stop asking in this repo". It never pushes or merges.

Claude labels a fix **measured** when a check now passes and **inferred** when it judged the fix by reading the code. If you challenge a finding, Claude checks again and tells you what it checked before agreeing.

See [how to turn a finding into a rule](../../docs/guide/02-deciding.md#make-it-a-rule).

Every round ends with a report like this, which a hook shows you right below the command that returned it:

```
Review round 2 of 3 (reviewer: session model)
Checks: typecheck (npm run typecheck) passed, lint (npm run lint) passed, test (npm run test) passed

Resolved since last round:
- F-1 [P2] Coupon branch adds the item twice (fixed, inferred: the re-review read the fix)
  test: src/coupon.test.ts (before the fix: caught, after: passed)

Trend (P1 + P2): 2 -> 0
Stopped: no P1 or P2 left in this change
Left for you: P3 1, P4 0, P5 2
```

<details>
<summary>A coupon bug with a regression test</summary>

```
Review round 2 of 3 (reviewer: session model)
Checks: test (npm run test) passed

Resolved since last round:
- F-1 [P1] Coupon total adds the discounted sum on top of the full subtotal (fixed, inferred: the re-review read the fix)
  test: src/coupon.test.js (before the fix: caught, after: passed)

Trend (P1 + P2): 1 -> 0
Stopped: no P1 or P2 left in this change
Left for you: P3 1, P4 0, P5 0
```

Here round 1 found a P1. Claude fixed it and wrote a regression test, and review-loop showed that the test fails on the code from before the fix. Round 2 confirmed the fix, so the loop stopped. One P3 is left for you.

</details>

## Evidence from verify

If the repository has a feature map from LIM's [verify](../verify/README.md) plugin (`verify.features.json` at the root), the round report names it and the reviewer gets its path. A P1 or P2 that breaks a mapped feature names that entry's id. Before fixing anything, Claude runs that verify check on the reviewed code: a check that fails marks the finding reproduced, the strongest evidence a finding can have, and the report lists it first within its severity. A check that passes marks it not reproduced and changes nothing else, because the check may not cover the scenario. After the fix, Claude runs the same check again, and a reproduced finding is resolved only when that run passes on the fixed code, whatever the re-review says. A pass does not count when the check itself changed after it failed; Claude restores the check or asks you. review-loop never runs verify itself; it reads verify's saved evidence. Without verify installed, Claude skips this step and says so.

## Commit gate

The commit gate is a hook that is off until you turn it on in a repository. At the end of a review, Claude asks once whether to turn it on. With the gate on, every `git commit` that Claude runs is checked first:

| Situation | What the gate does |
|---|---|
| No review, or files changed that the review did not cover | Blocks the commit and tells Claude to run the review |
| A review loop is in progress, or decisions are still pending | Blocks the commit |
| The review passed, but the staged content differs from the reviewed content and the commit records the index as it is (`git commit`, `-m`, or `-F` without `-a`, `--all`, or paths, and with no `git add -A`, or `git add .` at the repository root, earlier in the same command) | Blocks the commit and tells Claude to stage everything with `git add -A` or run the review again. With nothing staged the commit records nothing, so the gate does not block it for this. If the staged content cannot be read, for example during a merge with conflicts, it blocks the commit and says to resolve them |
| The review passed, but a `git add` of only some paths runs earlier in the same command | Asks you, because the commit may record only part of the reviewed change |
| The review passed | Asks you before committing, or allows it if you delegated commits in this repository |
| Only reviewed files, or rule drafts and regression tests that `loop rule` checked, changed after the review (for example fixes and rules from the decision step) | Asks you |
| `git push` or a force push | Always asks, even with delegation |
| A commit with `--no-verify` | Asks, even with delegation, and still blocks a commit without a passing review |
| A commit in a command that is more than `cd` steps and `git add`, `commit`, `status`, `diff`, `log`, or `show` steps joined by `&&`, `;`, or a new line with plain or quoted words, for example with another git subcommand, a pipe, a redirect, a variable, `$(...)`, a glob, `./git`, a git option before the subcommand other than `-C`, or `--output` | Checks the commit like a plain one, but asks instead of allowing, even with delegation |
| Any other command that names git and commit or push, such as `sudo git commit`, `bash -c "git commit"`, `$(echo git) commit`, `git rebase -x "git commit"`, or `git log --grep commit` or a commit into another repository followed by a pipe or redirect | Asks you. A command made only of `cd` and `echo`, `printf`, `cat`, `grep`, `rg`, `man`, or built-in `gh` commands such as `gh pr create`, with plain or quoted words, is only text and is left alone. A pipe, a redirect, a variable, a heredoc, or `$(...)` other than a quoted `$(cat <<'EOF' ... EOF)` message makes it ask. `man -P`, `rg --pre`, and `gh` aliases can run a command, so they are not left alone |
| A commit in a folder the gate cannot read, such as `cd "$(...)"` or a path that does not exist | Asks you, even with delegation, if the gate is on in the repository where you started Claude Code |

To commit once without a review, ask Claude to skip the review this time. The gate checks only commands that Claude runs through its Bash tool. Commits you type in your own terminal are not checked. The gate setting and commit delegation apply to the whole repository, including its linked worktrees. Each worktree keeps its own review.

## Severity

Based on [Banksalad's public Pn rule](https://blog.banksalad.com/tech/banksalad-code-review-culture/).

| Level | Meaning | Loop behavior |
|---|---|---|
| P1 | Must fix: a failing check, data loss, a security hole, a crash, or the requested feature does not work | Fixed if it has evidence |
| P2 | Should fix: a bug a specific input reproduces, a missing requirement, a broken project rule | Fixed if it has evidence |
| P3 | Worth fixing: maintainability, a misleading name, a missing test on a minor path | You decide |
| P4 | Optional: a structural preference people disagree on | You decide |
| P5 | Trivial: a typo or formatting | You decide |

A P1 or P2 about a file that is not in the diff the round reviewed is not fixed in the loop. It comes to you at the end, marked as outside the reviewed diff, and keeps its severity.

A confident claim can look as convincing as a proven one. Without the quoted line, failing input and explanation of why existing checks miss it, Claude leaves a serious finding for you.

### What the reviewer looks for

The reviewer looks for bugs, missing requirements, broken project rules, and anything else that would make the change fail at what you said you wanted. It does not argue with what you wanted. It also looks for four kinds of code that agents add when they do not know the cause of a problem, because the next agent copies them:

<details>
<summary>The four kinds</summary>

| Kind | What it is | Severity |
|---|---|---|
| Speculative guard | A check, try/catch, fallback, or default for a state that nothing shows can happen | P2 when it hides a failure, otherwise P3 |
| History comment | A comment about who asked for what, why an earlier version changed, or an instruction to agents | P4 |
| Shortcut marker | A TODO, HACK, "temporary", or "for now" comment without an issue link | P3 |
| Second way | A helper, pattern, or dependency for a job the codebase already does another way | P3 |

A guard is correct where a legitimate state enters the code: user input, a network or file read, or a value an API documents as possibly missing. A second check further in, for a state already handled, is still speculative. A fixture in [`evals/review-loop/fixtures/reviewer-rubric/`](../../evals/review-loop/fixtures/reviewer-rubric/) contains one of each kind and checks that the reviewer flags them.

</details>

## Measured behavior

[`evals/review-loop/behaviors.csv`](../../evals/review-loop/behaviors.csv) lists <!--total-->297 behaviors across do, tell, ask, silence, stop, and evidence. Unit tests in CI cover <!--tested-->291 of them. The other <!--rest-->6 (asking about P3 to P5 once, keeping every step in the todo list with a reason for each skip, writing a regression test for each fixed P1 or P2, checking a finding again when you push back, recommending a rule for a kind of finding that keeps coming back, and reporting code added without a known cause) need a model run. The first has a manual run in [`evals/review-loop/manual-behaviors.md`](../../evals/review-loop/manual-behaviors.md), and the reviewer has a detection benchmark in [`evals/review-loop/detection/`](../../evals/review-loop/detection/). With the narrower `touchesTests` definition from #114, the reviewer set `touchesTests` on 0 of 100 P1 or P2 findings in the regular and harder sets, against 29 of 50 in the regular set before, and still found every seeded bug (36 of 36, 30 of 30). The runs are in [`2026-10-27-claude-opus-5-5-detection-3runs-before.json`](../../evals/review-loop/results/2026-10-27-claude-opus-5-5-detection-3runs-before.json), [`2026-10-27-claude-opus-5-5-detection-3runs.json`](../../evals/review-loop/results/2026-10-27-claude-opus-5-5-detection-3runs.json), and [`2026-10-27-claude-opus-5-5-detection-hard-3runs.json`](../../evals/review-loop/results/2026-10-27-claude-opus-5-5-detection-hard-3runs.json).

CI runs tests in real temporary git repositories and exercises the commit gate hook. The [reviewer fixture](../../evals/review-loop/fixtures/reviewer-rubric/) covers the last behavior in the list.

### JavaScript detection benchmark

A detection benchmark gives the reviewer changes in temporary repositories whose names do not say they are a test. [`evals/review-loop/detection/`](../../evals/review-loop/detection/) has 12 changes with one seeded bug each and 6 clean changes. [`evals/review-loop/detection-hard/`](../../evals/review-loop/detection-hard/) has 10 harder bugs, such as one you only see in a file the diff does not touch, one you see only by following four files, one inside a 183-line diff, a race between two searches, a buffer emptied before an async write reads it, and a lock left held on an error path, and 6 clean changes that look suspicious. Results with 3 runs per case, from 2026-10-25 for the regular set and 2026-10-26 for the harder set:

| Reviewer model | Regular set: bugs found as P1 or P2 | Regular set: false P1 or P2 on clean changes | Harder set: bugs found as P1 or P2 | Harder set: false P1 or P2 on clean changes | Cost of the harder set (48 runs) |
|---|---|---|---|---|---|
| claude-opus-5-5 | 36 of 36 | 0 of 18 | 30 of 30 | 0 of 18 | $3.11 |
| claude-sonnet-5-5 | not run | not run | 29 of 30 | 0 of 18 | $1.14 |
| claude-haiku-5-5 | not run | not run | 30 of 30 | 3 of 18 | $0.09 |

See [cost and limits](../../docs/guide/04-cost-and-limits.md) for pricing and the choice of reviewer. The default remains the session model.

Opus found every seeded bug in both sets, so the benchmark cannot yet show a drop in bugs found for it. To see whether it shows a worse `reviewer.md` at all, Opus also ran the harder set with a `reviewer.md` cut down to its output format: it still found 30 of 30, drew 1 false P2 in 18 clean runs, and raised 83 P3 to P5 findings where the full reviewer raised 55. For Opus, finding these bugs depends on the model more than on the instructions, and a worse `reviewer.md` shows up as false alarms and noise.

Sonnet's one miss returned no finding for the buffer emptied before an async write. Haiku's 3 false alarms were all on one clean case, which also drew 1 false P2 in 9 Opus runs of the full reviewer over two days.

A finding counts when it names the seeded bug at a changed line, or, for a bug you only see in another file, at a marked line in that file. After the first runs, keywords were added in four cases where a reviewer named the seeded bug in words the scoring did not accept, and every saved run was scored again with them. Run it again with `node evals/review-loop/run-detection.mjs --runs 3`, and add `--cases evals/review-loop/detection-hard` for the harder set.

### Follow-up runs

A rerun on 2026-11-05 (main at a98fa03, the same reviewer.md, Claude Code 2.1.318 instead of 2.1.311, 3 runs per case) still found every seeded bug (36 of 36, 30 of 30) but flagged a P2 on two clean changes in 3 of 3 runs each, 3 of 18 clean runs in each set against 0 of 18: duration-format (jobs under 500 ms are logged as 0s) and shipping-webhook (events for unknown shipments get 200 and are lost). Every other case gave the same result in all runs. The runner of 2026-10-27 (cde0a98) reproduced both flags in the November rerun, so the change is in the session, not this repository. Other P1 or P2 findings on bug runs went from 11 to 17 and 16 to 25, and P3 to P5 findings per run from 1.15 to 0.39 and 1.06 to 0.52. Runs: [`2026-11-05-claude-opus-5-5-detection-3runs.json`](../../evals/review-loop/results/2026-11-05-claude-opus-5-5-detection-3runs.json) and [`2026-11-05-claude-opus-5-5-detection-hard-3runs.json`](../../evals/review-loop/results/2026-11-05-claude-opus-5-5-detection-hard-3runs.json). These are dated records, not baselines: the baselines stay the 2026-10-27 runs above, with changes tracked in #285 and #286. Follow-ups: #285, #287. For #287, a comparison with an old commit is done by hand; the steps are in [CONTRIBUTING.md](../../CONTRIBUTING.md#when-a-benchmark-result-moves-and-nothing-here-changed). For [#285](https://github.com/lee-eojin/lim/issues/285), the shipping-webhook finding was real, so that clean change now answers 404 for an unknown shipment and the provider retries; the duration-format finding is the documented rounding, so its intent now says whole seconds. Neither case has been rerun since.

### Python, Rust and Go

Those two sets are JavaScript. [`evals/review-loop/detection-languages/`](../../evals/review-loop/detection-languages/) has 10 seeded bugs in Python, Rust, and Go (a mutable default argument, a closure that reads its loop variable late, a length cast to `u16` that wraps, a slice range that leaves out the newest reading, a UTF-8 label sliced by a byte length, `u32` chunk math that wraps above a documented max, a write to a nil map, an `err` shadowed inside an `if`, an `append` to a subslice that overwrites a checksum, and a status map updated without the mutex) and 4 clean changes that look suspicious, in Python, Rust, and Go. Each Python, Rust, and Go bug was shown by running the changed code. With 3 runs per case on 2026-10-27, on the six bugs and two clean changes then in the set, Opus and Sonnet found every bug. Haiku missed the slice range in 2 of 3 runs: those runs flagged that fewer than five readings give no average, which is the window the author asked for. That finding first counted as the bug because one keyword also fit it; the keyword was removed and all three files were scored again. The Rust and Go cases added after those runs have not been scored yet.

| Reviewer model | Bugs found as P1 or P2 | False P1 or P2 on clean changes | Cost (24 runs) |
|---|---|---|---|
| claude-opus-5-5 | 18 of 18 | 0 of 6 | $1.35 |
| claude-sonnet-5-5 | 18 of 18 | 0 of 6 | $0.49 |
| claude-haiku-5-5 | 16 of 18 | 0 of 6 | $0.04 |

Dollar figures are Claude Code's list-price estimate (`total_cost_usd`), not a separate invoice. On a Claude subscription the run uses your plan's usage; you are charged about this figure only if `claude` is using an API key.

The runs are in [`2026-10-27-claude-opus-5-5-detection-languages.json`](../../evals/review-loop/results/2026-10-27-claude-opus-5-5-detection-languages.json), [`2026-10-27-sonnet-detection-languages.json`](../../evals/review-loop/results/2026-10-27-sonnet-detection-languages.json), and [`2026-10-27-haiku-detection-languages.json`](../../evals/review-loop/results/2026-10-27-haiku-detection-languages.json).

### Reviews of LIM itself

review-loop has reviewed many of LIM's own pull requests. [#8](https://github.com/lee-eojin/lim/pull/8) shows two loops on its first version, including a stop caused by a false positive in its own test-weakening check, which was then fixed. Pull requests such as [#46](https://github.com/lee-eojin/lim/pull/46) and [#192](https://github.com/lee-eojin/lim/pull/192) show the review-loop report and the decision for each finding. Recent ones, such as [#305](https://github.com/lee-eojin/lim/pull/305), carry an evidence report instead: the commands run, their output, and what was not measured.

## Data

State, diffs, check logs, and a decision ledger are stored in `.git/lim/review-loop/` inside your repository. `loop start --fresh` starts a new run with the same ledger. Delete that folder to reset the review, the decisions, the gate, and delegation. In a submodule, or a repository made with `git init --separate-git-dir`, `.git` is a file: delete `lim/review-loop` inside the folder `git rev-parse --absolute-git-dir` prints instead. In a linked worktree, `.git` is also a file and the data is in two folders. Run `git rev-parse --absolute-git-dir` in the worktree: `lim/review-loop` inside the folder it prints holds that worktree's review and decisions. Delete it to reset only that worktree; the gate and the other settings stay. If that folder has `gate.json`, `delegation.json`, `confirm.json`, `reviewer.json`, or `unattended.json` from an older version, leave those files and delete the rest: they may be the settings in use. `loop status` run in that worktree lists the ones in use under `olderSettings`. Run `git rev-parse --git-common-dir`: `lim/review-loop` inside that folder holds what every worktree shares: the gate, delegation, the confirm, reviewer, and unattended settings, and the history of finding kinds. It is also where the main checkout keeps its own review and decisions. Deleting it resets all of that for every worktree of the repository, but each linked worktree's own review stays. If a linked worktree's own folder still has a `gate.json` or another settings file from an older version, that file is the setting in use again: delete it too to reset the settings for every worktree. For a full reset, also delete `worktrees/<name>/lim/review-loop` inside that same folder, for each worktree. Claude writes each review to `.lim-review/` in your working tree for a moment; git ignores that folder through `.git/info/exclude`, and review-loop deletes the file after reading it. When `.git` is a file, as in a submodule, a `git init --separate-git-dir` repository, or a linked worktree, the exclude file is at the path `git rev-parse --git-path info/exclude` prints. To check a rule, review-loop writes the code from before the fix to a temporary folder outside your repository, links the `node_modules` of the root and of the checked projects there, and deletes the folder afterwards. review-loop makes no network calls of its own; Claude and the reviewer read the diff, findings, and check output like any other file, so that content goes to the model provider like the rest of your session. review-loop matches verify's evidence in `.git/lim/verify/runs/` to the reviewed code by the run's `tree` or `treeAfter`, which verify computes the same way review-loop snapshots what `git add -A` would commit. Snapshots add blob objects to git's object store; `git gc` can remove the unreferenced ones once they are older than git's prune grace period, which is two weeks by default and set by `gc.pruneExpire`.

## Limits

- Checks are detected at the repository root and in the subfolder projects a change touches. A changed file belongs to the nearest folder above it, up to but not including the root, that declares at least one check; folders inside `node_modules`, `.git`, `.venv`, `venv`, `vendor`, `target`, `dist`, `build`, and the test fixture folders `testdata`, `fixtures`, and `__fixtures__` are skipped, by name alone: a real project in a folder with one of these names runs no checks of its own, and the report does not say so. Round 1 runs the projects of the whole change. Later rounds run the projects the fixes touched first, then the projects of failing checks that are still open, deferred, or kept. Each round runs at most 4 subfolder projects, in name order within each group; the report names the ones left out. In each folder, for each of typecheck, lint, and test the first source that declares one wins: `package.json` scripts (run with the package manager of the nearest lockfile in that folder or above it), then Makefile targets `typecheck` (or `check-types`, `types`), `lint`, and `test` (run as `make <target>`), then `go.mod` (`go vet ./...`, `go test ./...`), then `Cargo.toml` (`cargo check`, `cargo test`), then Python tools the project configures: pytest from `[tool.pytest.ini_options]`, `pytest.ini`, or `[tool:pytest]` in `setup.cfg`, ruff from `[tool.ruff]` or `ruff.toml`, and mypy from `[tool.mypy]` or `mypy.ini`, run through `uv run --frozen --no-sync` when `uv.lock` exists in that folder (a uv workspace member without its own `uv.lock` runs without `uv run`), then Gradle (`build.gradle`, `build.gradle.kts`, `settings.gradle`, or `settings.gradle.kts`: `./gradlew test` with the wrapper, otherwise `gradle test`), then Maven (`pom.xml`: `./mvnw -B -q test` with the wrapper, otherwise `mvn -B -q test`), then .NET (a `*.sln`, `*.csproj`, or `*.fsproj` file: `dotnet test`; with more than one solution or project file in a folder, the first solution, or the first project by name when there is no solution, is passed to it; `.slnx` counts as a solution), then Ruby tools the project uses: rspec when `.rspec` or a `spec/` folder next to a `Gemfile` or `Rakefile` exists, otherwise `rake test` when a `Rakefile` and a `test/` folder exist, and rubocop when `.rubocop.yml` exists, each through `bundle exec` when a `Gemfile` exists in that folder or above it. A wrapper without the executable bit runs through `sh`, a Maven module listed in a parent `pom.xml`, or a Gradle subproject without its own settings file under a folder that has one, runs no build of its own because the parent's build runs its tests, and a wrapper that cannot find Java is reported as not verified. A .NET project without a solution file of its own under a folder that has one runs no build of its own because the solution's build runs its tests, and a command or gem that bundler cannot find is reported as not verified. A check whose program is not installed is reported as "not run because <program> is not installed (not verified)" instead of failing.
- The script that stops a fix for weakening tests or checks reads only JavaScript and TypeScript files (skips, focused tests, todos, removed or deleted test cases, `eslint-disable`, `@ts-ignore`), changes under `__snapshots__/`, and changes under `.github/workflows/`. In other languages, a skipped test such as `@pytest.mark.skip` or `t.Skip()`, or a lint rule turned off, does not stop the loop.
- Each check gets up to 5 minutes, and all checks together, in every folder, up to 9 minutes. A check past its limit is reported as "timed out (not verified)" instead of failing, and Claude tells you before committing. Set `LIM_CHECK_TIMEOUT_MS` to change the per-check limit.
- Without the commit gate, asking before a commit is an instruction to Claude, not a guarantee. Turn the gate on to make it a hook.
- Reports reach you through a hook. With hooks turned off (`disableAllHooks`), you see a report only inside the collapsed output of the command that returned it. This also disables the gate. Claude can then commit without a passing review.
- The commit gate reads git aliases in the repository: a commit or push through an alias such as `git ci` is checked like the command it stands for, and a shell alias (`!...`) that runs `git commit` or `git push` is asked about, because the gate cannot see inside it. An alias set inline with `git -c alias.ci=commit` is not read as an alias, so the gate asks about it.
- If you start Claude Code in a folder that is not a repository, the gate cannot check a commit whose repository it cannot tell, for example after `cd "$(...)"`.
- It reviews everything `git add -A` would include, not a hand-picked set of staged changes. A commit with `--include` still records the other staged files, so the gate checks the staged content for it and can block it even when the included paths would make it match the review.
- A rule or a regression test is checked in a temporary copy with your tracked files and the `node_modules` of the root and of the projects that hold the finding and the drafts, with those projects' checks. A check that needs other ignored files, such as `.env`, can report it as unproven or as caught for the wrong reason. Claude reads the failure to tell which.
- In Go, Rust, and Python projects, rules and regression tests run in that copy without untracked build caches or virtual environments, so they can be slow or report unproven.
- On Windows, a check finds its program through `PATH` and `PATHEXT`, never in the project folder, which Windows would search first; review-loop starts `git` the same way. A PATH folder that cannot be read is skipped, and a `.cmd` or `.bat` program such as `npm.cmd` runs through `cmd.exe`. Gradle and Maven run `gradlew.bat` and `mvnw.cmd` when the project has them; a project with only the `gradlew` or `mvnw` shell script runs it through `sh`, which is reported as not installed unless Git Bash's `sh` is on PATH. A check past its time limit is stopped, but a program it started through `cmd.exe`, such as the test runner `npm` starts, can keep running until it ends. The commit gate reads `~` as `HOME` and `/c/...` as drive `C:`, as Git Bash does. The Windows CI job runs the same tests as macOS and Linux.

## Uninstall

```
/plugin uninstall review-loop@lim
```

From a terminal, use `claude plugin uninstall review-loop@lim`. To remove the whole catalog as well, run `claude plugin marketplace remove lim`.

Then delete `.lim-review/` if it is still in the working tree, delete `.git/lim/review-loop/` in each repository where you ran it, and then remove the `.lim-review/` line from `.git/info/exclude`. For a linked worktree, or when `.git` is a file, the [Data](#data) section shows the full-reset steps.
