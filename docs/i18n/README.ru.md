# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> Это перевод [README на английском](../../README.md) по состоянию на 2026-12-23. Если тексты различаются, правильным считается README на английском.

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | Русский | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

**Less is more.** Код написал Claude. Перед коммитом попросите ещё кого-нибудь его проверить.

LIM объединяет пять небольших плагинов для Claude Code. У каждого своя задача.

![В Claude Code плагин review-loop находит ошибку, исправляет её и проходит проверки](../demo/review-loop.gif)

<sub>Запись реального сеанса сокращена и ускорена. Ошибку добавили специально.</sub>

## Установка

Вам нужны Claude Code, git и Node.js 18 или новее. Введите эти команды в Claude Code.

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Если Claude Code попросит перезапуск, перезапустите его. Откройте репозиторий с незакоммиченными изменениями.

**Перед запуском** проверьте, нет ли лишних файлов. В ревью попадёт всё, что команда `git add -A` добавила бы в индекс, включая неотслеживаемые файлы, которые git не игнорирует.

```
/review-loop:review-loop
```

Claude запускает ваши проверки. Новый ревьюер изучает изменения. Claude исправляет серьёзные ошибки, а по остальным вопросам советуется с вами. По умолчанию он запрашивает подтверждение перед коммитом. Он никогда не выполняет push.

## Плагины

При добавлении marketplace регистрируется только каталог. Устанавливайте нужные плагины по отдельности. Например, для установки verify выполните `/plugin install verify@lim`.

| Плагин | Статус | Задача |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | Проверяет изменения, устраняет подтверждённые проблемы P1 (исправить обязательно) и P2 (желательно), затем проверяет исправления. |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | Объясняет код, ошибки и понятия на вашем языке. Начинает с ответа. |
| [verify](../../plugins/verify) | 0.6.1 | Запускает каждую функцию и сохраняет команды и их вывод в качестве доказательств. |
| [gap-map](../../plugins/gap-map) | 0.3.0 | Показывает, для каких частей реализации языка ещё нет успешно пройденных тестов. |
| [ledger](../../plugins/ledger) | 0.2.0 | Фиксирует наблюдения, выводы и открытые вопросы. Перепроверяет основания для каждого ответа. |

## Как это работает

**Блокировка коммитов без ревью.** Включите [commit gate](../../plugins/review-loop/README.md#commit-gate) в репозитории, чтобы Claude не мог сделать коммит через инструмент Bash без ревью. Команды, которые вы вводите в своём терминале, под это ограничение не попадают.

![Commit gate блокирует попытку Claude сделать коммит без ревью](../demo/commit-gate.gif)

**Поиск причины сбоя.** [verify](../../plugins/verify) запускает проверки из [карты функций](../guide/07-reproduce-with-verify.md) и показывает, что пошло не так. Если проверка воспроизводит проблему, найденную при ревью, после исправления эта же проверка должна пройти.

![verify запускает функции и показывает, какая проверка не прошла и почему](../demo/verify.gif)

## Насколько это эффективно?

В [списке для review-loop](../../evals/review-loop/behaviors.csv) <!--total-->292 варианта поведения. Тесты в CI охватывают <!--tested-->286 вариантов. Ещё <!--rest-->6 вариантов требуют запуска модели.

В более сложном наборе задач Opus нашёл заложенную ошибку в 30 запусках из 30, а Sonnet в 29 из 30. Каждую из 10 ошибок проверяли 3 раза.

Примеры небольшие. Ревьюер может пропустить ошибку или счесть правильный код ошибочным. См. [результаты первых и повторных запусков](../../plugins/review-loop/README.md#measured-behavior) и [стоимость ревью](../guide/04-cost-and-limits.md).

## Подробнее

- [Пройдите первое ревью шаг за шагом](../guide/01-first-review.md) или [откройте руководство](../guide/README.md).
- Документация плагинов [review-loop](../../plugins/review-loop/README.md), [clear-explain](../../plugins/clear-explain/README.md), [verify](../../plugins/verify/README.md), [gap-map](../../plugins/gap-map/README.md) и [ledger](../../plugins/ledger/README.md).
- Планы по оценке качества приведены в [дорожной карте](../guide/README.md#roadmap).

## Как помочь проекту

Сделайте форк LIM и адаптируйте его к своему рабочему процессу. Мы принимаем issue и pull request. Начните с [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Лицензия

MIT. См. [LICENSE](../../LICENSE).
