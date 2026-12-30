# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> Este documento es una traducción del [README en inglés](../../README.md) en su versión del 2026-12-23. Si los dos documentos son diferentes, el README en inglés es el correcto.

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | Español | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | [Bahasa Indonesia](README.id.md)

**Less is more.** Claude escribió el código. Pide una segunda opinión antes del commit.

LIM reúne cinco pequeños plugins para Claude Code. Cada uno se ocupa de una sola tarea.

![En Claude Code, review-loop detecta un error, lo corrige y pasa las comprobaciones](../demo/review-loop.gif)

<sub>Sesión real, recortada y acelerada. El error se introdujo a propósito.</sub>

## Instalación

Necesitas Claude Code, git y Node.js 18 o una versión posterior. Ejecuta estos comandos en Claude Code.

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Reinicia Claude Code si te lo pide. Abre un repositorio con cambios pendientes de commit.

**Antes de empezar**, comprueba que no haya archivos que quieras excluir. La revisión abarca todo lo que prepararía `git add -A`, incluidos los archivos sin seguimiento que git no ignora.

```
/review-loop:review-loop
```

Claude ejecuta tus comprobaciones. Un nuevo revisor examina los cambios. Claude corrige los problemas graves y te consulta sobre los demás. Por defecto, pide permiso antes de hacer un commit. Nunca hace push.

## Plugins

Al agregar el marketplace solo registras el catálogo. Instala los plugins que quieras. Por ejemplo, para añadir verify, usa `/plugin install verify@lim`.

| Plugin | Estado | Función |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | Revisa los cambios, corrige los problemas con evidencia de nivel P1 (corrección obligatoria) y P2 (recomendada) y comprueba las correcciones. |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | Explica código, errores y conceptos en tu idioma. Empieza por la respuesta. |
| [verify](../../plugins/verify) | 0.6.1 | Ejecuta cada función y guarda los comandos y sus salidas como evidencia. |
| [gap-map](../../plugins/gap-map) | 0.3.0 | Muestra qué partes de la implementación de un lenguaje aún no cuentan con pruebas que pasen. |
| [ledger](../../plugins/ledger) | 0.2.0 | Registra observaciones, inferencias y preguntas abiertas. Vuelve a comprobar la evidencia de cada respuesta. |

## En acción

**Bloquea los commits sin revisión.** Activa el [commit gate](../../plugins/review-loop/README.md#commit-gate) en un repositorio para impedir que Claude haga un commit sin revisión desde su herramienta Bash. No afecta a los comandos que escribes en tu terminal.

![El commit gate bloquea el intento de Claude de hacer un commit sin revisión](../demo/commit-gate.gif)

**Averigua por qué falló una función.** [verify](../../plugins/verify) ejecuta las comprobaciones de tu [mapa de funciones](../guide/07-reproduce-with-verify.md) y muestra qué falló. Si una comprobación reproduce un problema detectado en la revisión, debe pasar tras la corrección.

![verify ejecuta las funciones e indica qué comprobación falló y por qué](../demo/verify.gif)

## ¿Qué tal funciona?

Las pruebas de CI cubren <!--tested-->286 de los <!--total-->292 [comportamientos de review-loop](../../evals/review-loop/behaviors.csv). Los <!--rest-->6 restantes requieren ejecutar el modelo.

En la prueba más difícil, Opus detectó el error introducido en 30 de 30 ejecuciones y Sonnet en 29 de 30. Cada uno de los 10 errores se probó 3 veces.

Son ejemplos pequeños. Un revisor puede pasar por alto errores o señalar código correcto. Consulta los [resultados y las repeticiones](../../plugins/review-loop/README.md#measured-behavior) y el [coste por revisión](../guide/04-cost-and-limits.md).

## Más información

- [Haz tu primera revisión paso a paso](../guide/01-first-review.md) o [explora la guía](../guide/README.md).
- Consulta la documentación de [review-loop](../../plugins/review-loop/README.md), [clear-explain](../../plugins/clear-explain/README.md), [verify](../../plugins/verify/README.md), [gap-map](../../plugins/gap-map/README.md) y [ledger](../../plugins/ledger/README.md).
- En la [hoja de ruta](../guide/README.md#roadmap) encontrarás las evaluaciones previstas.

## Cómo contribuir

Haz un fork de LIM para adaptarlo a tu forma de trabajar. Los issues y los pull requests son bienvenidos. Empieza por [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Licencia

MIT. Consulta [LICENSE](../../LICENSE).
