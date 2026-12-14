# Flash Go · Kiểm tra giao diện theo từng màn

**Bản kiểm tra:** bố cục, CSS control và hàng đợi Again đã được tích hợp (cây nguồn giao diện từ `ebb65c9`; 4 trạng thái Type Answer và Image Occlusion liên quan được chạy lại sau bản sửa `672c3ec`). Mở web thật trên Chromium 158, viewport CSS 1440×960, với Go/Vite chạy cục bộ và bộ dữ liệu thử; không đăng nhập hoặc thay đổi dữ liệu production. Dùng tài khoản thử cho các màn bắt buộc có luồng đăng nhập; các tình huống mô phỏng được đánh dấu riêng.

**82/82 khung có bản ghi đối chiếu:** 70 trạng thái mở bằng luồng thật của app, 11 trạng thái cần fixture và 1 trạng thái thiếu hoặc chưa tái hiện đúng. Với trạng thái thiếu, kiểm tra màn gần nhất và ghi rõ khác biệt. Mỗi mục có ảnh chụp đối chứng nội bộ. Đây không phải điểm “khớp pixel”; mở đúng trạng thái vẫn có thể sai layout.

**Cách đọc:** “Luồng thật” là thao tác/gọi Go API cục bộ với dữ liệu thử, không khẳng định nhà cung cấp production hoạt động. “Fixture” là trạng thái cần mô phỏng dữ liệu, media, xác thực hoặc phản hồi cụ thể. “Thiếu trạng thái” không được tính là màn đã triển khai. Chốt theo nội dung nhìn thấy trong trình duyệt, không suy diễn từ file Pencil hoặc source.

Xem [nguyên nhân lệch thiết kế](design-gap-review.md) và [luồng học lại Again](study-again.md).

**Hai khác biệt chủ ý:** thanh trượt để giấu đáp án bị bỏ theo FR-011; thang retention có mốc 100% nhưng giới hạn chọn là 99% theo yêu cầu của spec. Không coi hai điểm đó là lỗi chỉ vì ảnh mẫu khác.

## 00 · Get Started

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `XwrHV` Welcome | Luồng thật | `/` · Nhập địa chỉ mẫu; nút gửi mã và Google hiển thị. | Bản cục bộ thêm Continue locally, thay nội dung Terms; các nút nằm thấp hơn mẫu. Account: web 1296×758 vs Pencil 1296×758 px. |
| `NguXN` Email Code | Fixture | `/` · Giả lập yêu cầu OTP, nhập 6 chữ số, kiểm tra nút xác minh. | Một ô nhập thay vì 6 ô riêng. Thiếu thời hạn 10 phút và gợi ý kiểm tra thư rác. Account: web 1296×758 vs Pencil 1296×758 px. |
| `RggwB` First Study Plan | Luồng thật | `/` · Đăng nhập cục bộ, nhập Minh, 10 phút, 08:00 và múi giờ Việt Nam. | Tách giờ và múi giờ thành hai ô thay vì một dòng; thêm Sign out. Account: web 1296×758 vs Pencil 1296×758 px. |
| `ydA1G` First Deck | Luồng thật | `/` · Lưu kế hoạch và kiểm tra hai bộ thẻ khởi đầu, chọn tiếng Anh. | Hai thẻ lựa chọn thiếu số lượng thẻ; nút bắt đầu thấp hơn mẫu. Account: web 1296×758 vs Pencil 1296×758 px. |
| `ATXuz` Expired Code | Fixture | `/` · Giả lập HTTP 410 khi xác minh, thấy cảnh báo hết hạn và gửi lại. | Đổi hẳn màn thay vì giữ sáu ô mã; gửi lại là liên kết chữ thay vì nút lớn. Account: web 1296×758 vs Pencil 1296×758 px. |

