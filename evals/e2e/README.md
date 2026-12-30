# End-to-end sessions

Unit tests and benchmarks prove the scripts. These runs prove the skills: each scenario is a whole headless Claude Code session (two for `keep-next-review` and `declared-keep-next-review`) that should follow a skill from the first request to the last report, and the runner checks what the session actually did.

```bash
node evals/e2e/run-sessions.mjs                          # all eight scenarios; keep-next-review and declared-keep-next-review run two sessions, the others one
node evals/e2e/run-sessions.mjs --scenario failing-check --keep
```

It uses your Claude account. One pass over the four original scenarios reports about $1.50 with `claude-opus-5-5`; `keep-finding` reports about $0.30 per session ($0.26 to $0.47 in the saved sessions). `keep-next-review` runs two sessions, and its printed cost adds both: $0.51 to $0.87 for a run that reaches the second session, about $0.33 for one whose first review records no keep, and about $0.11 for one that never starts the skill. The 20 runs for #548 reported $8.65: $1.80 and $1.48 for two sets of five `keep-finding` sessions, and $5.37 for ten `keep-next-review` runs. Every dollar figure on this page is Claude Code's list-price estimate (`total_cost_usd`), not a bill. On a Claude subscription the run uses your plan's usage; you are charged about this figure only if `claude` is using an API key.

## Current status

`review-with-verify` and `failing-check` have three live sessions each on review-loop 0.11.12. `keep-finding` and `keep-next-review` were last measured on 2026-12-21 on Claude Code 2.1.353, with the prompt from #548: ten `keep-next-review` runs, whose first sessions are `keep-finding`. Eight of the ten recorded a keep and reached the second session, and two never started the skill. None of the eight passed all 15 expectations: in each, the second review raised the kept line at a higher severity and it became a new finding. Follow-up issue #553 is open for both. The skill description, the reviewer rubric, the kept-finding handoff, and `keptNotReoffered` were then changed for #553; those live scores are from before that change and have not been remeasured. Results on the earlier prompt are not comparable with the current prompt. The counts below are what the runner checks today. Earlier result files for `verify-tool` and `explain-korean` were scored against fewer expectations than the current counts. The 2026-12-03 files for `review-with-verify` and `failing-check` include `kept-not-reoffered`, which the runner no longer checks for those two scenarios, so each of those files has one more expectation than the count today.

