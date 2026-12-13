# Flash Go: đối chiếu giao diện với Pencil

Đối chiếu bản người dùng thử trước khi sửa (`076ea80`) với [flash-go.pen](../design/flash-go.pen): 82 khung desktop, 1440 × 960, thuộc 11 nhóm. Danh mục [ui-review.md](ui-review.md) và `python3 tools/audit-design.py --check` xác nhận các ID/tiêu đề đã được đối chiếu; **không** chứng minh 82 màn giống pixel. Các số đo dưới đây lấy từ bản demo Chromium 158, viewport CSS 1440 × 960, DPR 1, sau khi tải font; mẫu “glide” dùng dữ liệu kiểm thử riêng để áp cùng từ và ảnh. Các hình thử về nội dung/provider không phải nghiệm thu dịch vụ.

| Vì sao lệch | Dẫn chứng từ bản người dùng đã thử |
| --- | --- |
| **Kiểu mặc định của trình duyệt còn lọt vào UI.** Các ô nhập dùng kích thước/màu viền gần đúng; ô chọn, ô số, ô giờ, ô tải file, checkbox và thanh kéo không dùng một bộ style đầy đủ. | Create Deck `X2HE1`: thiết kế ô nhập cao 53px, bo 9px, viền #C2D3C5; web cao 48px, bo 10px, viền #A8BCAE. Study Settings `YLabx` và Session Options `Y2HLBl` dùng công tắc 46×26 trong design, web còn ô check 18px. |
| **Dùng một bộ container chung cho các màn có tỷ lệ khác nhau.** | Session Options `Y2HLBl`: 570×472 thay vì 600×574; Create Deck `X2HE1`: 570×479.5 thay vì 600×590; profile `W5pAv`: 290×329 thay vì 359×372; Deck Library `IM2Sm`: thẻ 420×479.9 thay vì 420×505. Nút Save của FSRS ở cuối form, có thể khuất tại 960px; design đặt cạnh tiêu đề. |
| **Một số component và các trạng thái được dựng theo cách khác, không chỉ khác CSS.** | Choose Note Type `i16XG`: modal 570×571.5 thay vì lưới toàn trang 2×3. Kanji Builder `F9v7f`: khay nằm trong thẻ thay vì một dải riêng bên dưới. Cloze Choice `v3GhJ`: lựa chọn nằm trong thẻ thành lưới 2×2, thay vì bốn lựa chọn cùng hàng bên ngoài. Session Complete `AmRP8`: thiếu cột ảnh và dùng bốn ô bằng nhau thay cho thanh thể hiện tỷ lệ. Note Browser `yRwrN`: bộ lọc và bảng tách nhau thay vì một panel chung. Email Code `NguXN`: một ô OTP thay cho sáu ô hiển thị chữ số. |
| **Màu, typography và đường cắt ảnh ở luồng học chưa theo bản vẽ.** | Answer `E3X1Q` và các khung chấm tương ứng đều dùng nút nền mực #182F29, khoảng cách 12px, cỡ 315×108; web dùng bốn nền pastel, khoảng cách 16px, cỡ 312×111. Với cùng từ “glide” và cùng ảnh, khung ngoài đúng 1296×556, nhưng chữ ~75px thay vì 130–132px và ảnh inset 525×392 thay vì 693×514 tràn mép. Mẫu giấy trên web dùng một tile WebGL lặp và màu trung tính, không phải lớp shader theo từng khung Pencil. |
| **Nội dung và tọa độ của demo không giống bản vẽ.** | Thiết kế là ảnh chụp một trạng thái mẫu cố định; demo có tên bộ thẻ, số thẻ, ngày và trạng thái thật của phiên demo. Dải “Local demo” dịch giao diện xuống 31.5px. Ví dụ: hai panel Progress có đúng 785×453 và 487×453, nhưng bắt đầu y=472.3; chỉ ẩn dải demo để đo thì y=440.8, so với y=440 trong design. Giữ dải nhận diện demo; không phải lỗi căn lề production. |
| **Một khác biệt là chủ ý theo spec.** | Thanh trượt ngang trong phần ôn thẻ đã được bỏ theo FR-011. Không khôi phục chỉ để giống hình. |

## Điều chỉnh trong lượt này

- Đưa kích thước thẻ của Deck Library, vùng ảnh Today và chiều rộng menu Profile về các mốc của Pencil ở desktop. Các vùng có nội dung động được phép cao thêm thay vì cắt chữ.
- Nút chấm trong phiên học dùng nền mực, phím tắt có viền, chỉ báo khoảng ôn màu lime; thẻ số liệu trong báo cáo không đổi. Bố cục nhỏ hơn vẫn gọn để không khuất nút chấm.
- Chuẩn hóa CSS ô nhập, hộp chọn, checkbox/công tắc, thanh kéo, nút chọn tệp và trình nghe thử âm thanh; đưa nút lưu Settings lên vùng tiêu đề. Giữ trình mở tệp/giờ/ngày của hệ điều hành và menu native khi trình duyệt không hỗ trợ theme menu.
- [Kiểm tra kích thước trong trình duyệt](../frontend/tests/demo/design-reference.spec.ts) dùng demo thật, so kích thước Pencil ở 1440 × 960 và không tính sai độ lệch do dải demo.

**Còn lại:** đối chiếu ảnh chụp từng trạng thái với đúng dữ liệu thiết kế, sau đó sửa các khác biệt cấu trúc (Note Browser, chọn loại note, Cloze Choice, Kanji tray, Session Complete, OTP) và các trường hợp thẻ có hình/typography. Các thay đổi trên không đóng T082/SC-008 và không tuyên bố đã trùng hoàn toàn.

Kết quả chạy bản đã sửa: [đối chiếu từng khung trong trình duyệt](screen-by-screen-qa.md).
