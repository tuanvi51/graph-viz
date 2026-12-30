# Graph Algorithm Visualizer (Monorepo)

Ứng dụng web trực quan hóa và thực thi các thuật toán đồ thị, kết hợp **Chế độ Khách** trên trình duyệt (đồ thị nhỏ ≤ 200 đỉnh, mô phỏng từng bước 60fps) và **Chế độ Đăng nhập** Fullstack (Express 5 + PostgreSQL + Worker + Canonical Cache cho đồ thị lớn tới 100.000 đỉnh).

## Hai chế độ hoạt động & Tính năng chính

- **Chế độ Khách (Client-side):**
  - Chạy hoàn toàn trên trình duyệt ngay cả khi tắt Backend (đồ thị ≤ 200 đỉnh, ≤ 1.000 cạnh).
  - Nhập tay đa định dạng (TXT tự do, TXT có header `n m`, CSV, JSON), sinh đồ thị mẫu, cảnh báo khi tự gán trọng số mặc định `= 1`.
  - Dàn bố cục tự động bằng `elkjs` (Web Worker), vẽ SVG thuần kéo-thả mượt 60fps, đồng bộ 2 chiều chọn đỉnh nguồn–đích giữa Canvas và bảng điều khiển.
  - Mô phỏng từng bước (Về đầu / Lùi / Phát / Tiến / Chạy lại / Tốc độ, lưu lịch sử Snapshot + Delta tới 20.000 bước), so sánh song song 2 thuật toán và xuất kết quả `JSON / TXT / CSV`.
- **Chế độ Đăng nhập (Fullstack):**
  - Xác thực JWT Access Token (lưu RAM) + Refresh Token Rotation (HTTP-only Cookie, phát hiện dùng lại token).
  - Lưu trữ đồ thị cá nhân trên PostgreSQL (chống lưu trùng theo `graphHash` SHA-256), tải file streaming `.txt / .csv / .json` tối đa `25 MB` / `100.000` đỉnh / `500.000` cạnh bằng Busboy & `@streamparser/json`.
  - Ô tìm gợi ý đỉnh `VertexCombobox` không phân biệt hoa thường cho cả đồ thị nhỏ và lớn (`GET /api/v1/graphs/:id/vertices`).
  - Thực thi bất đồng bộ qua Worker (nén đồ thị lớn bằng CSR `TypedArray`), theo dõi tiến độ thời gian thực bằng **SSE**, tái sử dụng kết quả tức thì qua **Canonical Cache** (kể cả tái sử dụng cây 1-nguồn), hiển thị lát cắt kết quả ≤ 200 đỉnh trên Canvas và tải đủ 100% kết quả.

## Kiến trúc Monorepo

- `apps/web` (`@prj/web`): Frontend React 19 + Vite 6 + SVG thuần (`GraphSvgController`) + `elkjs` (Web Worker), kiểm thử bằng Vitest.
- `apps/api` (`@prj/api`): Backend Express 5 + TypeScript 5.8 + Prisma 6 + PostgreSQL 16 (Modular Layered: `Routes → Controller → Service → Repository`, Busboy streaming, Worker Threads / BullMQ, Canonical Cache, Pino logger, OpenAPI `/docs`).
- `apps/worker` (`@prj/worker`): Tiến trình worker tách riêng khi mở rộng với `QUEUE_DRIVER=bullmq` và Redis.
- `packages/graph-core` (`@prj/graph-core`): Lõi đồ thị JavaScript ESM thuần dùng chung giữa Browser và Server (parser, canonicalizer + SHA-256, compact CSR graph, deterministic algorithms, preview subgraph & artifact formatters).
- `packages/shared` (`@prj/shared`): Zod schemas, mã lỗi chuẩn và DTOs dùng chung cho validate API, TypeScript và Swagger UI.

## Bài toán & Thuật toán hỗ trợ trên giao diện

Giao diện chọn theo 2 cấp **Bài toán → Thuật toán**:

- **Tìm đường đi:** `BFS`, `DFS`, `Dijkstra` *(nhập đích `t` để tìm đường đi, hoặc để trống `t` để duyệt / tính khoảng cách tới mọi đỉnh tới được)*.
- **Tìm chu trình:** `DFS` *(chọn đỉnh bắt đầu cụ thể hoặc quét toàn đồ thị)*, `Hamilton`.
- **Cây khung nhỏ nhất:** `Kruskal`, `Prim`.

> Lõi `@prj/graph-core` và Backend vẫn giữ tương thích ngược cho `bellman_ford`, `floyd_warshall` và `auto_sp`.

## Yêu cầu môi trường

- Node.js `>= 22` (khuyến nghị Node.js 24) và npm workspaces.
- PostgreSQL 16 (mặc định `localhost:5432`, DB `prj1` / test DB `prj1_test`, bật nhanh qua `docker-compose.yml` hoặc cài trực tiếp).
- Redis 7 / MinIO (tuỳ chọn mở rộng, chỉ cần khi bật `QUEUE_DRIVER=bullmq` hoặc `STORAGE_DRIVER=s3`).

## Cài đặt & Khởi chạy

1. Tạo file môi trường từ mẫu:
   ```sh
   cp .env.example .env
   ```
2. Khởi động PostgreSQL bằng Docker (tùy chọn thêm `--profile scale` để bật Redis + MinIO):
   ```sh
   docker compose up -d
   # Chế độ mở rộng (BullMQ + MinIO/S3):
   docker compose --profile scale up -d
   ```
3. Cài đặt dependencies và generate Prisma Client:
   ```sh
   npm install
   npm --workspace=@prj/api run prisma:generate
   ```
4. Chạy migration tạo bảng PostgreSQL:
   ```sh
   npm --workspace=@prj/api run prisma:migrate
   ```
5. Build gói `@prj/shared` (hoặc chạy `npm run build` để build toàn bộ):
   ```sh
   npm run build:shared
   ```
6. Chạy Frontend & Backend ở chế độ dev (mở 2 terminal):
   ```sh
   npm run dev:api
   npm run dev:web
   ```
   - Frontend: `http://localhost:5173` (proxy `/api` sang `http://localhost:4000`).
   - Backend Swagger UI: `http://localhost:4000/docs`.
   - Nếu bật `QUEUE_DRIVER=bullmq`: chạy thêm `npm run dev:worker`.

## Kiểm thử & Benchmark

```sh
npm run typecheck      # Kiểm tra kiểu TypeScript (@prj/shared, @prj/api, @prj/worker)
npm run build          # Build shared, api, worker và web
npm test               # Chạy unit test graph-core + web
npm run test:api       # Chạy integration test API (dùng TEST_DATABASE_URL)
node packages/graph-core/scripts/benchmark.mjs
```

> Ca hồi quy worker chạy riêng dùng `TEST_REDIS_URL` trỏ tới Redis kiểm thử rỗng; khi không đặt biến này, ca đó được bỏ qua. Không dùng Redis đang phục vụ ứng dụng.