## 01 · Study

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `M0pyC` Today | Luồng thật | `/` · Trang Today có bộ chính và hai bộ khác, đủ hai nút bắt đầu và tùy chọn. | Thanh demo đẩy nội dung xuống 31,5 px. Tên bộ dài có thể xuống hai dòng; dữ liệu demo khác bản vẽ. Today’s stack: web 1296×434.5 vs Pencil 1296×423 px. |
| `Y2HLBl` Session Options | Luồng thật | `/` · Mở tùy chọn của English in Motion; có 4 thẻ mới, thứ tự, âm thanh và nút bắt đầu. | Ô chỉ hiển thị số thay vì kèm nhãn due/new; khoảng cách dọc nhỏ hơn mẫu. Session options: web 600×499.7 vs Pencil 600×574 px. |
| `mASWk` Session Paused | Luồng thật | `/review/:sessionId` · Chấm Again rồi Good, mở đáp án và nhấn Esc. Hộp thoại báo 2 lượt chấm, còn 3 thẻ. | Thiếu thời gian đã học và thông báo đã lưu. Hai nút xếp dọc thay vì ngang. Session paused: web 600×346.7 vs Pencil 600×456 px. |
| `AmRP8` Session Complete | Luồng thật | `/review/:sessionId` · Hoàn tất 4 thẻ sau 5 lượt chấm: 1 Again, 4 Good. | Thiếu ảnh cột trái rộng 502 px và thanh tỷ lệ; dùng 4 ô bằng nhau, đưa hai liên kết ra ngoài. Session report: web 1296×443.5 vs Pencil 1296×653 px. |
| `dKe8c` Caught Up | Luồng thật | `/` · Quay lại Study sau khi học hết phần hôm nay; thấy số thẻ ngày mai và thống kê. | Chỉ hiển thị tổng thẻ ngày mai; thêm mục thư viện bên dưới. Next review: web 1296×423 vs Pencil 1296×440 px. |
| `Z53jmV` Resume Study | Luồng thật | `/` · Finish later rồi tải lại trang, vẫn còn 3 thẻ; tiếp tục thành công. | Thiếu thời gian còn lại và nút Session options khi tiếp tục. Today’s stack: web 1296×423 vs Pencil 1296×423 px. |

## 02 · Decks

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `IM2Sm` Deck Library | Luồng thật | `/decks` · Mở danh mục 3 bộ, thấy Import, Create deck và các công cụ. | Thẻ đạt 420×505 px nhưng thanh demo đẩy hàng thẻ xuống khoảng 31 px. English in Motion: web 420×505 vs Pencil 420×505 px. |
| `h3wAs` Deck Details | Luồng thật | `/decks/:deckId` · Mở English in Motion; thấy hàng đợi, ghi chú mới sửa và 7 cột dự báo. | Có thêm Import trong hàng đợi; khoảng cách hai khối dưới khác bản vẽ. Review queue: web 1296×297 vs Pencil 1296×313 px. |
| `bQF1X` Empty Deck | Luồng thật | `/decks/:deckId` · Tạo Travel phrases chưa có thẻ, thấy Add first note và Import. | Dùng lại khối hàng đợi cao 297 px thay cho khối bắt đầu 645 px; vẫn hiện ghi chú và dự báo. First note: web 1296×297 vs Pencil 1296×645 px. |
| `X2HE1` Create Deck | Luồng thật | `/decks` · Nhập Travel phrases; xác nhận Basic và Everyday được chọn sẵn. | Thiếu Cancel, mô tả và mức ghi nhớ. Nút chính rộng hết hàng. Create deck: web 600×497.7 vs Pencil 600×590 px. |
| `g5Cavf` Import Notes | Luồng thật | `/decks` · Chọn travel.csv có 24 dòng dữ liệu, đích Travel phrases, kiểu Basic. | Ô chọn tệp nằm sau hai bộ chọn; không có số dòng, thêm chọn dấu phân cách. Import notes: web 600×692.2 vs Pencil 600×616 px. |
| `QjePp` Map Columns | Luồng thật | `/decks` · Kiểm tra bản xem trước thật, khớp Front/Back/Tags và nội dung dòng đầu. | Thiếu tên tệp, bộ thẻ và tiêu đề cột. Nút nhập không kèm số ghi chú. Map columns: web 600×502.7 vs Pencil 710×660 px. |
| `l99QHz` Import Complete | Luồng thật | `/decks` · Nhập thành công 23 ghi chú và 23 thẻ, bỏ qua 1 dòng trùng. | Tiêu đề chung, thiếu tên bộ đích; bản kiểm tra hiện sai số ít “1 duplicates”. 23 notes added: web 600×328.3 vs Pencil 600×411 px. |
| `xLdoI` Manage Deck | Luồng thật | `/decks/:deckId` · Mở More, kiểm tra Export, Archive và Move to Trash. | Đổi tên được chuyển sang Deck options; thiếu mô tả từng hành động và Save changes. Manage deck: web 600×450.7 vs Pencil 600×632 px. |
| `rD6U9` Export Deck | Luồng thật | `/decks/:deckId` · Kiểm tra bật kèm media; bấm tải ZIP, trình duyệt báo tải xong. | Định dạng CSV chỉ là dòng chữ thay vì ô riêng; thiếu diễn giải nội dung ZIP. Export deck: web 600×292.7 vs Pencil 600×522 px. |
| `H6bQSL` Archived Decks | Luồng thật | `/decks` · Mở danh sách lưu trữ, thấy bộ Travel Phrases (archived) và Restore. | Không có ngày lưu, số thẻ và giải thích bộ lưu trữ không nằm trong hàng học. Archived decks: web 600×187.2 vs Pencil 600×417 px. |
| `rB3R9` Deck Options | Luồng thật | `/decks/:deckId` · Mở tùy chọn, kiểm tra tên bộ, kiểu ghi chú và thiết lập Everyday. | Thiếu liên kết FSRS settings, mục tiêu ghi nhớ và mô tả; thêm ô sửa tên. Deck options: web 600×497.7 vs Pencil 600×588 px. |
| `jrgrr` Import Error | Luồng thật | `/decks` · Tệp thứ hai thiếu Front ở dòng 7 và Back ở dòng 18; kiểm tra nút bỏ qua 2 dòng. | Phải quay lại ánh xạ cột thay vì có nút đổi tệp trực tiếp. Check your file: web 600×366.7 vs Pencil 600×488 px. |

