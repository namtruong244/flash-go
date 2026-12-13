# Flash Go · Báo cáo QA bản demo

Bản demo chạy cục bộ, mở thẳng vào hồ sơ mẫu, không đi qua màn hình Google/OTP. Có bộ thẻ tiếng Anh và tiếng Nhật, nhiều loại thẻ, lịch sử FSRS, bộ thẻ đã lưu trữ và ghi chú trong Trash. AI, tìm ảnh và audio trả kết quả mẫu; không gọi dịch vụ thật. Dữ liệu là tạm thời và được tạo lại khi khởi động. Đăng nhập và cấu hình production không bị thay đổi.

## Kiểm thử và free test

- [Nghiệp vụ](demo-qa-business.md): ôn và hoàn tác, ngày/điểm, nhập dữ liệu, lưu trữ và khôi phục, ảnh/audio, ZIP và tình huống dữ liệu lỗi.
- [UX/UI](demo-qa-ux.md): khả năng dùng bàn phím, focus, dialog, khả năng thao tác ở nhiều độ phân giải và kiểm tra accessibility.
- [Animation](demo-qa-motion.md): trạng thái trước/sau khi lật thẻ, nhấn liên tiếp, mở/đóng khi đang chuyển trạng thái, kéo/thả, kích thước màn hình và reduced motion.
- [Free test](demo-qa-exploration.md): thao tác ngoài kịch bản như hai tab, mất phản hồi sau khi máy chủ lưu, tải lại, giữ phím, xóa thẻ giữa buổi học và thay file giữa bước nhập.

**Lượt kiểm tra tổng hợp:** 27/27 ca demo Chromium đạt (9 nghiệp vụ, 6 free test, 6 animation, 5 UX/UI, 1 mở app không đăng nhập). Hai luồng E2E không chạy demo và 21 unit test frontend cũng đạt. Chạy riêng WebKit đạt 9/9 ca nghiệp vụ và 6/6 ca chuyển động. Backend qua kiểm thử Go có kiểm tra race và 57 ca phản hồi thành công theo OpenAPI với dữ liệu mẫu/giả lập, cộng 28 ca lỗi bổ sung.

## Các lỗi đã sửa và có kiểm thử lại

| Tình huống tái hiện | Bản sửa |
|---|---|
| Hai tab chấm cùng một thẻ: phản hồi xung đột làm kẹt hàng đợi, kể cả ở buổi học khác. | Giữ từng lượt chấm riêng theo ID. Chỉ đưa ra lựa chọn bỏ lượt **đã bị từ chối**, không bỏ các lượt khác. Lỗi mạng vẫn có thể thử lại cùng ID. |
| Đang nhập CSV, bấm **Change file**, rồi nút xem trước vẫn dùng file cũ dù tên file đã trống. | Xóa file, ánh xạ, lỗi và khóa yêu cầu cũ khi đổi file. |
| Bộ thẻ đã ở Trash, nhưng URL ghi chú cũ vẫn đọc hoặc xóa được ghi chú. | Chặn thao tác trực tiếp và hàng loạt khi bộ thẻ cha đã vào Trash. Khôi phục bộ thẻ vẫn giữ ghi chú và lịch sử. |
| Nút chấm ở dưới màn hình laptop; Space trên nút Bookmark cũng lật thẻ; Esc khi mở Profile cũng tạm dừng buổi học. | Thu gọn khung ôn tập theo chiều cao, giữ đúng focus và tách phím của control/dialog khỏi phím ôn thẻ. |
| Tên bộ thẻ đa ngôn ngữ dài làm thanh lọc Progress bị tràn ngang; một số nút, link hoặc heading thiếu ngữ nghĩa. | Giới hạn chiều rộng mục chọn, bổ sung tên và heading; kiểm tra lại layout lẫn bàn phím. |
| Bật **Reduced Motion** nhưng các nút vẫn chạy transition. | Tắt transition không cần thiết theo cài đặt hệ thống; vẫn giữ phản hồi trực quan và kéo/thả bằng phím. |
| Một số ảnh demo có đuôi PNG nhưng thực tế là JPEG; từ chối upload lớn sai MIME có thể làm đứt kết nối proxy. | Chuẩn hóa đuôi và MIME JPEG, sửa metadata mẫu cũ; đọc thân upload lỗi có giới hạn trước khi trả mã lỗi. |

Có thể chạy lại bằng **pnpm test:demo** trong thư mục frontend. Chromium đã chạy nghiệp vụ và free test; bộ motion cũng chạy trên WebKit. Kiểm tra axe trên 12 trạng thái không tìm thấy vi phạm theo tập quy tắc đã bật; một số mục vẫn cần kiểm tra thủ công. Các số đo motion là từ sự kiện và trạng thái render trên trình duyệt, không phải FPS thiết bị thật.

## Giới hạn nghiệm thu

Chưa xác thực Google/Cognito, R2 hoặc AI bằng tài khoản thật trong đợt QA này. Kết quả kiểm tra accessibility chỉ áp dụng cho các màn hình và trạng thái đã chạy, không phải chứng nhận WCAG hay xác nhận toàn bộ 82 khung khớp từng pixel. Chưa triển khai production.
