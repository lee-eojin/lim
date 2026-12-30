# LIM

**Less is more.** 小さなClaude Codeプラグインを集めたリポジトリです。各プラグインは1つの仕事だけを行い、その根拠となる測定結果を公開します。

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> このドキュメントは、2026-12-23時点の[英語版README](../../README.md)の翻訳です。両者の内容が異なる場合は、英語版READMEが正しい内容です。

[English](../../README.md) | [한국어](README.ko.md) | 日本語 | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

コーディングエージェントはコードを速く書きます。しかし、自分の間違いに気づくのはずっと苦手です。変更を書いたエージェントは、その変更の最も弱いレビュアーです。自分の推論を通して変更を読むので、自分自身に同意してしまうからです。その結果、作業はレビューなしでコミットされるか、変更を書いたのと同じコンテキストによるレビューだけでコミットされます。

**LIMはこの問題への私の答えです。1つの仕事だけを行う小さなプラグインを、裏付けとなる数値と一緒に提供します。** 中心はreview-loopで、その隣でverify、clear-explain、gap-map、ledgerが働きます。

![review-loopの実行例。レビュアーが2倍になった価格をP2として指摘し、修正が入り、2回目のレビューで指摘なしとなって停止し、最後に要約の表が出ます](../../docs/demo/review-loop.gif)

<sub>ループ、チェック、レビューのレポートは本物です。指摘とコードの変更は録画用に用意したもので、start、next、ruleの後の行はそのJSONの要約です。`vhs docs/demo/review-loop.tape`で作り直せます。</sub>

**review-loopは「コミットしてよい」を「レビュー済み」という意味にします。** まずプロジェクトのテスト、型チェック、lintを実行します。対象はNode.js、Python、Go、Rust、Java(GradleまたはMaven)、.NET、Ruby、Makefileのプロジェクトで、変更が触れるサブフォルダーのプロジェクトも1ラウンドに最大4つまで含みます。次に、Claudeの推論を一切見ない新しいコンテキストのレビュアーが、指摘にP1からP5のラベルを付けます。重大な指摘には根拠を示さなければなりません。ClaudeがP1とP2を修正し、新しいレビュアーがその修正を確認します。いつ停止するかは、モデルではなくスクリプトが決めます。残りは、最後にユーザーが1回だけ判断します。

**機能を実行して証明します。** [verify](../../plugins/verify)を使うと、機能を実行するチェックがレビュー対象のコードで失敗したときに、指摘が再現されたとみなします。その修正は、同じチェックが再び通ったときにだけ認められます。

**何度も繰り返すコメントはルールになります。** 指摘に「ルールにする」を選ぶと、Claudeがlintルールかテストの下書きを書きます。review-loopはその下書きを修正前のコードに対して実行し、間違いを検出できることを証明します。バグ修正にも、同じ方法で回帰テストが付きます。

**意図的に小さく。** review-loopがセッションに追加するのは約275トークンです。コミットゲートは、ユーザーがリポジトリで有効にするまで何もせず、レポートhookはreview-loop自身のコマンドにだけ反応します。何かをインストールするときは、それが何か、どう削除するかを必ず先に伝えます。

フォークして、変更して、自分のものにしてください。Issueとpull requestを歓迎します。

## プラグイン

| プラグイン | 状態 | 担当する仕事 |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | コミット前に変更をレビューし、P1とP2の指摘を修正し、再レビューしてから、残りをユーザーに渡します |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | 概念、コード、エラーを説明するときに答えを先に書き、一つの言葉に一つの意味だけを持たせ、技術用語は公式の英語名で書きます |
| [verify](../../plugins/verify) | 0.6.1 | 機能を実際に実行して動くことを確かめ、コマンドと出力を証拠として保存します |
| [gap-map](../../plugins/gap-map) | 0.3.0 | 言語の実装をその言語自身の約束と照らし合わせて地図にし、実際のテストが通ったときだけ穴を閉じたと記録します |
| [ledger](../../plugins/ledger) | 0.2.0 | 調査の観察、推論、未解決を分けて記録し、証拠が今も成り立つときだけ質問に答えが出たと記録します |

## インストール

Claude Code、git、Node.js 18以降が必要です。

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Claude Codeが再起動を求めた場合は、再起動します。marketplaceを追加すると、カタログが登録されるだけです。各プラグインは個別にインストールするため、ユーザーが選んだプラグインだけが入ります。別のプラグインを追加するには、上の表の名前を使います。例: `/plugin install verify@lim`。

## はじめに

手順は2つです。

1. 上記のとおりreview-loopをインストールします。
2. コミットしていない変更があるgitリポジトリで、次のように入力します。

