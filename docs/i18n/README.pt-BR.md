# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> Este documento é uma tradução do [README em inglês](../../README.md) na versão de 2026-12-23. Se os dois documentos forem diferentes, o README em inglês é o correto.

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | Português (Brasil) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

**Less is more.** O Claude escreveu o código. Peça uma segunda opinião antes do commit.

O LIM reúne cinco pequenos plugins para o Claude Code. Cada um tem uma única função.

![No Claude Code, o review-loop encontra um bug, corrige o problema e passa nas verificações](../demo/review-loop.gif)

<sub>Sessão real, editada e acelerada. O bug foi inserido de propósito.</sub>

## Instalação

Você precisa do Claude Code, do git e do Node.js 18 ou de uma versão mais recente. Digite estes comandos no Claude Code.

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Reinicie o Claude Code se ele pedir. Abra um repositório com alterações que ainda não entraram em um commit.

**Antes de começar**, veja se há arquivos que você prefere deixar de fora. A revisão inclui tudo o que `git add -A` prepararia para o commit, inclusive arquivos não rastreados que o git não ignora.

```
/review-loop:review-loop
```

O Claude executa suas verificações. Um novo revisor analisa as alterações. O Claude corrige os problemas graves e consulta você sobre os demais. Por padrão, pede confirmação antes do commit. Nunca faz push.

## Plugins

Adicionar o marketplace apenas registra o catálogo. Instale só os plugins que quiser. Por exemplo, use `/plugin install verify@lim` para adicionar o verify.

| Plugin | Status | Função |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | Revisa as alterações, corrige problemas comprovados de nível P1 (correção obrigatória) e P2 (recomendada) e verifica as correções. |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | Explica código, erros e conceitos no seu idioma, começando pela resposta. |
| [verify](../../plugins/verify) | 0.6.1 | Executa cada funcionalidade e salva os comandos e as saídas como evidência. |
| [gap-map](../../plugins/gap-map) | 0.3.0 | Mostra quais partes da implementação de uma linguagem ainda não têm testes que passam. |
| [ledger](../../plugins/ledger) | 0.2.0 | Registra observações, inferências e perguntas em aberto. Confere novamente as evidências de cada resposta. |

## Veja em ação

**Bloqueie commits sem revisão.** Ative o [commit gate](../../plugins/review-loop/README.md#commit-gate) no repositório para impedir que o Claude faça commits sem revisão pela ferramenta Bash. Os comandos que você digita no seu terminal não são afetados.

![O commit gate bloqueia a tentativa do Claude de fazer um commit sem revisão](../demo/commit-gate.gif)

**Descubra por que uma funcionalidade falhou.** O [verify](../../plugins/verify) executa as verificações do [mapa de funcionalidades](../guide/07-reproduce-with-verify.md) e mostra o que deu errado. Se uma verificação reproduzir um problema apontado na revisão, ela precisa passar depois da correção.

![O verify executa as funcionalidades e mostra qual verificação falhou e por quê](../demo/verify.gif)

## Funciona bem?

Os testes de CI cobrem <!--tested-->286 dos <!--total-->292 [comportamentos do review-loop](../../evals/review-loop/behaviors.csv). Os <!--rest-->6 restantes exigem uma execução do modelo.

No benchmark mais difícil, o Opus detectou o bug inserido em 30 de 30 execuções e o Sonnet em 29 de 30. Cada um dos 10 bugs foi testado 3 vezes.

Os exemplos são pequenos. Um revisor pode deixar passar um bug ou apontar um problema em código correto. Confira os [resultados dos testes e das repetições](../../plugins/review-loop/README.md#measured-behavior) e o [custo por revisão](../guide/04-cost-and-limits.md).

## Saiba mais

- [Faça sua primeira revisão passo a passo](../guide/01-first-review.md) ou [consulte o guia](../guide/README.md).
- Leia a documentação dos plugins [review-loop](../../plugins/review-loop/README.md), [clear-explain](../../plugins/clear-explain/README.md), [verify](../../plugins/verify/README.md), [gap-map](../../plugins/gap-map/README.md) e [ledger](../../plugins/ledger/README.md).
- Consulte o [roteiro](../guide/README.md#roadmap) para saber quais avaliações estão previstas.

## Como contribuir

Faça um fork do LIM para adaptá-lo ao seu fluxo de trabalho. Issues e pull requests são bem-vindos. Comece pelo [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Licença

MIT. Veja [LICENSE](../../LICENSE).
