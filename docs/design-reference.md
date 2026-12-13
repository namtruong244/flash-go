# Flash Go · Dựng ảnh tham chiếu từ Pencil

Ảnh tham chiếu được dựng độc lập từ [flash-go.pen](../design/flash-go.pen), **không phải ảnh xuất trực tiếp từ Pencil**. Không dùng component, CSS, ảnh chụp hay dữ liệu chạy của ứng dụng để dựng hình trái. Hình bên phải là ảnh chụp từ một lượt kiểm tra trình duyệt riêng. So sánh hai hình để xác định nơi cần sửa, không dùng làm chứng nhận khớp từng pixel.

## Chạy lại

Từ thư mục gốc, dùng Node.js 22+, pnpm và Chromium của Playwright:

```sh
(cd frontend && pnpm install --frozen-lockfile && pnpm exec playwright install chromium)
node --test tools/design-parity/marks.test.mjs
node tools/design-parity/render.mjs /tmp/fg-ref
# Hoặc dựng riêng một số khung vào thư mục khác:
node tools/design-parity/render.mjs /tmp/fg-sample M0pyC SwWMw
```

Có thể đặt `CHROMIUM_PATH` trỏ đến một Chromium khác. Sau khi cài thư viện, quá trình dựng không cần máy chủ ứng dụng, tài khoản hay mạng: Playwright chỉ trả về tài nguyên cục bộ đã định danh. Bản đầy đủ ghi:

- 82 ảnh `<id>.png`, 1440 × 960, DPR 1, theo 11 nhóm. Logo tái sử dụng không phải màn thứ 83.
- `manifest.json`: SHA-256 tệp nguồn và từng ảnh, trình duyệt, tình trạng shader, tên và ID, phần bỏ qua (`unsupported`) và phần gần đúng (`approximations`) từng màn.
- `inventory.json`: thêm danh sách lớp với `box: [x, y, width, height]` đo từ bản dựng, chữ, phông chữ, thống kê và mã băm tài nguyên. Khi chỉ định ID, công cụ chỉ ghi `selection.json` và ảnh tương ứng.

## So ảnh trình duyệt

Cần một bộ ảnh riêng chụp sau khi đã kiểm tra từng trạng thái của app, cùng viewport và DPR, đặt đúng một ảnh `<id>.png` cho mỗi khung trong cây thư mục `/tmp/fg-web`. Ảnh toàn trang bổ sung đặt tên `<id>-full.png` để không lẫn. Nếu có `rows.json` cạnh ảnh, dùng mảng đối tượng dạng `{"id":"M0pyC","status":"live"}`. Dùng `fixture` khi giả lập dữ liệu/phản hồi; `missing` nếu chỉ mở được màn gần nhất. Thiếu tệp mô tả thì trạng thái là `unlabelled`, không tự nhận là đã kiểm thử.

```sh
python3 -m venv /tmp/fg-diff-env
. /tmp/fg-diff-env/bin/activate
python -m pip install 'Pillow>=10' 'numpy>=1.26'
python -B tools/design-parity/test_compare.py
python tools/design-parity/compare.py \
  --references /tmp/fg-ref --screenshots /tmp/fg-web --out /tmp/fg-report
```

Mở `/tmp/fg-report/index.html` để nhìn ảnh cạnh nhau theo thứ tự trong tệp Pencil. Bấm vào ảnh để xem kích thước gốc. Giữ nguyên vị trí tương đối của ba thư mục vì báo cáo không nhúng ảnh. Dùng dữ liệu thử, không đưa ảnh riêng tư hoặc khóa đăng nhập vào Git.

- `comparison.json` ghi mã băm cả hai phía, sai lệch tuyệt đối trung bình trên các kênh RGB (0–255) và tỷ lệ pixel có ít nhất một kênh lệch **hơn 24/255**, cho cả ảnh và từng ô lưới 3 × 3. Không căn bù, co giãn, che chữ hay bỏ dải demo. Đây là ngưỡng lọc nhiễu khi tìm điểm lệch, **không phải tỷ lệ khớp hay ngưỡng nghiệm thu**.
- Thiếu/trùng ảnh cùng ID, sai kích thước, ảnh đơn sắc, dùng chính tệp tham chiếu làm ảnh web hoặc ảnh tham chiếu khác mã băm đều bị từ chối. Các khung web trùng mã băm được liệt kê để kiểm tra lại. Thông tin trạng thái phải lấy từ lượt chụp, không thể suy ra từ pixel.
- So ngữ cảnh trước rồi mới so bố cục: ngày, ngôn ngữ, bộ thẻ, số liệu, trạng thái phiên, vùng cuộn và dải demo đều ảnh hưởng. Không khôi phục thanh kéo đã bỏ theo FR-011 chỉ để giảm sai lệch. Xem thêm [kiểm tra từng màn](screen-by-screen-qa.md).

