# Kế Hoạch Chi Tiết Nâng Cấp Kiến Trúc Full-Stack (`PRJ1`)

> **Trạng thái**: Đã chốt kiến trúc & đặc tả kỹ thuật đầy đủ — sẵn sàng triển khai từ **V1 / Mốc 1A**.  
> **Stack đã chốt**: Frontend `React 19 + Vite 6` · Backend `Node.js + Express 5 + TypeScript` · Database `PostgreSQL 16 + Prisma ORM` · Validation `Zod`.

---

## 1. Mục Tiêu, Thứ Tự Ưu Tiên & Phạm Vi Từng Phiên Bản

Dự án kết hợp 3 mục tiêu: **công cụ học thuật toán trực quan**, **xử lý đồ thị lớn qua file**, và **rút trích nền tảng tái sử dụng cho dự án sau**. Để tránh ôm đồm và đảm bảo mỗi giai đoạn đều chạy trọn luồng, thứ tự ưu tiên được chốt theo 3 phiên bản:

| Phiên bản | Mục tiêu trọng tâm | Luồng sử dụng hoàn chỉnh (End-to-End) |
| :--- | :--- | :--- |
| **V1 (Ưu tiên cao nhất)** | Trực quan hóa tốt (không hồi quy) + Auth + Lưu/Mở đồ thị + Chạy server qua worker tối thiểu + Lịch sử + Cache chuẩn tắc | Khách vẫn dùng offline/không cần đăng nhập. Người dùng đăng nhập → lưu đồ thị → mở lại → chạy trên server (có hủy/timeout) → xem lịch sử → chạy lại trúng cache. |
| **V2 (Mở rộng xử lý lớn)** | Upload file đồ thị lớn streaming + `compactGraph` + Đa định dạng I/O + Quota nguyên tử + Subgraph Preview + SSE + Đo ngân sách tài nguyên thật | Upload file lớn (`TXT`/`CSV`/`JSON`) → theo dõi tiến trình → xem tóm tắt & preview đồ thị con kết quả → tải file kết quả (`JSON`/`TXT`/`CSV`). |
| **V3 (Tối ưu & Scale)** | Chỉ triển khai khi có số liệu đo chứng minh cần thiết: BullMQ/Redis, S3/R2, Single-Source / All-Pairs cache, tách phần Core đã chứng minh dùng tốt làm Starter Base | Chịu tải nhiều worker ngang, truy vấn lặp kiểu bản đồ tức thì, và trích xuất template repo cho dự án mới. |

