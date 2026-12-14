# Flash Go · Free test với dữ liệu dài

Dùng app và API demo thật ở máy cục bộ, không dùng dữ liệu thật của người dùng
và không gắn vào môi trường production. Data test được tạo qua các HTTP
endpoint hoặc nhập qua chính màn CSV.

- Tên deck 100 ký tự, tên note type và tài khoản 80 ký tự.
- Hai trường note 4.000 ký tự: một chuỗi dài không có khoảng trắng, một đoạn
  pha tiếng Việt, tiếng Nhật, tiếng Anh, emoji và xuống dòng.
- CSV có tên tệp 184 ký tự (gồm đuôi `.csv`), tiêu đề mỗi cột 100 ký tự và ô
  1.200–1.400 ký tự. Kiểm tra giá trị sau khi đi qua các bước chọn, khớp cột và nhập.
- Cloze dùng lựa chọn 200 ký tự và giải thích 300 ký tự, mở phản hồi rồi chấm.
- 21 trạng thái qua sáu chiều rộng 320, 390, 768, 852, 1024 và 1440 px (126 lượt màn × viewport). Đo độ tràn ngang toàn trang,
  thử vị trí và khả năng bấm của nút chính; bảng có thể cuộn riêng có chủ đích.
  Kiểm tra cả chiều cao của lựa chọn Cloze và preview tóm tắt.

## Kết quả phát hiện

Với bản trước sửa, tên deck dài làm trang danh sách note và lịch sử bị rộng
khoảng 1.200 px trên viewport 390 px; trình soạn lên đến 1.519 px. Ở desktop
1440 px, trình soạn và Progress vẫn có thể tràn (1.864 và 2.148 px với dữ liệu
test ban đầu). Phần chữ của hộp chọn khi đóng tràn ra ngoài cả viền mặc dù
kích thước của chính hộp không vượt giới hạn. Màn liên kết thẻ cũng kế thừa
tràn từ danh sách note bên dưới.

Đã giới hạn phần chữ ở trong hộp chọn; tên đầy đủ vẫn có trong danh sách
lựa chọn. Bản xem nhanh ở deck và mẫu CSV dài chỉ hiện vài dòng, không đổi
nội dung lưu. Cloze dài dùng bố cục thoáng hơn, một cột trên điện thoại;
lựa chọn ngắn giữ đúng bố cục bình thường.

## Chạy lại

```sh
cd frontend
pnpm test:demo tests/demo/long-layout.spec.ts
# Thêm ảnh Chromium tại 390px nếu cần xem trực quan:
FLASH_GO_LONG_LAYOUT_AUDIT=/tmp/flash-go-long-layout pnpm test:demo tests/demo/long-layout.spec.ts
```

Các chiều rộng là viewport trình duyệt, không đại diện cho tất cả điện thoại
thật hoặc tất cả thiết lập cỡ chữ hệ thống. Không sửa giới hạn nhập liệu và
không thay đổi FSRS.