## 03 · Notes

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `yRwrN` Note Browser | Luồng thật | `/notes` · Lọc English in Motion, xem danh sách | Bộ lọc nằm ngoài khối bảng, có thêm cột Cards. Library: web 1296×972.5 vs Pencil 1296×661 px. |
| `i16XG` Choose Note Type | Thiếu trạng thái | `/notes/new` · Mở danh sách chọn loại note | Không có màn lưới 2×3; ảnh là modal danh sách gần nhất. Kích thước tham chiếu là một ô, không phải toàn trang. Basic: web 600×576.7 vs Pencil 638×190 px. |
| `Kn5x8` Note Types | Luồng thật | `/note-types` · Kiểm tra bảng loại ghi chú | Gộp hai thao tác Fields và Card layout vào một link. Có thêm cột Add note. Type library: web 1296×742.5 vs Pencil 1296×644 px. |
| `m9hq0` Create Note Type | Luồng thật | `/note-types` · Chọn mẫu Basic và bật thẻ đảo | Tiêu đề là Create note type thay vì New note type; không có đoạn mô tả bên dưới. New note type: web 600×452.2 vs Pencil 600×590 px. |
| `H6brFz` New Note | Luồng thật | `/notes/new` · Tạo bản nháp Bird vocabulary, nhập perch | Hai panel tách rời, có hai nút Save note thay vì một nút. Tên trường theo mẫu đã tạo. Custom note and template: web 1296×1082.6 vs Pencil 1296×676 px. |
| `fBXjG` Note Saved | Luồng thật | `/notes` · Lưu ghi chú có hai thẻ, xác nhận View cards | Thông báo khác kích thước và nội dung mẫu. Saved confirmation: web 472.9×56.6 vs Pencil 533×75 px. |
| `At1xP` Edit Multiple Notes | Luồng thật | `/notes` · Chọn 3 ghi chú và nhập nhãn | Hộp sửa hiển thị số lượng trong nội dung thay vì tiêu đề; dùng danh sách Study status thay công tắc Suspend, không có hành động xóa trực tiếp trong modal. Update 3 notes: web 600×545.2 vs Pencil 600×568 px. |
| `J1rMsb` Delete Notes | Luồng thật | `/notes` · Mở xác nhận xóa 3 ghi chú rồi hủy | Tiêu đề không có số ghi chú, chỉ có nút X thay cho nút hủy. Delete 3 notes?: web 600×260.2 vs Pencil 600×399 px. |
| `MS45S` Search Notes | Luồng thật | `/notes` · Tìm perch, mở xem bên cạnh | Bảng co lại để nhường chỗ cho panel rời; không phải một khối Library như bản vẽ. Library: web 865.3×262.5 vs Pencil 1296×661 px. |

