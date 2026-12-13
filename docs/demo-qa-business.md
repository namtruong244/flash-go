# Flash Go · Kiểm thử nghiệp vụ bản demo

**13/12/2026 · Linux, trình duyệt chạy không cửa sổ · 1440 × 960.** Chromium 158.0.8127.0 đạt **9/9** trong 13,1 giây. WebKit 27.2 đạt **9/9** trong 17,4 giây. Đây là cùng 9 tình huống chạy hai lần, không phải 18 ca khác nhau.

[Bộ kiểm thử Playwright](../frontend/tests/demo/business.spec.ts) chạy qua Vite tới API Go cục bộ. Mỗi lần khởi động bộ kiểm thử có dữ liệu mẫu mới. Trước khi ghi, từng ca xác nhận máy chủ là `127.0.0.1`, dữ liệu nằm trong bộ nhớ và nhà cung cấp bên ngoài được thay bằng dữ liệu mẫu.

## Các lỗi đã tái hiện và kiểm tra lại

- **Ghi chú thuộc bộ thẻ trong Trash:** tab cũ vẫn đọc và xóa được ghi chú. Sau sửa, đọc, sửa, xóa trực tiếp và xử lý hàng loạt đều trả 404. Khôi phục bộ thẻ vẫn giữ nguyên ID thẻ, lịch ôn và lịch sử.
- **Tải ảnh lớn sai loại:** gửi ảnh mẫu với MIME âm thanh từng làm Vite mất kết nối với API và trả 500. Sau sửa, sai MIME trả 400, gửi lại vào URL đã hoàn tất trả 404. Tệp đã công bố không bị thay đổi.
- **Ảnh JPEG bị gắn nhãn PNG:** tệp mẫu mở được trong trình duyệt nhưng không vượt qua bước kiểm tra nội dung khi tải lên. Bản sửa dùng `.jpg` và `image/jpeg`. Ca kiểm thử đối chiếu chữ ký tệp, URL, HTTP header, metadata, nội dung ZIP và kích thước ảnh sau khi cắt.

## Phạm vi 9 ca

| Ca | Hành vi đã kiểm tra |
| --- | --- |
| 1. Hồ sơ | Thiếu xác thực trả 401. Múi giờ, mục tiêu, giờ nhắc, tên và nhà cung cấp không hợp lệ không làm đổi hồ sơ. Biểu đồ 7 ngày, dự báo 14 ngày và giới hạn tham số. |
| 2. Ôn bằng bàn phím | Space → Again → tải lại → Ctrl+Z → tải lại. Khôi phục con trỏ, lịch FSRS và lịch sử. Gửi lại lượt đã hoàn tác không chấm lần hai. Dấu trang và kết quả cuối buổi giữ nguyên khi tải lại. |
| 3. Thời gian | Sai thứ tự và xung đột ID bị từ chối. Chấp nhận 0 và 600.000 ms; từ chối số âm, số lẻ, quá trần. Tạm dừng, tiếp tục, tỷ lệ nhớ 50% và ngày lưu lịch sử khi đổi từ Kiritimati sang Honolulu. |
| 4. CSV, TSV | Một dòng hợp lệ, một trùng, hai lỗi. Báo đúng dòng, không ghi một phần khi chưa cho phép bỏ qua, gửi lại không nhân đôi, đổi nội dung với cùng khóa trả 409. Dấu phẩy trong ngoặc kép và tiếng Việt, Nhật còn nguyên khi xuất. |
| 5. Ghi chú và Trash | Sửa giữ ID và FSRS, chuẩn hóa nhãn, tìm kiếm Unicode không phân biệt hoa thường, tải lại và kiểm tra kết quả. Bộ thẻ lưu trữ không vào hàng ôn. Ghi chú đã xóa riêng phải được khôi phục sau bộ thẻ cha. |
| 6. Ảnh, âm thanh | Kiểm tra giới hạn 5 MiB, tên, loại, độ dài, nội dung, vùng cắt và nguồn. Không đọc được trước khi hoàn tất. Trình duyệt giải mã ảnh cắt còn một nửa chiều rộng và chiều cao. ZIP bộ thẻ chỉ chứa CSV và hai tệp được tham chiếu. |
| 7. Quyền riêng tư | Dùng khóa giả ngẫu nhiên để kiểm tra lựa chọn nhà cung cấp và ghi đè từng yêu cầu. Không lộ khóa đầy đủ, trường khóa mã hóa hay thông tin phiên trong JSON sao lưu. Đọc lại từng mục ZIP, kiểm tra kích thước và CRC. Xóa khóa giả sau ca kiểm thử. |
| 8. Cập nhật hàng loạt | Nếu thiếu một ghi chú, không di chuyển một phần. Loại ID trùng, chuyển cả hai chiều thẻ đảo, giữ ID, tạm ngừng rồi đưa thẻ trở lại hàng ôn. Gửi lại cùng khóa không nhân đôi thao tác. |
| 9. Cấu hình FSRS | Kiểm tra giới hạn tham số và khóa yêu cầu khi tạo, sửa. Đổi hạn mức thẻ mới từ 0 thành 1, tính lại hai thẻ và không mở thêm buổi sau khi hết hạn mức. |

Ca 2 và 5 thao tác trên giao diện, ca 6 dùng trình duyệt giải mã ảnh. Các kiểm tra khác gọi HTTP qua cùng máy chủ, không giả lập phản hồi của ứng dụng. Dữ liệu chỉ tồn tại trong tiến trình demo. Đây không phải phép thử lưu dữ liệu qua lần khởi động lại, phục hồi toàn bộ ZIP, chờ hết 30 ngày trong Trash, hay kiểm chứng Google/Cognito, DynamoDB, R2 và AI thật. Âm thanh mẫu là tín hiệu thử, không phải phát âm từ điển.

## Chạy lại

Cần Go 1.25, Node.js 22 trở lên, pnpm, các phụ thuộc của dự án và trình duyệt Playwright. Để trống hai cổng 8080 và 5173 hoặc đặt `FLASH_GO_DEMO_API_PORT` và `FLASH_GO_DEMO_WEB_PORT` khác nhau. Chạy riêng từng lệnh để mỗi lượt dùng dữ liệu mới:

```sh
cd frontend
pnpm test:demo --browser chromium business.spec.ts
pnpm test:demo --browser webkit business.spec.ts
pnpm exec eslint tests/demo/business.spec.ts
pnpm exec tsc --noEmit
```

Tránh sửa mã nguồn trong lúc kiểm thử. Một lượt WebKit trước đó không thấy câu trả lời sau khi nhấn Space. Bản ghi cho thấy Vite tải lại trang khi cập nhật CSS ngay lúc nhấn phím. Lỗi không lặp lại ở lần chạy riêng, với cùng phép kiểm tra bàn phím.
