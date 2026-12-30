# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> Dies ist eine Übersetzung der [englischen README](../../README.md) auf dem Stand vom 2026-12-23. Wenn sich die beiden unterscheiden, gilt die englische README.

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | Deutsch | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

**Less is more.** Claude hat den Code geschrieben. Lass vor dem Commit noch jemanden draufschauen.

LIM besteht aus fünf kleinen Plugins für Claude Code. Jedes hat genau eine Aufgabe.

![review-loop findet in Claude Code einen Fehler, behebt ihn und besteht die Checks](../demo/review-loop.gif)

<sub>Eine echte Sitzung, gekürzt und beschleunigt. Der Fehler wurde absichtlich eingebaut.</sub>

## Installation

Du brauchst Claude Code, git und Node.js 18 oder neuer. Gib diese Befehle in Claude Code ein.

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Starte Claude Code neu, wenn du dazu aufgefordert wirst. Öffne ein Repository mit Änderungen, die du noch nicht committet hast.

**Prüfe vor dem Start**, ob noch unerwünschte Dateien im Arbeitsverzeichnis liegen. Das Review umfasst alles, was `git add -A` vormerken würde, auch neue Dateien, die git nicht ignoriert.

```
/review-loop:review-loop
```

Claude führt deine Checks aus. Ein neuer Reviewer prüft die Änderungen. Claude behebt schwerwiegende Probleme und fragt dich bei den übrigen. Standardmäßig fragt Claude vor dem Commit nach. Claude pusht nie.

## Plugins

Wenn du den Marketplace hinzufügst, registrierst du nur den Katalog. Installiere die Plugins einzeln nach Bedarf, etwa verify mit `/plugin install verify@lim`.

| Plugin | Status | Aufgabe |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | Prüft Änderungen, behebt belegte Probleme der Stufen P1 (Pflicht) und P2 (empfohlen) und prüft die Korrekturen. |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | Erklärt Code, Fehler und Konzepte in deiner Sprache. Die Antwort steht am Anfang. |
| [verify](../../plugins/verify) | 0.6.1 | Führt jede Funktion aus und speichert Befehle und Ausgaben als Belege. |
| [gap-map](../../plugins/gap-map) | 0.3.0 | Zeigt, für welche Teile einer Sprachimplementierung noch erfolgreiche Tests fehlen. |
| [ledger](../../plugins/ledger) | 0.2.0 | Hält Beobachtungen, Schlussfolgerungen und offene Fragen fest. Prüft die Belege für jede Antwort erneut. |

## Beispiele

**Commits ohne Review blockieren.** Aktiviere das [Commit-Gate](../../plugins/review-loop/README.md#commit-gate) in einem Repository. Dann kann Claude über sein Bash-Tool nur nach einem Review committen. Befehle in deinem eigenen Terminal bleiben davon unberührt.

![Das Commit-Gate blockiert Claudes Commit ohne Review](../demo/commit-gate.gif)

**Fehlerursachen finden.** [verify](../../plugins/verify) führt die Checks aus deiner [Funktionsübersicht](../guide/07-reproduce-with-verify.md) aus und zeigt, was schiefging. Reproduziert ein Check ein Problem aus dem Review, muss derselbe Check nach der Korrektur bestehen.

![verify führt die Funktionen aus und zeigt, welcher Check warum fehlschlägt](../demo/verify.gif)

## Wie gut funktioniert das?

Die CI-Tests decken <!--tested-->286 von <!--total-->292 [Verhaltensweisen von review-loop](../../evals/review-loop/behaviors.csv) ab. Für die übrigen <!--rest-->6 ist ein Modelllauf nötig.

Im schwierigeren Benchmark fand Opus den eingebauten Fehler in 30 von 30 Durchläufen, Sonnet in 29 von 30. Jeder der 10 Fehler wurde 3 Mal getestet.

Die Beispiele sind klein. Reviewer können Fehler übersehen oder funktionierenden Code beanstanden. Sieh dir die [Ergebnisse und Wiederholungen](../../plugins/review-loop/README.md#measured-behavior) und die [Kosten pro Review](../guide/04-cost-and-limits.md) an.

## Mehr erfahren

- [Dein erstes Review Schritt für Schritt](../guide/01-first-review.md) oder [zum Leitfaden](../guide/README.md).
- Dokumentation zu [review-loop](../../plugins/review-loop/README.md), [clear-explain](../../plugins/clear-explain/README.md), [verify](../../plugins/verify/README.md), [gap-map](../../plugins/gap-map/README.md) und [ledger](../../plugins/ledger/README.md).
- Die [Roadmap](../guide/README.md#roadmap) zeigt, welche Auswertungen geplant sind.

## Mitmachen

Passe LIM in einem Fork an deine Arbeitsweise an. Issues und Pull Requests sind willkommen. Beginne mit [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Lizenz

MIT. Siehe [LICENSE](../../LICENSE).