### Hiện trạng mã nguồn trước khi triển khai
- Ứng dụng hiện tại chạy hoàn toàn trên frontend (`src/`, React 19 + Vite 6 + SVG + `elkjs` + Web Workers), giới hạn tương tác `200` đỉnh / `1000` cạnh ([src/config/limits.js](file:///d:/HUST/PRJ1/src/config/limits.js)).
- 8 thuật toán (`bfs`, `dfs`, `dijkstra`, `bellman_ford`, `floyd_warshall`, `kruskal`, `prim`, `hamilton` + `auto_sp`) thuần ESM không phụ thuộc DOM, đã có `context.recordSteps` và `context.signal`.
- Trong repo hiện có một số file khung rỗng (`0 byte`) ở `apps/` và `packages/` theo bố cục cũ — sẽ được dọn sạch ngay ở bước đầu **Mốc 1A**.

---

## 2. Hợp Đồng `graph-core`: 3 Lớp Dữ Liệu, Tính Đúng & Tính Xác Định

### 2.1. Tách rạch ròi 3 loại dữ liệu
Để thay đổi giao diện hay cách nhập không làm sai khóa cache hoặc kết quả thuật toán:
1. **Dữ liệu người dùng nhập (User Input Layer)**: tên file gốc, thứ tự dòng, comment `#`, khoảng trắng, nhãn đỉnh tùy chỉnh (string / 0-indexed). Lưu ở phạm vi của bản upload (`UserGraph`), **không dùng chung** giữa các tài khoản.
2. **Đồ thị chuẩn để tính toán & hash (Canonical Compute Graph)**: biểu diễn toán học chuẩn hóa trên tập đỉnh `1..n` và tập cạnh đã chuẩn hóa & sắp xếp cố định. Là nguồn duy nhất sinh `graphHash` và truyền vào bộ máy thuật toán.
3. **Dữ liệu hiển thị (Presentation Layer)**: tọa độ `(x, y)`, bố cục ELK, zoom/pan, màu sắc, trạng thái từng bước mô phỏng. Chỉ tồn tại ở client (hoặc lưu metadata hiển thị tùy chọn ở `UserGraph.metadata`), **không bao giờ tham gia `graphHash` hay `cacheKey`**.

### 2.2. Quy tắc đồ thị hợp lệ (khớp với `graphParser.js` hiện tại)
- **Tập đỉnh**: số nguyên `1..n` (`n >= 1`), **cho phép đỉnh cô lập** (đỉnh không có cạnh nối vẫn thuộc đồ thị và ảnh hưởng `graphHash`).
- **Khuyên (Self-loop `u === v`)**: tự động loại bỏ và ghi nhận trong `normalizationReport` (không đưa vào tập cạnh chuẩn).
- **Cạnh trùng & Cạnh song song**:
  - Đồ thị **không trọng số**: cặp `(u, v)` (hoặc `{u, v}` nếu vô hướng) trùng nhau bị loại bỏ, giữ duy nhất 1 cạnh.
  - Đồ thị **có trọng số**: loại bỏ cạnh trùng hoàn toàn `(u, v, weightUnits)`, **giữ lại cạnh song song nếu khác trọng số** (khớp với `buildCanonicalEdgeKey` hiện có).
- **Số học trọng số**: fixed-point với `WEIGHT_SCALE = 1000` (tối đa 3 chữ số thập phân), phạm vi `|weight| <= 1_000_000` (`weightUnits` là số nguyên trong `[-1_000_000_000, 1_000_000_000]`). Trọng số âm hợp lệ ở tầng đồ thị; từng thuật toán tự kiểm tra khả năng hỗ trợ (`dijkstra` từ chối cạnh âm, `bellman_ford` và `floyd_warshall` hỗ trợ).
- **Nhãn đỉnh (V2)**: khi nhập nhãn chuỗi hoặc 0-indexed, sắp xếp nhãn theo thứ tự byte chuẩn để ánh xạ sang `1..n` khi tính toán, và khôi phục nhãn gốc theo bảng ánh xạ riêng của `UserGraph` khi hiển thị hoặc xuất file.

### 2.3. Chuẩn hóa (`canonicalizeGraph`) & ID cạnh ổn định trong Cache
- Với đồ thị vô hướng: chuẩn hóa mỗi cạnh sao cho `u <= v`.
- Sắp xếp danh sách cạnh chuẩn tăng dần theo tuple `(u, v, weightUnits)` (sau khi đã loại self-loop và dedup).
- Dựng danh sách kề `adj[u]` theo đúng thứ tự danh sách cạnh đã sắp xếp (sắp xếp láng giềng tăng dần theo `(to, weightUnits)`).
- Sinh chuỗi chuẩn tắc `v1|D<0/1>|W<0/1>|N:<n>|E:<u,v,w;...>` → **`graphHash = SHA-256`**.
- **ID cạnh ổn định (Stable Edge Reference)**: Không bao giờ lưu `edgeId` động kiểu `e_1, e_2...` (sinh từ biến đếm phiên trong `graphParser.js`) vào `ComputationCache` hay file kết quả. Kết quả tính toán và cache lưu **khóa cạnh chuẩn tắc `(u, v, weightUnits)`** (hoặc chỉ số cạnh `0..m-1` trong mảng cạnh chuẩn); client tự ánh xạ sang `edgeId` cục bộ khi tô màu trên SVG.

### 2.4. Quy tắc phân xử đồng hạng (Deterministic Contract) cho cả 8 thuật toán
Ở chế độ chạy chuẩn tắc (server/cache), mọi thuật toán phải cho ra **cùng một kết quả duy nhất** bất kể thứ tự dòng trong file đầu vào:

| Thuật toán | Nguy cơ lệch kết quả ở code hiện tại | Quy tắc phân xử chuẩn tắc (Deterministic) |
| :--- | :--- | :--- |
| `bfs` | Thứ tự duyệt phụ thuộc thứ tự cạnh trong `adj[u]` | Duyệt `adj[u]` đã sắp theo `(to, weightUnits)` |
| `dfs` | Thứ tự nhánh/chu trình phụ thuộc `adj[u]` | Duyệt `adj[u]` đã sắp theo `(to, weightUnits)` |
| `dijkstra` | Khi đồng khoảng cách, thứ tự relax phụ thuộc `adj[u]` | Heap so `(dist, v)` + `adj[u]` đã sắp chuẩn `(to, weightUnits)`; giữ nguyên cập nhật chặt `<` |
| `bellman_ford` | Thứ tự cung trong `buildDirectedArcs` phụ thuộc `graph.edges` | Tạo cung từ cạnh chuẩn và sắp xếp cung theo `(u, v, weightUnits)` |
| `floyd_warshall` | Cạnh song song khi khởi tạo ma trận | Khởi tạo theo cạnh chuẩn (lấy trọng số nhỏ nhất nếu song song), cập nhật chặt `<` theo thứ tự `k, i, j = 1..n` |
| `kruskal` | **Đang phân xử bằng `sourceLine`** (`kruskal.js:29`) | Đổi sang sort theo **`(weightUnits, min(u,v), max(u,v))`**, không dùng `sourceLine` |
| `prim` | **Heap chỉ so `(weightUnits, to)`**, thiếu `from` (`prim.js:69`) | Đổi comparator thành **`(weightUnits, to, from)`** |
| `hamilton` | Dedup cạnh song song giữ cạnh gặp đầu tiên (`hamilton.js:49`) | Chọn cạnh đại diện từ `adj[u]` đã sắp chuẩn (trọng số nhỏ nhất) rồi sort láng giềng theo `to` |

*(Ghi chú tương thích FE: chế độ mô phỏng tương tác trên trình duyệt vẫn giữ đúng hành vi test hiện có hoặc dùng cùng quy tắc chuẩn tắc sau khi rà soát bộ test cũ ở Mốc 1A.)*

---

## 3. Kiến Trúc Tổng Thể & Cấu Trúc Monorepo

### 3.1. Sơ đồ luồng tổng thể

```mermaid
flowchart LR
  subgraph Client["Frontend - apps/web (React 19 + Vite 6)"]
    UI["UI: Guest / Auth / History / Large Upload / Subgraph Preview"]
    WW["Web Worker (Đồ thị nhỏ <= 200 đỉnh, chạy cả khi offline)"]
  end

  subgraph Shared["Shared Packages"]
    PShared["packages/shared (Zod Schemas, DTOs, Error Codes)"]
    PGraph["packages/graph-core (Contract, Parser, Canonicalizer, 8 Algos, Compact Graph)"]
  end

  subgraph Backend["Backend - apps/api (Node.js + Express 5 + TypeScript)"]
    API["REST API /api/v1"]
    Core["Core: Auth, RBAC, Logger, RequestId, ErrorHandler, RateLimit"]
    Cache["Resolve auto_sp + Canonical Hash + Idempotency + Cache Lookup"]
    Queue["Job Runner: DB-backed Queue + Worker Pool + Reconciler + Coalescing"]
    Worker["Compute Worker (worker_threads + resourceLimits + Hard Timeout)"]
  end

  subgraph Infra["Data & Storage"]
    PG[("PostgreSQL 16 + Prisma")]
    Store[("StorageProvider: Local Disk -> S3 / R2")]
  end

  UI -->|"Guest / Interactive"| WW
  UI -->|"Auth, Graphs, Jobs"| API
  API --> Core
  API --> Cache
  Cache --> PG
  API -->|"Cache Hit (200)"| Store
  API -->|"Cache Miss (202)"| Queue
  Queue --> Worker
  Worker --> PGraph
  WW --> PGraph
  Worker --> Store
  Worker --> PG
  UI -.-> PShared
  API -.-> PShared
```

### 3.2. Cấu trúc thư mục Monorepo (`npm workspaces`)

```text
PRJ1/
├── apps/
│   ├── web/                          # Frontend hiện tại (React 19 + Vite 6)
│   │   ├── index.html
│   │   ├── package.json              # @prj/web
│   │   ├── vite.config.js            # Proxy /api -> http://localhost:4000
│   │   ├── src/
│   │   │   ├── services/             # apiClient (auto-refresh), authService, graphService, jobService
│   │   │   ├── components/           # Bổ sung AuthModal, HistoryDrawer, LargeJobPanel, ResultSubgraphPreview
│   │   │   └── ...                   # Giữ nguyên visual/, engine/, styles/
│   │   └── tests/                    # Giữ nguyên toàn bộ test FE hiện có
│   │
│   └── api/                          # Backend (Node.js + Express 5 + TypeScript + Prisma)
│       ├── package.json              # @prj/api
│       ├── tsconfig.json
│       ├── vitest.config.ts
│       ├── prisma/
│       │   ├── schema.prisma
│       │   └── migrations/
│       ├── src/
│       │   ├── core/                 # Lớp hạ tầng chung (tách sạch để có thể trích làm base ở V3)
│       │   │   ├── config/           # env.ts (Zod validation, fail-fast)
│       │   │   ├── db/               # prisma.ts (singleton, dev query log, graceful disconnect)
│       │   │   ├── errors/           # AppError, mã lỗi chuẩn, global errorHandler (Express 5 async)
│       │   │   ├── http/             # response.ts, requestId.ts, logger.ts (pino), rateLimit.ts
│       │   │   ├── middleware/       # validate.ts (Zod), authenticate.ts, authorize.ts, idempotency.ts
│       │   │   ├── auth/             # auth.repository/service/controller/routes (kèm change-password)
│       │   │   ├── storage/          # StorageProvider interface + LocalDiskStorage (UUID key)
│       │   │   └── queue/            # JobQueue interface + InProcessWorkerQueue (worker_threads)
│       │   │
│       │   ├── modules/              # Lớp nghiệp vụ đồ thị
│       │   │   ├── health/           # GET /api/v1/health
│       │   │   ├── graphs/           # CRUD đồ thị, upload stream, canonical hash & dedup
│       │   │   └── jobs/             # Chạy thuật toán, hủy job, lịch sử, cache, download, SSE (V2)
│       │   │
│       │   ├── workers/              # Compute worker (worker_threads + resourceLimits + hard timeout)
│       │   ├── app.ts                # Factory createApp(deps) cho Supertest
│       │   └── server.ts             # HTTP server + Startup Reconciler + Graceful Shutdown
│       └── tests/                    # Unit & Integration tests (Vitest + Supertest)
│
├── packages/
│   ├── shared/                       # @prj/shared: Zod schemas, DTOs, Error codes dùng chung
│   └── graph-core/                   # @prj/graph-core: Tách từ src/graph + src/algorithms
│       └── src/
│           ├── algorithms/           # 8 thuật toán deterministic
│           ├── parser/               # graphParser + fixedPoint + streamParser (V2)
│           ├── formats/              # TXT/CSV/JSON input & JSON/TXT/CSV output stream (V2)
│           ├── compactGraph.ts       # TypedArray / CSR cho đồ thị lớn trên server (V2)
│           ├── canonicalizer.ts      # canonicalizeGraph + graphHash + stable edge key + cacheKey
│           └── limits.ts             # Client limits & Server target budgets
│
├── docker-compose.yml                # PostgreSQL 16 (chuẩn hóa môi trường deploy/máy khác)
├── .env.example                      # Mẫu biến môi trường đầy đủ
└── package.json                      # Workspace root scripts
```

---

## 4. Thiết Kế Cơ Sở Dữ Liệu (PostgreSQL 16 + Prisma)

### 4.1. Môi trường PostgreSQL & Cách học song song
- **Khuyến nghị chính (Windows)**: Cài **PostgreSQL 16 trực tiếp trên Windows** (kèm `pgAdmin 4` và `psql`) — nhẹ hơn Docker Desktop/WSL2 và học trực tiếp SQL, index, khóa ngoại, transaction, `EXPLAIN ANALYZE`.
- **Dự phòng chạy ngay**: Dùng **Neon.tech** (PostgreSQL cloud miễn phí), chỉ đổi 1 dòng `DATABASE_URL` khi chuyển sang local.
- **Chuẩn Base**: Giữ sẵn `docker-compose.yml` trong repo cho môi trường khác/deploy.
- **Kỹ thuật học kèm Prisma**: Bật `log: ['query']` ở dev, đọc file SQL sinh ra trong `prisma/migrations/*/migration.sql`, đối chiếu bằng `psql` / `pgAdmin 4` / `npx prisma studio`.

### 4.2. Nguyên tắc nhất quán & quyền sở hữu dữ liệu
1. **Giữ bảng `User` thuần Auth**: Không nhét cột quota domain (`maxStorageBytes`, `maxConcurrentJobs`) vào `User`. Quota nằm ở bảng domain `UserQuota` (từ V2) để `User` luôn sạch.
2. **Tách quyền sở hữu bản upload khỏi dữ liệu dùng chung & giữ ngữ cảnh nhãn cho Job**:
   - `GraphBlob` chỉ chứa đồ thị chuẩn hóa + hash + metadata kỹ thuật. Tên file gốc, tiêu đề, bảng ánh xạ nhãn đỉnh riêng (`labelMapStorageKey` bất biến) và tọa độ hiển thị nằm trên `UserGraph` (gắn `userId`).
   - `ComputationJob` lưu kèm `userGraphId` (`onDelete: SetNull`) và **snapshot `labelMapStorageKey` bất biến** tại thời điểm tạo job. Nhờ đó, dù 1 user lưu 2 bản upload khác bộ nhãn cho cùng `GraphBlob` hay sau này sửa/xóa `UserGraph`, tải kết quả từ lịch sử vẫn khôi phục đúng bộ nhãn đã dùng lúc chạy.
3. **Tách độc lập artifact của Job (1C), lịch sử kết quả và vòng đời Cache (1D)**:
   - Ngay từ **Mốc 1C** (khi chưa có bảng `ComputationCache`), `ComputationJob` đã có trực tiếp `outputStorageKey`, **`artifactExpiresAt`** (ví dụ mặc định +30 ngày từ lúc hoàn thành) và bản snapshot `summaryJson` để chạy, tải file JSON và theo dõi thời hạn artifact hoàn toàn độc lập.
   - Sang **Mốc 1D**, `ComputationCache` bổ sung cơ chế tra cứu & tái sử dụng lại cùng `outputStorageKey` bất biến đó.
   - **Tách rạch ròi 3 chính sách vòng đời file kết quả**:
     - *Xóa / vô hiệu hóa `ComputationCache`*: chỉ làm các request mới tính lại (`cacheHit: false`), **không xóa file** khi vẫn còn `ComputationJob.outputStorageKey` tham chiếu → lịch sử cũ vẫn tải được (`artifactAvailable: true`).
     - *Hết hạn Artifact (`ComputationJob.artifactExpiresAt` / `ComputationCache.expiresAt`)*: tác vụ hết hạn đặt `outputStorageKey = null` trên các bản ghi quá hạn và chỉ xóa file vật lý khi không còn bất kỳ `ComputationJob` hay `ComputationCache` nào trỏ tới → lịch sử vẫn giữ `summaryJson`, báo `artifactAvailable: false` kèm nút **"Chạy lại"** từ `GraphBlob`.
     - *Dọn file mồ côi (Orphan GC)*: tác vụ riêng quét các file quá thời gian ân hạn (ví dụ > 24h) không được tham chiếu bởi bất kỳ `GraphBlob`, `UserGraph`, `ComputationJob` hay `ComputationCache` nào (dọn rác do crash giữa lúc ghi).
4. **Idempotency nguyên tử theo phạm vi `(userId, operation, key)`**: Bảng `IdempotencyRecord` lưu kèm `requestHash` và được kiểm tra/ghi nhận **trong cùng một PostgreSQL transaction** với việc tạo `ComputationJob`. Nếu 2 request trùng key + cùng `requestHash` đến đồng thời → chỉ tạo đúng 1 job và cùng nhận response của job đó; nếu cùng key nhưng **khác `requestHash`** → trả `409 Conflict`.

### 4.3. Sơ đồ quan hệ thực thể (ER Diagram)

```mermaid
erDiagram
  User ||--o{ RefreshToken : owns
  User ||--o| UserQuota : has_v2
  User ||--o{ UserGraph : uploads
  User ||--o{ ComputationJob : submits
  User ||--o{ IdempotencyRecord : scopes
  GraphBlob ||--o{ UserGraph : referenced_by
  GraphBlob ||--o{ ComputationCache : keys
  GraphBlob ||--o{ ComputationJob : input_for
  UserGraph ||--o{ ComputationJob : source_upload
  ComputationCache ||--o{ ComputationJob : fulfills

  User {
    uuid id PK
    string email UK
    string passwordHash
    string name
    enum role
    boolean isActive
    datetime createdAt
  }

  RefreshToken {
    uuid id PK
    string tokenHash UK
    uuid userId FK
    datetime expiresAt
    datetime revokedAt
    string userAgent
    string ipAddress
  }

  UserQuota {
    uuid userId PK
    bigint maxStorageBytes
    int maxConcurrentJobs
    datetime updatedAt
  }

  GraphBlob {
    uuid id PK
    string graphHash UK
    boolean directed
    boolean weighted
    int vertexCount
    int edgeCount
    bigint sizeBytes
    string storageKey
    datetime createdAt
  }

  UserGraph {
    uuid id PK
    uuid userId FK
    uuid graphBlobId FK
    string title
    string originalFilename
    enum inputFormat
    string labelMapStorageKey
    jsonb metadata
    datetime deletedAt
    datetime createdAt
  }

  ComputationCache {
    uuid id PK
    string cacheKey UK
    enum scope
    uuid ownerUserId
    uuid graphBlobId FK
    string algorithmId
    string paramsHash
    int algoVersion
    jsonb summaryJson
    jsonb previewSubgraphJson
    string outputStorageKey
    int computeTimeMs
    datetime lastAccessedAt
    datetime expiresAt
  }

  ComputationJob {
    uuid id PK
    uuid userId FK
    uuid userGraphId FK
    uuid graphBlobId FK
    uuid cacheId FK
    string labelMapStorageKey
    string outputStorageKey
    datetime artifactExpiresAt
    string requestedAlgorithmId
    string resolvedAlgorithmId
    jsonb params
    enum status
    boolean cacheHit
    jsonb summaryJson
    string errorCode
    string errorMessage
    datetime createdAt
    datetime startedAt
    datetime completedAt
  }

  IdempotencyRecord {
    uuid id PK
    uuid userId FK
    string operation
    string key
    string requestHash
    int responseStatus
    jsonb responseBody
    string resourceId
    datetime expiresAt
  }
```

### 4.4. Mẫu Prisma Schema (`apps/api/prisma/schema.prisma`)

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Role {
  USER
  ADMIN
}

enum GraphInputFormat {
  TXT_EDGE_LIST
  CSV
  JSON
}

enum CacheScope {
  SHARED
  PRIVATE
}

enum JobStatus {
  PENDING
  RUNNING
  COMPLETED
  FAILED
  TIMEOUT
  CANCELLED
}

model User {
  id           String   @id @default(uuid())
  email        String   @unique
  passwordHash String   @map("password_hash")
  name         String
  role         Role     @default(USER)
  isActive     Boolean  @default(true) @map("is_active")
  createdAt    DateTime @default(now()) @map("created_at")
  updatedAt    DateTime @updatedAt @map("updated_at")

  refreshTokens      RefreshToken[]
  quota              UserQuota?
  graphs             UserGraph[]
  jobs               ComputationJob[]
  idempotencyRecords IdempotencyRecord[]

  @@map("users")
}

model RefreshToken {
  id        String    @id @default(uuid())
  tokenHash String    @unique @map("token_hash")
  userId    String    @map("user_id")
  user      User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  expiresAt DateTime  @map("expires_at")
  revokedAt DateTime? @map("revoked_at")
  userAgent String?   @map("user_agent")
  ipAddress String?   @map("ip_address")
  createdAt DateTime  @default(now()) @map("created_at")

  @@index([userId])
  @@index([expiresAt])
  @@map("refresh_tokens")
}

// Bảng domain tách riêng khỏi User (áp dụng đầy đủ ở V2)
model UserQuota {
  userId            String   @id @map("user_id")
  user              User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  maxStorageBytes   BigInt   @default(104857600) @map("max_storage_bytes") // 100 MiB
  maxConcurrentJobs Int      @default(2) @map("max_concurrent_jobs")
  updatedAt         DateTime @updatedAt @map("updated_at")

  @@map("user_quotas")
}

model GraphBlob {
  id          String   @id @default(uuid())
  graphHash   String   @unique @map("graph_hash")
  directed    Boolean
  weighted    Boolean
  vertexCount Int      @map("vertex_count")
  edgeCount   Int      @map("edge_count")
  sizeBytes   BigInt   @map("size_bytes")
  storageKey  String   @map("storage_key")
  createdAt   DateTime @default(now()) @map("created_at")

  userGraphs UserGraph[]
  caches     ComputationCache[]
  jobs       ComputationJob[]

  @@map("graph_blobs")
}

model UserGraph {
  id                 String           @id @default(uuid())
  userId             String           @map("user_id")
  user               User             @relation(fields: [userId], references: [id], onDelete: Cascade)
  graphBlobId        String           @map("graph_blob_id")
  graphBlob          GraphBlob        @relation(fields: [graphBlobId], references: [id], onDelete: Restrict)
  title              String
  originalFilename   String?          @map("original_filename")
  inputFormat        GraphInputFormat @default(TXT_EDGE_LIST) @map("input_format")
  labelMapStorageKey String?          @map("label_map_storage_key")
  metadata           Json?
  deletedAt          DateTime?        @map("deleted_at")
  createdAt          DateTime         @default(now()) @map("created_at")
  updatedAt          DateTime         @updatedAt @map("updated_at")

  jobs ComputationJob[]

  @@index([userId, createdAt(sort: Desc)])
  @@index([graphBlobId])
  @@map("user_graphs")
}

model ComputationCache {
  id                  String     @id @default(uuid())
  cacheKey            String     @unique @map("cache_key")
  scope               CacheScope @default(SHARED)
  ownerUserId         String?    @map("owner_user_id")
  graphBlobId         String     @map("graph_blob_id")
  graphBlob           GraphBlob  @relation(fields: [graphBlobId], references: [id], onDelete: Cascade)
  algorithmId         String     @map("algorithm_id")
  paramsHash          String     @map("params_hash")
  algoVersion         Int        @default(1) @map("algo_version")
  summaryJson         Json       @map("summary_json")
  previewSubgraphJson Json?      @map("preview_subgraph_json")
  outputStorageKey    String?    @map("output_storage_key")
  computeTimeMs       Int        @map("compute_time_ms")
  lastAccessedAt      DateTime   @default(now()) @map("last_accessed_at")
  expiresAt           DateTime?  @map("expires_at")
  createdAt           DateTime   @default(now()) @map("created_at")

  jobs ComputationJob[]

  @@index([graphBlobId, algorithmId])
  @@index([scope, ownerUserId])
  @@index([expiresAt])
  @@index([lastAccessedAt])
  @@map("computation_caches")
}

model ComputationJob {
  id                   String            @id @default(uuid())
  userId               String            @map("user_id")
  user                 User              @relation(fields: [userId], references: [id], onDelete: Cascade)
  userGraphId          String?           @map("user_graph_id")
  userGraph            UserGraph?        @relation(fields: [userGraphId], references: [id], onDelete: SetNull)
  graphBlobId          String            @map("graph_blob_id")
  graphBlob            GraphBlob         @relation(fields: [graphBlobId], references: [id], onDelete: Restrict)
  cacheId              String?           @map("cache_id")
  cache                ComputationCache? @relation(fields: [cacheId], references: [id], onDelete: SetNull)
  labelMapStorageKey   String?           @map("label_map_storage_key")
  outputStorageKey     String?           @map("output_storage_key")
  artifactExpiresAt    DateTime?         @map("artifact_expires_at")
  requestedAlgorithmId String            @map("requested_algorithm_id")
  resolvedAlgorithmId  String            @map("resolved_algorithm_id")
  params               Json
  status               JobStatus         @default(PENDING)
  cacheHit             Boolean           @default(false) @map("cache_hit")
  summaryJson          Json?             @map("summary_json")
  errorCode            String?           @map("error_code")
  errorMessage         String?           @map("error_message")
  createdAt            DateTime          @default(now()) @map("created_at")
  startedAt            DateTime?         @map("started_at")
  completedAt          DateTime?         @map("completed_at")

  @@index([userId, createdAt(sort: Desc)])
  @@index([userId, status])
  @@index([status, createdAt])
  @@index([artifactExpiresAt])
  @@map("computation_jobs")
}

model IdempotencyRecord {
  id             String   @id @default(uuid())
  userId         String   @map("user_id")
  user           User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  operation      String
  key            String
  requestHash    String   @map("request_hash")
  responseStatus Int      @map("response_status")
  responseBody   Json     @map("response_body")
  resourceId     String?  @map("resource_id")
  expiresAt      DateTime @map("expires_at")
  createdAt      DateTime @default(now()) @map("created_at")

  @@unique([userId, operation, key])
  @@index([expiresAt])
  @@map("idempotency_records")
}
```

---

## 5. Vòng Đời Job, Phục Hồi Lỗi & Phân Biệt Cơ Chế Chống Trùng

### 5.1. Máy trạng thái Job (State Machine)

```mermaid
stateDiagram-v2
  [*] --> PENDING: POST /jobs (Cache Miss)
  [*] --> COMPLETED: POST /jobs (Cache Hit)
  PENDING --> RUNNING: Worker nhận slot
  PENDING --> CANCELLED: POST /jobs/:id/cancel
  RUNNING --> COMPLETED: Ghi output + cập nhật DB thành công
  RUNNING --> FAILED: Lỗi thuật toán / OOM / SERVER_RESTARTED
  RUNNING --> TIMEOUT: Vượt Hard Timeout (worker.terminate)
  RUNNING --> CANCELLED: POST /jobs/:id/cancel (gỡ waiter; terminate nếu hết waiter)
```

Chỉ chấp nhận các chuyển trạng thái hợp lệ ở trên bằng điều kiện `WHERE id = $1 AND status = $expectedStatus` trong DB để tránh race condition giữa cancel, timeout và worker hoàn tất cùng lúc.

### 5.2. Quy tắc xử lý sự cố (Failure & Recovery Matrix)

| Tình huống sự cố | Cách hệ thống xử lý |
| :--- | :--- |
| **Server crash / khởi động lại khi có job `RUNNING`** | **Startup Reconciler** chạy trước khi mở nhận traffic: đánh dấu toàn bộ job `RUNNING` tồn đọng thành `FAILED` (`errorCode: "SERVER_RESTARTED"`), giải phóng trạng thái treo để user có thể chạy lại rõ ràng. |
| **Đã tạo `ComputationJob(PENDING)` nhưng crash trước khi đẩy vào queue RAM** | DB là nguồn chân lý cho hàng đợi tối thiểu: Startup Reconciler quét toàn bộ job `PENDING` theo `createdAt ASC` và tự nạp lại vào `InProcessWorkerQueue`. |
| **Đã ghi file kết quả vào Storage nhưng cập nhật DB thất bại** | Ghi file ra `storageKey` duy nhất (UUID) trước rồi mới `COMMIT` DB. Tác vụ **Orphan GC** (tách riêng khỏi chính sách hết hạn artifact) quét xóa các file quá thời gian ân hạn (ví dụ > 24h) không còn được tham chiếu bởi `GraphBlob`, `UserGraph`, `ComputationJob` hay `ComputationCache`. |
| **Hai request cùng lúc vượt quota hoặc trùng `Idempotency-Key`** | Thực hiện trong **cùng 1 PostgreSQL transaction** kèm `pg_advisory_xact_lock(hashtext(userId))`: khóa/kiểm tra `IdempotencyRecord` (`INSERT ... ON CONFLICT`) + kiểm tra số job `PENDING`/`RUNNING` + tạo `ComputationJob(PENDING)` nguyên tử, đảm bảo 2 request trùng key/payload chỉ sinh đúng 1 job và không vượt quota. |
| **Tắt server (`SIGINT` / `SIGTERM`)** | **Graceful Shutdown**: đóng nhận HTTP mới, dừng kéo job `PENDING` mới từ queue, đợi worker đang chạy trong thời gian ân hạn (ví dụ `5s`); worker chưa xong bị terminate và đánh dấu `FAILED: SERVER_SHUTDOWN`, sau đó mới `prisma.$disconnect()`. |

### 5.3. Phân biệt 3 cơ chế: Idempotency vs Coalescing vs Cache (và phối hợp Cancel)

| Cơ chế | Điều kiện kích hoạt | Hành vi chuẩn |
| :--- | :--- | :--- |
| **Idempotency** | Cùng 1 user gửi lại cùng 1 request (mạng chập chờn/double-click/đồng thời) kèm `Idempotency-Key` | Kiểm tra & ghi `(userId, operation, key)` **trong cùng transaction với tạo job**. Khớp `requestHash` → trả đúng response cũ (tuyệt đối không tạo job thứ 2 dù 2 request đến song song). Khác `requestHash` → trả `409 Conflict`. |
| **Coalescing** (V2) | Nhiều request/user khác nhau cùng yêu cầu 1 `cacheKey` khi phép tính đó **đang `RUNNING`** | Tách `ComputationJob` (của từng user) khỏi `InFlightExecution` (giữ tập `waiters: Set<jobId>`). Không mở worker thứ 2; mỗi user vẫn có bản ghi `ComputationJob` riêng. **Phối hợp Cancel**: khi user A gọi `cancel`, chỉ chuyển `jobA = CANCELLED` và gỡ `jobA` khỏi `waiters` (user B vẫn tiếp tục chờ đến `COMPLETED`); chỉ gọi `worker.terminate()` khi `waiters.size === 0`. |
| **Cache** | Phép tính với cùng `cacheKey` **đã `COMPLETED`** trước đó | Trả ngay `200 OK`, tạo bản ghi lịch sử `ComputationJob(COMPLETED, cacheHit: true)` cho user hiện tại với `summaryJson` snapshot, `outputStorageKey` và liên kết `cacheId`. |

### 5.4. Chiến lược khóa Cache & Cache cấp cao (V3)
- **Resolve `auto_sp` trước khi tra cache**: dùng `resolveAlgorithmId(requestedAlgorithmId, graphMeta)` ra `resolvedAlgorithmId` (`bfs` / `dijkstra` / `bellman_ford`).
- **`cacheKey`**: `SHA-256(scopePrefix + "|" + graphHash + "|" + resolvedAlgorithmId + "|" + paramsHash + "|v" + algoVersion)` với `scopePrefix = scope === 'PRIVATE' ? 'U:' + userId : 'GLOBAL'`.
- **Single-Source Cache (V3 — lưu ý quan trọng về early-exit)**:
  - Trong code hiện tại, cả `dijkstra` ([src/algorithms/dijkstra.js](file:///d:/HUST/PRJ1/src/algorithms/dijkstra.js#L135-L137)) và `bfs` ([src/algorithms/bfs.js](file:///d:/HUST/PRJ1/src/algorithms/bfs.js#L138-L139)) đều **dừng sớm ngay khi gặp `target`**.
  - Do đó, **không được** mặc nhiên lấy kết quả từ lần chạy `A → B` làm cache cho mọi đích khác. Single-Source Cache chỉ được ghi từ chế độ tính đầy đủ toàn nguồn (`target = null` hoặc cờ `computeFullSourceTree: true`); khi đã có cây nguồn đầy đủ từ `A`, các truy vấn `A → X` mới trích đường đi tức thì trong $O(\text{độ dài đường đi})$.
- **All-Pairs Cache (V3)**: `floyd_warshall` lưu ma trận khoảng cách + next-hop để trả lời tức thì mọi cặp `(u, v)`.

---

## 6. Ngân Sách Tài Nguyên, Phòng Thủ Upload & Đa Định Dạng

### 6.1. Phòng thủ đầu vào khi Upload & Parse
- **Tên file & đường dẫn an toàn**: Không bao giờ dùng tên file user làm đường dẫn đĩa; `storageKey` sinh từ UUID/hash (chống path traversal). Khi download, lọc ký tự điều khiển/dấu ngoặc ở header `Content-Disposition`.
- **Chống OOM khi đọc file**:
  - Giới hạn kích thước upload (mặc định `25 MiB` ở V2) và giới hạn độ dài tối đa mỗi dòng (`MAX_LINE_LENGTH = 4096` ký tự) để chặn file 1 dòng dài gây tràn buffer `readline`.
  - Kiểm tra `n, m` trên dòng header đối chiếu với giới hạn server **trước khi cấp phát bất kỳ mảng nào**.
- **Giới hạn bộ nhớ Worker (`worker_threads`)**:
  - Truyền `resourceLimits: { maxOldGenerationSizeMb: 256 }` chỉ giới hạn **V8 JS heap**, **không bao gồm `ArrayBuffer` / `TypedArray`** (ngoài heap — dùng cho `compactGraph` CSR ở V2); vượt bộ nhớ ngoài heap vẫn có thể làm chết toàn bộ tiến trình Node.js.
  - Vì vậy cần kết hợp thêm **ngân sách bộ nhớ cấp phát rõ ràng (`MAX_ARRAYBUFFER_BYTES`)** tính toán từ `(n, m)` và kiểm tra **trước khi cấp phát** `TypedArray`/CSR.
  - Nếu về sau cần cách ly lỗi OOM nghiêm ngặt ở mức OS, chuyển worker sang **process riêng** (`child_process.fork` hoặc container worker tách biệt ở V3).

### 6.2. Ngân sách tài nguyên (Mục tiêu ban đầu cần đo thực tế ở V2)
> Các ngưỡng dưới đây là **mục tiêu thiết kế ban đầu cần benchmark đo đạc thật trên phần cứng thực tế ở V2**, chưa phải năng lực cam kết cố định.

- **Ngân sách toàn hệ thống**:
  - Số worker tối đa: `MAX_WORKERS = Math.max(1, Math.min(os.cpus().length - 1, 4))` (V1 mặc định `2`).
  - Độ dài hàng đợi tối đa: `MAX_QUEUE_DEPTH = 50` (vượt ngưỡng trả `503 Service Unavailable` + header `Retry-After`).
  - Giới hạn JS heap mỗi worker: `256 MiB` (`maxOldGenerationSizeMb`) + ngân sách cấp phát `ArrayBuffer` tính theo `(n, m)` trước khi chạy (mục tiêu `<= 128 MiB` / job).
  - Giới hạn kích thước file kết quả tối đa: `MAX_OUTPUT_BYTES = 50 MiB`.

| Thuật toán | Độ phức tạp | Giới hạn Client (SVG) | Mục tiêu Server cần đo (V2 Async) | Hard Timeout |
| :--- | :--- | :--- | :--- | :--- |
| `bfs`, `dfs` | $O(V + E)$ | 200 đỉnh / 1.000 cạnh | 100.000 đỉnh / 500.000 cạnh | 30s |
| `dijkstra`, `kruskal`, `prim` | $O((V + E)\log V)$ | 200 đỉnh / 1.000 cạnh | 50.000 đỉnh / 300.000 cạnh | 45s |
| `bellman_ford` | $O(V \cdot E)$ | 200 đỉnh / 1.000 cạnh | 5.000 đỉnh / 20.000 cạnh | 45s |
| `floyd_warshall` | $O(V^3)$ | 200 đỉnh (chi tiết ≤ 35) | 1.000 đỉnh | 60s |
| `hamilton` | $O(n!)$ | 200 đỉnh (10s / 2M states) | 22 đỉnh (hoặc 15s hard cap) | 15s |

### 6.3. Đa định dạng I/O, Compact Graph & Subgraph Preview (V2)
- **Compact Graph (`compactGraph.ts`)**: Chuyển sang mảng phẳng TypedArray / CSR cho chế độ đồ thị lớn trên server thay vì tạo hàng trăm nghìn object cạnh.
- **Đa định dạng Input**: `.txt` (`n m` + danh sách cạnh, hỗ trợ từ V1), `.csv` và `.json` + tùy chọn ánh xạ đỉnh chuỗi / 0-indexed (V2).
- **Đa định dạng Output**: Cache lưu 1 bản JSON chuẩn duy nhất; endpoint download hỗ trợ `?format=json|txt|csv` (stream chuyển đổi tức thời, khôi phục nhãn gốc của `UserGraph`).
- **Subgraph Preview**: Với đồ thị lớn (> 200 đỉnh), nếu phần kết quả (đường đi ngắn nhất / cây khung / chu trình) có ≤ 200 đỉnh thì lưu `previewSubgraphJson` để FE vẽ riêng phần kết quả đó trên canvas SVG bên cạnh bảng tóm tắt và nút tải file.

---

## 7. Đặc Tả API (`/api/v1`) & Bảo Mật HTTP

- **Auth**: Access Token JWT ngắn hạn (`15m`, lưu memory FE) + Refresh Token dài hạn (`7d`, lưu SHA-256 hash trong DB, gửi qua `HttpOnly + SameSite=Lax` cookie) có **Rotation + Reuse Detection**.
- **Bảo mật HTTP**: `helmet`, `cors` whitelist (`credentials: true`), `cookie-parser`, rate limit riêng cho `/auth/*` và `/jobs`, chuẩn hóa response `{ success, data, meta }` / `{ success: false, error: { code, message, details } }`, logger `pino` + `X-Request-Id`.
- **Guest Mode**: FE mặc định chạy không cần tài khoản; khi BE tắt/offline vẫn trực quan hóa client-side bình thường.

| Nhóm | Method | Endpoint | Auth | Phiên bản | Mục đích & Hành vi chính |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Health | `GET` | `/api/v1/health` | Public | V1 | Trạng thái API, uptime, kết nối PostgreSQL, trạng thái worker pool |
| Auth | `POST` | `/api/v1/auth/register` | Public | V1 | Đăng ký, hash mật khẩu (`bcryptjs`), cấp token + cookie |
| Auth | `POST` | `/api/v1/auth/login` | Public | V1 | Đăng nhập, cấp token + cookie |
| Auth | `POST` | `/api/v1/auth/refresh` | Public | V1 | Rotation cặp token mới + phát hiện reuse token bị revoke |
| Auth | `POST` | `/api/v1/auth/logout` | Public | V1 | Thu hồi refresh token hiện tại & xóa cookie |
| Auth | `POST` | `/api/v1/auth/change-password` | Bearer | V1 | Đổi mật khẩu và thu hồi toàn bộ `RefreshToken` của user |
| Auth | `GET` | `/api/v1/auth/me` | Bearer | V1 | Lấy thông tin tài khoản hiện tại (+ thông tin quota ở V2) |
| Graphs | `POST` | `/api/v1/graphs` | Bearer | V1 (text) / V2 (file) | Lưu đồ thị, chuẩn hóa `graphHash`, dedup `GraphBlob`, tạo `UserGraph` |
| Graphs | `GET` | `/api/v1/graphs` | Bearer | V1 | Danh sách đồ thị của user (cursor pagination `?cursor=&limit=20`) |
| Graphs | `GET` | `/api/v1/graphs/:id` | Bearer (Owner) | V1 | Metadata + nội dung đồ thị (nếu nhỏ) hoặc thông tin file |
| Graphs | `DELETE` | `/api/v1/graphs/:id` | Bearer (Owner) | V1 | Soft-delete `UserGraph` |
| Jobs | `POST` | `/api/v1/jobs` | Bearer | V1 | Chạy thuật toán trên `graphId` (hỗ trợ `Idempotency-Key`, `cacheScope`). Trả `200` (Cache Hit) hoặc `202` (Async) |
| Jobs | `GET` | `/api/v1/jobs` | Bearer | V1 | Lịch sử chạy của user (`?cursor=&limit=20&graphId=`), luôn có `summaryJson` |
| Jobs | `GET` | `/api/v1/jobs/:id` | Bearer (Owner) | V1 | Trạng thái job, `resolvedAlgorithmId`, `summaryJson`, `artifactAvailable`, `previewSubgraph` (V2) |
| Jobs | `POST` | `/api/v1/jobs/:id/cancel` | Bearer (Owner) | V1 | Hủy job `PENDING`/`RUNNING` của user → `CANCELLED`; chỉ `worker.terminate()` khi không còn waiter nào khác |
| Jobs | `GET` | `/api/v1/jobs/:id/download` | Bearer (Owner) | V1 (`json`) / V2 (`txt\|csv`) | Stream tải file kết quả (`?format=json\|txt\|csv`), báo rõ nếu artifact đã hết hạn |
| Jobs | `GET` | `/api/v1/jobs/:id/events` | Bearer (Owner) | V2 | Server-Sent Events (SSE) đẩy tiến trình `PARSING → COMPUTING → WRITING_OUTPUT` |

---

## 8. Lộ Trình Triển Khai Theo Mốc Nghiệm Thu Nhỏ

### Phiên bản V1 — Luồng cốt lõi hoàn chỉnh (4 mốc chạy được độc lập)

#### Mốc 1A — Dọn khung + Monorepo + `packages/graph-core` Deterministic
- Dọn sạch toàn bộ file rỗng (`0 byte`) cũ trong `apps/` và `packages/`.
- Thiết lập `npm workspaces` (`apps/web`, `apps/api`, `packages/shared`, `packages/graph-core`).
- Tách 8 thuật toán và parser vào `packages/graph-core`; triển khai `canonicalizeGraph()`, `computeGraphHash()`, stable edge keys `(u, v, weightUnits)` và sửa quy tắc deterministic cho `kruskal` (bỏ `sourceLine`), `prim` (thêm `from`), `bellman_ford`, `hamilton`.
- **Tiêu chí hoàn thành 1A**: `npm run test:web` và `npm run build:web` pass 100% không hồi quy; unit test chứng minh đảo thứ tự cạnh/thừa khoảng trắng/comment `#`/đảo cạnh vô hướng sinh cùng `graphHash` và **cùng kết quả chạy thuật toán** cho cả 8 thuật toán.

#### Mốc 1B — Express 5 Core + PostgreSQL 16 + Auth + Lưu/Mở Đồ Thị
- Dựng `apps/api` trên Express 5 + TypeScript (`env`, `prisma`, `errorHandler`, `pino` + `X-Request-Id`, `helmet`/`cors`, `rateLimit`, `validate` Zod, `LocalDiskStorage` dùng UUID key).
- Tạo `docker-compose.yml`, `.env.example`, chạy Prisma migration đầu tiên (`User`, `RefreshToken`, `GraphBlob`, `UserGraph`).
- Triển khai `health`, `auth` (`register`, `login`, `refresh` rotation + reuse detection, `logout`, `change-password`, `me`) và `graphs` (`POST`, `GET`, `GET /:id`, `DELETE /:id`).
- Nối FE (`apps/web`): `apiClient` tự refresh token, Modal đăng nhập/đăng ký, lưu đồ thị hiện tại và mở lại đồ thị đã lưu; giữ nguyên 100% Guest mode khi chưa đăng nhập hoặc BE tắt.
- **Tiêu chí hoàn thành 1B**: Luồng *Guest offline vẫn chạy; Đăng nhập → Lưu đồ thị → F5 / Mở lại đồ thị → Xóa mềm* hoạt động trơn tru trên trình duyệt thật + test Supertest pass.

#### Mốc 1C — Chạy Thuật Toán Server + Worker Tối Thiểu + Phục Hồi Lỗi + Lịch Sử
- Bổ sung bảng `ComputationJob` (có trực tiếp `outputStorageKey`, `artifactExpiresAt`, `userGraphId`, `labelMapStorageKey`, snapshot `summaryJson`, `status` đủ 6 trạng thái) để 1C lưu, tải và theo dõi thời hạn kết quả JSON hoàn toàn độc lập với bảng cache ở 1D.
- Triển khai `InProcessWorkerQueue` dùng `worker_threads` (giới hạn `MAX_WORKERS`, JS heap `resourceLimits`, hard timeout `worker.terminate()`, hỗ trợ `POST /jobs/:id/cancel`).
- Triển khai **Startup Reconciler** (xử lý `RUNNING` bị chết + nạp lại `PENDING` từ DB) và **Graceful Shutdown** (`SIGINT`/`SIGTERM`).
- Triển khai `POST /jobs`, `GET /jobs`, `GET /jobs/:id`, `POST /jobs/:id/cancel`, `GET /jobs/:id/download` (stream JSON từ `ComputationJob.outputStorageKey`) và nối tab **Lịch sử chạy** trên FE.
- **Tiêu chí hoàn thành 1C**: Hoàn tất trọn luồng *Đăng nhập → Lưu → Mở → Chạy server → Hủy / Xem lịch sử / Tải JSON*; chạy bài `hamilton` nặng không làm treo `/api/v1/health`, vượt timeout chuyển `TIMEOUT` và giải phóng slot.

#### Mốc 1D — Cache Chuẩn Tắc & Idempotency Nguyên Tử
- Bổ sung `ComputationCache` và `IdempotencyRecord` (`@@unique([userId, operation, key])` + `requestHash`), thực thi ghi nhận idempotency và tạo `ComputationJob` trong **cùng 1 PostgreSQL transaction**.
- Tích hợp tra cache (có resolve `auto_sp`, `algoVersion`, `cacheScope = SHARED | PRIVATE`) vào `POST /jobs`, tái sử dụng `outputStorageKey` và luôn lưu snapshot `summaryJson` vào `ComputationJob`.
- **Tiêu chí hoàn thành 1D**: Lần 1 `cacheHit: false`, lần 2 cùng đồ thị (dù xáo trộn dòng; hoặc đổi `dijkstra` ↔ `auto_sp` trên **đồ thị có trọng số không âm và cùng tham số hiệu lực**; hoặc `bfs` ↔ `auto_sp` trên đồ thị không trọng số) trả `cacheHit: true`; gửi đồng thời 2 request cùng `Idempotency-Key` + payload tạo đúng 1 job; gửi lại cùng key nhưng khác payload trả `409 Conflict`; **xóa bản ghi cache khi file còn thì lịch sử cũ vẫn tải được (`artifactAvailable: true`)**; **khi artifact quá `artifactExpiresAt` và đã bị dọn thì lịch sử vẫn còn `summaryJson` và báo `artifactAvailable: false`**.

---

### Phiên bản V2 — Xử Lý File Lớn, Ngân Sách Thực Đo & Trải Nghiệm Chuyên Sâu
1. **Upload streaming & Phòng thủ**: `multipart/form-data` streaming + `streamParser` (`MAX_LINE_LENGTH`, kiểm tra header + ngân sách cấp phát `ArrayBuffer` trước khi tạo bộ đệm) + `compactGraph` (TypedArray/CSR).
2. **Đa định dạng I/O & Ngữ cảnh nhãn**: Đọc `TXT`/`CSV`/`JSON` + lưu `labelMapStorageKey` bất biến trên `UserGraph` và snapshot vào `ComputationJob` lúc chạy; download `?format=json|txt|csv` stream chuyển đổi từ 1 file kết quả chuẩn và khôi phục đúng bộ nhãn của job đó (kể cả khi `UserGraph` đã sửa/xóa).
3. **Quota nguyên tử, Coalescing & Cancel phối hợp**: Bảng `UserQuota` + kiểm tra/giữ chỗ bằng `pg_advisory_xact_lock`, **Job Coalescing** tách `InFlightExecution` (`waiters`) khỏi `ComputationJob` (user A hủy không làm gián đoạn user B), giới hạn `MAX_QUEUE_DEPTH` (`503`).
4. **UX Đồ thị lớn**: SSE tiến trình (`GET /jobs/:id/events`), trích xuất `previewSubgraphJson` vẽ đồ thị con kết quả ≤ 200 đỉnh, **Graph Generator** (sinh đồ thị mẫu để học & benchmark) + tùy chọn so sánh 2 thuật toán trên cùng `GraphBlob`.
5. **Tài liệu & Chất lượng**: OpenAPI/Swagger (`/docs` từ Zod), tách 2 tác vụ dọn dẹp độc lập (hết hạn artifact theo `artifactExpiresAt`/`expiresAt` và **Orphan GC** xóa file không còn tham chiếu), benchmark đo thật bảng ngân sách tài nguyên, GitHub Actions CI nhẹ (`typecheck` + `test` + `build`).

### Phiên bản V3 — Scale & Trích Xuất Base Template (Chỉ làm khi có nhu cầu / số liệu)
1. Thay `JobQueue` sang **Redis + BullMQ** và tách `apps/worker` thành tiến trình/container riêng.
2. Thay `StorageProvider` sang **S3 / Cloudflare R2 / MinIO**.
3. Bổ sung **Single-Source Cache** (chỉ ghi từ chế độ tính đầy đủ `target = null` / `computeFullSourceTree`) và **All-Pairs Cache** (`floyd_warshall`).
4. Sau khi `PRJ1` chạy ổn định ngoài thực tế, trích xuất phần `apps/api/src/core/`, `packages/shared` (auth/api), `docker-compose.yml` và CI thành repo Starter Base độc lập cho các dự án sau.

---

## 9. Kế Hoạch Kiểm Thử & Nghiệm Thu (Code + Trình Duyệt Thật)

### 9.1. Kiểm thử tự động (Vitest + Supertest)
| Hạng mục | Kiểm chứng cụ thể | Tiêu chí đạt |
| :--- | :--- | :--- |
| **Không hồi quy FE** | `npm run test:web` & `npm run build:web` | 100% test cũ pass, giữ nguyên chất lượng trực quan hóa |
| **`graph-core` & Determinism** | Unit test trên cả 8 thuật toán | 2 input đảo dòng/comment/cạnh vô hướng đảo chiều → cùng `graphHash`, cùng kết quả (kể cả Kruskal, Prim, Bellman-Ford, Hamilton) và không chứa `e_N` động |
| **Auth & Bảo mật** | `apps/api/tests/auth.test.ts` | Register, login, `/me`, refresh rotation, reuse detection thu hồi toàn phiên, `change-password` đá phiên cũ, RBAC `403`, rate limit `429` |
| **Cache, Lịch sử & Idempotency** | `apps/api/tests/jobs-cache.test.ts` | Hit/miss, `auto_sp` ↔ `dijkstra` hit trên đồ thị có trọng số không âm cùng tham số hiệu lực (`auto_sp` ↔ `bfs` trên đồ thị không trọng số), `PRIVATE` cách ly giữa 2 user, tăng `algoVersion` tính lại, gửi đồng thời 2 request cùng `Idempotency-Key`/payload chỉ sinh đúng 1 job, cùng key khác payload trả `409`, xóa bản ghi cache khi file còn vẫn giữ `artifactAvailable: true`, khi artifact quá hạn và bị dọn vẫn còn `summaryJson` và báo `artifactAvailable: false` |
| **Worker, Cancel, Coalescing & Crash** | `apps/api/tests/worker-resilience.test.ts` | Job nặng không làm chậm `/health`, cancel/timeout trả slot worker ngay, 2 user coalescing và 1 user hủy thì user còn lại vẫn `COMPLETED` (V2), mô phỏng restart đánh dấu `RUNNING` thành `SERVER_RESTARTED` và chạy tiếp `PENDING`, 2 request đồng thời không vượt `maxConcurrentJobs` |
| **Upload Hygiene & Formats (V2)** | `apps/api/tests/upload-formats.test.ts` | Chặn dòng vượt `MAX_LINE_LENGTH`, chặn header `(n, m)` vượt ngân sách `ArrayBuffer` trước khi cấp phát, export `json`/`txt`/`csv` khôi phục đúng bộ nhãn snapshot của job kể cả khi `UserGraph` bị sửa/xóa |

### 9.2. Ma trận nghiệm thu trình duyệt thật (Manual / E2E Browser Checklist)
- [x] **Guest khi API tắt**: Tắt `apps/api`, mở FE — nhập đồ thị, chạy thuật toán (BFS, Dijkstra), play/pause/step animation và kéo thả/bố cục SVG hoạt động bình thường.
- [x] **Hết phiên đăng nhập**: Access token tự khôi phục qua `/auth/refresh` khi F5; khi xóa phiên/đăng xuất hoặc không còn refresh cookie hợp lệ sẽ chuyển gọn về trạng thái Guest, không mất đồ thị đang soạn.
- [x] **Lưu & mở lại đồ thị**: Đăng nhập → lưu đồ thị → tải lại trang → mở lại đúng đồ thị, xóa mềm đồ thị hoạt động sạch trên trình duyệt thật.
- [x] **Tình huống lỗi, Upload lớn & Cancel**: Upload file sai định dạng hiển thị dòng lỗi rõ ràng; upload file 260 đỉnh + SSE tiến độ + xem trước đồ thị con kết quả (`<= 200` đỉnh) hoạt động; cancel/timeout được kiểm chứng tự động ở API integration tests (`worker-resilience.test.ts`).
- [x] **Màn hình nhỏ (Mobile / Responsive)**: Chuyển tab canvas/điều khiển/lịch sử/modal đăng nhập gọn gàng, tự động căn giữa đồ thị SVG khi đổi kích thước màn hình `390x844` ↔ `1280x800`.

---

## 10. Trạng Thái Hoàn Thành & Triển Khai Thực Tế

- [x] **Backend & DB**: Express 5 + TypeScript + Zod + Prisma + PostgreSQL 17 local (`prj1` và `prj1_test`, 4 migrations).
- [x] **Upload JSON và OpenAPI.** API phân tích JSON theo chunk, kiểm tra giới hạn dòng 4.096 ký tự và giữ nhãn gốc khi chuẩn hóa. Các schema request, tham số và response trong OpenAPI được tạo từ Zod. Test hồi quy kiểm tra token bị chia giữa hai chunk, JSON lỗi, dòng quá dài và schema job do endpoint tài liệu trả về.
- [x] **CI từ checkout sạch.** Commit `699369b` đã qua cài dependency, migration, typecheck, build và các bộ test trên [GitHub Actions](https://github.com/tuanvi51/graph-viz/actions/runs/48955448772).
- [x] **Pipeline MinIO với hai worker.** Trên i7-12800H, RAM 32 GiB, cả 8 thuật toán hoàn tất trên bộ đồ thị ở kích thước mục tiêu trong §6.2. Với heap worker 256 MiB, BFS và DFS lần lượt mất 3,73 s và 5,12 s từ chuẩn bị upload đến tải xong artifact ở 100.000 đỉnh, 500.000 cạnh. Tiếp đó, hai client chạy liên tục ở cùng kích thước với TXT và JSON, thay đổi đỉnh nguồn. Trong 304,85 s đã hoàn thành 85 lượt, không lỗi và không dùng cache, p95 9,27 s. Đỉnh bộ nhớ quan sát được toàn lượt là 2.516 MiB, gồm RSS của API và hai worker cùng bộ nhớ Docker báo cho PostgreSQL, Redis, MinIO. Bộ sinh tải chạy riêng.
- [ ] **Phạm vi còn cần nghiệm thu.** Ngân sách ArrayBuffer 128 MiB/job hiện được kiểm tra bằng ước lượng trước cấp phát CSR. Chưa đo đỉnh ArrayBuffer thực tế cho từng job. Bài tải trên xác minh hai worker trên một máy trong 5 phút; độ ổn định nhiều giờ, ngưỡng bão hòa và tải sản xuất nhiều máy vẫn chưa được đo.
- [x] **Hạ tầng scale tùy chọn (`docker-compose.yml` profile `scale`)**: Đã dựng container `prj1-redis` (`redis:7-alpine`) và `prj1-minio` (`cgr.dev/chainguard/minio:latest`), tạo bucket `prj1-artifacts` và chạy end-to-end thật qua `BullMqJobQueue` (`apps/worker`) + `S3StorageProvider`.
