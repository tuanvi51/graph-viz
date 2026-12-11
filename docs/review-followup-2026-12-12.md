# Các việc còn lại sau review ngày 12/12/2026

Trạng thái: chưa sửa các mục dưới đây. Đây là checklist tiếp tục làm việc, dựa trên lần rà soát toàn project và đối chiếu `docs/fullstack-upgrade-plan.md`.

## 1. Lỗi cần sửa

Các lỗi đều được đánh giá P2. Ưu tiên xử lý backend trước: SSE → giới hạn queue → coalescing, rồi frontend và CI.

### BUG-01 — SSE báo COMPLETED dù job thất bại

- [ ] Sửa và xác minh lại.
- Vị trí: `apps/api/src/modules/jobs/queue/BullMqJobQueue.ts:87`; đối chiếu các nhánh kết thúc trong `apps/worker/src/worker.ts`.
- Đã xác nhận thực tế: fixture bị thiếu file đầu vào kết thúc với database `FAILED / WORKER_EXECUTION_ERROR`, nhưng sự kiện SSE cuối là `COMPLETED`.
- Nguyên nhân: processor BullMQ kết thúc bình thường không đồng nghĩa phép tính thành công; adapter đang ánh xạ sự kiện `completed` thành trạng thái domain `COMPLETED` trực tiếp.
- Tiêu chí hoàn thành: trạng thái terminal và mã lỗi SSE khớp database cho success, failure, timeout và cancel; không ghi đè trạng thái terminal đã có.

### BUG-02 — Giới hạn queue toàn hệ thống chưa nguyên tử

- [ ] Sửa và xác minh lại.
- Vị trí: `apps/api/src/modules/jobs/jobs.repository.ts:73,262`; `apps/api/src/modules/jobs/jobs.service.ts:421`; `apps/api/src/modules/jobs/queue/BullMqJobQueue.ts:135,151`.
- Đã xác nhận thực tế: đặt `maxQueueDepth=1`, gửi đồng thời từ 3 user; cả 3 request đều nhận HTTP 202, Redis có 3 job chờ. Lặp lại 3 lượt đều gặp.
- Nguyên nhân: advisory lock chỉ theo user; kiểm tra độ đầy và enqueue là hai thao tác tách rời, chưa đặt chỗ nguyên tử cho giới hạn chung.
- Tiêu chí hoàn thành: trong cấu hình không có worker tiêu thụ và giới hạn queue bằng 1, các request đồng thời từ nhiều user chỉ tạo tối đa 1 job chờ; request còn lại bị từ chối đúng hợp đồng. Không làm sai quota theo user, idempotency hoặc cache hit.

### BUG-03 — Mất coalescing khi chuyển sang BullMQ

- [ ] Sửa và xác minh lại.
- Vị trí: `apps/worker/src/worker.ts:115,141`; `apps/api/src/modules/jobs/queue/BullMqJobQueue.ts:151`.
- Đã xác nhận thực tế: hai user gửi cùng phép tính Hamilton với cache SHARED, hai job RUNNING đồng thời và có hai phép tính riêng. Coalescing hiện chỉ có ở `InProcessWorkerQueue`.
- Yêu cầu plan: mục 5.3 quy định cùng `cacheKey` đang tính chỉ dùng một execution, nhưng mỗi user vẫn có `ComputationJob` riêng.
- Tiêu chí hoàn thành: cùng khóa chỉ chạy một phép tính kể cả qua nhiều worker process; cancel một waiter không làm hỏng kết quả của waiter còn lại; chỉ dừng execution khi không còn waiter. Giữ cách ly PRIVATE cache và xử lý được lỗi/crash của execution.

### BUG-04 — Preview bỏ mất nhãn đỉnh gốc

- [ ] Sửa và xác minh lại.
- Vị trí: `apps/web/src/App.jsx:243`; `apps/web/src/components/GraphCanvas.jsx`; `apps/web/src/visual/svgController.js:475`.
- Bằng chứng API thật: đường đi 198 → 201 được trả thành đồ thị con có ID 1..4 và `displayLabels = {1: '198', 2: '199', 3: '200', 4: '201'}`.
- Luồng frontend hiện bỏ qua `displayLabels`; SVG hiển thị `String(v)`, tức ID cục bộ thay vì nhãn gốc.
- Tiêu chí hoàn thành: canvas và thông tin đỉnh hiển thị đúng nhãn gốc, gồm nhãn chuỗi/0-indexed; ID nội bộ vẫn dùng được cho layout và thuật toán. Khi chuyển sang đồ thị khác phải xóa ánh xạ cũ.
- Mức xác minh: API và đọc code; chưa kiểm tra trực quan được bằng trình duyệt.

### BUG-05 — Mở đồ thị upload quá giới hạn canvas làm lệch trạng thái

