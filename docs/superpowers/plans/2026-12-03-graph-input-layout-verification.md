# Tiến độ thực thi

- Parser, copy, bỏ điều khiển JSON/ghim/force, ELK Worker và kéo không lực đã tích hợp.
- Lần kiểm tra cuối: 12 file, **38 test PASS**; `npm run build` PASS, ELK nằm trong Worker riêng. Các nhóm bao gồm parser/policy, layout, client cancel/stale, collision, nhãn, fit, tám thuật toán và engine.
- Ruling: dùng adapter ELK một root với cơ chế tách cụm có sẵn, không tự viết lại packing; dùng vị trí đỉnh của engine.
- Ruling: vô hướng định hướng tạm theo ID ổn định, không thay dữ liệu thuật toán; cần đánh giá bằng hình thật.
- Cập nhật theo góp ý cạnh uốn: ELK chỉ xếp đỉnh; cạnh đơn nối thẳng, chỉ dùng đường cong để tách cạnh song song/ngược chiều hoặc tránh đỉnh khác. Không dùng spline của ELK để vẽ cạnh.
- Chưa nghiệm thu giao diện: preview sandbox timeout, chạy preview ngoài sandbox đã khởi động nhưng Computer Use bị dừng vì không xác định chắc URL Edge. Không tuyên bố browser PASS.
- Đã thêm đặt nhãn greedy tránh đỉnh/nhãn khác sau kéo và thử uốn cạnh tránh đỉnh thứ ba. Đây là heuristic có giới hạn, không bảo đảm không còn va chạm trên mọi dữ liệu dày.
- Reviewer độc lập phát hiện fit kẹp min zoom làm cắt graph dài: đã sửa bằng bounds thực và có test chuỗi cao 3692 world units, RED rồi GREEN.
- Chưa xong: nghiệm thu visual/Worker thật, responsive, thao tác cuối rAF và tất cả mẫu trên browser. Không tick toàn bộ 50 bước trong plan vì chưa đủ chứng cứ cho các ca thủ công.
- Kiểm tra riêng thay đổi cạnh thẳng: 5 file, 8 test PASS (gồm DAG 5 đỉnh giống ảnh và cạnh song song/ngược chiều); `npm run build` PASS. Chưa xác minh trực quan trong browser.
- Cập nhật trọng số: bỏ nhãn khỏi model ELK vì web tự đặt nhãn, tránh tăng khoảng cách giữa tầng khi bật trọng số. Cùng cấu trúc cạnh giữ vị trí đỉnh giữa chế độ có/không trọng số. Nhãn đặt sát đường theo kích thước chữ; khi va chạm ưu tiên vị trí khác dọc cạnh hoặc bên đối diện, kể cả đường cong. Giảm viền trắng của chữ từ 5 xuống 3.
- Kiểm tra riêng cập nhật trọng số: 4 file, 13 test PASS, gồm bố cục có/vô hướng, khoảng cách nhãn ngang/dọc, nhãn âm dài và trượt nhãn tránh va chạm; build PASS. Browser vẫn chưa nghiệm thu: IAB timeout với localhost, Edge báo `coordinate input geometry is unavailable` khi chọn tab.
