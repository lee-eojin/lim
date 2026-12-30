# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> 이 문서는 2026-12-23 시점의 [영어 README](../../README.md)를 번역한 문서입니다. 두 문서의 내용이 다르면 영어 README가 맞습니다.

[English](../../README.md) | 한국어 | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

**Less is more.** Claude가 쓴 코드, 커밋하기 전에 한 번 더 봅니다.

LIM은 작은 Claude Code 플러그인 5개를 모은 저장소입니다. 각 플러그인은 한 가지 일만 합니다.

![Claude Code에서 review-loop를 실행해 버그를 찾고 고친 뒤 검사를 통과하는 모습](../demo/review-loop.gif)

<sub>실제 세션을 녹화한 뒤 짧게 자르고 빠르게 돌렸습니다. 버그는 미리 심어 두었습니다.</sub>

## 설치

Claude Code, git, Node.js 18 이상이 필요합니다. Claude Code 안에서 아래 명령을 입력합니다.

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

재시작 안내가 나오면 Claude Code를 다시 시작합니다. 커밋하지 않은 변경 사항이 있는 저장소를 엽니다.

**시작하기 전에** 불필요한 파일이 남아 있는지 확인합니다. `git add -A`로 stage되는 모든 변경을 리뷰하므로, 아직 추적하지 않는 새 파일도 git이 무시하지 않으면 리뷰에 들어갑니다.

```
/review-loop:review-loop
```

Claude가 프로젝트의 검사를 실행하고, 새 리뷰어가 변경 사항을 읽습니다. 심각한 문제는 Claude가 고치고, 나머지는 어떻게 할지 묻습니다. 커밋하기 전에도 기본으로 묻습니다. push는 절대 하지 않습니다.

## 플러그인

marketplace를 추가하면 카탈로그만 등록됩니다. 플러그인은 원하는 것만 골라 설치합니다. 예를 들어 verify를 추가하려면 `/plugin install verify@lim`을 입력합니다.

| 플러그인 | 상태 | 하는 일 |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | 변경 사항을 리뷰하고, 근거가 있는 P1(반드시 수정)과 P2(수정 권장) 문제를 고친 뒤 수정 결과를 다시 점검합니다. |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | 코드, 에러, 개념을 사용자의 언어로 결론부터 설명합니다. |
| [verify](../../plugins/verify) | 0.6.1 | 각 기능을 직접 실행하고 명령과 출력을 증거로 남깁니다. |
| [gap-map](../../plugins/gap-map) | 0.3.0 | 언어 구현에서 통과하는 테스트가 아직 없는 부분을 보여 줍니다. |
| [ledger](../../plugins/ledger) | 0.2.0 | 관찰, 추론, 미해결 질문을 나눠 기록하고, 답마다 증거를 다시 확인합니다. |

## 동작 예시

**리뷰 없는 커밋 막기.** 저장소에서 [커밋 게이트](../../plugins/review-loop/README.md#commit-gate)를 켜면, Claude가 리뷰 없이 Bash 도구로 커밋하려 할 때 막습니다. 사용자가 터미널에서 직접 입력한 명령은 검사하지 않습니다.

![커밋 게이트가 리뷰 없이 커밋하려는 Claude의 시도를 막는 모습](../demo/commit-gate.gif)

**기능이 실패한 이유 보기.** [verify](../../plugins/verify)는 [feature map](../guide/07-reproduce-with-verify.md)의 검사를 실행해 실패 원인을 보여 줍니다. 어떤 검사가 리뷰의 지적 사항을 재현했다면, 수정한 뒤 같은 검사를 통과해야 합니다.

![verify가 기능을 실행하고 어느 검사가 왜 실패했는지 보여 주는 모습](../demo/verify.gif)

## 검증 결과

CI 테스트가 [review-loop 동작](../../evals/review-loop/behaviors.csv) <!--total-->292개 중 <!--tested-->286개를 검증합니다. 나머지 <!--rest-->6개는 모델 실행이 필요합니다.

어려운 벤치마크에서 Opus는 30회 중 30회 모두 심은 버그를 찾았습니다. Sonnet은 30회 중 29회 찾았습니다. 이 벤치마크는 버그 10개를 각각 3회씩 실행했습니다.

작은 예제로 측정한 결과입니다. 리뷰어는 버그를 놓치기도 하고 정상 코드를 지적하기도 합니다. 자세한 내용은 [측정 결과와 재실행 기록](../../plugins/review-loop/README.md#measured-behavior)과 [리뷰당 비용](../guide/04-cost-and-limits.md)에 있습니다.

## 더 알아보기

- 처음이라면 [첫 리뷰 따라 하기](../guide/01-first-review.md)부터 시작합니다. 나머지는 [전체 가이드](../guide/README.md)에 있습니다.
- 플러그인별 문서: [review-loop](../../plugins/review-loop/README.md), [clear-explain](../../plugins/clear-explain/README.md), [verify](../../plugins/verify/README.md), [gap-map](../../plugins/gap-map/README.md), [ledger](../../plugins/ledger/README.md)
- 앞으로의 평가 계획은 [로드맵](../guide/README.md#roadmap)에 있습니다.

## 기여하기

LIM을 fork해서 자기 작업 방식에 맞게 바꿔도 좋습니다. 이슈와 pull request를 환영합니다. 기여 방법은 [CONTRIBUTING.md](../../CONTRIBUTING.md)에 있습니다.

## 라이선스

MIT 라이선스입니다. 자세한 내용은 [LICENSE](../../LICENSE)에 있습니다.
