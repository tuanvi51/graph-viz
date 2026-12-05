# Thiết kế đã duyệt: nhập liệu gọn và đồ thị dễ đọc

Ngày: 2026-12-03. Nguồn yêu cầu: bản tổng hợp tám mục trong chat và xác nhận của người dùng ngay sau đó. Đây là bản ghi lại phạm vi đã duyệt, chưa phải báo cáo đã triển khai.

## Mục tiêu

Giữ nguyên nền tảng tám thuật toán và mô phỏng hiện có; giản lược đầu vào, dùng ELK cho bố cục ban đầu, cải thiện cạnh/trọng số/mũi tên và cho kéo riêng từng đỉnh mà không có mô phỏng lực.

## Các hướng đã cân nhắc và lựa chọn

| Hướng | Đánh đổi | Kết luận trong chat |
|---|---|---|
| D3-force hiện tại | Có bố cục lực và tương tác co giãn; phải bổ sung phân tầng, nhãn và định tuyến | Không dùng trong phương án mới |
| ELK cộng D3-force khi kéo | Có chuyển động nhưng dễ mất tầng, lệch đường cạnh/nhãn và tăng độ phức tạp | Người dùng chọn bỏ lực khi kéo |
| ELK cộng kéo trực tiếp | Bố cục ban đầu có tổ chức, vị trí chỉnh tay ổn định; cần cập nhật hình học khi kéo | Phương án được duyệt |

Dagre, Graphviz và WebCola cũng đã được tham khảo. Đợt này chỉ tích hợp ELK, không xây nhiều chế độ bố cục hoặc bảng chọn thư viện.

## 1. Nhập dữ liệu

- Giữ văn bản `n m`, cạnh `u v` hoặc `u v w`, đỉnh đánh số `1..n`.
- Chỉ hai checkbox tính chất: `Có hướng`, `Có trọng số`.
- Giữ giới hạn 200 đỉnh, 1.000 dòng cạnh, fixed-point scale 1000 và tối đa ba chữ số thập phân.
- Dòng trống và chú thích `#` không tính vào `m`; `m` được kiểm tra trước khi gộp/bỏ cạnh.
- Cấu hình và văn bản đang sửa là bản nháp; chỉ áp dụng khi bấm `Nạp & Vẽ đồ thị`. Chọn mẫu nạp cả cấu hình mẫu một cách nhất quán.
- Sai cú pháp, sai đỉnh, sai trọng số hoặc khuyên âm: báo đúng dòng, nguyên nhân, cách sửa; giữ đồ thị hợp lệ đang hiển thị.
- Có chỉ báo ngắn khi dữ liệu nháp chưa được nạp, để người dùng không nhầm với đồ thị đang chạy.

## 2. Chuẩn hóa cạnh

| Dữ liệu | Xử lý |
|---|---|
| Cùng cặp đỉnh, cùng trọng số chuẩn hóa | Giữ lần đầu, gộp các lần lặp |
| Cùng cặp đỉnh, khác trọng số | Giữ riêng từng cạnh |
| Vô hướng: `1 2 5` và `2 1 5` | Cùng một khóa cạnh |
| Có hướng: `1 2 5` và `2 1 5` | Hai cạnh khác nhau |
| Khuyên không âm hoặc khuyên không trọng số | Bỏ trước khi dựng danh sách kề |
| Khuyên âm | Từ chối lần nạp, không tự bỏ để trả kết quả hữu hạn |

Thông báo kết hợp đã được người dùng xác nhận: **`Đã gộp 2 cạnh trùng và bỏ 1 cạnh khuyên.`** Khi chỉ có một loại thay đổi, bỏ vế còn lại; không thông báo gộp/bỏ khi cả hai số bằng 0.

- Đếm mỗi dòng bị bỏ một lần: xét khuyên trước loại trùng, mọi dòng khuyên không âm được tính vào số khuyên bỏ.
- `-0` chuẩn hóa thành `0`, không phải khuyên âm.
- Cạnh âm không phải khuyên vẫn hợp lệ; giữ nguyên cách Dijkstra từ chối và Bellman–Ford/Floyd xử lý chu trình âm.
- Đồ thị vẽ và các thuật toán đều dùng danh sách cạnh sau chuẩn hóa, kể cả khi kết quả còn 0 cạnh.

## 3. Điều khiển