## Nguồn và giới hạn

Công cụ này chỉ nhắm đến cấu trúc 2.28 của dự án. Cách xử lý khung, tọa độ tương đối, xếp hàng ngang, lớp ẩn, ảnh, đường SVG, tham chiếu và chữ dựa trên [định dạng .pen](https://docs.pencil.dev/for-developers/the-pen-format). Nếu có tài khoản được phép, ưu tiên đối chiếu thêm bằng [CLI chính thức](https://docs.pencil.dev/for-developers/pen-cli) vì ngay cả thao tác xuất ảnh cũng yêu cầu xác thực. Ví dụ trong môi trường đã đăng nhập:

```sh
pen --in design/flash-go.pen --export /tmp/native-M0pyC.png --export-node M0pyC --export-type png --export-scale 1
```

Đối với tệp `b42cedd3…` trên Chromium 158:

| Thành phần | Cách dựng và giới hạn |
| --- | --- |
| 7.587 lớp sau khi mở rộng 82 logo | Bỏ qua 12 nút đã tắt theo `enabled: false`, gồm cả nhóm con bị ẩn. Một lớp chữ trống `qGAmg` của `KarMq` giữ nguyên. 11 hàng chấm điểm hiển thị dùng bốn cột co giãn và khoảng cách 12 px. |
| 2.861 lớp chữ | Fontsource Poppins, Noto Sans JP Variable và IBM Plex Mono. Chromium dùng `normal` khi không có chiều cao dòng; Poppins 650 gần nhất là 700 (45 vị trí trên 20 màn). Baseline, glyph thay thế, độ đậm và khử răng cưa có thể khác Pencil. |
| 1.572 biểu tượng, 246 lần dùng ảnh | 77 biểu tượng Lucide khác nhau, nét 2 trên viewBox gốc; 15 ảnh từ tài nguyên thiết kế, gồm logo cắt theo path. Viền không nêu cách căn được giả định nằm trong (13 vị trí trên 3 màn). Nội suy ảnh và nét có thể khác. |
| 64 lớp sinh từ 6 script trên 27 màn | Dựng lại hình học vạch chia, chấm, đường gấp, lưới Kanji và sóng âm theo [Code on Canvas](https://docs.pencil.dev/core-concepts/code-on-canvas). Kiểm tra mã băm, không thực thi JavaScript bên trong thiết kế. |
| 196 lớp giấy | Render GLSL gốc bằng WebGL 1 với đúng uniform rồi trộn CSS `soft-light`. Đây là mô phỏng phép phối màu. Nếu thiếu WebGL thì chỉ dùng nền đặc và ghi `no-paper-shader` trên màn bị ảnh hưởng. |

## Kiểm tra công cụ

- Ba lần dựng trên Chromium 158.0.8127.0 cho cùng tọa độ các lớp. So với lần giữa, hai lần còn lại trùng mã băm PNG ở 79 và 81 trong 82 khung; không pixel nào lệch quá ngưỡng 24. Kết quả này chỉ kiểm tra khả năng lặp lại của **trình dựng**, không chứng minh bản dựng giống hệt Pencil hay ứng dụng.
- Dùng bộ ảnh **trước đợt chỉnh sửa giao diện**, theo [báo cáo ở be70086](https://github.com/namtruong244/flash-go/blob/be7008678f7110206b593c4f77cb283158c28292/docs/screen-by-screen-qa.md): công cụ ghép đủ 82 cặp (70 luồng thật cục bộ, 11 fixture, 1 trạng thái thiếu). Chromium giải mã được cả 164 ảnh và hai cột không chồng nhau ở 1440 px. Ví dụ ở `rY3Pd`, ảnh web cũ dùng hộp thoại che tối cả trang thay cho trình tìm âm thanh tích hợp bên phải, nên khác cả nền lẫn bố cục. Không lấy kết quả cũ đại diện cho bản đã sửa.
