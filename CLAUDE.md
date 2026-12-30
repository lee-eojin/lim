# CLAUDE.md

Guidance for AI agents working in this repository. Humans are welcome to read it; the full guide is [CONTRIBUTING.md](CONTRIBUTING.md).

## Workflow

1. Every change starts from an issue.
2. Work on a branch named `<type>/<issue>-<slug>`, for example `feat/2-review-loop`.
3. Before opening a pull request, run `claude plugin validate --strict .`, `node --test`, `scripts/check.sh`, and `node scripts/check-i18n.mjs`.
4. Open the pull request with `Closes #<issue>` in the description. Start the description by restating the issue's intent in one to three lines, and say what is out of scope.
5. A maintainer squash-merges. The pull request title becomes the commit message on `main`.
6. Do not change version numbers in feature pull requests. If users will notice the change, add one line under `## Unreleased` in the plugin's `CHANGELOG.md`. Releases follow "Releases" in CONTRIBUTING.md.

## Agents may

- Create issues, branches, and pull requests.
- Commit to their own branch and push that branch.

## Agents must not

- Merge pull requests, push to `main`, force push, or rewrite pushed history.
- Change repository settings, rulesets, labels, or secrets.
- Install anything without first explaining what it is, what it improves, where it lives, and how to remove it, then getting a yes.

## Writing

- English for code, docs, and skills. Skills reply in the user's language. The only exception is README translations in `docs/i18n/`.
- Commit messages and pull request titles use `<type>: <summary>` with `feat`, `fix`, `refactor`, `test`, `docs`, or `chore`.
- Keep it small. Follow the plugin rules in CONTRIBUTING.md.

## Rules and what enforces them

| Rule | Enforced by |
|---|---|
| A plugin's version is the same in its `plugin.json`, `.claude-plugin/marketplace.json`, and every README table | `node scripts/release.mjs <plugin> <version>` makes the edit; `tests/docs/versions.test.mjs` fails on a mismatch |
| Behavior counts in the READMEs match `evals/*/behaviors.csv` | `node scripts/sync-counts.mjs` writes them; `--check` and `tests/docs/measured.test.mjs` fail on a mismatch or a broken `<!--total-->` marker |
| Every tested row in a `behaviors.csv` names a real test | `tests/docs/measured.test.mjs` |
| Each `_shared/` copy in a plugin is byte for byte the same as its source in `shared/` | `node scripts/sync-shared.mjs` writes them; `--check` and `tests/scripts/sync-shared.test.mjs` fail on a difference, a missing copy, an unlisted file, or a link |
| A plugin imports only files inside its own folder, because an install copies only that folder | `tests/scripts/sync-shared.test.mjs` |
| Code in `plugins/`, `scripts/`, and `shared/` compares real paths with `realpathSync.native` | `tests/scripts/realpath-native.test.mjs`; `tests/shared/entry-point.test.mjs` starts each guarded script directly and through a link |
| Hooks are opt-in except those that only display their plugin's own command results with `systemMessage` alone | `tests/scripts/hook-rule.test.mjs` inventories every registered hook and checks opt-in effects and display-only outputs |
| `.mjs` files under `plugins/`, `scripts/`, `evals/`, `shared/`, and `tests/` have no comments, except the fixture paths in `EXCLUDED` | `node scripts/check-comments.mjs`; `tests/scripts/check-comments.test.mjs` runs it on this repository |
| No blocked words, no invalid JSON | `scripts/check.sh` (blocked words only with `LIM_DENYLIST` or `LIM_DENYLIST_FILE`; in CI a missing list fails the check, except on pull requests from forks) |
| Translations keep the English README's headings, numbers, and links | `node scripts/check-i18n.mjs` |
| An evidence report has REVISION, REPRO, RUN, PROOF, LIMITS, and a known verdict | `node scripts/check-evidence-report.mjs <file>`, required by `.claude/skills/prove-it/SKILL.md` |
| A function the review-loop model covers does not change past the skill's sync blob, and the sync blob is the loop.mjs at HEAD or a loop.mjs blob on origin/main | `node scripts/check-loop-model-sync.mjs`; `tests/scripts/check-loop-model-sync.test.mjs` runs it on this repository, except in a shallow clone |
| A function the commit-gate model covers does not change past the skill's sync blob, and the sync blob is the loop.mjs at HEAD or a loop.mjs blob on origin/main | `node scripts/check-gate-model-sync.mjs`; `tests/scripts/check-gate-model-sync.test.mjs` runs it on this repository, except in a shallow clone |
| A pull request merges only after the `check` and `windows` CI jobs pass; the `macos` job is not required | The `main` ruleset's required status checks |