## 04 · Note Editors

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `C5IGWu` Custom Note Editor | Fixture | `/notes/new` · Kiểm tra 6 trường đã điền, kèm ảnh và audio | Hai cột cần cuộn để đến phần xem trước. Chưa phải vùng nhập và xem trước liền khối của Pencil. Custom note and template: web 1296×1196.1 vs Pencil 1296×676 px. |
| `vi1VQ` Custom Type Answer Editor | Luồng thật | `/notes/new` · Gõ fluter và kiểm tra ký tự t bị thiếu | Trường Test typing và phần so sánh nằm dưới form thay vì trong vùng xem trước ở bên phải. Custom note and template: web 1296×1210.4 vs Pencil 1296×676 px. |
| `V8PV4Q` Custom Cloze Editor | Luồng thật | `/notes/new` · Đặt 2 khoảng trống dived và river, kiểm tra gợi ý đầu | Gaps nằm dưới ô văn bản, chưa đánh chỉ số trực tiếp vào câu hay xem trước như mẫu. Custom note and template: web 1296×1109.6 vs Pencil 1296×676 px. |
| `EM3Jd` Custom Image Occlusion Editor | Fixture | `/notes/new` · Đánh dấu Beak, Wing và Tail trên ảnh mẫu | Canvas gắn nhãn ở cột nhập bên trái sau các ô media, cần cuộn; không ở vùng xem trước bên phải. Custom note and template: web 1296×1524.3 vs Pencil 1296×676 px. |
| `g07Bz` Custom Kanji Builder Editor | Luồng thật | `/notes/new` · Nhập 自転車, cách đọc, nghĩa và 5 kanji gây nhiễu | Mẫu thẻ dùng khối chung, không có khay xem trước 8 chữ như design. Custom note and template: web 1296×1220.5 vs Pencil 1296×676 px. |

