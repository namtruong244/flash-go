# Flash Go · Loading, skeleton và chuyển động

Giữ nguyên bố cục đã duyệt sau khi tải xong. Không đặt thời gian chờ nhân tạo
để người dùng phải xem skeleton, không làm chậm thao tác học liên tiếp và không đổi FSRS.

- **Khởi động:** HTML hiển thị một khung tĩnh trước khi JavaScript tải xong. React
  thay khung này bằng trạng thái khởi động hoặc màn thực. Không cần tải thư viện animation.
- **Tải dữ liệu:** Skeleton đi theo bố cục màn đang mở; danh sách, biểu đồ, trình
  soạn và phiên học không dùng chung một mảng hình xám. Bộ khung không chứa nút
  giả và không công bố dữ liệu giả cho trình đọc màn hình.
- **Thao tác:** Chỉ nút đang gửi yêu cầu mới quay biểu tượng; các nút phụ có thể
  tạm khóa để tránh gửi trùng nhưng không cùng quay. Với lỗi lưu, giữ bản nháp và
  bật lại nút. Khi tìm ảnh/audio, giữ kết quả cũ nếu đã có; skeleton dành cho lần
  chưa có dữ liệu hiển thị. Trạng thái rỗng và lỗi được phân biệt.
- **Hiệu ứng:** Màn đi lên 16 px trong 280 ms, gạch chân tab xuất hiện từ trái, bộ thẻ có nhịp vào nhẹ. Hộp thoại chuyển động 240 ms nhưng vẫn giữ nền đục. Đáp án mở trong 250 ms, điểm đánh giá hiện riêng; thao tác bàn phím và thứ tự thẻ không chờ hiệu ứng.
- **Giảm chuyển động:** Khi hệ điều hành bật Reduce Motion, trình duyệt giữ nguyên
  phản hồi đang tải và trạng thái điều khiển, nhưng bỏ hiệu ứng quay hoặc chuyển động.
- **Tua mẫu âm thanh:** API demo cục bộ trả byte range đúng chuẩn thay vì luôn gửi
  cả file. API lưu trữ thật và thuật toán lịch ôn không thay đổi.

## Thử trên máy chạy demo

```sh
cd frontend
pnpm test:demo tests/demo/boot-loading.spec.ts tests/demo/pending-actions.spec.ts \
  tests/demo/skeleton.spec.ts tests/demo/motion.spec.ts
```

Kiểm thử chặn tài nguyên hoặc phản hồi HTTP một cách có chủ đích, xác nhận trạng
thái đang chờ thực sự xuất hiện rồi nhả yêu cầu để kiểm tra nội dung, lỗi và phục hồi.
Các kết quả về chuyển động từ Playwright không phải benchmark FPS trên thiết bị thật.
