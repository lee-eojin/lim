# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> Ini adalah terjemahan dari [README bahasa Inggris](../../README.md) per 2026-12-23. Jika keduanya berbeda, README bahasa Inggris yang benar.

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md) | Bahasa Indonesia

**Less is more.** Claude yang menulis kodenya. Minta pendapat kedua sebelum commit.

LIM berisi lima plugin kecil untuk Claude Code. Setiap plugin punya satu tugas.

![Jalankan review-loop di Claude Code untuk menemukan bug, memperbaikinya, dan lolos pemeriksaan](../demo/review-loop.gif)

<sub>Rekaman sesi asli yang dipangkas dan dipercepat. Bug sengaja disisipkan.</sub>

## Instalasi

Kamu membutuhkan Claude Code, git, dan Node.js 18 atau lebih baru. Masukkan perintah berikut di Claude Code.

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Mulai ulang Claude Code jika diminta. Buka repository yang berisi perubahan yang belum kamu commit.

**Sebelum mulai**, periksa apakah ada berkas yang tidak ingin kamu sertakan. Review mencakup semua yang akan masuk ke staging area lewat `git add -A`, termasuk berkas yang belum dilacak dan tidak diabaikan oleh git.

```
/review-loop:review-loop
```

Claude menjalankan pemeriksaanmu. Reviewer baru meninjau perubahan. Claude memperbaiki masalah serius dan menanyakan sisanya kepadamu. Secara default, Claude meminta izin sebelum commit. Claude tidak pernah melakukan push.

## Plugin

Menambahkan marketplace hanya mendaftarkan katalog. Pasang plugin yang kamu perlukan saja. Misalnya, gunakan `/plugin install verify@lim` untuk memasang verify.

| Plugin | Status | Fungsi |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | Meninjau perubahan, memperbaiki temuan P1 (wajib diperbaiki) dan P2 (sebaiknya diperbaiki) yang didukung bukti, lalu memeriksa hasilnya. |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | Menjelaskan kode, error, dan konsep dalam bahasamu, langsung diawali dengan jawaban. |
| [verify](../../plugins/verify) | 0.6.1 | Menjalankan setiap fitur dan menyimpan perintah serta keluarannya sebagai bukti. |
| [gap-map](../../plugins/gap-map) | 0.3.0 | Menunjukkan bagian implementasi bahasa yang belum punya pengujian yang berhasil. |
| [ledger](../../plugins/ledger) | 0.2.0 | Mencatat pengamatan, kesimpulan, dan pertanyaan terbuka. Memeriksa kembali bukti untuk setiap jawaban. |

## Contoh penggunaan

**Blokir commit tanpa review.** Aktifkan [commit gate](../../plugins/review-loop/README.md#commit-gate) di repository agar Claude tidak bisa melakukan commit lewat alat Bash tanpa review. Perintah yang kamu ketik di terminal sendiri tidak terpengaruh.

![Commit gate memblokir upaya Claude melakukan commit tanpa review](../demo/commit-gate.gif)

**Cari tahu penyebab kegagalan fitur.** [verify](../../plugins/verify) menjalankan pemeriksaan dalam [peta fitur](../guide/07-reproduce-with-verify.md) dan menunjukkan letak masalahnya. Jika suatu pemeriksaan berhasil mereproduksi temuan review, pemeriksaan yang sama harus lolos setelah perbaikan.

![verify menjalankan fitur dan menunjukkan pemeriksaan yang gagal beserta alasannya](../demo/verify.gif)

## Seberapa efektif?

Pengujian di CI mencakup <!--tested-->286 dari <!--total-->292 [perilaku review-loop](../../evals/review-loop/behaviors.csv). Untuk memeriksa <!--rest-->6 sisanya, kamu perlu menjalankan model.

Pada benchmark yang lebih sulit, Opus menemukan bug yang disisipkan dalam 30 dari 30 percobaan, sedangkan Sonnet dalam 29 dari 30. Masing-masing dari 10 bug diuji 3 kali.

Contoh ini berskala kecil. Reviewer bisa melewatkan bug atau menandai kode yang sudah benar. Lihat [hasil pengujian awal dan ulang](../../plugins/review-loop/README.md#measured-behavior) serta [biaya per review](../guide/04-cost-and-limits.md).

## Pelajari lebih lanjut

- [Ikuti langkah review pertamamu](../guide/01-first-review.md) atau [baca panduannya](../guide/README.md).
- Baca dokumentasi plugin [review-loop](../../plugins/review-loop/README.md), [clear-explain](../../plugins/clear-explain/README.md), [verify](../../plugins/verify/README.md), [gap-map](../../plugins/gap-map/README.md), dan [ledger](../../plugins/ledger/README.md).
- Lihat [peta jalan](../guide/README.md#roadmap) untuk mengetahui rencana evaluasi.

## Kontribusi

Buat fork LIM agar sesuai dengan alur kerjamu. Issue dan pull request dipersilakan. Mulailah dengan [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Lisensi

MIT. Lihat [LICENSE](../../LICENSE).
