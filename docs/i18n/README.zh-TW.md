# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> 本文是截至 2026-12-23 的 [英文 README](../../README.md) 的翻譯。如果兩者內容不一致，以英文 README 為準。

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | 繁體中文 | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

**Less is more.** Claude 寫的程式碼，提交前再請另一位審查者看看。

LIM 包含五個小型 Claude Code 外掛，每個外掛只做一件事。

![在 Claude Code 中執行 review-loop，找出並修正錯誤，最後通過檢查](../demo/review-loop.gif)

<sub>實際工作階段的錄影，經過剪輯與加速。錯誤是刻意加入的。</sub>

## 安裝

你需要 Claude Code、git，以及 Node.js 18 或更新版本。在 Claude Code 中輸入以下指令。

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

如果 Claude Code 提示重新啟動，請重新啟動。開啟含有未提交變更的儲存庫。

**開始前**，請確認是否有多餘的檔案。凡是 `git add -A` 會加入暫存區的內容都會納入審查，包括尚未追蹤且未被 git 忽略的檔案。

```
/review-loop:review-loop
```

Claude 會執行專案檢查，由新的審查者查看變更。Claude 會修正嚴重的問題，其餘問題由你決定。預設情況下，Claude 會在提交前徵求你的同意。它不會執行 push。

## 外掛

新增 marketplace 只會註冊外掛清單。依需要安裝即可。例如，執行 `/plugin install verify@lim` 就能安裝 verify。

| 外掛 | 狀態 | 用途 |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | 審查變更，修正有證據支持的 P1（必須修正）和 P2（建議修正）問題，再檢查修正結果。 |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | 用你的語言解釋程式碼、錯誤和概念，先給出答案。 |
| [verify](../../plugins/verify) | 0.6.1 | 逐一執行各項功能，儲存指令和輸出作為證據。 |
| [gap-map](../../plugins/gap-map) | 0.3.0 | 顯示語言實作中哪些部分還沒通過測試驗證。 |
| [ledger](../../plugins/ledger) | 0.2.0 | 記錄觀察結果、推論和尚待解答的問題，重新查核每個答案的依據。 |

## 執行範例

**擋下未經審查的提交。** 在儲存庫中啟用[提交關卡](../../plugins/review-loop/README.md#commit-gate)，就能防止 Claude 透過 Bash 工具提交未經審查的變更。你直接在終端機輸入的指令不受影響。

![提交關卡擋下 Claude 未經審查的提交](../demo/commit-gate.gif)

**找出功能失敗的原因。** [verify](../../plugins/verify) 會執行[功能對照表](../guide/07-reproduce-with-verify.md)中的檢查，並指出問題所在。如果某項檢查重現了審查時發現的問題，修正後就必須通過同一項檢查。

![verify 逐一執行功能，顯示哪項檢查失敗及其原因](../demo/verify.gif)

## 效果如何？

[review-loop 的行為清單](../../evals/review-loop/behaviors.csv)共列出 <!--total-->292 項行為，CI 測試涵蓋其中的 <!--tested-->286 項。其餘 <!--rest-->6 項需要執行模型才能驗證。

在難度較高的基準測試中，Opus 在 30 次執行中有 30 次找出預先加入的錯誤，Sonnet 則在 30 次中找出 29 次。測試包含 10 個錯誤，每個錯誤各測 3 次。

這些範例規模很小。審查者可能漏掉錯誤，也可能把正常的程式碼誤判為有問題。詳見[測試與複測結果](../../plugins/review-loop/README.md#measured-behavior)及[每次審查的成本](../guide/04-cost-and-limits.md)。

## 瞭解更多

- [依照步驟完成首次審查](../guide/01-first-review.md)，或[瀏覽指南](../guide/README.md)。
- 查看外掛文件：[review-loop](../../plugins/review-loop/README.md)、[clear-explain](../../plugins/clear-explain/README.md)、[verify](../../plugins/verify/README.md)、[gap-map](../../plugins/gap-map/README.md)、[ledger](../../plugins/ledger/README.md)。
- [路線圖](../guide/README.md#roadmap)列出預計進行的評估。

## 參與貢獻

你可以 fork LIM，配合自己的工作流程調整。歡迎提交 issue 和 pull request。請先閱讀 [CONTRIBUTING.md](../../CONTRIBUTING.md)。

## 授權條款

MIT。詳見 [LICENSE](../../LICENSE)。
