# Graph Algorithm Visualizer (Monorepo)

Ứng dụng trực quan hóa và thực thi thuật toán đồ thị (Guest mode trên trình duyệt + Backend Express 5 / PostgreSQL / Worker / Canonical Cache cho đồ thị lớn).

## Kiến trúc Monorepo

- `apps/web` (`@prj/web`): Giao diện React 19 + Vite 6 + SVG, chạy độc lập ở Guest mode ngay cả khi tắt backend, đồng thời hỗ trợ đăng nhập, lưu đồ thị, gửi job bất đồng bộ, SSE tiến độ, xem lịch sử & tải kết quả khi kết nối API.
- `apps/api` (`@prj/api`): Backend Express 5 + TypeScript + Prisma + PostgreSQL (Auth JWT + Refresh Rotation, Streaming Upload, Worker Threads / BullMQ queue, Canonical Cache, OpenAPI `/docs`).
- `apps/worker` (`@prj/worker`): Worker process riêng khi chạy với `QUEUE_DRIVER=bullmq` và Redis.
- `packages/graph-core` (`@prj/graph-core`): Lõi đồ thị thuần JavaScript/ESM dùng chung giữa Browser và Server (parser, canonicalizer, compact CSR graph, deterministic algorithms, output formatters).
- `packages/shared` (`@prj/shared`): DTOs, mã lỗi chuẩn và Zod schemas dùng chung giữa API và Frontend.

## Thuật toán hỗ trợ

- **Tìm kiếm & Đường đi:** BFS, DFS, Dijkstra, Bellman–Ford, Floyd–Warshall, `auto_sp` (tự động chọn BFS / Dijkstra / Bellman–Ford theo tính chất đồ thị).
- **Cây khung & Chu trình:** Kruskal, Prim, Hamilton Backtracking.

## Yêu cầu môi trường

- Node.js `>= 22` (khuyến nghị Node.js 24) và npm workspaces.
- PostgreSQL (mặc định `localhost:5432`, dùng Docker qua `docker-compose.yml` hoặc cài trực tiếp trên máy).
- Redis / MinIO (tuỳ chọn, chỉ cần khi bật `QUEUE_DRIVER=bullmq` hoặc `STORAGE_DRIVER=s3`).

## Cài đặt & Khởi chạy

1. Tạo file môi trường từ mẫu:
   ```sh
   cp .env.example .env
   ```
2. Cài đặt dependencies và generate Prisma Client:
   ```sh
   npm install
   npm --workspace=@prj/api run prisma:generate
   ```
3. Chạy migration database PostgreSQL:
   ```sh
   npm --workspace=@prj/api run prisma:migrate
   ```
4. Build shared packages (hoặc dùng `npm run build` để build toàn bộ):
   ```sh
   npm run build:shared
   ```
5. Chạy Frontend & Backend ở chế độ dev (mở 2 terminal):
   ```sh
   npm run dev:api
   npm run dev:web
   ```
   - Frontend: `http://localhost:5173` (proxy `/api` sang `http://localhost:4000`).
   - Backend Swagger UI: `http://localhost:4000/docs`.
   - Nếu dùng `QUEUE_DRIVER=bullmq`: chạy thêm `npm run dev:worker`.

## Kiểm thử & Benchmark

```sh
npm run typecheck      # Kiểm tra kiểu TypeScript (@prj/shared, @prj/api, @prj/worker)
npm run build          # Build shared, api, worker và web
npm test               # Chạy unit test graph-core + web
npm run test:api       # Chạy integration test API (dùng TEST_DATABASE_URL)
node packages/graph-core/scripts/benchmark.mjs
```

Ca hồi quy worker chạy riêng dùng `TEST_REDIS_URL` trỏ tới Redis kiểm thử rỗng;
khi không đặt biến này, ca đó được bỏ qua. Không dùng Redis đang phục vụ ứng dụng.

## Trích xuất Starter Base cho dự án mới

Để trích xuất phần lõi Auth, PostgreSQL/Prisma, Storage, Middleware và Shared DTOs (không chứa domain đồ thị) sang một thư mục mới:

```sh
node scripts/export-starter-base.mjs ../my-new-project
```

Xem chi tiết tại [docs/starter-base-guide.md](docs/starter-base-guide.md) và tài liệu thiết kế hệ thống tại [docs/fullstack-upgrade-plan.md](docs/fullstack-upgrade-plan.md).
