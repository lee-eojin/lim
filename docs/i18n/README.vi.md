# LIM

[![CI](https://github.com/lee-eojin/lim/actions/workflows/ci.yml/badge.svg)](https://github.com/lee-eojin/lim/actions/workflows/ci.yml)
[![review-loop](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=review-loop--*&sort=semver&label=review-loop)](../../plugins/review-loop/CHANGELOG.md)
[![verify](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=verify--*&sort=semver&label=verify)](../../plugins/verify/CHANGELOG.md)
[![clear-explain](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=clear-explain--*&sort=semver&label=clear-explain)](../../plugins/clear-explain/CHANGELOG.md)
[![gap-map](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=gap-map--*&sort=semver&label=gap-map)](../../plugins/gap-map/CHANGELOG.md)
[![ledger](https://img.shields.io/github/v/tag/lee-eojin/lim?filter=ledger--*&sort=semver&label=ledger)](../../plugins/ledger/CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

> Đây là bản dịch của [README tiếng Anh](../../README.md) tại ngày 2026-12-23. Nếu hai bản khác nhau, README tiếng Anh là bản đúng.

[English](../../README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Русский](README.ru.md) | Tiếng Việt | [Bahasa Indonesia](README.id.md)

**Less is more.** Claude viết mã. Hãy nhờ một reviewer khác xem lại trước khi commit.

LIM gồm năm plugin nhỏ cho Claude Code. Mỗi plugin đảm nhận một việc.

![Chạy review-loop trong Claude Code để tìm lỗi, sửa lỗi và vượt qua các bước kiểm tra](../demo/review-loop.gif)

<sub>Bản ghi một phiên làm việc thực tế, đã cắt ngắn và tăng tốc. Lỗi được cài vào có chủ đích.</sub>

## Cài đặt

Bạn cần Claude Code, git và Node.js 18 trở lên. Nhập các lệnh sau trong Claude Code.

```
/plugin marketplace add lee-eojin/lim
/plugin install review-loop@lim
```

Khởi động lại Claude Code nếu được yêu cầu. Mở một repository có thay đổi chưa commit.

**Trước khi bắt đầu**, hãy kiểm tra xem có tệp thừa không. Mọi thay đổi mà `git add -A` sẽ đưa vào vùng staging đều được review, kể cả các tệp chưa được theo dõi mà git không bỏ qua.

```
/review-loop:review-loop
```

Claude chạy các bước kiểm tra của bạn. Một reviewer mới xem xét các thay đổi. Claude sửa các vấn đề nghiêm trọng và hỏi ý bạn về phần còn lại. Theo mặc định, Claude hỏi trước khi commit và không bao giờ push.

## Plugin

Thêm marketplace chỉ đăng ký danh mục. Bạn có thể cài riêng từng plugin mình cần. Ví dụ, dùng `/plugin install verify@lim` để cài verify.

| Plugin | Trạng thái | Chức năng |
|---|---|---|
| [review-loop](../../plugins/review-loop) | 0.11.12 | Review thay đổi, sửa các vấn đề có bằng chứng ở mức P1 (bắt buộc sửa) và P2 (nên sửa), rồi kiểm tra lại bản sửa. |
| [clear-explain](../../plugins/clear-explain) | 0.1.5 | Giải thích mã, lỗi và khái niệm bằng ngôn ngữ của bạn, đưa ra câu trả lời trước. |
| [verify](../../plugins/verify) | 0.6.1 | Chạy từng tính năng và lưu lệnh cùng kết quả đầu ra làm bằng chứng. |
| [gap-map](../../plugins/gap-map) | 0.3.0 | Cho biết phần nào trong bản triển khai một ngôn ngữ vẫn chưa có bài kiểm thử nào chạy thành công. |
| [ledger](../../plugins/ledger) | 0.2.0 | Ghi lại những gì quan sát được, các suy luận và câu hỏi còn bỏ ngỏ. Kiểm tra lại bằng chứng cho từng câu trả lời. |

## Ví dụ thực tế

**Chặn commit chưa qua review.** Bật [commit gate](../../plugins/review-loop/README.md#commit-gate) trong repository để ngăn Claude commit qua công cụ Bash khi chưa review. Các lệnh bạn tự nhập trong terminal không bị ảnh hưởng.

![Commit gate chặn Claude commit khi chưa review](../demo/commit-gate.gif)

**Tìm nguyên nhân khiến tính năng gặp lỗi.** [verify](../../plugins/verify) chạy các bước kiểm tra trong [bản đồ tính năng](../guide/07-reproduce-with-verify.md) và cho biết lỗi nằm ở đâu. Nếu một bước kiểm tra tái hiện được vấn đề phát hiện khi review, bước đó phải chạy thành công sau khi sửa.

![verify chạy các tính năng, chỉ ra bước kiểm tra nào thất bại và lý do](../demo/verify.gif)

## Hiệu quả ra sao?

Các bài kiểm thử trong CI bao phủ <!--tested-->286 trong số <!--total-->292 [hành vi của review-loop](../../evals/review-loop/behaviors.csv). Để kiểm tra <!--rest-->6 hành vi còn lại, cần chạy mô hình.

Trong bộ benchmark khó hơn, Opus phát hiện lỗi được cài sẵn trong 30 trên 30 lần chạy, còn Sonnet phát hiện trong 29 trên 30 lần. Mỗi lỗi trong số 10 lỗi được thử 3 lần.

Đây là những ví dụ nhỏ. Reviewer có thể bỏ sót lỗi hoặc báo nhầm mã đúng là có lỗi. Xem [kết quả các lần chạy đầu và chạy lại](../../plugins/review-loop/README.md#measured-behavior) cùng [chi phí mỗi lần review](../guide/04-cost-and-limits.md).

## Tìm hiểu thêm

- [Làm theo hướng dẫn review lần đầu](../guide/01-first-review.md) hoặc [xem toàn bộ hướng dẫn](../guide/README.md).
- Đọc tài liệu của các plugin [review-loop](../../plugins/review-loop/README.md), [clear-explain](../../plugins/clear-explain/README.md), [verify](../../plugins/verify/README.md), [gap-map](../../plugins/gap-map/README.md) và [ledger](../../plugins/ledger/README.md).
- Xem các đánh giá dự kiến trong [lộ trình](../guide/README.md#roadmap).

## Đóng góp

Hãy fork LIM để điều chỉnh cho phù hợp với quy trình làm việc của bạn. Chúng tôi hoan nghênh issue và pull request. Hãy bắt đầu với [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Giấy phép

MIT. Xem [LICENSE](../../LICENSE).