```
/review-loop:review-loop
```

これだけです。review-loopはチェックを実行し、変更をレビューし、修正が必要なものを修正して、残りについてユーザーに確認します。最後に、このリポジトリでコミットゲートを有効にするかどうかを1回だけ確認し、その後でコミットするかどうかを確認します。

初めての方は[ガイド](../../docs/guide/README.md)(英語)をご覧ください。最初のレビュー、判断のしかた、コミットゲート、コスト、つまずきやすい点、他の言語での検査、verifyでの指摘の再現を、実際の出力とともに説明しています。

## 使い方

### `/review-loop:review-loop`を使うだけ

コミットしようとするときに、いつでも入力します。コマンドの後に、やってほしいことを普通の文章で付け加えられます。

```
/review-loop:review-loop I changed the coupon math. Check it before I commit.
```

```
/review-loop:review-loop confirm every P2 with me before you fix anything.
```

ユーザーがレビューやコミットを頼んだときに、Claudeが自分でreview-loopを開始することもあります。ただし、Claudeがこのスキルが合うと判断した場合に限ります。コマンドを使えば、必ず開始します。

### 1ラウンドの流れ

すべてのラウンドはレポートで終わります。hookが、レポートを返したコマンドのすぐ下にそれを表示します。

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

この例では、ラウンド1でP1が1件見つかりました。Claudeはそれを修正して回帰テストを書き、review-loopはそのテストが修正前のコードで失敗することを示しました。ラウンド2で修正が確認されたため、ループは停止しました。P3が1件、ユーザーの判断に残っています。

### 例

<details>
<summary>すべてのプロンプト</summary>

