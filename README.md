# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

English | [한국어](docs/i18n/README.ko.md) | [日本語](docs/i18n/README.ja.md) | [简体中文](docs/i18n/README.zh-CN.md) | [繁體中文](docs/i18n/README.zh-TW.md) | [Español](docs/i18n/README.es.md) | [Português (Brasil)](docs/i18n/README.pt-BR.md) | [Français](docs/i18n/README.fr.md) | [Deutsch](docs/i18n/README.de.md) | [Русский](docs/i18n/README.ru.md) | [Tiếng Việt](docs/i18n/README.vi.md) | [Bahasa Indonesia](docs/i18n/README.id.md)

**Less is more.** Claude wrote it. Get a second look before you commit.

LIM is five small Claude Code plugins. Each one does one job.

![Run review-loop in Claude Code, find a bug, fix it and pass the checks](docs/demo/review-loop.gif)

<sub>A real session, trimmed and sped up. The bug was planted.</sub>

## Install

You need Claude Code, git and Node.js 18 or later. Enter these commands in Claude Code.

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Restart Claude Code if prompted. Open a repository with uncommitted changes.

**Before you start**, check for stray files. The review includes everything `git add -A` would stage, including untracked files that git doesn't ignore.

```
/review-loop:review-loop
```

Claude runs your checks. A fresh reviewer reads the changes. Claude fixes serious issues and asks you about the rest. By default, it asks before committing. It never pushes.

## Plugins

Adding the marketplace registers the catalog. Install only the plugins you want. For example, use `/plugin install verify@lim` to add verify.

| Plugin | Status | One job |
|---|---|---|
| [review-loop](plugins/review-loop) | 0.11.12 | Reviews your changes, fixes P1 (must fix) and P2 (should fix) issues with evidence, then checks the fixes. |
| [clear-explain](plugins/clear-explain) | 0.1.5 | Explains code, errors and concepts in your language, with the answer first. |
| [verify](plugins/verify) | 0.6.1 | Runs each feature and saves the commands and output as evidence. |
| [gap-map](plugins/gap-map) | 0.3.0 | Shows which parts of a language implementation still lack passing tests. |
| [ledger](plugins/ledger) | 0.2.0 | Tracks observations, inferences and open questions. Rechecks the evidence behind each answer. |

## See it work

**Block an unreviewed commit.** Turn on the [commit gate](plugins/review-loop/README.md#commit-gate) in a repository to stop Claude from committing through its Bash tool without a review. The gate skips commands you type in your terminal.

![The commit gate blocks Claude's attempt to commit without a review](docs/demo/commit-gate.gif)

**See why a feature failed.** [verify](plugins/verify) runs the checks in [your feature map](docs/guide/07-reproduce-with-verify.md) and shows what went wrong. When a check reproduces a review finding, the same check must pass after the fix.

![verify runs the features and shows which check failed and why](docs/demo/verify.gif)

## Does it work?

CI tests cover <!--tested-->286 of the <!--total-->292 [review-loop behaviors](evals/review-loop/behaviors.csv). The remaining <!--rest-->6 need a model run.

On the harder benchmark, Opus found the planted bug in 30 of 30 runs. Sonnet found it in 29 of 30. The benchmark ran each of 10 bugs 3 times.

These are small examples. Reviewers can miss bugs or flag working code. See the [results and reruns](plugins/review-loop/README.md#measured-behavior) and [cost per review](docs/guide/04-cost-and-limits.md).

## Learn more

- [Walk through your first review](docs/guide/01-first-review.md) or [browse the guide](docs/guide/README.md).
- Read the plugin docs for [review-loop](plugins/review-loop/README.md), [clear-explain](plugins/clear-explain/README.md), [verify](plugins/verify/README.md), [gap-map](plugins/gap-map/README.md) and [ledger](plugins/ledger/README.md).
- See the [roadmap](docs/guide/README.md#roadmap) for planned evaluations.

## Contributing

Fork LIM to adapt it to your workflow. Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).
