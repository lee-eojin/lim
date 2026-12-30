# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> 本文是截至 2026-12-23 的 [英文 README](../../README.md) 的翻译。如果两者内容不一致，以英文 README 为准。

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | 简体中文 | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

**Less is more.** Claude 写的代码，提交前再请一个审查者看看。

LIM 包含五个小型 Claude Code 插件，每个插件只做一件事。

![在 Claude Code 中运行 review-loop，发现并修复错误，最后通过检查](../demo/review-loop.gif)

<sub>真实会话录像，经过剪辑和加速。错误是特意加入的。</sub>

## 安装

你需要 Claude Code、git，以及 Node.js 18 或更高版本。在 Claude Code 中输入以下命令。

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

如果 Claude Code 提示重启，请重启。打开一个有未提交改动的仓库。

**开始前**，检查一下有没有多余的文件。凡是 `git add -A` 会暂存的内容都会纳入审查，包括尚未跟踪且未被 git 忽略的文件。

```
/review-loop:review-loop
```

Claude 会运行项目检查，由新的审查者查看改动。Claude 会修复严重问题，其余问题由你决定。默认情况下，Claude 会在提交前征求你的同意。它不会执行 push。

## 插件

添加 marketplace 只会注册插件清单。按需安装即可。例如，运行 `/plugin install verify@lim` 可以安装 verify。

| 插件 | 状态 | 用途 |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | 审查改动，修复有证据支持的 P1（必须修复）和 P2（建议修复）问题，再检查修复结果。 |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | 用你的语言解释代码、错误和概念，先给出答案。 |
| [verify](../../plugins/verify) | 0.6.1 | 逐项运行功能，保存命令和输出作为证据。 |
| [gap-map](../../plugins/gap-map) | 0.3.0 | 显示语言实现中哪些部分还没有通过测试验证。 |
| [ledger](../../plugins/ledger) | 0.2.0 | 记录观察结果、推断和待解答的问题，重新核实每个答案的依据。 |

## 运行示例

**拦截未经审查的提交。** 在仓库中开启[提交门禁](../../plugins/review-loop/README.md#commit-gate)，就能阻止 Claude 通过 Bash 工具提交未经审查的改动。你在终端里直接输入的命令不受影响。

![提交门禁拦截 Claude 未经审查的提交](../demo/commit-gate.gif)

**找出功能失败的原因。** [verify](../../plugins/verify) 会运行[功能映射表](../guide/07-reproduce-with-verify.md)中的检查并指出问题所在。如果某项检查复现了审查中发现的问题，修复后就必须通过同一项检查。

![verify 逐项运行功能，显示哪项检查失败以及失败原因](../demo/verify.gif)

## 效果如何？

[review-loop 的行为清单](../../evals/review-loop/behaviors.csv)共列出 <!--total-->292 项行为，CI 测试覆盖了其中的 <!--tested-->286 项。其余 <!--rest-->6 项需要运行模型才能验证。

在难度较高的基准测试中，Opus 在 30 次运行中有 30 次找到了预设的错误，Sonnet 在 30 次中有 29 次找到。测试包含 10 个错误，每个错误测了 3 次。

这些示例规模很小。审查者可能漏报错误，也可能误报正常代码。详见[测试和复测结果](../../plugins/review-loop/README.md#measured-behavior)及[每次审查的成本](../guide/04-cost-and-limits.md)。

## 了解更多

- [跟着步骤完成首次审查](../guide/01-first-review.md)，或[浏览指南](../guide/README.md)。
- 查看插件文档：[review-loop](../../plugins/review-loop/README.md)、[clear-explain](../../plugins/clear-explain/README.md)、[verify](../../plugins/verify/README.md)、[gap-map](../../plugins/gap-map/README.md)、[ledger](../../plugins/ledger/README.md)。
- [路线图](../guide/README.md#roadmap)列出了计划开展的评估。

## 参与贡献

你可以 fork LIM，按自己的工作流程进行调整。欢迎提交 issue 和 pull request。请先阅读 [CONTRIBUTING.md](../../CONTRIBUTING.md)。

## 许可证

MIT。详见 [LICENSE](../../LICENSE)。