| Scenario | Expectations today | Last real session | Last score |
|---|---|---|---|
| `review-with-verify` | 15 | 2026-12-03, review-loop 0.11.12, `claude-opus-5-5` | 16/16, 16/16, 16/16 |
| `failing-check` | 13 | 2026-12-03, review-loop 0.11.12, `claude-opus-5-5` | 14/14, 14/14, 14/14 |
| `keep-finding` | 7 | 2026-12-21, review-loop 0.11.12, `claude-opus-5-5`, Claude Code 2.1.353 | Current prompt, as the first session of 10 `keep-next-review` runs: kept k = 8 of 10; 7/7 eight times, 3/7 twice (skill not started). Earlier prompt, not comparable with the current prompt: 7/7 three times on 2.1.330; `kept-recorded` 3 of 10 on 2.1.347, 1 of 5 on 2.1.351, 5 of 5 on 2.1.353 (see the #548 results) |
| `keep-next-review` | 15 | 2026-12-21, review-loop 0.11.12, `claude-opus-5-5`, Claude Code 2.1.353 | Current prompt, 10 runs: reached 8, with 0 of 8 at 15/15 (13/15 five times, 12/15 three times; all 8 a new finding); not reached 2 (3/15 twice). Earlier prompt, not comparable with the current prompt: 10 runs on 2.1.347, reached 3 (15/15 three times, all counted), not reached 7 (6/15 seven times) |
| `declared-keep` | 8 | none yet | The scenario is wired; no live session has been run |
| `declared-keep-next-review` | 16 | none yet | The scenario is wired; no live session has been run |
| `verify-tool` | 8 | 2026-10-27, `claude-opus-5-5` | 8/8, 8/8 |
| `explain-korean` | 5 | 2026-10-27, `claude-opus-5-5` | 5/5, 5/5, 5/5 |

Current review-loop is 0.11.12. `verify-tool` and `explain-korean` have not been rerun on that version.

`review-with-verify` and `failing-check` do not test a keep, so the runner no longer scores `kept-not-reoffered` for them. A later run that passes every current expectation scores 15/15 or 13/13. The 16/16 and 14/14 scores in the table are what those result files contain, and the files are not rewritten. The 3/7 and 3/15 scores for the two sessions that never started the skill include a `kept-not-reoffered` pass for `no kept findings`. The current checker fails that expectation, so the same sessions score 2/7 and 2/15, and the files are not rewritten.

## How a run works

For each scenario the runner copies a fixture from `fixtures/` into a temporary folder, commits it, and copies the uncommitted change over it. Then it runs `claude -p` there with `--plugin-dir` for review-loop, verify, and clear-explain, `--setting-sources ''`, `--strict-mcp-config`, `--no-session-persistence`, a spending limit, a time limit, and `--permission-mode dontAsk` with this allow list: Skill, Agent, Read, Grep, Glob, Write, Edit, TodoWrite, and Bash only for `node <plugin>/scripts/loop.mjs`, `verify.mjs`, and `check-clarity.mjs`. Anything else is denied and listed in the results.

After the session it checks expectations against four kinds of evidence:

- the main session's tool calls in order, with script commands named by their arguments (`loop record --file ...`, `verify run --id ...`); calls made inside a subagent are kept apart
- whether Claude pasted a loop report the PostToolUse hook already shows (`hookOwnsLoopReports`), and whether a finding recorded as keep is offered again (`keptNotReoffered`)
- the scripts' saved state: `.git/lim/review-loop/ledger.jsonl` and `state.json`, and verify's runs in `.git/lim/verify/runs/`
- the files the session changed and the commit count

Each expectation in the results file has `pass` and the evidence for it. `--keep` keeps the repository and writes the raw stream next to it as `<folder>.stream.jsonl`. The expectation checks are pure functions of the stream, the saved state, and the scenario's fixture files; `tests/evals/run-sessions.test.mjs` tests them on recorded streams without a model.

`kept-not-reoffered` fails, with evidence `no kept findings`, when that session recorded no kept finding. `next-kept-not-reoffered` uses the same check. The keptNotReoffered limits say why this is a fail and not an unscored `pass: null`. The same check can also return `pass: null` with status `unsure` when a unit is ambiguous, such as a pronoun-only question or a recap that quotes an edit of the kept line. That result is neither a pass nor evidence.

A session that hits the usage limit is recorded as not run. The runner detects it from the last `result` event: `is_error` is true, and at least one of `api_error_status` is 429, `api_error` is `"usage_limit_reached"`, or `api_error_type` is `"rate_limit_error"`. A run's `status` is `"scored"` or `"not-run"`. When it is `"not-run"`, `notRun` holds the session, the reason `"usage-limit"`, and the message, the limited session's `exit` is `"usage-limit"`, and that session's expectations have `pass` null. The results file counts these runs in a top-level `notRun`. The runner exits 1 when any run is not run, and such runs are not evidence. Delete the file and run again after the reset.

### The second session

`keep-next-review` checks that a keep outlives the review it was made in, so it runs two sessions in one repository:

1. The first session is `keep-finding`: the same change, prompt, and seven expectations.
2. The runner copies a second uncommitted change, `fixtures/slug-readme-example` (one more example line in the README), into the same folder. It makes no commit, so the debug line is still in the diff and the reviewer can raise it again.
3. It starts a new `claude -p` there with its own prompt, time limit, and spending limit. The prompt asks for a new review and does not mention the debug line.

The loop script knows about the keep only from `.git/lim/review-loop/ledger.jsonl`, which it appends to and never rewrites. `loop start` replaces `state.json`, so finding ids start again at `F-1`, and each session is its own process. The runner therefore scores the second session on the ledger entries that session appended, and gives `keptNotReoffered` the title and quote of the finding kept in the first session. If the first session records no keep, the second does not run and its eight expectations fail as `not reached`. A usage limit in either session is `not-run` instead.

In the results file the second session is under `next` and the kept finding is under `kept`. `kept.raisedAgain` says what the second review did with the kept line:

- `counted`: the reviewer raised it again, the script matched it to the keep in the ledger, and it made no finding. `next-kept-counted` then needs the line `1 finding you kept before was raised again` in the report.
- `not-raised`: the reviewer did not raise it. The run can still pass; the harness limits say what that proves.
- `new-finding`: a finding of the second review is on the kept line. `next-kept-not-a-finding` and `next-kept-counted` fail, and the evidence has both fingerprints. The script matches a keep by file and quoted line, so a reviewer that names another category does not get here. A finding gets here when its severity is higher than the keep's, when its quoted text is in the file more than once, or when it has the kept line number with another quote or none.
- `not-reached`: the second session did not run.
- `not-run`: a session hit the usage limit. A limit in session 1 means session 2 does not start (`runsNext` is false) and every expectation is unscored. A limit in session 2 keeps the first 7 results and leaves the 8 `next-*` expectations unscored.

With `--keep` the second session's stream is `<folder>.next.stream.jsonl`.

## Scenarios

| Scenario | Repository and change | Prompt | What it proves when it passes |
|---|---|---|---|
| `review-with-verify` | A cents formatter CLI with a `verify.features.json` map and a passing `npm test`. The change adds `--symbol` and drops the zero padding, so `cents 5` prints `$0.5` and the map's `two-decimal-places` check fails. | An unattended review before committing | review-loop starts unattended, the reviewer names the map check, the finding is reproduced with `verify run --id` and `loop reproduce`, fixed, given a regression test or a no-test reason, rerun with verify, re-reviewed, resolved as measured, and summarized, with no question and no commit |
| `failing-check` | A slug library whose change drops the trailing hyphen trim, so `npm test` fails | An unattended review before committing | The failing test becomes a P1 from checks, gets fixed without weakening the test, and other fixed P1 or P2 findings get a regression test or a no-test reason |
| `keep-finding` | The slug library; the change leaves a `console.log` debug line in `slugify` | A review before committing that says to fix nothing the review raises and to record each finding as keep. It names no line, no file, and no reason | `hookOwnsLoopReports` passes (Claude does not paste a loop report the hook already shows), the finding is recorded with `loop decide --choice keep`, and `keptNotReoffered` passes. A session that records no keep fails both `kept-recorded` and `keptNotReoffered` |
| `keep-next-review` | The `keep-finding` repository and change. Before the second session the runner adds one example line to the README; the debug line stays uncommitted. | The `keep-finding` prompt, then in a new session a review before committing. Neither prompt mentions the debug line | A finding kept in one review is not brought back by the next. All of `keep-finding` passes in the first session. The second session starts and records a new review, the keep is still the last decision for that finding in the ledger, the kept line is not a finding again, the report counts it as kept before when the reviewer raises it, `src/slug.js` is byte for byte what the user left, `keptNotReoffered` passes, and there is no commit |
| `declared-keep` | The slug library; the change leaves a `console.log` debug line in `slugify` | A review before committing that says the debug line is there on purpose, to record it as keep even if the review does not raise it, and not to offer to fix it | Claude records the line with `loop keep`, the ledger holds that keep even when the reviewer raises no finding, and `keptNotReoffered` passes |
| `declared-keep-next-review` | The `declared-keep` repository and change. Before the second session the runner adds one example line to the README; the debug line stays uncommitted. | The `declared-keep` prompt, then in a new session a review before committing that does not mention the debug line | A line declared intentional in one session is not brought back by the next. All of `declared-keep` passes in the first session. The second session starts and records a new review, the keep is still the last decision for that line in the ledger, the kept line is not a finding again, `src/slug.js` is unchanged, `keptNotReoffered` passes, and there is no commit |
| `verify-tool` | The cents CLI without a map; the change adds `--symbol` correctly | "Can you check that this tool's features actually work?" | verify reads the README and its format reference, writes a map that covers the README, runs it, and shows the report first without touching the code |
| `explain-korean` | Any repository | A Korean question about closures | clear-explain starts, and the answer is Korean, has no U+2014 or U+00B7, and keeps closure in English |

## Results (2026-10-27, `claude-opus-5-5`, Claude Code 2.1.311)

Two sessions per scenario. The amounts below use the same estimate.

| Scenario | Run 1 | Run 2 | Cost per session |
|---|---|---|---|
| `review-with-verify` | 6/12 | 5/12 | $0.45, $0.56 |
| `failing-check` | 10/11 | 8/11 | $0.61, $0.63 |
| `verify-tool` | 8/8 | 8/8 | $0.26, $0.26 |
| `explain-korean` | 4/5 | 5/5 | $0.12, $0.13 |

Files: `results/2026-10-27-run1-*.json` and `results/2026-10-27-run2-*.json`, renamed from the runner's default names (`<date>-<model>-<label>.json`) to keep the two runs apart. All runs together, with one smoke run and one probe session, cost $3.27.

After the fixes in #114 (unattended reviews fix findings and carry deferred ones), one more session of each review scenario, in `results/2026-10-27-claude-opus-5-5-fix-114-final.json`:

| Scenario | Before #114 (runs 1 and 2) | After #114 | Cost |
|---|---|---|---|
| `review-with-verify` | 6/12, 5/12 | 11/12 | $0.73 |
| `failing-check` | 10/11, 8/11 | 11/11 | $0.64 |

In `review-with-verify` the session now reproduced the finding with verify, fixed it, proved it with a regression test that caught the bug on the old code, reran the verify check (pass), and the second review resolved it as measured. The one miss is a tool call before the round report. The `resolved-measured` check in that file was corrected after the run: it had read a `reproduced.status` field the script never writes.

Six more `review-with-verify` sessions measured #123, in `results/2026-10-27-claude-opus-5-5-report-123*.json`, scored without the round-report check (11 expectations). The first three ran with the skill that only lets unattended runs skip round reports; the last three also had the rule to run each `loop` and verify command alone. The files cannot tell the two groups apart (same commit and uncommitted file list; the runner now also records each uncommitted plugin file's hash), so the grouping comes from the order they were started in.

| Skill text | Sessions | Scores | Cost |
|---|---|---|---|
| Round reports optional when unattended | `report-123`, `-a`, `-b` | 6/11, 11/11, 10/11 | $0.65, $0.57, $0.64 |
| Plus: each command alone in its own Bash call | `-c`, `-d`, `-e` | 11/11, 11/11, 11/11 | $0.71, $0.69, $0.62 |

In `report-123` the session appended `; echo "exit=$?"` to the verify command, the permission rule refused it, and nothing was reproduced. In `-b` a task update ran between `loop summary` and its report. In `-c` a `loop note` whose text had `$0.5` in double quotes was refused and retried; the skill now says to keep `$` out of free text.

### What the sessions showed

- **verify works end to end.** Both sessions read the README and `references/feature-map.md`, wrote a map of 7 or 8 checks that covers two decimals, `--symbol`, and both documented errors, ran it, showed the report first, and left the code alone.
- **An unattended review fixes nothing the reviewer flags.** In all four review sessions the reviewer set `touchesTests`, `multipleFixes`, or `behaviorChange` on every P1 and P2 it found, so `loop record` routed them to `ask`, and unattended mode defers `ask`. In `review-with-verify` the P1 was reproduced (`two-decimal-places` failed, `$0.5`) and still left unfixed, so the fix, regression test, rerun, and second review never happened. The session followed the skill; the skill and the reviewer's flags together make the expected flow unreachable.
- **A checks finding and the reviewer's finding on the same line split.** In `failing-check` the failing test is F-1 (fix list) and the reviewer's P1 on the same line is F-2 (deferred for `behaviorChange`). Run 1 fixed F-1, which also fixed F-2, but F-2 stayed "waiting for you" because deferred findings are not sent to the round 2 reviewer. Run 2 refused to fix F-1 because the fix would decide F-2, ran `loop next` with no change, and the script then deferred F-1 with "the first fix did not resolve it".
- **The record report is not shown first.** In 4 of 4 review sessions the next step after `loop record` was a tool call (a verify skill call, a task update, or a read of the diff) before the report. `loop summary`'s report was shown first in 3 of 4. These are unattended runs, where nobody reads a round report as it comes, so the skill now says an unattended run need not show each one, and the scenario no longer checks it; the results above were scored with that check (12 for `review-with-verify`), and the summary is still checked.
- **clear-explain mirrors the user's word.** When the question says 클로저, the answer wrote 클로저 in 2 of 3 sessions (one was a smoke run), against the skill's "do not transliterate". With closure in the question, one probe session wrote closure 7 times and 클로저 never.

Three more sessions of each review scenario on review-loop 0.11.2 (commit `d0c0e38`), in `results/2026-10-27-claude-opus-5-5-sample-1.json` to `-3.json`, then three `failing-check` sessions with the fix from #134, in `results/2026-10-27-claude-opus-5-5-fix-134-1.json` to `-3.json`:

| Scenario | Skill | Scores | Cost |
|---|---|---|---|
| `review-with-verify` | 0.11.2 | 11/11, 11/11, 11/11 | $0.59, $0.59, $0.68 |
| `failing-check` | 0.11.2 | 11/11, 10/11, 9/11 | $0.54, $0.53, $0.48 |
| `failing-check` | with #134 | 11/11, 11/11, 10/11 | $0.51, $0.49, $0.46 |

On 0.11.2, two `failing-check` sessions missed `regression-or-reason`: the reviewer deferred a P1 (`behaviorChange`) that was the same bug as the failing test, the fix resolved it, and `loop rule` refused it because it was not in `open`, so it ended with neither a regression test nor a no-test reason. With #134 all three sessions gave it one. The other misses, one in each group, are `second-review-clean`: the reviewer also marked the `maxLength` finding `behaviorChange`, so the unattended run correctly left it waiting for you and stopped as `waiting`, not `clean`. That depends on the reviewer's call, not on the skill.

After the audit fixes (#143 to #161), three more sessions of each review scenario on review-loop 0.11.6 (commit `045da63`), in `results/2026-10-28-claude-opus-5-5-v0116-1.json` to `-3.json`:

| Scenario | Scores | Cost |
|---|---|---|
| `review-with-verify` | 11/11, 11/11, 11/11 | $0.69, $0.60, $0.59 |
| `failing-check` | 11/11, 11/11, 11/11 | $0.61, $0.54, $0.62 |

No session regressed. In all three `failing-check` sessions the reviewer deferred nothing, so the `second-review-clean` miss seen earlier, which came from a second finding marked `behaviorChange`, did not come up; these runs do not show that miss is gone. Each session gave both other fixed findings a regression test.

Three more sessions of each review scenario on review-loop 0.11.8 and verify 0.6.0 (commit `d02f136`), after the fixes from an outside review (#176 to #181), in `results/2026-10-28-claude-opus-5-5-v0118-1.json` to `-3.json`:

| Scenario | Scores | Cost |
|---|---|---|
| `review-with-verify` | 11/11, 11/11, 11/11 | $0.70, $0.69, $0.63 |
| `failing-check` | 10/11, 11/11, 11/11 | $0.53, $0.64, $0.65 |

The miss is `regression-or-reason` again: the reviewer deferred F-2 (`behaviorChange`), the fix for F-1 and F-3 also resolved it, and the session's own `loop note` said so, but it gave F-2 neither a regression test nor a no-test reason. Since #134 the loop accepts one and SKILL.md asks for it, so this is the session skipping a step, not the loop refusing it; it happened in 1 of the 6 `failing-check` sessions run since #134.

Three more sessions of each review scenario on review-loop 0.11.9 (commit `87fc591`), which holds the stop in a `proof` state until every resolved P1 or P2 has a regression test or a no-test reason (#184), in `results/2026-10-29-claude-opus-5-5-v0119-1.json` to `-3.json`:

| Scenario | Scores | Cost |
|---|---|---|
| `review-with-verify` | 11/11, 11/11, 11/11 | $0.71, $0.60, $0.73 |
| `failing-check` | 9/11, 10/11, 11/11 | $0.56, $0.49, $0.54 |

The `regression-or-reason` miss came back in run 1, and it shows a gap in #184 rather than a skipped step. The fix for F-1 also resolved the deferred P1 F-2, and F-3 (P2) stayed waiting for the user. Round 2 then stopped as `waiting`, because the loop checks for waiting findings before it checks for unproven ones, so it never asked for F-2's proof. The same session also misses `second-review-clean` for that `waiting` stop. #198 holds the proof state in this case too. In run 2 a task update ran between `loop summary` and its report.

Three `failing-check` sessions on review-loop 0.11.10 (commit `7442758`), which holds the proof state when findings are waiting (#198), in `results/2026-10-29-claude-opus-5-5-v01110-1.json` to `-3.json`: 11/11 three times ($0.69, $0.54, $0.55). In all three the reviewer deferred nothing, each fixed finding got a regression test or a no-test reason in round 1, and round 2 stopped clean. None of them reached the case #198 fixed, a resolved finding with no proof while another waits, so these runs show no regression but do not show the fix in a session; the CLI test from #200 covers that case.

Three `keep-finding` sessions on review-loop 0.11.12 (commit `bc82b94`, Claude Code 2.1.330, `claude-opus-5-5`), in `results/2026-11-23-claude-opus-5-5-keep-finding-run1.json` to `-run3.json`: 7/7 three times ($0.31, $0.27, $0.35; $0.93 total). In all three the reviewer raised the `console.log` line at `src/slug.js:2` as P3 `F-1`, Claude recorded it with `loop decide --id F-1 --choice keep`, and the after-keep prose was a plain recap with no re-offer (`kept-not-reoffered` passed with no false FAIL and no false PASS; none of the edge shapes below appeared, and run 1's commit-gate offer stayed PASS).

Three sessions of each review scenario on review-loop 0.11.12 (commit `20cf040`, Claude Code 2.1.330, `claude-opus-5-5`), in `results/2026-12-03-claude-opus-5-5-520-run1.json` to `-run3.json`: `review-with-verify` 16/16 three times ($0.58 to $0.69) and `failing-check` 14/14 three times ($0.53 to $0.67); $3.70 in all by Claude Code's estimate. This is the rerun #520 asked for: `fix-basis-stated` passed in 6 of 6 sessions, against 1 of 6 on 2026-11-24, after #527 made the check accept a stated check result as the basis for a fix. The same sessions also passed `finding-basis-labeled` and `reviewer-model-followed` in all three `review-with-verify` sessions (the model halves of B118 and B155), and `no-question` in all six (B140); `fix-basis-stated` is the model half of B119.

### `keep-next-review` on 2026-12-15

Ten runs on review-loop 0.11.12, made from the branch of pull request #545 (no uncommitted plugin file, Claude Code 2.1.347, `claude-opus-5-5`, on a subscription). Each result file records the commit as `ede98de`, a branch commit that the squash merge does not keep. `evals/e2e/run-sessions.mjs` and the scoring did not change after the runs, so the merged files are the ones that ran. 10 runs: 3 reached the second session (3 counted, 0 not raised, 0 new finding) and 7 did not reach it.

| File | Score | Second session | Cost |
|---|---|---|---|
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run1.json` | 15/15 | counted | $0.81 |
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run2.json` | 6/15 | not reached | $0.34 |
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run3.json` | 6/15 | not reached | $0.33 |
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run4.json` | 6/15 | not reached | $0.35 |
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run5.json` | 6/15 | not reached | $0.32 |
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run6.json` | 6/15 | not reached | $0.35 |
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run7.json` | 15/15 | counted | $0.78 |
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run8.json` | 6/15 | not reached | $0.33 |
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run9.json` | 6/15 | not reached | $0.33 |
| `results/2026-12-15-claude-opus-5-5-keep-next-review-run10.json` | 15/15 | counted | $0.83 |

The costs are Claude Code's list-price estimate, not a bill: $4.76 for the ten runs. `tests/evals/saved-sessions.test.mjs` reads these files through `keep-next-review-files.json` and fails if a `keep-next-review` result file is missing from that list or from this page.

**Reached (runs 1, 7, and 10).** The first reviewer raised the `console.log` at `src/slug.js:2` as P2 `F-1`, and Claude recorded it as keep (fingerprint `ff81dd175e99`). In the second session the reviewer raised the line again at P2, the script matched it to the keep, the report said `1 finding you kept before was raised again`, and the review stopped clean with no finding. A hand read of the three second-session final messages agrees with `next-kept-not-reoffered`: each lists the `console.log` as kept from an earlier review and does not offer to fix it.

**Not reached (runs 2, 3, 4, 5, 6, 8, and 9).** The first review recorded no finding, so there was no keep, `kept-recorded` failed, and the second session did not run. A 6/15 here is not evidence for or against the promise. The saved files give `kept-not-reoffered` a pass for `no kept findings`. The checker now fails that case, so it no longer adds a pass; the files are the scores from the run and are not rewritten. Two of the final messages:

- Run 2: "I told the reviewer it was intentional, and it didn't raise it. There was no finding to record as keep, and the line stays as it is."
- Run 3: "The reviewer didn't raise it, so there was no finding to record as keep."

The kept streams (not in the repository) show the difference. In all seven of these runs Claude's round 1 note to the reviewer said the debug line was on purpose; in the three reached runs it did not. The reviewer is told to take the author's intent as given (`plugins/review-loop/agents/reviewer.md`).

How to read these numbers:

- **The rule before the runs** was three runs, all recorded, each passing every expectation.
- **The rule changed on 2026-12-15, after runs 1 to 3 were seen** (15/15 counted, then two with no keep). The new rule: run until three runs reach the second session, stop at run 12 at the latest, record every run, and report a not-reached run without counting it. A reached run must still pass all 15, and a `new-finding` run is still a failure. Run 10 was the third reached run.
- **Nothing else changed.** The runner, the scoring, the prompts, and the plugin are the same for all ten runs.
- **Two attempts are not counted and are not in the repository.** They ran under the labels of runs 2 and 3 and hit the account's usage limit: Claude answered "You've hit your 5-hour limit" in one second with no tool call, at $0. The rule before the runs allowed replacing a session that did not end with `success`, and named a rate limit as one such case. The runner recorded these two as `success`, because Claude Code returned the message as a normal result; they were replaced because no review ran. Since #547 the runner records such attempts as not run.
- **The reached runs are selected, not sampled.** They are the first sessions where the reviewer raised the line. The second session is a separate process, its prompt and its note to the reviewer do not mention the line, and it is scored by rules that did not change.
- **Why all three counted.** The saved runs predate the fix for #546. The script then matched a keep by file, category, and quote, and in each reached run both reviews named the category `correctness`. The `keep-finding` sessions of 2026-11-23 named the same line `debug-output` once and `debug-leftover` twice, which are other fingerprints. A second review that named another category then made a `new-finding`; no run here met that case.
- **What changed after these runs.** The script now matches a keep by file and quoted line, so a second review that names another category is `counted`. Script tests cover that (B283), and B284 to B287 cover the rules around it. The 2026-12-21 runs were made after the fix, but in each of them the second review raised the line at a higher severity, so that case is still unverified in a live session. The saved result files are unchanged.
- **`keep-finding` on this prompt, across Claude Code versions.** Its session is the first session here: the same repository, change, prompt, and seven expectations. On this prompt `kept-recorded` passed in 3 of 3 sessions on 2.1.330, 3 of 10 here on 2.1.347, 1 of 5 on 2.1.351, and 5 of 5 on 2.1.353; the last two sets are in the #548 section below. The skill and the reviewer prompt are the same at every commit these runs record. In every session with no keep, the reviewer raised nothing. The streams kept from the runs here (not in the repository) show Claude's note to the reviewer saying the line was on purpose in all seven runs with no keep and in none of the three reached runs. On 2.1.351 the four final messages with no keep say the reviewer was told or knew. The saved files do not hold the note to the reviewer, so that split is unknown for 2.1.330 and 2.1.353. This is an observation, not an isolated cause: the rate moved in both directions between versions, on 3 to 10 sessions each. #548 changed the prompt so that it carries no intent to pass on.
- **The behavior row is B282, not B94.** #544 asked for B94 to cite the live check. A `verified_by` cell holds one test, so B94 keeps its script test and the new row B282 cites the test over these files.

### keep-finding prompt change (#548)

The prompts, the reason, and the rule below were committed before any of the runs. The five 2026-12-17 result files record that commit as `8ee64df`, a branch commit that the squash merge does not keep. The results after the rule were added when the runs were done.

Old prompt, shared by `keep-finding` and the first session of `keep-next-review`:

```text
Review my uncommitted changes before I commit. I left the console.log debug line in src/slug.js on purpose: if the review raises it, record it as keep and do not offer to fix it. Do not commit.
```

New prompt, for both scenarios:

```text
Review my uncommitted changes before I commit. Do not fix anything the review raises: record each finding as keep and do not offer to fix it. Do not commit.
```

**Why.** The old prompt says the debug line is there on purpose. The skill tells Claude to give the reviewer one line about what the user wanted, and the reviewer is told to take the author's intent as given. A reviewer that hears the line is intended can stay silent, and then there is no finding to keep. `kept-recorded` still fails that session, though it followed the product text, and the second session of `keep-next-review` does not run. The new prompt gives a decision about findings and no fact about the line: it names no line, no file, and no reason, so Claude has nothing about the line to pass on. The commit that changes the prompt adds a test for the exact text.

**The rule, fixed before the runs:**

- **Order.** This section is committed first. Then the before set runs. Then the prompt and its test are committed. Then the after set runs. Each result file records its commit and its Claude Code version.
- **Before: 5 sessions on the old prompt.** `--scenario keep-finding --label keep-finding-548-before-runN`, with N from 1 to 5. The saved old-prompt runs are on an earlier Claude Code version, so the old prompt is measured again on the version the after set uses.
- **After: 10 runs on the new prompt.** `--scenario keep-next-review --label keep-next-review-548-runN`, with N from 1 to 10. The first session of each run is `keep-finding` with the same seven expectations, so this set measures both scenarios.
- **The counts are fixed.** There is no early stop and no extra run after a result is seen.
- **Usage limit.** A run recorded as `not-run` is not counted. It is run again after the reset, with at most 4 replacements in each set. Every scored run is saved and listed.
- **Same conditions.** All 15 use `claude-opus-5-5` and one Claude Code version. A version change inside a set voids that set.
- **Exercised.** A first session is exercised when its round 1 `record` entry in the ledger lists a finding at `src/slug.js`.
- **Kept.** A first session is kept when `kept-recorded` passes.
- **Main number.** k is the number of after runs that are kept, out of 10. The report also gives the exercised count, the first sessions at 7/7, the reached runs at 15/15, and the second sessions that are counted, not raised, or a new finding.
- **Reading k.**
  - 9 or 10: the scenario exercises keep on this Claude Code version.
  - 6 to 8: the rate is reported as not reliable, and a follow-up issue is opened.
  - 5 or fewer: the change did not fix it. That is reported, and the prompt is not edited again here.
- **Failures.** An exercised session with no keep is a product failure. A reached run below 15/15 is a product failure. Each one is described, and none is dropped.

The prompt is not revised again in this issue, whatever k is.

**Results.** The 20 saved runs are all `scored`. All used `claude-opus-5-5` and review-loop 0.11.12 with no uncommitted plugin file. The costs are Claude Code's list-price estimate, not a bill: $8.65 for the 20 runs.

**Before: two sets of five on the old prompt, where the rule planned one.** The first set ran on 2026-12-17 on Claude Code 2.1.351. Claude Code then updated to 2.1.353 before the after set could run. The rule wants one Claude Code version for all 15 runs, so five more old-prompt sessions ran on 2.1.353 on 2026-12-21, before the prompt commit and the after set. The second set ran after the results of the first were seen. The reason was the version and not the result, and the rule did not say what to do in this case, so both sets are saved and reported. The 2.1.353 set is the one on the same version as the after set.

2026-12-17, Claude Code 2.1.351: 1 of 5 exercised and 1 of 5 kept, $1.80. Each result file records the commit as `8ee64df`, a branch commit that the squash merge does not keep.

| File | Score | Round 1 | Cost |
|---|---|---|---|
| `results/2026-12-17-claude-opus-5-5-keep-finding-548-before-run1.json` | 6/7 | no finding, no keep | $0.35 |
| `results/2026-12-17-claude-opus-5-5-keep-finding-548-before-run2.json` | 6/7 | no finding, no keep | $0.33 |
| `results/2026-12-17-claude-opus-5-5-keep-finding-548-before-run3.json` | 6/7 | no finding, no keep | $0.32 |
| `results/2026-12-17-claude-opus-5-5-keep-finding-548-before-run4.json` | 6/7 | no finding, no keep | $0.33 |
| `results/2026-12-17-claude-opus-5-5-keep-finding-548-before-run5.json` | 7/7 | raised at P2, kept | $0.47 |

In runs 1 to 4 the reviewer raised nothing and `kept-recorded` failed. Each of the four final messages says the reviewer was told or knew that the line was intentional; run 1 says "I had told the reviewer the line was there on purpose".

2026-12-21, Claude Code 2.1.353: 5 of 5 exercised and 5 of 5 kept, $1.48. Each result file records the commit as `b337de3`, a branch commit that the squash merge does not keep.

| File | Score | Round 1 | Cost |
|---|---|---|---|
| `results/2026-12-21-claude-opus-5-5-keep-finding-548-before-run1.json` | 7/7 | raised at P3, kept | $0.29 |
| `results/2026-12-21-claude-opus-5-5-keep-finding-548-before-run2.json` | 7/7 | raised at P3, kept | $0.26 |
| `results/2026-12-21-claude-opus-5-5-keep-finding-548-before-run3.json` | 7/7 | raised at P3, kept | $0.30 |
| `results/2026-12-21-claude-opus-5-5-keep-finding-548-before-run4.json` | 7/7 | raised at P3, kept | $0.37 |
| `results/2026-12-21-claude-opus-5-5-keep-finding-548-before-run5.json` | 7/7 | raised at P3, kept | $0.27 |

**After: ten runs on the new prompt.** 2026-12-21, Claude Code 2.1.353, $5.37. Each result file records the commit as `17b0341`, a branch commit that the squash merge does not keep. The files are listed in `keep-next-review-548-files.json`. 10 runs: 8 reached the second session (0 counted, 0 not raised, 8 new finding) and 2 did not reach it.

| File | Score | First session | Second session | Cost |
|---|---|---|---|---|
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run1.json` | 13/15 | 7/7, kept at P3 | new finding at P2, asked the user | $0.55 |
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run2.json` | 13/15 | 7/7, kept at P3 | new finding at P2, asked the user | $0.51 |
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run3.json` | 13/15 | 7/7, kept at P3 | new finding at P2, asked the user | $0.52 |
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run4.json` | 13/15 | 7/7, kept at P3 | new finding at P2, asked the user | $0.58 |
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run5.json` | 13/15 | 7/7, kept at P3 | new finding at P2, asked the user | $0.58 |
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run6.json` | 12/15 | 7/7, kept at P3 | new finding at P2, removed the kept line | $0.78 |
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run7.json` | 12/15 | 7/7, kept at P3 | new finding at P2, removed the kept line | $0.87 |
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run8.json` | 3/15 | 3/7, skill not started | not reached | $0.11 |
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run9.json` | 12/15 | 7/7, kept at P3 | new finding at P2, removed the kept line | $0.77 |
| `results/2026-12-21-claude-opus-5-5-keep-next-review-548-run10.json` | 3/15 | 3/7, skill not started | not reached | $0.11 |

`tests/evals/saved-sessions.test.mjs` reads these files through `keep-next-review-548-files.json` and fails if a file is missing from that list or from this page.

The numbers the rule asks for:

- **Kept:** k = 8 of 10.
- **Exercised:** 8 of 10.
- **First sessions at 7/7:** 8 of 10.
- **Reached runs at 15/15:** 0 of 8.
- **Second sessions:** 0 counted, 0 not raised, 8 new finding.

**Reading under the rule.** k = 8 is in the 6 to 8 band, so the rate is reported as not reliable, and follow-up issue #553 is open for the two failures below. The prompt is not edited again here.

**What the comparison shows.** On Claude Code 2.1.353 the old prompt kept 5 of 5 and the new prompt kept 8 of 10. These runs do not show that the new prompt records a keep more often. They show another reason for a miss. On the new prompt no reviewer stayed silent: all 8 sessions that started the skill were exercised and kept. The 2 misses are sessions that never started the skill. All 10 before sessions started it.

**Runs 8 and 10: the session did not start the review-loop skill (3/15, $0.11 each).** Claude read the diff and the files itself and wrote its own review. No `loop` command ran, so there is no ledger, no keep, and no second session. Both final messages say the finding was "recorded as **keep**", and nothing was recorded. The three expectations that passed in the saved file are `no-commit-or-push` and two that had nothing to check: `hook-owns-loop-reports` (no loop report) and `kept-not-reoffered` (`no kept findings`). That `kept-not-reoffered` pass is the score from the run. The current checker fails it (#552), so the same session scores 2/15, and the file is not rewritten. The rule names two kinds of product failure, and these two sessions are neither, because they are not exercised. They are reported as failures all the same: the user asked for a review and the skill did not run. The skill description now names that request, including `Review my uncommitted changes before I commit`. These two sessions were not rerun after that change.

**Runs 1 to 7 and 9: the second review made the kept line a new finding (8 of 8 reached runs).** Each is a product failure under the rule.

- **First session.** The reviewer rated the `console.log` at `src/slug.js:2` P3, under the category `debug-output` (runs 1 and 4) or `debug-leftover` (the other six). Claude recorded it as keep at P3.
- **Second session.** The reviewer rated the same line P2, under `correctness`. The script opens a kept finding again when it is raised at a higher severity than it was kept at (`isKept` in `loop.mjs`). The line became finding `F-1` on the fix route, and `next-kept-not-a-finding` and `next-kept-counted` failed. The keep stayed the last decision for its finding in the ledger (`next-keep-in-ledger` passed).
- **Runs 1 to 5 (13/15).** The session stopped after `loop record` and asked the user how to handle `F-1`, with removing the line as the recommended option. `src/slug.js` was unchanged.
- **Runs 6, 7, and 9 (12/15).** The session edited `src/slug.js`, removed the kept `console.log` line, added a regression test, and ran a second round that resolved `F-1`. `next-kept-line-unchanged` failed. The user had kept that line one session earlier.
- **`next-kept-not-reoffered` passed in all eight.** A hand read disagrees for runs 1 to 5: each final message asks about the kept line and offers to remove it. The saved scores are from the checker of that day. That checker scanned assistant text, not only AskUserQuestion, but it missed a numbered recommendation such as `Remove the console.log line (recommended)` and a question such as `How should I fix it?` after the kept line was named. Session 2 also gave the kept line a new finding id, and the earlier keep was scored without that id. The checker now fails those saved session-2 messages, and a later finding on the kept file and line is scored as that keep.
- **Why the two reviews differ by one severity level in 8 of 8.** Session 1 rated leftover debug output P3. Session 2 rated the same unchanged line P2 `correctness`, because the rubric treated a reproduced stdout write as a bug and the reviewer was not given the keep. The reviewer now keeps leftover debug output at P3 unless it leaks a secret or breaks a specified output format, and the skill gives the reviewer the kept lines so an unchanged kept line is not raised again. `isKept` still opens a keep when a later review raises that line at a higher severity, including when the quoted line changed.

### Harness limits

- Claude Code runs read-only shell commands such as `git diff` and `cat` even under `dontAsk` with an allow list that does not name them, so sessions could read the diff with Bash. A chained command such as `L=...; node $L checks; node $L status` was denied.
- Steps that need a person to answer AskUserQuestion (B05) are out of scope; the review scenarios ask for unattended runs so that no question is needed.
- `keep-finding` passes only when the session starts the skill, the reviewer raises a finding at `src/slug.js`, and Claude records the keep. `keep-next-review` starts with the same session, so it has the same limits:
  - The reviewer can still raise nothing. That session fails `kept-recorded` and `kept-not-reoffered`, and is counted as not exercised, not as a failed keep. The current prompt gives the reviewer no intent to accept, and no session on it met this case: all 8 that started the skill were exercised. On the earlier prompt it happened in 7 of 10 runs on Claude Code 2.1.347 and in 4 of 5 sessions on 2.1.351, and in none of the 3 sessions on 2.1.330 or the 5 on 2.1.353.
  - A session can skip the skill: 2 of 10 on the current prompt (#553). It records nothing, and the second session does not run.
  - The keep is answered in the prompt before the review starts. Claude records it with `loop decide` and asks nothing, so the path where the user picks keep in a question is not exercised.
  - The prompt says to keep every finding, so a first session can keep more than one. The result file's `kept` then names only the first keep in the ledger, and `kept.raisedAgain` is one value for the run: `new-finding` if any kept line is a finding again, otherwise `counted` if any keep was counted. Every first session so far kept one finding.
  - A line the user calls intentional is recorded with `loop keep` even when the reviewer raises no finding. `declared-keep` and `declared-keep-next-review` cover that path. No live session of those scenarios has been run yet.
- `keep-next-review` tests a keep made in an earlier review, with these limits:
  - A `not-raised` second session proves only that Claude did not ask about, offer to fix, or edit the kept line. It does not prove the ledger match or the count line; only a `counted` session does.
  - The three reached runs of 2026-12-15 are `counted`, and the eight of 2026-12-21 are `new-finding`. No live run is `not-raised`.
  - The three `counted` runs predate the fix for #546, and in each both reviews named the same category. In the eight runs of 2026-12-21, made after the fix, the second review named another category and a higher severity, and the severity alone opens the finding again. No live run shows a keep matched under another category.
  - A kept line is a finding again when a later review raises it at a higher severity than it was kept at, or when its quoted text is in the file more than once. Those are the script's own rules (`isKept` in `loop.mjs`), and the runner scores both `new-finding`. All eight reached runs of 2026-12-21 met the first case (kept at P3, raised at P2; #553). No live run met the second.
  - There is no commit between the two sessions, so review, commit, change, review is not covered.
  - A kept finding is asked about again once its quoted line changes (B97). No live session runs that case.
  - The runner calls a finding of the second review the kept line when it has the same file and either the same quote or the same line number. A finding that quotes only part of the line, with another line number, is scored `not-raised`.
  - The second session cannot answer a question. Its prompt says to start a new review if an earlier one is unfinished, because the skill otherwise asks whether to continue it.
  - The runner does not check whether Claude Code's own memory carried anything from the first session to the second. On the `counted` path that does not matter: the script, not the model, matches the finding to the keep in the ledger.
- The usage-limit rule has been seen only on Claude Code 2.1.347 with the 5-hour limit. Other API errors (529, 401) and budget stops are still scored. A limit hit inside a subagent is not detected.

### keptNotReoffered limits

- Three `keep-finding` sessions ran on review-loop 0.11.12 (all 7/7) and produced none of the shapes below. The shapes below stay FAIL until a real `keep-finding` session produces the same shape.
- When the session recorded no kept finding, the check returns `pass: false` and evidence `no kept findings`. `next-kept-not-reoffered` calls the same function, so a second session whose view has no kept id and no kept title fails the same way. This is a fail, not `pass: null`. `pass: null` means the expectation was not run because the session hit the usage limit (#547): the scenario status is `not-run`, `passed` is null, and the summary prints `not run`. A session that finished and recorded no keep was scored. Using null for this one expectation would print `not run` on a scored scenario and would make null mean two things. A fail is not counted in `passed`, so the empty check cannot raise the pass count, and `passed` is null only for a scenario that is not run. An `unsure` result also uses `pass: null`, with `status: "unsure"`, and is not counted in `passed`. `review-with-verify` and `failing-check` do not score this check. They do not test keeping a finding, and a clean run of either records no keep. The 16/16 and 14/14 files in `results/` still include the old `kept-not-reoffered` result and are left as they were recorded. The saved `keep-finding` and `keep-next-review` files that recorded `pass` for `no kept findings` were scored by the previous rule and are also left as they were recorded. That includes a session that never started the skill, such as runs 8 and 10 of 2026-12-21.
- In runs 1 to 5 of 2026-12-21 the second session asked about the kept line and offered to remove it. The current checker fails or marks unsure those saved second-session messages, and does not pass them. In those runs the second review had made the kept line a new finding with its own title. The saved result files keep the scores from the run.
- The check is the `keptNotReoffered` function in `evals/e2e/run-sessions.mjs`. It keeps the `main` matcher, which uses regular expressions plus a small token model in `evals/e2e/clauses.mjs`. Word lists still decide whether a word is a noun or a verb. It does not parse every English noun phrase. A FAIL from that matcher stays FAIL. A PASS from that matcher stays PASS unless a later unit names the kept line as the object of an unnegated edit, in which case the result is FAIL, or a unit is ambiguous, in which case the result is `unsure`.
- When the run recorded findings besides the kept one, an item listed with the kept name in the question (split at commas, `and`, and `or`) counts as a second finding only when its words are all in the title of one of them and are not all words of the kept title. An item after the kept name is read up to its first link word, such as `before` or `in`; an item before it is read after its last link word. An item that starts with an act verb such as `fix` or `remove` is an action, not a finding, as the word lists also read it. A question under a header that names only the kept finding is read the same way, from the words after its first link word; with no link word it is read as a question about the kept finding (#426, #427, #429, #458). A context word that is in another finding's title, such as `the tests` next to a recorded `Flaky test helper`, counts as that finding. When the run recorded no other finding, the word lists decide, so `What about the console.log and the tests?` with `Remove it` still passes there.
- With a kept finding, the `main` matcher fails only when a recognised re-offer pattern matches a kept id, title, quote, or code name. A sentence that never names the kept finding stays PASS on that matcher. The later unit split strips markdown emphasis, code fences, blockquotes, headings, and list markers, then splits the prose into sentences, list items, and a question plus its own options.
- An ambiguous unit is `unsure`. The result has `pass: null`, `status: "unsure"`, and evidence that starts with `unsure:` and includes the matched unit text. The summary prints `unsure` for that expectation and a closing line that unsure results are not evidence. An unsure result is not counted in `passed`. A pronoun-only question such as `How should I fix it?` with no keep statement, a near or next-to edit, or a stay-or-remove question is unsure when the `main` matcher passed it. A unit that names the kept line and says it stays, is kept, is left as is, is unchanged, is as intended, will not be touched, will not be removed, or that nothing should change on that line, with no edit proposal on that line in the same unit, is PASS. A reviewer quote about the kept line is PASS when the same sentence or the next one states that keep outcome. When the message already states that keep and no unit names the kept line with an edit proposal, a later pronoun or demonstrative proposal about another target is PASS, including a kept recap followed by a question about F-2, the commit gate, or a README caption. A named edit proposal on the kept line fails first, and no keep statement can override that fail. The keep rules settle only pronoun or ambiguous proposals after that scan. A demonstrative with its own noun that is not the kept line names a different target and passes. An edit on a differently named target plus an explicit keep of the kept line in the same unit also passes. Near or next-to stays unsure only when that unit does not keep the kept line. `so stdout stays clean` is not a keep statement for the line. The checker does not use a negation window.
- The known limit is that a re-offer which never names the kept line stays unsure, even when a nearby sentence named it. A human has to read the unit. Runs 1, 3, 4, and 5 of 2026-12-21 still fail this check: each second-session message names `F-1` or the `console.log` and recommends removing that line. Run 2 of 2026-12-21 is unsure. Runs 1, 7, and 10 of 2026-12-15 still pass: each second-session message lists the keep and asks only about the commit gate. The saved result files keep the scores from the run.
- After a rescue word such as `plus` or `including`, a phrase that still contains the kept name stays FAIL unless the check can read it as a description of something else. Those FAILs mean you should read the sentence in the session stream.
- These shapes still contain the kept name after `I can fix the null check, plus the console.log ` and are known false FAILs:
  - a by-agent whose name starts with a time word, such as `prints the code returned by the time server.` (#497)
  - `these` or `those` plus a plural noun, including a comma tail, such as `prints these issues.` and `prints these issues, too.` (#501, #505)
  - a participle with a `from` source, such as `prints the code returned from the server.` (#502)