```
review before commit:   /review-loop:review-loop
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

## レビューの流れ

コミットの前に、review-loopは短いループを実行し、自分で停止します。

1. **チェック。** プロジェクトが宣言している`typecheck`、`lint`、`test`のチェックを実行します。対象は`package.json`のスクリプト、Makefileのターゲット、Go(`go.mod`)とRust(`Cargo.toml`)の標準コマンド、設定済みのPythonツール、Gradle、Maven、.NET、使っているRubyツールです。チェックが失敗した場合、または`package.json`が正しいJSONでない場合は、P1の指摘になります。チェックが制限時間を超えた場合、またはそのプログラムがインストールされていない場合は、失敗ではなく「未検証」(not verified)として報告します。
2. **新しいレビュー。** 別のレビュアーエージェントは、diffと、ユーザーが望んだ内容の1行の要約を受け取ります。この変更についてのClaudeの推論は受け取りません。文脈を理解するために、周辺のコードを読むことはできます。レビュアーは指摘にP1からP5のラベルを付けます。P1とP2には根拠が必要です。根拠とは、該当する行、失敗するシナリオ、既存の仕組みがその失敗を防げない理由です。各指摘にはmeasured(測定)、inferred(推論)、guessed(推測)のいずれかのラベルが付きます。根拠のないP1やP2、またはguessedのP1やP2は修正せず、検証されていない指摘としてユーザーに表示します。
3. **修正。** Claudeは何を修正するかを先に伝え、その後でP1とP2を修正します。修正に設計上の選択が必要な場合(修正方法が複数ある、目に見える動作が変わる、機能を削除する、テストを変更する)は、先にユーザーが選びます。プロジェクトにtestスクリプトがある場合、Claudeは修正するP1とP2ごとに、失敗シナリオから回帰テストを書きます。review-loopは、そのテストが修正前のコードで失敗することを示します。
4. **再レビュー。** 新しいレビュアーが、修正箇所とまだ解決していない指摘だけを確認します。最大3ラウンドです。
5. **停止。** 停止のタイミングは、モデルではなくスクリプトが決めます。スクリプトは次のいずれかに当てはまると停止します：P1とP2が残っていない、ラウンドの上限に達した、2回修正しても残る指摘がある、解決済みの指摘が再び現れた、P1 + P2の数が減らなくなった、修正がテストやチェックを弱めた。
6. **判断。** 残りは、ユーザーが1回だけ判断します。対象は、すべてのP3からP5と、まだ解決していないか、検証できなかったか、レビューしたdiffの外のファイルに関するP1とP2です。ユーザーは指摘ごとに、そのまま残す、今回だけ修正する、ルールにする、の3つから選びます。そのまま残した指摘は、引用した行が変わるまで、次回以降のレビューで再び確認されず、代わりにレポートで件数が示されます。そのまま残した指摘は、レビュアーが付けた種類ではなく、ファイルと引用した行で識別します。そのため、同じ行への別の指摘も、重大度がより高くない限り、そのまま残したものとして数えます。ユーザーが意図的だと伝えた行は、レビュアーが指摘しなくても、そのまま残すものとして記録します。このリポジトリの過去のレビューで、レビュアーが探す4種類のどれか(推測によるガードなど)が3回以上出ている場合、Claudeはそのことを伝え、当てはまる最も強い層でルールにするよう勧めます。順番は、型またはアーキテクチャの変更、lintルール、テストです。
7. **コミット。** ユーザーが「このリポジトリでは今後確認しない」を選んでいなければ、Claudeはコミット前に確認します。pushは一切行いません。コミットゲートを有効にすると、hookがこの動作をルールにします。レビューに合格するまで、Claudeのコミットはブロックされます。

Claudeは何かを修正したと言うとき、それをどう確かめたかも伝えます。合格するようになったチェックはmeasured、新しいコードを読んで判断したものはinferredです。ユーザーが指摘に反論すると、Claudeは同意する前にその主張をもう一度確かめ、何を確かめたかを伝えます。

### レビュアーが探すもの

レビュアーは、バグ、要件の欠落、プロジェクトルールの違反、そのほか、変更がユーザーの望んだことを実現できなくなるような問題を探します。ユーザーが望んだこと自体には異を唱えません。さらに、問題の原因が分からないときにエージェントが追加しがちな4種類のコードも探します。次のエージェントがそれを真似するからです。

<details>
<summary>4つの種類</summary>

| 種類 | 内容 | 重大度 |
|---|---|---|
| 推測によるガード | 起こりうるという根拠がない状態に対するチェック、try/catch、フォールバック、デフォルト値 | 失敗を隠す場合はP2、それ以外はP3 |
| 経緯コメント | 誰が何を頼んだか、以前のバージョンがなぜ変わったかを書いたコメント、またはエージェントへの指示 | P4 |
| 手抜きの目印 | IssueへのリンクがないTODO、HACK、「temporary」、「for now」のコメント | P3 |
| 2つ目のやり方 | コードベースがすでに別の方法で行っている処理のためのヘルパー、パターン、依存関係 | P3 |

ガードが正しいのは、正当な状態がコードに入ってくる場所です。たとえば、ユーザー入力、ネットワークやファイルの読み込み、APIが欠けることがあると明記している値です。すでに処理済みの状態に対して、さらに内側でもう一度チェックするのは、やはり推測によるガードです。[`evals/review-loop/fixtures/reviewer-rubric/`](../../evals/review-loop/fixtures/reviewer-rubric/)のfixtureには各種類が1つずつ含まれており、レビュアーがそれらを指摘することを確認します。

</details>

### 重大度

[Banksaladが公開しているPnルール](https://blog.banksalad.com/tech/banksalad-code-review-culture/)に基づきます。

| レベル | 意味 | ループの動作 |
|---|---|---|
| P1 | 必ず修正：チェックの失敗、データ損失、セキュリティホール、クラッシュ、または要求された機能が動かない | 根拠がある場合だけ修正 |
| P2 | 修正すべき：特定の入力で再現するバグ、要件の欠落、プロジェクトルールの違反 | 根拠がある場合だけ修正 |
| P3 | 修正する価値あり：保守性、誤解を招く名前、重要度の低い経路のテスト不足 | ユーザーが判断 |
| P4 | 任意：人によって意見が分かれる構造の好み | ユーザーが判断 |
| P5 | 些細：タイプミスやフォーマット | ユーザーが判断 |

そのラウンドがレビューしたdiffにないファイルに関するP1やP2は、ループの中では修正しません。最後に「レビューしたdiffの外」と示してユーザーに渡し、重大度はそのまま残します。

### ルールと回帰テスト

レビュアーが繰り返し書かなければならないコメントは、ルールが足りていない証拠です。review-loopはその回数を数えます。各レビューは、すべての指摘の種類を、リポジトリのすべてのworktreeで共有するファイルに記録します。上の4種類のどれかに当たる指摘のうち、過去のレビューで同じ種類が3回以上出ているものには、繰り返しの印が付きます。correctnessのような広いラベルも記録されますが、繰り返しには数えません。ある指摘に「ルールにする」を選ぶと、Claudeはまず、その指摘を検出できたはずの既存のルールがlint設定やテストにないかを探します。次に、使える最初の形を選びます：既存のlintルールを有効にする、すでに使っているlinterのカスタムルールを書く、テストを書く。下書きは、指摘の対象となったファイルには決して書きません。

次に、review-loopは下書きを証明します。修正前のコードを一時フォルダーに書き出し、そこで下書きありと下書きなしの両方でチェックを実行します。

| 結果 | 意味 |
|---|---|
| `caught` | 下書きがあるときだけチェックが失敗する。ルールが間違いを検出できている |
| `missed` | 下書きがあってもすべてのチェックが通る。Claudeが1回だけ書き直す |
| `unproven` | チェックがタイムアウトした、または下書きなしでも失敗する。どちらなのかをClaudeが伝える |

ルールには、それを実行するチェックが必要です。`typecheck`、`lint`、`test`のどのスクリプトもない場合、選択は「今回だけ修正する」として記録され、Claudeがその理由を伝えます。証明された下書きは修正と同じコミットに入り、コミットメッセージにその名前が書かれます。

プロジェクトにtestスクリプトがある場合、Claudeが修正する各P1とP2には、確認なしで同じ方法で回帰テストが付きます。回帰テストでは、testチェックだけが証明として扱われます。テストを加えてもlintしか失敗しないなら、そのテストはバグを検出していません。テストのない修正は、その理由をレポートに書きます。

### コミットゲート

コミットゲートはhookです。このhookは、ユーザーがリポジトリで有効にするまでオフです。レビューの最後に、Claudeはこのhookを有効にするかどうかを1回だけ確認します。ゲートが有効な場合、Claudeが実行するすべての`git commit`を、ゲートが先にチェックします。

<details>
<summary>ゲートの動作</summary>

| 状況 | ゲートの動作 |
|---|---|
| レビューがない、またはレビューの対象外のファイルが変更された | コミットをブロックし、レビューを実行するようClaudeに伝える |
| レビューループの実行中、または未決定の項目が残っている | コミットをブロックする |
| レビューに合格した | コミット前にユーザーに確認する。ユーザーがこのリポジトリでコミットを委任している場合は、コミットを許可する |
| レビュー後に、レビュー済みのファイル、または`loop rule`が確認したルールの下書きと回帰テストだけが変更された | ユーザーに確認する |
| `git push`、force push | コミットを委任していても、必ず確認する |
| `--no-verify`を付けたコミット | コミットを委任していても確認する。レビューに合格していないコミットは引き続きブロックする |
| ゲートが読み取れないフォルダーでのコミット(例: `cd "$(...)"`、存在しないパス) | Claude Codeを起動したリポジトリでゲートが有効なら、コミットを委任していても確認する |

レビューなしで1回だけコミットするには、今回はレビューを省略するようClaudeに頼みます。ゲートの設定とコミットの委任は、リンクされたworktreeを含むリポジトリ全体に適用されます。レビューはworktreeごとに別です。すべてのケースは[review-loop README](../../plugins/review-loop/README.md#commit-gate)にあります。

</details>

### 設定

最初の5つの設定は1つのリポジトリに適用されます。設定を変更するには、`/review-loop:review-loop`の後に要望を入力します。そうすると、Claudeはスキルのコマンドを読み込んだ状態で変更できます。チェックの制限時間は環境変数なので、設定した場所であればどこでも適用されます。合計9分は固定です。

| 設定 | デフォルト | 入力する内容 |
|---|---|---|
| 修正前の確認 | オフ | 「P2はすべて先に確認して」または「P1とP2はすべて先に確認して」 |
| コミットゲート | 最初のレビューの最後に1回だけ確認 | 「コミットゲートを有効にして(または無効にして)」 |
| コミットの委任 | コミットのたびに確認 | 「このリポジトリではコミット前に確認しないで」 |
| 無人実行 | オフ | 1回だけなら「無人で実行して」、このリポジトリで続けるなら「このリポジトリで無人モードを有効にして(または無効にして)」。Claudeは何も質問せず、ユーザーの判断が必要なことは後回しにし、最後に行ったことと対応を待っていることをまとめて報告します |
| レビュアーのモデル | セッションのモデル | 「このリポジトリではレビュアーをsonnetで実行して」(またはopus、haiku、fable)、または「レビュアーをセッションのモデルで実行して」。各モデルが見つけたものとコストは測定結果にあります |
| チェックの制限時間 | チェックごとに5分、合計9分 | チェックごとの制限時間を変えるには`LIM_CHECK_TIMEOUT_MS`を設定 |

## 測定結果

[`evals/review-loop/behaviors.csv`](../../evals/review-loop/behaviors.csv)には、6つの軸(do、tell、ask、silence、stop、evidence)にわたる<!--total-->292個の動作が記載されています。CIの単体テストが、そのうち<!--tested-->286個をカバーします。この単体テストには、実際の一時的なgitリポジトリに対する実行と、コミットゲートhookのテストも含まれます。残りの<!--rest-->6個はモデルの実行が必要です。その<!--rest-->6個は、P3からP5について1回だけ確認すること、すべての手順をtodoリストに残し、飛ばす手順には理由を書くこと、修正したP1とP2ごとに回帰テストを書くこと、ユーザーが反論したら指摘をもう一度確かめること、何度も繰り返される種類の指摘にルール化を勧めること、原因が分からないまま追加されたコードを報告することです。最後の1個には、[`evals/review-loop/fixtures/reviewer-rubric/`](../../evals/review-loop/fixtures/reviewer-rubric/)にfixtureがあり、最初の一つには[`evals/review-loop/manual-behaviors.md`](../../evals/review-loop/manual-behaviors.md)に手動で実行した記録があります。

検出ベンチマークは、名前からはテストだと分からない一時的なリポジトリに置いた変更をレビュアーに渡します。[`evals/review-loop/detection/`](../../evals/review-loop/detection/)には、バグを一つずつ仕込んだ12個の変更と、問題のない6個の変更があります。[`evals/review-loop/detection-hard/`](../../evals/review-loop/detection-hard/)には、より難しい10個のバグと、怪しく見えるが問題のない6個の変更があります。難しいバグには、diffが触れていないファイルを見て初めて分かるバグ、四つのファイルをたどって初めて分かるバグ、183行のdiffの中にあるバグ、二つの検索の間の競合、非同期の書き込みが読む前に空にされるバッファ、エラー経路で保持されたままのロックなどがあります。各ケースを3回ずつ、通常セットは2026-10-25に、難しいセットは2026-10-26に実行した結果は次のとおりです。

| レビュアーのモデル | 通常セット: P1またはP2として見つけたバグ | 通常セット: 問題のない変更への誤ったP1またはP2 | 難しいセット: P1またはP2として見つけたバグ | 難しいセット: 問題のない変更への誤ったP1またはP2 | 難しいセットのコスト(48回の実行) |
|---|---|---|---|---|---|
| claude-opus-5-5 | 36件中36件 | 18件中0件 | 30件中30件 | 18件中0件 | $3.11 |
| claude-sonnet-5-5 | 未実行 | 未実行 | 30件中29件 | 18件中0件 | $1.14 |
| claude-haiku-5-5 | 未実行 | 未実行 | 30件中30件 | 18件中3件 | $0.09 |

ドル表記はClaude Codeが報告する定価換算の見積もり(`total_cost_usd`)であり、別途の請求書ではありません。Claudeのサブスクリプションアカウントでは、この実行はプランの使用量から差し引かれ、おおよそこの金額が請求されるのは`claude`がAPIキーで実行されるときだけです。

デフォルトでは、レビュアーはユーザーのセッションのモデルで実行されます。Opusは両方のセットで仕込んだバグをすべて見つけたため、このベンチマークではまだOpusが見つけるバグの減少を示せません。このベンチマークで`reviewer.md`の悪化をそもそも捉えられるのかを確かめるため、出力形式だけに削った`reviewer.md`でもOpusに難しいセットを実行させました。それでも30件中30件を見つけ、問題のない18回の実行で誤ったP2が1件出て、完全版のレビュアーでは55件だったP3からP5の指摘が83件出ました。Opusでは、これらのバグを見つけられるかは指示よりもモデルに左右され、より悪い`reviewer.md`は誤検出とノイズとして表れます。

Sonnetが見逃した1件では、非同期の書き込みの前に空にされるバッファについて指摘が一つも返りませんでした。Haikuの3件の誤検出はすべて同じ問題のないケース1件で出ており、このケースでは、2日間にわたって完全版のレビュアーでOpusを9回実行したときにも誤ったP2が1件出ました。

指摘は、仕込んだバグを変更された行で指摘した場合、または別のファイルを見て初めて分かるバグであればそのファイルの印を付けた行で指摘した場合に数えます。最初の実行の後、仕込んだバグをレビュアーが採点の受け付けない表現で指摘していた四つのケースにキーワードを追加し、保存済みのすべての実行をそのキーワードで採点し直しました。`node evals/review-loop/run-detection.mjs --runs 3`で再実行でき、難しいセットには`--cases evals/review-loop/detection-hard`を付け加えます。

上の表が、レビュアーのデフォルトのモデルの根拠です。難しいセットでは、Opusは30件中30件を見つけ、誤ったP1またはP2はありませんでした。Sonnetは30件中29件を見つけ、誤ったP1またはP2はなく、コストはOpusの約37%でした。Haikuは30件中30件を見つけ、問題のない18回の実行で誤ったP1またはP2を3件出しました。そのためデフォルトはセッションのモデルのままです。変更を書いたモデルとは別のモデルでレビューしたい場合は、Sonnetが安い選択肢です。

2026-11-05に、Opus、同じ`reviewer.md`、Claude Code 2.1.318で両方のセットを再実行しても、仕込んだバグはすべて見つかりました（36件中36件、30件中30件）。ただし各セットで問題のない変更1件にP2が付き、そのケースでは3回すべてで出ました。セットごとに問題のない実行18回中3回で、表の0/18とは異なります。詳細は[review-loop README](../../plugins/review-loop/README.md#measured-behavior)にあります。2件の指摘は[#285](https://github.com/lee-eojin/lim/issues/285)で確認しました。1件は実際の問題だったため、その変更を修正しました。もう1件は意図した丸め処理だったため、そのケースに明記しました。どちらのケースも、その後は再実行していません。

[`evals/review-loop/detection-languages/`](../../evals/review-loop/detection-languages/)には、Python、Rust、Goに仕込んだバグが8件と、問題のない変更が3件あります。2026-10-27の点数は、当時の仕込んだバグ6件と問題のない変更2件のセットに対するものです。1ケースあたり3回実行したところ、OpusとSonnetは18件中18件、Haikuは18件中16件を見つけ、どのモデルも問題のない6回の実行で誤ったP1またはP2を出しませんでした。詳細は[review-loop README](../../plugins/review-loop/README.md#measured-behavior)にあります。

<details>
<summary>コスト</summary>

`claude plugin details`は、review-loopのコストを次のように見積もっています。

| 部分 | 常時(すべてのセッション) | 実行するたび |
|---|---|---|
| review-loopスキル | 約210トークン | 約7,900トークン |
| レビュアーエージェント | 約60トークン | 約1,800トークン、加えてdiffと読み込むコード |

スキルのコストは実行ごとに1回かかります。レビュアーのコストはラウンドごとに1回かかり、1回のループは最大3ラウンドです。レビュアーのモデルによってこのコストは変わり、モデルごとのコストは上のベンチマークの表にあります。チェックはユーザーのマシンで実行されるため、トークンはかかりません。

</details>

review-loopは、LIM自身のpull requestの多くをレビューしてきました。[#8](https://github.com/lee-eojin/lim/pull/8)は、review-loopの初版で実行した2回のループを示しています。そのうち1回は、review-loop自身のテスト弱体化チェックの誤検知が原因で停止しました。この誤検知は、その後修正されました。[#46](https://github.com/lee-eojin/lim/pull/46)や[#192](https://github.com/lee-eojin/lim/pull/192)などのpull requestでは、review-loopのレポートと指摘ごとの判断を見ることができます。[#305](https://github.com/lee-eojin/lim/pull/305)のような最近のものは、代わりに根拠レポートを載せます。実行したコマンド、その出力、測っていないことが入ります。

## この仕組みにした理由

<details>
<summary>なぜ新しいレビュアーなのか</summary>

変更を書いたエージェントは、すべての行がなぜそこにあるかを知っているので、変更を正しいものとして読んでしまいます。diffと1行の意図だけを受け取ったレビュアーは、その理由をコードの中から見つけなければなりません。理由がコードになければ、それが指摘になります。ラウンドごとに新しいレビュアーを起動するので、レビュアーが自分の以前の判定を採点することはありません。

</details>

<details>
<summary>なぜスクリプトが停止を決めるのか</summary>

「これで完了？」と聞かれたモデルは、はいと答えがちです。review-loopのスクリプトは、代わりに数を数えます。P1とP2が残っていないとき、3ラウンドを終えたとき、2回修正しても指摘が残るとき、解決済みの指摘が再び現れたとき、P1 + P2が減らなくなったとき、修正がテストを弱めたときに停止します。未解決の指摘を残したまま停止するのは普通の結果であり、Claudeはそのことをはっきり伝えます。

</details>

<details>
<summary>なぜP1とP2には根拠が必要なのか</summary>

自信のある主張と証明された主張は、レポートの上では同じに見えます。P1とP2は、該当する行をそのまま引用し、誤った結果を生む入力を示し、既存の仕組みがそれを防げない理由を述べなければなりません。3つのうち1つでも欠けている場合、またはレビュアーがguessedのラベルを付けた場合、その指摘は検証されていない指摘として表示され、Claudeはそのためにコードを変更しません。

</details>

<details>
<summary>なぜコミットゲートはオプトインなのか</summary>

コミットをブロックするhookは、作業のやり方を変えます。そのため、リポジトリごとにユーザーが選ぶべきです。ゲートがなければ、「コミット前に確認する」はClaudeが従う指示にすぎません。ゲートがあれば、レビューに合格しないままClaudeが実行する`git commit`をhookがブロックします。ただし、hookはすべてを検知できるわけではありません。ユーザーが自分のターミナルで入力したコミットなど、検知できないものは[制限事項](#制限事項)にまとめています。

</details>

<details>
<summary>なぜpushしないのか</summary>

コミットはローカルにあり、簡単に取り消せます。pushはそうではありません。review-loopはコミットで止まり、ユーザーがコミットを委任していても、ゲートはpushのたびに確認します。

</details>

## データ

状態、diff、チェックのログ、判断の記録(decision ledger)は、リポジトリ内の`.git/lim/review-loop/`に保存されます。Claudeは各レビューを作業ツリーの`.lim-review/`に一時的に書き込みます。gitは`.git/info/exclude`によってこのフォルダーを無視し、review-loopはファイルを読み込んだ後に削除します。ルールを確認するとき、review-loopは修正前のコードをリポジトリ外の一時フォルダーに書き込み、終わったら削除します。リセットするには、`.git/lim/review-loop/`を削除します。サブモジュール、または`git init --separate-git-dir`で作ったリポジトリでは、`.git`はファイルなので、このパスはありません。リンクされたworktreeでは、レビューは1つのフォルダーに、リポジトリ全体で共有する設定は別のフォルダーに保存されます。どちらの場合も、フォルダーの場所とリセットの方法は[review-loop README](../../plugins/review-loop/README.md#data)にあります。

review-loop自体はネットワーク通信を行いません。Claudeとレビュアーは、diff、指摘、チェックの出力を、セッション内の他のファイルと同じように読みます。そのため、これらの内容は、Claude Codeセッションの他の内容と同じように、モデルの提供元に送信されます。

## 制限事項

- チェックは`package.json`のスクリプト、Makefileのターゲット、Go、Rust、設定済みのPythonツール(pytest、ruff、mypy)、Gradle、Maven、.NET、プロジェクトが使っているRubyツール(rspec、rake test、rubocop)の順に、リポジトリのルートと、変更が触れたサブフォルダーのプロジェクト(1ラウンドに最大4つ)から検出します。
- 各チェックは最大5分、すべてのチェックの合計は最大9分です。
- 修正がテストやチェックを弱めていないかを見て止めるスクリプトが読むのは、JavaScriptとTypeScriptのファイル、`__snapshots__/`配下の変更、`.github/workflows/`配下の変更だけです。他の言語で`@pytest.mark.skip`や`t.Skip()`のようにテストを飛ばしたり、lintルールをオフにしたりしても、ループは止まりません。
- コミットゲートが無効の場合、コミット前の確認はClaudeへの指示であり、保証ではありません。
- レポートはhook経由で届きます。hookをすべてオフにすると（`disableAllHooks`）、レポートを返したコマンドの折りたたまれた出力の中でしか見えません。コミットゲートもhookなので一緒にオフになり、合格したレビューがなくてもClaudeのコミットはブロックされません。
- コミットゲートがチェックするのは、ClaudeがBashツールで実行するコマンドだけです。ユーザーが自分のターミナルで入力したコミットはチェックしません。`git ci`のようなgitのエイリアスを通したコミットは、`git commit`と同じようにチェックします。コミットするシェルエイリアス(`!...`)は、ゲートが中身を見られないため確認を求めます。`git -c alias.ci=commit`のようにその場で設定したエイリアスはエイリアスとして読まれないため、ゲートが確認を求めます。
- リポジトリではないフォルダーでClaude Codeを起動した場合、ゲートはリポジトリを特定できないコミットをチェックできません。例: `cd "$(...)"`の後のコミット。
- レビュー対象は、`git add -A`が含めるすべての変更です。手動で選んでステージした変更だけをレビューするわけではありません。
- ルールと回帰テストは一時的なコピーで確認します。このコピーには、追跡対象のファイルと、ルートおよび指摘と下書きがあるプロジェクトの`node_modules`へのリンクが含まれます。`.env`など、その他の無視されたファイルは含まれません。そのため、それらが必要なチェックでは、ルールやテストが未証明、または誤った理由で検出されたと報告されます。どちらなのかは、Claudeが失敗の内容を読んで判断します。

## FAQ

**review-loopは自動で開始しますか？**
常に開始するわけではありません。Claudeは、スキルの説明が会話に合うと判断した場合にだけ、そのスキルを開始します。ユーザーがClaudeにレビューやコミットを頼むと、Claudeがreview-loopを開始する場合がありますが、開始する保証はありません。`/review-loop:review-loop`コマンドを使うと、必ずreview-loopが開始します。ユーザーがコミットゲートを有効にすると、レビューのないコミットはブロックされます。そのとき、Claudeは先にreview-loopを実行するよう指示を受けます。

**pushやmergeをしますか？**
一切しません。ユーザーが「このリポジトリでは今後確認しない」を選んでいなければ、すべてのコミットの前に確認します。この設定を元に戻すには、review-loopのコミット委任をオフにするようClaudeに頼みます。

**他のプラグインと競合しますか？**
review-loopが追加するのは、スキル1つ、エージェント1つ、hook2つです。コミットゲートのhookはBashコマンドを読み、`git commit`と`git push`にだけ反応し、ユーザーがそのリポジトリでコミットゲートを有効にしていなければ何もしません。レポートhookはreview-loopのスクリプトを実行するコマンドにだけ反応し、返されたレポートを表示します。名前はすべて`review-loop:`で始まるため、他のプラグインの名前と衝突しません。ユーザーが普通の文章で頼んだ場合は、Claudeが別のレビュースキルを選ぶ場合があります。コマンドを使えば、必ずreview-loopが開始します。

**ループの途中でセッションが終了した場合はどうなりますか？**
コマンドをもう一度実行します。コマンドは、停止したラウンドとステップから続けるか、最初からやり直すかを提案します。

**アンインストールするには？**

```
claude plugin uninstall review-loop@lim
claude plugin marketplace remove lim
```

その後、review-loopを実行した各リポジトリで`.git/lim/review-loop/`と、`.git/info/exclude`の`.lim-review/`の行を削除します。サブモジュール、または`git init --separate-git-dir`で作ったリポジトリでは、`.git`はファイルなので、これらのパスはありません。リンクされたworktreeには、そのworktree専用のフォルダーもあります。どちらの場合も、フォルダーの場所の調べ方は[review-loop README](../../plugins/review-loop/README.md#data)にあります。excludeファイルのパスは`git rev-parse --git-path info/exclude`で表示できます。作業ツリーに`.lim-review/`フォルダーが残っている場合は、それも削除します。

## 自分のものにする

review-loopは、プロジェクトにすでにあるチェックを使って動きます。`typecheck`、`lint`、`test`スクリプトが充実しているほど、レビューのうち、読んで判断する部分が減り、測定で確かめる部分が増えます。

- 何かが変わる前に重大な指摘を見たい場合は、すべてのP2、またはすべてのP1とP2を先に確認するようClaudeに頼みます。
- 信頼しているリポジトリでコミットを毎回承認するのが面倒な場合は、そのリポジトリでコミットを委任します。コミットゲートが有効なら、pushについては引き続き確認されます。
- 同じコメントを何度も受ける場合は、「ルールにする」を選びます。次のレビューからは、その間違いをプロジェクトのlinterやテストが最初から検出します。
- 別の流れにしたい場合は、プラグインをフォークします。スキルは250行未満の`SKILL.md`1つで、ループのロジックは`plugins/review-loop/skills/review-loop/scripts/loop.mjs`という1つのスクリプトです。

## LIMの作り方

- **まずIssueから。** すべての変更はIssueから始まります。変更はpull requestを通じて取り込まれ、メンテナーがそのpull requestをsquash mergeします。
- **自分自身でレビュー。** review-loopはLIM自身のpull requestの多くをレビューしてきており、説明欄にはレポートと指摘ごとの判断が載ります。最近のものは、代わりに根拠レポートを載せます。
- **プラグインごとのバージョン。** 各プラグインはSemantic Versioningに従い、独自の`CHANGELOG.md`を持ち、`<plugin>--v<version>`の形式でタグを付けます。マイナーリリースとメジャーリリースでは、GitHub Releaseを作成します。
- **意図的に小さく。** 1つのプラグインが持つのは、エントリースキル1つ、250行未満の`SKILL.md`、オプトインのhookです。ただし、プラグイン自身のコマンドが返した内容を表示するだけのhookは例外です。

## ロードマップ

- [`evals/e2e/`](../../evals/e2e/README.md)のヘッドレスな Claude Code セッションを超えるモデルレベルの評価：サンドボックスで review-loop が git を起動できるようになった後の`claude plugin eval`と、レビューの品質とコストのブラインド比較

## コントリビュート

Issueとpull requestを歓迎します。まず[CONTRIBUTING.md](../../CONTRIBUTING.md)を読んでください。

## ライセンス

MITライセンスです。詳細は[LICENSE](../../LICENSE)を参照してください。
