# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> Ce document est une traduction du [README en anglais](../../README.md) dans sa version du 2026-12-23. Si les deux documents sont différents, le README en anglais est la référence correcte.

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | Français | [Deutsch](README.de.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

**Less is more.** Claude a écrit le code. Demandez un deuxième avis avant le commit.

LIM regroupe cinq petits plugins pour Claude Code. Chacun remplit une seule tâche.

![Dans Claude Code, review-loop détecte un bug, le corrige et passe les vérifications](../demo/review-loop.gif)

<sub>Session réelle, raccourcie et accélérée. Le bug a été introduit volontairement.</sub>

## Installation

Vous avez besoin de Claude Code, de git et de Node.js 18 ou d'une version ultérieure. Saisissez ces commandes dans Claude Code.

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Redémarrez Claude Code si nécessaire. Ouvrez un dépôt avec des modifications en attente de commit.

**Avant de commencer**, vérifiez qu’aucun fichier indésirable ne traîne dans le dépôt. La revue porte sur tout ce que `git add -A` ajouterait à l’index, y compris les fichiers non suivis que git n’ignore pas.

```
/review-loop:review-loop
```

Claude lance vos vérifications. Un autre agent examine les modifications. Claude corrige les problèmes graves et vous consulte pour le reste. Par défaut, il vous demande confirmation avant chaque commit. Il ne fait jamais de push.

## Plugins

L’ajout du marketplace enregistre uniquement le catalogue. Installez les plugins de votre choix. Pour ajouter verify, par exemple, utilisez `/plugin install verify@lim`.

| Plugin | État | Rôle |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | Examine les modifications, corrige les problèmes avérés de niveau P1 (correction obligatoire) et P2 (recommandée), puis vérifie les corrections. |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | Explique le code, les erreurs et les concepts dans votre langue, en commençant par la réponse. |
| [verify](../../plugins/verify) | 0.6.1 | Exécute chaque fonctionnalité et conserve les commandes et leurs sorties comme preuves. |
| [gap-map](../../plugins/gap-map) | 0.3.0 | Indique quelles parties de l’implémentation d’un langage n’ont pas encore de tests concluants. |
| [ledger](../../plugins/ledger) | 0.2.0 | Consigne les observations, les déductions et les questions ouvertes. Revérifie les preuves à l’appui de chaque réponse. |

## En pratique

**Bloquer les commits sans revue.** Activez le [commit gate](../../plugins/review-loop/README.md#commit-gate) dans un dépôt pour empêcher Claude de faire un commit sans revue via son outil Bash. Ce contrôle ne s’applique pas aux commandes saisies dans votre terminal.

![Le commit gate bloque une tentative de commit sans revue de Claude](../demo/commit-gate.gif)

**Comprendre un échec.** [verify](../../plugins/verify) exécute les vérifications de votre [carte des fonctionnalités](../guide/07-reproduce-with-verify.md) et indique la cause de l’échec. Si une vérification reproduit un problème relevé lors de la revue, elle doit réussir après la correction.

![verify exécute les fonctionnalités et indique quelle vérification a échoué et pourquoi](../demo/verify.gif)

## Est-ce efficace ?

Les tests de la CI couvrent <!--tested-->286 des <!--total-->292 [comportements de review-loop](../../evals/review-loop/behaviors.csv). Les <!--rest-->6 autres nécessitent l’exécution du modèle.

Sur le jeu de tests le plus difficile, Opus a détecté le bug introduit dans 30 essais sur 30 et Sonnet dans 29 sur 30. Chacun des 10 bugs a été testé 3 fois.

Ces exemples sont de petite taille. Un agent peut manquer un bug ou signaler du code correct. Consultez les [résultats des essais initiaux et répétés](../../plugins/review-loop/README.md#measured-behavior) et le [coût par revue](../guide/04-cost-and-limits.md).

## En savoir plus

- [Suivez votre première revue pas à pas](../guide/01-first-review.md) ou [parcourez le guide](../guide/README.md).
- Consultez la documentation de [review-loop](../../plugins/review-loop/README.md), [clear-explain](../../plugins/clear-explain/README.md), [verify](../../plugins/verify/README.md), [gap-map](../../plugins/gap-map/README.md) et [ledger](../../plugins/ledger/README.md).
- La [feuille de route](../guide/README.md#roadmap) présente les évaluations prévues.

## Contribuer

Créez un fork de LIM pour l’adapter à vos méthodes de travail. Les issues et les pull requests sont les bienvenues. Commencez par [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Licence

MIT. Voir [LICENSE](../../LICENSE).
