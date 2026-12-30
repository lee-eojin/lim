# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> このドキュメントは、2026-12-23時点の[英語版README](../../README.md)の翻訳です。両者の内容が異なる場合は、英語版READMEが正しい内容です。

[English](../../README.md) | [한국어](README.ko.md) | 日本語 | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

**Less is more.** Claudeが書いたコードを、コミット前に別の視点でレビューしましょう。

LIMは、Claude Code向けの小さなプラグインを五つ集めたものです。それぞれが一つの役割を担います。

![Claude Codeでreview-loopを実行し、バグを見つけて修正し、チェックに合格するまで](../demo/review-loop.gif)

<sub>実際のセッションを短く編集し、早送りしています。バグは意図的に仕込んだものです。</sub>

## インストール

Claude Code、git、Node.js 18以降が必要です。Claude Codeで次のコマンドを入力します。

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

再起動を求められたらClaude Codeを再起動し、未コミットの変更があるリポジトリを開きます。

**実行前に**、余計なファイルがないか確認してください。`git add -A` でステージされる変更はすべてレビューの対象です。gitの無視対象に含まれない未追跡ファイルも対象になります。

```
/review-loop:review-loop
```

Claudeがチェックを実行し、新しいレビュアーが変更を確認します。重大な問題はClaudeが修正し、残りはどうするかを尋ねます。デフォルトではコミット前に確認を求めます。pushは行いません。

## プラグイン

marketplaceを追加しても、登録されるのはカタログだけです。必要なプラグインを個別にインストールします。たとえばverifyを追加するには `/plugin install verify@lim` を実行します。

| プラグイン | 状態 | 役割 |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | 変更をレビューし、根拠のあるP1（修正必須）とP2（修正推奨）の指摘に対応して、修正結果を確認します。 |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | コードやエラー、概念について、結論から先にユーザーの言語で説明します。 |
| [verify](../../plugins/verify) | 0.6.1 | 各機能を実行し、コマンドと出力を証拠として保存します。 |
| [gap-map](../../plugins/gap-map) | 0.3.0 | 言語実装のうち、まだテストで動作を確認できていない部分を示します。 |
| [ledger](../../plugins/ledger) | 0.2.0 | 観察した事実、推論、未解決の疑問を記録し、各回答の根拠を再確認します。 |

## 動作例

**レビュー前のコミットを防ぐ。** リポジトリで[コミットゲート](../../plugins/review-loop/README.md#commit-gate)を有効にすると、ClaudeがBashツール経由でレビューなしにコミットするのを防げます。自分のターミナルで直接入力したコマンドは対象外です。

![Claudeがレビューなしでコミットしようとすると、コミットゲートがブロックします](../demo/commit-gate.gif)

**機能が動かない原因を調べる。** [verify](../../plugins/verify)は[機能マップ](../guide/07-reproduce-with-verify.md)のチェックを実行し、失敗の原因を示します。レビューで指摘された問題を再現できた場合は、修正後に同じチェックに合格する必要があります。

![verifyが各機能を実行し、失敗したチェックとその理由を表示します](../demo/verify.gif)

## どのくらい有効ですか？

[review-loopの動作](../../evals/review-loop/behaviors.csv)は全部で<!--total-->292件あり、CIのテストで<!--tested-->286件を確認しています。残りの<!--rest-->6件はモデルを実行して確認する必要があります。

難易度の高いベンチマークでは、Opusは30回中30回、Sonnetは30回中29回、仕込んだバグを検出しました。10個のバグをそれぞれ3回ずつテストした結果です。

いずれも小規模な例です。レビュアーがバグを見落としたり、正しいコードを誤って指摘したりすることもあります。[初回と再実行の結果](../../plugins/review-loop/README.md#measured-behavior)と[レビューごとの費用](../guide/04-cost-and-limits.md)をご覧ください。

## さらに詳しく

- [初めてのレビューを手順に沿って試す](../guide/01-first-review.md)か、[ガイドを読む](../guide/README.md)。
- 各プラグインのドキュメントは [review-loop](../../plugins/review-loop/README.md)、[clear-explain](../../plugins/clear-explain/README.md)、[verify](../../plugins/verify/README.md)、[gap-map](../../plugins/gap-map/README.md)、[ledger](../../plugins/ledger/README.md) を参照してください。
- 今後の評価計画は[ロードマップ](../guide/README.md#roadmap)にまとめています。

## 貢献方法

LIMをforkして、自分の作業手順に合わせて変更できます。Issueとpull requestを歓迎します。まず[CONTRIBUTING.md](../../CONTRIBUTING.md)を読んでください。

## ライセンス

MIT。[LICENSE](../../LICENSE)をご覧ください。