## 04b · AI Assist

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `PQoOY` AI Image Search | Fixture | `/notes/new` · Chọn ảnh và điều chỉnh crop từ Kanji Builder | Modal cắt ảnh riêng thay panel liền với biểu mẫu; demo trả ảnh mẫu không theo truy vấn. |
| `FJ2Gy` AI Distractors | Fixture | `/notes/new` · Tạo 5 gợi ý, ghim 回, kiểm tra khay 8 chữ | Danh sách dọc trong modal; không có sơ đồ nhánh nối từng ký tự như mẫu. |
| `PlYlL` AI Applied | Fixture | `/notes/new` · Xác nhận gợi ý đã hiện trong form, có Undo | Thông báo ở dưới, gắn ảnh và gợi ý là hai thao tác riêng. Applied confirmation: web 350.3×56.6 vs Pencil 321×52 px. |
| `ClQbQ` AI Cloze Choices | Fixture | `/notes/new` · Kiểm tra 3 phương án kèm lý do cho dived | Modal danh sách thay panel ở bên phải. Demo dùng gợi ý mẫu chứ không gọi AI. |
| `v3GhJ` Cloze Multiple Choice | Luồng thật | `/review/{id}` · Mở phiên Cloze và kiểm tra đủ 4 lựa chọn | Bốn nút xếp 2×2 trong thẻ, không phải 4 nút trên một hàng dưới thẻ. diving: web 558.8×50 vs Pencil 315×118 px. |
| `SzcUP` Cloze Choice Feedback | Luồng thật | `/review/{id}` · Chọn sai dives, kiểm tra dived, lý do và bốn nút FSRS | Vẫn hiện lưới 4 đáp án đã khóa và lý do ngay trong thẻ. Số đo gồm cả tiêu đề FSRS. FSRS · Next review: web 1296×152.6 vs Pencil 1296×174 px. |
| `bi2Af` English Image Search | Fixture | `/notes/new` · Tìm ảnh tiếng Anh, chọn mẫu, điều chỉnh zoom | Hộp thoại tách biệt thay vì panel bên phải; nguồn demo trả một ảnh mẫu. |
| `rY3Pd` English Audio Search | Fixture | `/notes/new` · Panel phải trong trình soạn, 2 dòng US/UK, tua, lặp, tốc độ, tắt tiếng và gắn bản đã chọn | Sóng vẽ từ hai WAV thử, không xác minh nhà cung cấp phát âm. [Cách chụp lại](#ảnh-cập-nhật-màn-04b). |
| `RmBdC` English Media Applied | Fixture | `/notes/new` · Áp dụng đồng thời ảnh và audio, kiểm tra Undo | Thông báo ở đáy thay vì góc trên bên phải; dùng ảnh và âm thử. Applied media: web 397.3×56.6 vs Pencil 335×48 px. |

## 05 · Field Management

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `AlaDV` Add Field | Luồng thật | `/note-types/{id}` · Thêm Memory cue và chọn mặt sau | Dùng modal thay phần chỉnh sửa bên trái. Thiếu ô nhập giá trị cho note và vị trí xem trước ngay khi thêm. Custom note and template: web 600×613.7 vs Pencil 1296×676 px. |
| `mGZtb` Manage Fields | Luồng thật | `/note-types/{id}` · Xem 6 trường của Bird vocabulary | Modal cuộn dọc thay bảng có panel tùy chọn bên cạnh. Mỗi dòng chứa cả tùy chọn. Custom note and template: web 890×864 vs Pencil 1296×676 px. |
| `tWHVi` Remove Field | Luồng thật | `/note-types/{id}` · Mở cảnh báo xóa Memory cue, không xóa | Tiêu đề chung Remove field? thay vì đúng tên trường, không có nút hủy riêng. Delete Memory cue?: web 600×285.7 vs Pencil 648×425 px. |
| `KarMq` Template Code | Luồng thật | `/note-types/{id}` · Nhập HTML và xác nhận template hợp lệ | Chế độ nhập mã nằm cùng biểu mẫu thay màn code chuyên biệt; nút lưu ở đáy. Template editor: web 1296×983.9 vs Pencil 1296×669 px. |
| `UY3zw` Card Preview | Luồng thật | `/notes/new` · Lật cả hai mặt rồi trở về mặt trước | Khung xem trước nhỏ hơn bản vẽ; lật mặt bằng Show back thay Show answer. Preview card: web 890×489.2 vs Pencil 917×717 px. |
| `v6dDZ3` Add Template | Luồng thật | `/note-types/{id}` · Đặt tên mẫu thẻ mới | Chỉ sao chép mẫu hiện tại; không có bộ chọn trường mặt trước/sau. Add a card: web 600×338.2 vs Pencil 600×573 px. |
| `s1Up9U` Block Style | Luồng thật | `/note-types/{id}` · Chọn Callout cho khối Memory cue | Cỡ chữ dùng thanh kéo thay hộp chọn, chọn màu nền bằng danh sách chữ thay 5 mẫu màu. Field appearance: web 600×580.2 vs Pencil 600×606 px. |

## 06 · Flashcard Review

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `vVDq9` Flash Go — Field Notes | Luồng thật | `/review/:sessionId` · Đã lật thẻ hover và xác nhận đúng định nghĩa.; 4 nút chấm hoạt động, nền #182F29; có Back to question; Ảnh gốc tải được từ kho demo | Thiếu nhãn VERB, phiên âm và câu ví dụ. Thanh kéo trong bản vẽ đã bỏ theo FR-011.; Ảnh 525×392 thay vì 693×514, có khoảng đệm. |
| `E3X1Q` Basic | Luồng thật | `/review/:sessionId` · Space mở đúng nghĩa của glide.; 4 nút chấm hoạt động, nền #182F29; có Back to question; Ảnh gốc tải được từ kho demo | Thiếu nhãn VERB, phiên âm và câu ví dụ.; Ảnh 525×392 thay vì 693×514, có khoảng đệm.; Chữ glide 74.9px thay vì 132px. |
| `RkFD0` Basic (and reversed card) | Luồng thật | `/review/:sessionId` · Mặt reverse cho đáp án hover.; 4 nút chấm hoạt động, nền #182F29; có Back to question; Ảnh gốc tải được từ kho demo | Thiếu phiên âm và câu ví dụ; phần đáp án dùng cỡ chữ nhỏ hơn câu hỏi.; Ảnh 525×392 thay vì 693×514, có khoảng đệm. |
| `OPLOy` Basic (optional reversed card) | Luồng thật | `/review/:sessionId` · Lật thẻ perch, kiểm tra nghĩa đúng.; 4 nút chấm hoạt động, nền #182F29; có Back to question; Ảnh gốc tải được từ kho demo | Thiếu nhãn Reverse card, phiên âm và câu ví dụ.; Ảnh 525×392 thay vì 693×514, có khoảng đệm. |
| `zG3Qa` Basic (type in the answer) | Luồng thật | `/review/:sessionId` · Enter chỉ ra chữ t còn thiếu trong fluter so với flutter và mới hiện gợi ý double t.; 4 nút chấm hoạt động, nền #182F29; có Back to question | Không có hàng Replay word và câu ví dụ trong mặt đáp án.; Không thấy ảnh trong thẻ dù đã gắn đúng ảnh thiết kế trong dữ liệu phiên; mẫu đặt ảnh 693×514. |
| `B55hF` Cloze | Luồng thật | `/review/:sessionId` · Mở gợi ý rồi lật đúng từ dived trong câu.; 4 nút chấm hoạt động, nền #182F29; có Back to question | Không hiển thị hàng từ gốc dive, phiên âm và giải nghĩa.; Không thấy ảnh trong thẻ dù đã gắn đúng ảnh thiết kế trong dữ liệu phiên; mẫu đặt ảnh 693×514. |
| `TGeKD` Image Occlusion | Luồng thật | `/review/:sessionId` · Chỉ lộ wing khi lật, các nhãn 01 ? và 03 ? vẫn ẩn.; 4 nút chấm hoạt động, nền #182F29; có Back to question; Ảnh gốc tải được từ kho demo | Không có phiên âm và định nghĩa dù đã gắn định nghĩa vào trường back.; Ảnh 525×392 thay vì 693×514, có khoảng đệm. |
| `MNabs` Photo Recall | Luồng thật | `/review/:sessionId` · Photo Recall hiển thị hình và câu hỏi, chưa lộ đáp án hover.; Có nút hiện/kiểm tra đáp án, chưa hiển thị hàng chấm; Ảnh gốc tải được từ kho demo | Nhãn Name this image thay cho Name the action và gợi ý khác bản vẽ.; Ảnh 525×392 thay vì 693×514, có khoảng đệm.; Nút hành động 265×50; mẫu 240×65. |
| `pSnoh` Basic Question | Luồng thật | `/review/:sessionId` · Thấy glide, chưa lộ nghĩa, có nút âm thanh.; Có nút hiện/kiểm tra đáp án, chưa hiển thị hàng chấm; Ảnh gốc tải được từ kho demo | Nút nghe là biểu tượng trên thanh công cụ; không có nhãn Listen cạnh từ. Âm thanh chỉ là tiếng thử của demo.; Ảnh 525×392 thay vì 693×514, có khoảng đệm.; Nút hành động 265×50; mẫu 240×65.; Chữ glide 74.9px thay vì 130px. |
| `qyAgC` Reverse Question | Luồng thật | `/review/:sessionId` · Mặt reverse hỏi định nghĩa và chưa hiện từ hover.; Có nút hiện/kiểm tra đáp án, chưa hiển thị hàng chấm; Ảnh gốc tải được từ kho demo | Nhãn Which word fits? thay cho Which verb fits?; câu gợi ý khác mẫu.; Ảnh 525×392 thay vì 693×514, có khoảng đệm.; Nút hành động 265×50; mẫu 240×65. |
| `vmhXT` Forward Question | Luồng thật | `/review/:sessionId` · Mặt forward, thẻ 1/2 của note có bật reverse; chưa lộ nghĩa.; Có nút hiện/kiểm tra đáp án, chưa hiển thị hàng chấm; Ảnh gốc tải được từ kho demo | Nút nghe không có nhãn Listen cạnh từ; sử dụng tiếng thử.; Ảnh 525×392 thay vì 693×514, có khoảng đệm.; Nút hành động 265×50; mẫu 240×65. |
| `y9gg1` Listen and Type | Luồng thật | `/review/:sessionId` · Đã phát lại âm mẫu và nhập fluter; chưa lộ gợi ý double t.; Có nút hiện/kiểm tra đáp án, chưa hiển thị hàng chấm | Âm thanh là tín hiệu kiểm thử, không phải phát âm. Không có nhãn Replay word.; Không thấy ảnh trong thẻ dù đã gắn đúng ảnh thiết kế trong dữ liệu phiên; mẫu đặt ảnh 693×514.; Nút hành động 265×50; mẫu 240×65. |
| `E3JxAC` Cloze Question | Luồng thật | `/review/:sessionId` · Thẻ 1/2: đã ẩn dived và có nút gợi ý.; Có nút hiện/kiểm tra đáp án, chưa hiển thị hàng chấm | Dùng nhãn Gap 1 / 2 thay cho Complete the sentence.; Không thấy ảnh trong thẻ dù đã gắn đúng ảnh thiết kế trong dữ liệu phiên; mẫu đặt ảnh 693×514.; Nút hành động 265×50; mẫu 240×65. |
| `qkfOB` Masked Image | Luồng thật | `/review/:sessionId` · 3 đường nối; nhãn 01 ?, 02 ?, 03 ? đều được ẩn, chỉ 02 ? được tô đậm.; Có nút hiện/kiểm tra đáp án, chưa hiển thị hàng chấm; Ảnh gốc tải được từ kho demo | Câu hỏi được thay bằng What is hidden here?; Ảnh 525×392 thay vì 693×514, có khoảng đệm.; Nút hành động 265×50; mẫu 240×65. |

## 07 · Kanji Practice

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `F9v7f` Kanji Builder | Luồng thật | `/review/:sessionId` · 8 lựa chọn, phím 1 đưa 自 vào vị trí đầu.; Có nút hiện/kiểm tra đáp án, chưa hiển thị hàng chấm | Khay 8 chữ nằm bên trong thẻ, thay cho thanh riêng 1296×176 bên dưới. Thứ tự được cố định để tái hiện test.; Không thấy ảnh trong thẻ dù đã gắn đúng ảnh thiết kế trong dữ liệu phiên; mẫu đặt ảnh 693×514.; Nút hành động 265×50; mẫu đặt cạnh khay chữ. |
| `SwWMw` Kanji Answer | Luồng thật | `/review/:sessionId` · Tổ hợp 自転車 có cả 3 ô đúng.; 4 nút chấm hoạt động, nền #182F29; có Back to question | Lặp lại 自転車 thay cho cặp câu ví dụ tiếng Nhật và tiếng Anh.; Không thấy ảnh trong thẻ dù đã gắn đúng ảnh thiết kế trong dữ liệu phiên; mẫu đặt ảnh 693×514. |
| `y66Lb` Kanji Correction | Luồng thật | `/review/:sessionId` · Cố ý dùng 伝 ở vị trí thứ 2: có đúng một ô sai và gợi ý sửa sang 転.; 4 nút chấm hoạt động, nền #182F29; có Back to question | Gợi ý gọn 伝 convey → 転 turn thay cho phần giải thích theo hai dòng.; Không thấy ảnh trong thẻ dù đã gắn đúng ảnh thiết kế trong dữ liệu phiên; mẫu đặt ảnh 693×514. |

## 08 · Progress

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `COs0z` Progress | Luồng thật | `/progress?range=7d` · Bộ lọc 7 → 90 → 7 ngày; biểu đồ đổi đúng 90 và 7 cột.; 27 lượt chấm khớp API; 4 chỉ số và 3 liên kết báo cáo. | Tiêu đề “Progress” thay “Your week”; dòng trên chỉ ghi khoảng lọc thay ngày cụ thể và bộ thẻ. Nhãn biểu đồ không kèm thứ như design. |
| `G7OrO3` Review History | Luồng thật | `/progress/history?deck={id}&range=7d` · 27 lượt chấm: phân trang 20 → 7 → 20. Lọc English in Motion + ngày 2026-12-14 còn 4 dòng. | Danh sách 20 dòng/trang thay 6; thiếu tiêu đề cột và ngày giờ ôn kế tiếp. Ngày nằm trong bảng, bộ thẻ nằm trên đầu. |
| `BhRaV` Upcoming Reviews | Luồng thật | `/progress/upcoming?range=7d` · Đủ 14 cột; ngày mai có 3 thẻ ở 2 bộ, đúng với API. | Trục lặp tên thứ và tính từ hôm nay; design dùng 14 ngày ghi rõ từ ngày mai. Các bộ ngày mai xếp dạng dòng chứ không phải hai ô riêng. |
| `GHf5C` Difficult Cards | Luồng thật | `/progress/difficult?range=7d` · 3 thẻ được chấm Again hôm nay; có 3 liên kết chỉnh ghi chú và nút luyện tập.; Bấm Practice mở đúng phiên difficult_practice gồm 3 thẻ. | “Difficult cards” thay “Cards to revisit”; danh sách compact chung một ô thay ba thẻ riêng, thiếu nhãn loại thẻ. |
| `Vsvkl` Card Timeline | Luồng thật | `/progress/timeline?card={id}&deck={id}` · Theo liên kết từ lịch sử; thấy 2 lần chấm Again và Good, dải New → Due cùng preset 90%. | Chỉ có các nhãn khoảng cách và nhật ký. Thiếu trục ngày, khối nghĩa và ngày đến hạn, Edit note và liên kết Scheduling settings. |

## 09 · Settings

| Khung Pencil | Kiểu kiểm tra | Đã thấy trên trình duyệt | Khác biệt/Giới hạn |
| --- | --- | --- | --- |
| `YLabx` Study preferences | Luồng thật | `/settings/study` · 3 công tắc, Space bật/tắt nhắc học; ngôn ngữ chỉ đọc. Nút lưu nằm góc trên. | Trường mục tiêu hiển thị số thay “10 minutes”; dùng mã múi giờ IANA thay nhãn thành phố và UTC. Thêm dòng nhắc chỉ hoạt động khi mở ứng dụng. |
| `nAag3` FSRS scheduling | Luồng thật | `/settings/scheduling` · Thanh retention dùng phím đạt 70–99%; đặt lại 90%; preset Everyday, bước 10m. | Mốc phải ghi 100% nhưng mức tối đa thực tế 99% theo ràng buộc FSRS. Sắp xếp bộ thẻ và preset khác, thêm ô sửa tên. |
| `i1orUD` Account | Luồng thật | `/settings/account` · Email chỉ đọc, chọn ảnh, trường AI trống, mốc đồng bộ, tải sao lưu và đăng xuất nơi khác đều có trong trang.; Tải bản sao lưu cục bộ qua nút và kiểm tra chữ ký tệp ZIP. Không dùng khoá thật, không đăng xuất thiết bị. | Bổ sung mục AI theo spec nên các tác vụ tài khoản bị đẩy xuống. Không có cụm avatar/Change photo và hai hàng mô tả như design. |
| `wqj3k` Keyboard shortcuts | Luồng thật | `/settings/shortcuts` · 7 hàng phím tắt, có Ctrl + Z, Esc và cụm phím chọn Kanji. | Thiếu dòng hướng dẫn đầu trang. Thứ tự khác, gom 1–4 thành một phím, thêm Cloze. |
| `t4m95` Trash | Luồng thật | `/settings/trash` · 3 ghi chú đã xoá với hạn khôi phục và nút Restore.; Restore thành công: còn 2 mục sau khi tải lại từ API. | Từng mục chỉ có loại và số ngày còn lại, thiếu tên bộ và số thẻ theo thiết kế. |
| `hXhB3` New FSRS Preset | Luồng thật | `/settings/scheduling` · Tạo preset từ Everyday; nhập Japanese study, chọn Everyday Japanese.; Bấm Create preset; API xác nhận bộ Everyday Japanese nhận đúng preset mới. | Hộp thoại hiển thị lại toàn bộ tham số FSRS thay bảng ngắn gồm 2 ô; không có nút Cancel riêng, dùng X hoặc Esc. |
| `W5pAv` Profile Menu | Luồng thật | `/` · Mở avatar trên trang Study; thấy Account, Study preferences, Keyboard shortcuts và Sign out.; Esc đóng menu và trả focus về avatar. | Tên và ảnh đại diện theo dữ liệu demo. Nền trang Study dùng bố cục và minh hoạ khác frame. |


### Ảnh cập nhật màn 04b

`rY3Pd` dùng panel bên phải, không che hoặc khóa các ô của note. Trên màn hẹp panel xếp dưới các ô. Ảnh tại 1440×960 dùng trình soạn và API demo cục bộ; hai bản phát US/UK là WAV tổng hợp riêng cho test, không phải bản ghi giọng người. Vì vậy hình sóng và thời điểm phát có thể khác design; header demo và các chỉ báo trạng thái thực vẫn hiện.

```sh
node tools/design-parity/render.mjs /tmp/flash-go-04b-design rY3Pd
(cd frontend && FLASH_GO_AUDIO_AUDIT=/tmp/flash-go-04b-web.png pnpm test:demo audio-search.spec.ts)
```

Ảnh trái dựng từ `.pen` theo [hướng dẫn tham chiếu](design-reference.md). Bộ test cũng xác nhận Escape trả focus về nút mở, dữ liệu note còn nguyên, và có thể dùng bản UK ở viewport 390 px.