- [ ] Sửa và xác minh lại.
- Vị trí: `apps/web/src/components/SavedGraphsDrawer.jsx:68`; `apps/web/src/App.jsx:147,230`; `apps/api/src/modules/graphs/graphs.service.ts:249`.
- Luồng gây lỗi: đồ thị upload 201 đỉnh vẫn nhỏ hơn ngưỡng inline 5 MiB nên có `rawInput`; drawer chỉ chặn `rawInput === null`. App cập nhật input và `activeSavedGraph` trước khi parser giới hạn 200 đỉnh từ chối; canvas giữ đồ thị trước và drawer vẫn đóng.
- Tiêu chí hoàn thành: kiểm tra giới hạn đỉnh/cạnh trước khi nạp; khi nạp thất bại phải giữ trạng thái nhất quán và báo lỗi rõ. Đồ thị lớn vẫn truy cập được qua luồng chạy server/preview phù hợp.
- Mức xác minh: đọc code và giới hạn parser/backend; chưa kiểm tra trực quan bằng trình duyệt.

### BUG-06 — So sánh thuật toán chạy đồng bộ trên luồng giao diện

- [ ] Sửa và xác minh lại.
- Vị trí: `apps/web/src/components/CompareAlgorithmsModal.jsx:6,22,52`.
- Bằng chứng code: click handler gọi hai lần `runAlgoFastSync`; mỗi lần duyệt generator bằng `while (true)` đến hết, không nhường luồng hoặc dùng worker.
- Ảnh hưởng: thuật toán nặng có thể làm giao diện đứng trong thời gian tính; nút đóng/hủy không phản hồi khi luồng chính bị chiếm.
- Tiêu chí hoàn thành: chạy qua worker hoặc cơ chế bất đồng bộ phù hợp, có trạng thái đang chạy/hủy; giao diện vẫn phản hồi và kết quả hai thuật toán dùng cùng snapshot đồ thị/tham số.
- Mức xác minh: đọc code; chưa đo độ trễ trên trình duyệt.

### BUG-07 — CI chưa chạy test API và standalone worker

- [ ] Sửa và xác minh lại.
- Vị trí: `.github/workflows/ci.yml:21`; `package.json:22,25`.
- Bằng chứng cấu hình: workflow gọi `npm test`, script này chỉ chạy graph-core và web; `test:api` là script riêng chưa được gọi. CI chưa cung cấp PostgreSQL/Redis cho integration tests.
- Tiêu chí hoàn thành: pipeline chạy API tests trên database/schema dành riêng cho test; có Redis riêng và cấu hình `TEST_REDIS_URL` để standalone-worker regression không bị skip; lỗi test làm pipeline fail.
- Kiểm tra thêm khi sửa: tạo Prisma Client từ schema đúng trên checkout sạch. Lệnh Prisma ở root hiện không tự tìm thấy `apps/api/prisma/schema.prisma`; chưa chạy CI/clean install để kết luận lỗi build trên runner mới.

## 2. Các phần chưa đủ điều kiện đánh dấu hoàn thành plan

- [ ] **OpenAPI từ Zod:** `apps/api/src/docs/openapi.ts` hiện là object viết tay, thiếu request/response schemas và mô tả tham số. Có trang `/docs` chưa đồng nghĩa đáp ứng yêu cầu sinh tài liệu từ Zod.
- [ ] **Ngân sách tài nguyên V2:** `packages/graph-core/scripts/benchmark.mjs` mới đo BFS, Dijkstra, Kruskal trên n=50k, m=100k; RSS delta bắt đầu sau parse/canonicalize/tạo CSR, chưa chứng minh peak bộ nhớ toàn pipeline hay toàn bộ bảng giới hạn thuật toán.
- [ ] **Nghiệm thu V3:** adapters, worker, cache reuse và starter export đã có; cần sửa coalescing và bổ sung bằng chứng chịu tải/nhiều worker trước khi chốt scale hoàn tất.
- [ ] **Cập nhật trạng thái plan:** điều chỉnh tuyên bố hoàn thành đầy đủ tại `docs/fullstack-upgrade-plan.md:698` theo bằng chứng thực tế; chỉ tick lại khi các hạng mục liên quan được nghiệm thu.

## 3. Mốc kiểm thử đã đạt trong lần review

- `npm test`: 12 test graph-core + 46 test frontend pass.
- API: 43 test pass trên schema PostgreSQL và Redis dành riêng cho đợt review; có test standalone worker xử lý lỗi persistence.
- Tổng cộng: **101 test tự động pass**. Các kiểm tra bổ sung đã phát hiện các lỗi backend phía trên; bộ test hiện tại chưa bao phủ hết chúng.
- `npm run typecheck` và `npm run build`: pass toàn monorepo.
- BullMQ + MinIO thật: job hoàn thành; tải JSON/TXT/CSV giữ đúng nhãn; số lần API đọc toàn bộ artifact bằng `getText` trong kiểm tra download bằng 0.
- Chưa xác minh trực quan frontend vì công cụ trình duyệt không khởi tạo được; chưa chạy clean CI hoặc nghiệm thu hiệu năng đầy đủ.
- Schema, storage, server và hai container test tạm đã dọn. Giữ nguyên container dự án `prj1-redis`, `prj1-minio`.

Bằng chứng chi tiết trên máy: `.local-backups/full-audit-report.json` và `.local-backups/full-audit-api-tests.log`. Thư mục này bị git ignore; checklist trong `docs` là bản ghi để tiếp tục sửa trong repo. Số dòng bên trên là vị trí tại thời điểm review và có thể thay đổi sau khi sửa.