- Bỏ dropdown bố cục, Live Force, ghim từng đỉnh, ghim/mở ghim toàn bộ và thao tác double-click ghim.
- Bỏ cả Nhập JSON và Xuất JSON, cùng điều khiển/trạng thái lỗi chỉ phục vụ JSON.
- Bỏ chữ so sánh với CS Academy/CS Graphic trong giao diện.
- Giữ `Sắp xếp lại`, zoom, kéo nền, `Vừa khung`, chú giải và trình chiếu.
- Cập nhật được người dùng duyệt sau triển khai: bỏ dropdown mẫu, giữ một nút `Dùng ví dụ` cạnh ô nhập để nạp ví dụ đơn giản. Bộ mẫu vẫn ở code/test. Dùng ví dụ không tự đổi thuật toán đang chọn.
- Danh sách thuật toán chỉ ghi tên, bỏ chú thích trong ngoặc. Giữ `Tự động tìm đường a → b`, nhưng hiện rõ `Thuật toán áp dụng: ...` theo đồ thị đã nạp và ghi tên thuật toán thực tế trong kết quả.
- Giữ các tham số thuật toán, Player, kết quả và ma trận Floyd hiện có.

## 4. Bố cục tự động

- ELK là bộ bố trí chính, ưu tiên phân tầng từ trên xuống; không có lực hút/đẩy chạy sau khi bố trí.
- Đồ thị có chu trình phải giữ đúng đầu nguồn/đích khi vẽ và chạy thuật toán; có thể có cạnh đi ngược tầng.
- Với vô hướng, việc định hướng tạm để tính tọa độ không được tạo mũi tên hoặc sửa dữ liệu thuật toán.
- Tách thành phần liên thông yếu khi có hướng, liên thông khi vô hướng; xếp các cụm có khoảng trống, cùng tỷ lệ, giữ mọi đỉnh cô lập.
- Tính kích thước nhãn, khoảng cách đỉnh, đường cạnh và nhãn cùng với bố cục; giảm giao cắt, tránh cạnh xuyên đỉnh trong bố cục tự động.
- Không cam kết mọi đồ thị không có giao cắt; chất lượng đồ thị vô hướng/dày cạnh phải được xem bằng bản chạy thật.
- Căn vừa khung theo toàn bộ đỉnh, đường cạnh và nhãn; resize không âm thầm xếp lại vị trí người dùng đã chỉnh.

## 5. Kéo đỉnh

- Chỉ đỉnh đang kéo di chuyển; các đỉnh còn lại đứng yên.
- Không cho vị trí đỉnh chồng nhau; nếu điểm mới không hợp lệ, giữ vị trí hợp lệ cuối cùng.
- Thả chuột giữ vị trí vừa chỉnh; không bật lại lực, không tự chạy lại ELK toàn đồ thị.
- Đường cạnh, nhãn và mũi tên liên quan cập nhật theo vị trí mới.
- Giao cắt phát sinh sau chỉnh tay không được sửa bằng cách tự di chuyển các đỉnh khác; `Sắp xếp lại` là thao tác tối ưu lại toàn bộ.
- Mô phỏng thuật toán không tự thay đổi bố cục; kéo chỉnh tay chỉ đổi cách nhìn, không đổi dữ liệu hoặc kết quả thuật toán.

## 6. Nét vẽ và khung nhìn

- Đỉnh nền sáng, viền rõ, số ở giữa dễ đọc; màu mặc định trung tính, màu nổi phục vụ trạng thái thuật toán.
- Trọng số lớn hơn hiện tại, nằm lệch cạnh, bỏ ô nền có viền; có thể dùng lớp nền chữ nhẹ để giữ độ tương phản.
- Cạnh song song và hai chiều ngược nhau có đường và nhãn riêng.
- Đầu mũi tên rõ, sát viền tròn; kích thước ổn định khi tăng độ dày cạnh để highlight.
- Nền canvas sạch, giảm chấm trang trí; điều khiển không che mất nội dung quan trọng.

## 7. Phạm vi và nghiệm thu

Không bổ sung thuật toán đồ thị, undo/redo, tự lưu, xuất ảnh, tài khoản hay triển khai hosting. Không viết lại các thuật toán để bù cho lỗi bố cục.

Kiểm tra các mẫu có/vô hướng, DAG, chu trình, cạnh âm, cạnh song song/ngược chiều, nhiều thành phần, đỉnh cô lập, `n=1,m=0`, toàn bộ cạnh bị bỏ và giới hạn 200/1.000. Kiểm tra kéo, zoom/pan, resize, trình chiếu, mô phỏng và nạp liên tiếp.

Tài liệu kế hoạch cũ `implementation_plan.md` là mốc đối chiếu. Quy tắc mới trong tài liệu này thay thế các phần cũ về giữ khuyên, JSON, force/ghim và lựa chọn bố cục. Các phác thảo giao diện tạm đã được xóa sau khi tích hợp vào ứng dụng.
