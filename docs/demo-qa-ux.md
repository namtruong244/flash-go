# Kiểm thử UX/UI bản demo Flash Go

**13/12/2026 · Chromium 158, Linux, chạy cục bộ.** 5/5 ca [Playwright UX](../frontend/tests/demo/ux.spec.ts) đạt. Sau khi chỉnh tiêu đề và giới hạn chiều rộng bộ lọc, đã kiểm tra lại trên bản dùng ảnh JPEG: 12 trạng thái không còn vi phạm tự động theo bộ quy tắc axe đã chọn. Đây không phải chứng nhận WCAG hay xác nhận khớp từng pixel với thiết kế.

## Lỗi đã tái hiện, sửa và kiểm tra lại

| Ưu tiên | Thao tác và lỗi quan sát được | Kết quả sau sửa |
|---|---|---|
| P1 | Mở một thẻ Basic, nhấn **Show answer** ở 1280×720. Phần dưới của bốn nút chấm điểm nằm ngoài khung nhìn. | Thu gọn khoảng cách và chiều cao tối thiểu trên laptop. Bốn nút hiện trọn vẹn mà không cuộn, không cắt nội dung dài. |
| P1 | Dùng Tab tới **Bookmark**, bấm Space. Thẻ lật nhưng không được đánh dấu. | Space kích hoạt đúng nút có focus. Kiểm tra `aria-pressed=true`, vẫn còn **Show answer**. Bấm 3 khi đã hiện đáp án đi tới tổng kết buổi học một thẻ. |
| P1 | Trong buổi học, mở **Profile**, Tab tới **Account**, bấm Esc. Menu đóng nhưng đồng thời mở **Session paused**. | Esc chỉ đóng menu, focus trở về avatar. Phím tắt ôn tập không tác động tới thẻ khi menu mở. Shift+Tab ra ngoài cũng đóng menu. |
| P2 | Mở **Session options** hoặc **Create deck** bằng phím Enter rồi bấm Esc. Focus rơi về thân trang. | Đóng dialog trước khi gỡ khỏi DOM, focus trở về nút đã mở. Trong buổi học, Esc mở hộp tạm dừng, Esc lần nữa đóng và đưa focus về Bookmark. |
| P2 | Tạo một bộ thẻ có tên 73 ký tự trộn tiếng Việt, chữ Hán và số. Tại Progress, ô lọc **All decks** lấy độ rộng của mục dài nhất. Khung 720×480 bị tràn ngang tới 898 px. | Giới hạn chiều rộng ô chọn, giữ tên đầy đủ trong danh sách. Đo lại chiều rộng tài liệu 720 px. Ở 1280×720, mép dưới liên kết báo cáo cuối từ y=797 còn y=669. |
| P2 | Ảnh bìa điều hướng không có tên, các vạch tiến độ có nhãn nhưng thiếu vai trò, cột thao tác không có tiêu đề và thứ bậc một số tiêu đề bị nhảy. | Liên kết có tên bộ thẻ, thanh tiến độ có vai trò và số liệu, cột **Actions** có tiêu đề. Sửa cấp tiêu đề độc lập với cỡ chữ. Kiểm tra lại cùng thay đổi vùng nội dung chính và thông báo demo. |

## Đo bố cục và thao tác thực tế

Tọa độ đo bằng CSS pixel từ đầu khung nhìn, có dải **Local demo**, chưa cuộn. Thẻ đo là こんにちは → Hello. Ở 1440×960, biểu đồ và báo cáo Progress vẫn theo hai cột 785/487 px, cách nhau 24 px như khung `COs0z`; đây là đối chiếu kích thước, không phải kiểm thử ảnh toàn trang.

| Khung nhìn | Đáy hàng chấm trước → sau | Đáy liên kết báo cáo cuối sau sửa |
|---|---:|---:|
| 1280×720 | 810 → 685 | 669 |
| 1280×800 | 852 → 765 | 669 |
| 1440×960 | 935 → 935 | 895 |
| 1920×1080 | 942 → 942 | 895 |

- **42 lần đo**: 10 màn hình ở cả bốn kích thước (Study ở trạng thái tiếp tục, Decks, Progress, Browse notes, Note types, New note Basic, Study preferences, Account, Trash, Basic sau khi lật) và hai dialog (Create deck, Session paused) ở 1440×960. Không tràn ngang toàn trang. Trang dài vẫn cho cuộn dọc. Kiểm tra thêm Progress ở cả 7 ngày và 90 ngày.
- **24 lần đo bổ sung ngoài kịch bản**: sau khi tạo bộ thẻ tên dài, mở chi tiết bộ thẻ, thư viện, ghi chú, Progress, Study và trình soạn Basic ở 1280×720, 1440×960, 960×720 và 720×480. Sau sửa không còn trường hợp chiều rộng tài liệu vượt khung nhìn trong nhóm này.
- **Bàn phím và biểu mẫu**: Tab từ logo qua Study, Decks, Progress, Settings tới avatar có viền focus nhìn thấy. Create deck vô hiệu hóa khi tên chỉ có khoảng trắng và bật lại với tên đa ngôn ngữ. Gửi Basic rỗng đưa focus về trường Front bắt buộc. Ca chấm điểm dùng bộ thẻ riêng, không phụ thuộc vào hạn mức của bộ thẻ mẫu.

## Cách chạy lại và giới hạn

Từ thư mục `frontend` sau khi cài phụ thuộc và trình duyệt theo [hướng dẫn demo](demo-qa.md):

```sh
pnpm exec playwright test --config=playwright.demo.config.ts tests/demo/ux.spec.ts
```

Bộ trên chạy với Vite và API Go dùng dữ liệu mẫu tạm thời trên loopback. Không cần tài khoản thật. Không giả lập thành công các thao tác lưu hay chấm điểm trong trình duyệt. AI và tìm media dùng dữ liệu mẫu phía máy chủ; đây không phải kiểm tra nhà cung cấp thật.

Ngoài năm ca trong mã nguồn, đã chụp ảnh, đo khung và chạy **axe-core 4.14.1** độc lập tại 1440×960 trên 12 trạng thái liệt kê ở trên, sau khi trang tải xong phông chữ. Các thẻ quy tắc: `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `best-practice`. Không thêm axe vào phụ thuộc ứng dụng. Công cụ vẫn trả về mục cần xem thủ công cho tương phản và độ khớp giữa nhãn hiển thị với tên truy cập. Kiểm tra riêng màu chữ/nền đặc của Start review và bốn nút chấm đang bật đều vượt 4,5:1; không suy rộng sang ảnh nền, lớp trong suốt, trạng thái vô hiệu hóa hoặc toàn bộ giao diện.

Chưa dùng trình đọc màn hình thực, chưa đo trên điện thoại vật lý và chưa kiểm tra mọi biến thể thẻ trong đợt UX này. Xem thêm [đối chiếu 82 khung thiết kế](ui-review.md), [kiểm tra chuyển động](demo-qa-motion.md) và [thử nghiệm ngoài kịch bản](demo-qa-exploration.md).
