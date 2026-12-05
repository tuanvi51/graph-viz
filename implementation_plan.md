> Cập nhật 2026-12-03: các phần đầu vào khuyên, JSON, force/ghim và bố cục được thay thế theo [plan mới](docs/superpowers/plans/2026-12-03-graph-input-layout.md). Xem [trạng thái thực thi](docs/superpowers/plans/2026-12-03-graph-input-layout-verification.md); không coi mọi mục bên dưới là đã nghiệm thu.

# Kế hoạch Triển khai Chi tiết: Website Trực quan hóa Thuật toán Đồ thị

> [!NOTE]
> Kế hoạch này kế thừa kiến trúc chặt chẽ từ [Kế hoạch website trực quan hóa thuật toán đồ thị.pdf](file:///d:/HUST/PRJ1/K%E1%BA%BF%20ho%E1%BA%A1ch%20website%20tr%E1%BB%B1c%20quan%20h%C3%B3a%20thu%E1%BA%ADt%20to%C3%A1n%20%C4%91%E1%BB%93%20th%E1%BB%8B.pdf) (Bản 5), đồng thời cập nhật toàn bộ các quyết định đã chốt: **React + JavaScript + Vite**, bộ **8 thuật toán** (bỏ Hierholzer và Edmonds-Karp, thêm Floyd–Warshall), giới hạn bản đầu **200 đỉnh / 1.000 cạnh**, và chia triển khai theo **5 mốc có sản phẩm chạy được**.

---

## 1. Tổng quan Dự án & Công nghệ

### 1.1. Mục tiêu
Xây dựng ứng dụng web chạy hoàn toàn trên trình duyệt (static build, không cần backend) cho phép người dùng:
- Nhập đồ thị gồm $n$ đỉnh và $m$ cạnh (vô hướng/có hướng, có/không trọng số âm–0–dương, đỉnh cô lập, không liên thông, cạnh khuyên, cạnh song song khác trọng số).
- Quan sát bố cục tự động hạn chế chồng chéo, kéo thả tự do từng đỉnh, ghim/bỏ ghim đỉnh cố định, pan/zoom và fit-to-view.
- Chạy **8 thuật toán đồ thị**, xem kết quả trực quan (highlight trên SVG + giải thích/nhận xét chi tiết bên dưới + ma trận tương tác cho Floyd–Warshall) và mô phỏng tiến/lùi từng bước.
- Lưu và tải lại đồ thị/bố cục dưới dạng JSON có kiểm tra chặt.

### 1.2. Môi trường & Công nghệ
| Thành phần | Lựa chọn đã chốt | Ghi chú |
| :--- | :--- | :--- |
| **Runtime & Build** | Node.js `v24.21.0`, npm `11.19.0`, **Vite** | Build tĩnh chạy qua `npm run dev` / `npm run preview` hoặc GitHub Pages/Netlify. |
| **Ngôn ngữ & UI** | **React + JavaScript (`.js` / `.jsx`)**, HTML, CSS, ES Modules, JSDoc | Tách đôi: lõi thuật toán/đồ thị/SVG là JS thuần; React lo lớp giao diện điều khiển & bảng trạng thái. |
| **Vẽ & Bố trí** | **SVG** (controller JS thuần gắn qua `useRef`) + **`d3-force`** | Kéo thả & chạy tick 60fps cập nhật trực tiếp SVG DOM, không gây React re-render thừa. |
| **Thực thi & Mô phỏng** | **Web Worker** (1 runner chung) + Flat Generator + Reducer (`Snapshot + Delta`) | Giao thức tối thiểu trước; hỗ trợ hủy mềm + hủy cứng (`terminate`) và lọc `runId` cũ. |
| **Lưu trữ & Kiểm thử** | **JSON** (schema có `version`) + **Vitest** | IndexedDB, Undo/Redo, layout nâng cao, xuất ảnh và Playwright để ở Mốc 5 (mở rộng). |

---

## 2. Kiến trúc Hệ thống & Cấu trúc Mã nguồn

### 2.1. Sơ đồ Kiến trúc (Hybrid: Lõi JS thuần + React UI)

```mermaid
flowchart TD
    UI["React UI Shell (ControlPanel, PlayerBar, ResultPanel, FloydMatrix)"]
    AppState["React Hooks & App Controller (graphRevision, runId, playerState)"]
    GraphCore["src/graph (Parser Fixed-Point, Validate, Dedup, ID Lifecycle)"]
    LayoutCore["src/layout (d3-force PRNG, forceCollide, Circle, Shelf Packing)"]
    SVGRender["src/renderer (Pure JS SVG Controller via useRef - 60fps)"]
    PlayerCore["src/player (Reducer applyEvent, Snapshot K=50 + Delta)"]
    WorkerBridge["src/workers (Web Worker Adapter + Cancel/Terminate)"]
    RunnerCore["src/runner (Pure Runner, Batching, Budget, MessageChannel)"]
    Algos["src/algorithms (8 Flat Generators: BFS, DFS, Dijkstra, BF, FW, Kruskal, Prim, Hamilton)"]
    Storage["src/storage (JSON Export/Import + Schema Validate)"]

    UI <--> AppState
    AppState --> GraphCore
    AppState --> Storage
    AppState --> LayoutCore
    AppState <--> SVGRender
    LayoutCore --> SVGRender
    AppState <--> PlayerCore
    PlayerCore --> SVGRender
    AppState <--> WorkerBridge
    WorkerBridge <--> RunnerCore
    RunnerCore --> Algos
```

### 2.2. Cấu trúc Thư mục Dự án (`d:\HUST\PRJ1`)

```text
d:\HUST\PRJ1/
├── index.html
├── package.json
├── vite.config.js
├── src/
│   ├── main.jsx                       # Điểm vào React
│   ├── App.jsx                        # Bố cục 3 vùng + điều phối state chính
│   ├── config/
│   │   └── limits.js                  # Giới hạn: 200 đỉnh, 1.000 cạnh, ngân sách lịch sử/Hamilton/Floyd
│   ├── i18n/
│   │   └── vi.js                      # Toàn bộ chuỗi UI, thông báo lỗi, diễn giải thuật toán
│   ├── graph/
│   │   ├── fixedPoint.js              # Parse chuỗi thập phân -> weightUnits (scale=1000), safe int math
│   │   ├── parser.js                  # Parse n m + cạnh, bỏ dòng trống/#, bắt lỗi đúng dòng
│   │   ├── normalizer.js              # Quy tắc loại trùng 1 lần, sinh normalizationReport
│   │   ├── idManager.js               # Vòng đời UUID cạnh theo khóa chuẩn tắc & graphRevision
│   │   ├── adjacency.js               # Dựng danh sách kề có edgeId cho thuật toán
│   │   └── binaryHeap.js              # Lazy binary min-heap dùng chung cho Dijkstra & Prim
│   ├── algorithms/
│   │   ├── index.js                   # Registry 8 thuật toán + bộ chọn tự động đường đi a -> b
│   │   ├── bfs.js                     # BFS: duyệt, đường ít cạnh nhất
│   │   ├── dfs.js                     # DFS: duyệt, 1 đường đi, phát hiện chu trình (đa cạnh & khuyên)
│   │   ├── dijkstra.js                # Dijkstra: lazy binary heap, từ chối cạnh âm
│   │   ├── bellmanFord.js             # Bellman-Ford: cạnh âm, vùng chu trình âm, vô hướng cạnh âm
│   │   ├── floydWarshall.js           # Floyd-Warshall: mọi cặp đỉnh, chống tràn số, truy vết edgeId
│   │   ├── kruskal.js                 # Kruskal + DSU: cây/rừng khung nhỏ nhất
│   │   ├── prim.js                    # Prim: lazy binary heap, rừng nhiều thành phần & đỉnh cô lập
│   │   └── hamilton.js                # Hamilton Backtracking: stack tường minh, giới hạn & hủy
│   ├── runner/
│   │   ├── scheduler.js               # MessageChannel scheduler (fallback setTimeout(0))
│   │   └── runnerCore.js              # Lõi runner thuần (không phụ thuộc self/Worker) để test Vitest
│   ├── workers/
│   │   ├── algorithm.worker.js        # Adapter mỏng self.onmessage / self.postMessage
│   │   └── workerClient.js            # Quản lý runId, cancel mềm, terminate cứng + tái tạo worker
│   ├── player/
│   │   ├── reducer.js                 # applyEvent(state, event) thuần, phân biệt persistent vs highlight
│   │   └── historyStore.js            # Snapshot bước 0 & mỗi K=50 bước + replay tiến/lùi/nhảy bước
│   ├── layout/
│   │   ├── prng.js                    # Mulberry32 PRNG seed tái hiện
│   │   ├── components.js              # Tách thành phần liên thông (vô hướng) / liên thông yếu (có hướng)
│   │   ├── structureDetector.js       # Nhận diện tự động: Cây/Rừng -> DAG -> Chu trình đơn -> Tổng quát
│   │   ├── circleLayout.js            # Bố trí vòng tròn (xếp theo thứ tự chu trình nếu là chu trình đơn)
│   │   ├── treeLayout.js              # Bố trí Cây/Rừng theo tầng & nhánh con (0 giao cắt cạnh) [Mốc 1/3]
│   │   ├── forceLayout.js             # d3-force (đẩy Coulomb + kéo lò xo + forceCollide) + Warm Start + ghim
│   │   ├── shelfPacking.js            # Xếp các thành phần rời theo hàng (Mức A), mở rộng tránh nhóm ghim (Mốc 5)
│   │   ├── dagLayout.js               # Phân tầng DAG Sugiyama-lite (Topo + đỉnh giả + Barycenter & Adjacent Swap) [Mốc 5]
│   │   ├── labelPlacement.js          # Greedy Candidate Placement chọn vị trí nhãn trọng số ít đè nhất [Mốc 5]
│   │   ├── crossingLocalSearch.js     # Đếm giao cắt (CCW) + Local Search giảm cạnh cắt nhau [Mốc 5]
│   │   ├── edgeRouting.js             # Heuristic uốn Bézier tránh đi xuyên đỉnh thứ 3 [Mốc 5]
│   │   └── layoutManager.js           # Điều phối Auto-Layout, hội tụ và tôn trọng đỉnh ghim
│   ├── renderer/
│   │   ├── geometry.js                # Tính điểm viền đỉnh, Bézier bậc 2 (song song/ngược chiều), bậc 3 (khuyên)
│   │   ├── svgController.js           # Controller JS thuần: vẽ SVG, kéo đỉnh rAF, ghim, pan/zoom, fit-to-view
│   │   └── semanticStyles.js          # Ánh xạ semanticState -> lớp CSS màu + kiểu nét + biểu tượng
│   ├── storage/
│   │   └── jsonStorage.js             # Xuất/nhập JSON version 1, validate schema, bảo toàn ID
│   ├── samples/
│   │   └── presets.js                 # Bộ đồ thị mẫu chuẩn (A01-A07, A11-A12, A15-A16, A18, F01...)
│   ├── components/
│   │   ├── ControlPanel.jsx           # Cột trái: nhập liệu, cấu hình, mẫu, chọn thuật toán & tham số
│   │   ├── GraphCanvas.jsx            # Khung giữa: gắn svgController qua useRef, toolbar, chú giải, trình chiếu
│   │   ├── PlayerBar.jsx              # Thanh mô phỏng: Play/Pause, bước trước/sau, tốc độ, hủy Worker
│   │   ├── ResultPanel.jsx            # Khung dưới: kết luận, nhận xét đường đi, diễn giải bước chạy
│   │   ├── StateTable.jsx             # Bảng trạng thái động (dist/queue/stack/DSU/path)
│   │   └── FloydMatrix.jsx            # Ma trận n x n cho Floyd-Warshall, click ô (u,v) highlight đường đi
│   └── styles/
│       ├── tokens.css                 # Biến màu sắc, kiểu nét, spacing, accessibility
│       ├── layout.css                 # Grid 3 vùng, chế độ trình chiếu, responsive ngăn kéo/tab
│       └── graph.css                  # Kiểu dáng SVG đỉnh, cạnh, mũi tên, nhãn, highlight
└── tests/
    ├── graph/
    │   ├── fixedPoint.test.js         # Kiểm thử parse thập phân, scale=1000, tràn số, A18
    │   └── parserNormalizer.test.js   # Kiểm thử validate báo dòng, loại trùng, vòng đời ID
    ├── algorithms/
    │   ├── bfsDfs.test.js             # BFS, DFS, chu trình đa cạnh/khuyên, A05, A16
    │   ├── shortestPath.test.js       # Đối chiếu Dijkstra == Bellman-Ford == Floyd-Warshall == BFS(w=1), A01-A04, A15, A18
    │   ├── mst.test.js                # Đối chiếu Kruskal == Prim, rừng & đỉnh cô lập, A06
    │   └── hamilton.test.js           # So sánh vét cạn n <= 8, LIMIT_REACHED vs NO_SOLUTION, A11-A12
    ├── runner/
    │   ├── runnerCore.test.js         # Checkpoint, hủy mềm, stale runId, giới hạn ngân sách
    │   └── playerReducer.test.js      # Snapshot/delta tiến rồi lùi nhất quán, kết quả độc lập lịch sử
    ├── layout/
    │   └── forceLayout.test.js        # Seed tái hiện, đỉnh ghim bất động, kiểm tra chồng đỉnh
    └── storage/
        └── jsonStorage.test.js        # Xuất/nhập JSON hợp lệ, từ chối sai schema/version mới
```

---

## 3. Đặc tả Kỹ thuật Cốt lõi (Chốt thống nhất trước khi code)

### 3.1. Đầu vào, Số học Fixed-Point & Loại trùng
1. **Định dạng nhập văn bản:**
   - Dòng đầu: `n m` ($1 \le n \le 200$, $0 \le m \le 1000$).
   - Các dòng cạnh: `u v w` (có trọng số) hoặc `u v` (không trọng số), $1 \le u, v \le n$.
   - Bỏ qua dòng trống và dòng chú thích bắt đầu bằng `#`. Đếm `m` theo số dòng cạnh hợp lệ về cú pháp trước loại trùng; lưu `sourceLine` là số dòng vật lý (1-based) gắn với `inputRevision`.
   - Dữ liệu sai phải báo **đúng số dòng, nguyên nhân và gợi ý sửa**, đồng thời **giữ nguyên đồ thị hợp lệ hiện tại**. Không dùng `parseFloat`/`parseInt` lỏng kiểu chấp nhận `"3abc"`.
2. **Số học Fixed-Point (`scale = 1000`):**
   - Regex nhận dạng chặt: `/^[+-]?\d+(?:\.\d{1,3})?$/` (không nhận dấu phẩy, dạng `1e5`, `.5`, `NaN`, `Infinity`).
   - Parse bằng tách chuỗi phần nguyên/phần lẻ (bổ sung `0` đủ 3 chữ số) → kiểm tra miền bằng `BigInt` (`|weightUnits| <= 1_000_000_000`, tức $|w| \le 1.000.000$) → chuyển sang `Number` nguyên an toàn. Chuẩn hóa `-0` thành `0`.
   - Mọi phép cộng/trừ tích lũy kiểm tra `Number.isSafeInteger`; nếu vượt miền trả trạng thái `NUMERIC_RANGE`, tuyệt đối không trả kết quả đoán chừng.
   - Hiển thị chuỗi trọng số bằng tách phần nguyên/phần dư nguyên (ví dụ `1250 -> "1.25"`, `-301 -> "-0.301"`).
3. **Quy tắc loại trùng một lần, dùng chung mọi thuật toán:**
   - So sánh theo khóa chuẩn tắc sau khi chuẩn hóa `weightUnits`:
     - Vô hướng, không trọng số: `(min(u,v), max(u,v))`
     - Vô hướng, có trọng số: `(min(u,v), max(u,v), weightUnits)`
     - Có hướng, không trọng số: `(u, v)`
     - Có hướng, có trọng số: `(u, v, weightUnits)`
     - Cạnh khuyên: áp dụng quy tắc tương ứng.
   - Giữ lần xuất hiện đầu tiên, loại các lần sau và tạo `normalizationReport` (số cạnh loại, danh sách dòng bị loại) hiển thị công khai trên UI.
   - Ghi chú minh bạch trong tài liệu/UI: *Ứng dụng chuẩn hóa đầu vào bằng cách loại cạnh trùng hoàn toàn (cùng cặp đỉnh và cùng trọng số); vẫn hỗ trợ cạnh khuyên và cạnh song song khác trọng số, nhưng không biểu diễn đầy đủ đa đồ thị có nhiều cạnh trùng giá trị.*
4. **Vòng đời ID cạnh & Revision:**
   - Mỗi cạnh có ID duy nhất (vd `e_<uuid/counter>`). Khi parse lại trong cùng tài liệu, đối chiếu khóa chuẩn tắc để tái dùng ID của cạnh không đổi; đổi trọng số qua văn bản tạo ID mới.
   - Mỗi thay đổi đồ thị hợp lệ tăng `graphRevision`, tự động hủy phiên Worker đang chạy và xóa lịch sử mô phỏng cũ.

### 3.2. Đặc tả 8 Thuật toán & Quy tắc Biên

| # | Thuật toán | Chức năng & Tham số | Độ phức tạp thực tế | Quy tắc biên bắt buộc |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **BFS** | Duyệt, đường ít cạnh nhất (`source`, `target` tùy chọn) | $O(n + m)$ | Bỏ qua trọng số (ghi rõ trên UI); lưu `edgeId` cha để dựng đúng cạnh khi có đa cạnh. |
| 2 | **DFS** | Duyệt, tìm 1 đường, phát hiện chu trình (`source`, `target` tùy chọn, chế độ) | $O(n + m)$ | Generator phẳng (stack tường minh). Vô hướng chỉ bỏ qua đúng `edgeId` cạnh cha; khuyên là chu trình dài 1; 2 cạnh song song vô hướng là chu trình dài 2. |
| 3 | **Dijkstra** | Đường ngắn nhất 1 nguồn (`source`, `target` tùy chọn) | $O((n + m) \log m)$ với **lazy binary heap** | Từ chối toàn bộ đồ thị nếu có cạnh `weightUnits < 0` (`0` hợp lệ). Không trọng số coi mỗi cạnh = `1000` đơn vị (`1`). |
| 4 | **Bellman-Ford** | Đường ngắn nhất 1 nguồn + phát hiện chu trình âm (`source`, `target` tùy chọn) | $O(nm)$ | Chỉ relax từ đỉnh có `dist < ∞`. Sau $n-1$ lượt, thu các đỉnh còn relax được rồi BFS/DFS đánh dấu **vùng bị ảnh hưởng**. Vô hướng duyệt mỗi cạnh thành 2 cung chung `edgeId` và **không bỏ cạnh cha** (cạnh âm vô hướng tạo chu trình âm độ dài 2). Phân biệt rõ `UNREACHABLE` vs `NEGATIVE_CYCLE`. |
| 5 | **Floyd–Warshall** | Đường ngắn nhất mọi cặp đỉnh + chu trình âm (`source`/`target` chọn sau trên ma trận) | $O(n^3)$ | Khởi tạo $D[i][j]$ lấy cạnh nhỏ nhất (lưu `nextEdge[i][j] = edgeId`), $D[i][i] = \min(0, \min w(i,i))$. Cặp $(i,j)$ là $-\infty$ nếu $\exists k: D[i][k] < \infty, D[k][j] < \infty, D[k][k] < 0$. Kẹp/kiểm tra `isSafeInteger` tránh tràn lũy thừa $2^n$. Chỉ yield step khi đổi $k$ hoặc thực sự cải thiện $D[i][j]$; ngưỡng mô phỏng chi tiết $n \le 35$ (lớn hơn tự chạy nhanh + hiện ma trận). |
| 6 | **Kruskal** | Cây/rừng khung nhỏ nhất (chỉ vô hướng) | $O(n + m \log m)$ với DSU | Nhận trọng số âm; bỏ qua cạnh khuyên (có diễn giải). Đồ thị không liên thông ghi rõ *"Rừng gồm $k$ cây"* (tính cả đỉnh cô lập). Từ chối có hướng kèm gợi ý. |
| 7 | **Prim** | Cây/rừng khung nhỏ nhất (chỉ vô hướng, `source` tùy chọn) | $O((n + m) \log m)$ với **lazy binary heap** | Nhận trọng số âm; bỏ qua khuyên có diễn giải. Tiếp tục chạy qua các thành phần chưa thăm để ra rừng đầy đủ giống Kruskal. |
| 8 | **Hamilton Backtracking** | Tìm 1 chu trình Hamilton (`source` tùy chọn) | Xấu nhất $O(n!)$ | Generator phẳng (stack frame chứa đỉnh, chỉ số hàng xóm, undo info). Vô hướng cần $n \ge 3$; có hướng cho phép $n = 2$ với 2 cung ngược chiều; bỏ qua trọng số; dừng ngay khi tìm thấy 1 chu trình. Ngân sách: **10 giây hoặc 2.000.000 trạng thái** — hết ngân sách trả `LIMIT_REACHED`, không trả `NO_SOLUTION`. Mặc định không sinh lịch sử từng bước quá lớn (tôn trọng ngân sách lịch sử). |

- **Truy vấn đường đi $a \to b$ (chế độ Tự động):** Không trọng số → BFS; có trọng số không âm → Dijkstra; có cạnh âm → Bellman-Ford. Nếu người dùng chọn thủ công một thuật toán cụ thể, không âm thầm đổi sang thuật toán khác.
- **Nguồn trùng đích ($s = t$):** Đường rỗng chi phí `0`, ngoại trừ trường hợp Bellman-Ford / Floyd–Warshall xác định $s$ nằm trong vùng ảnh hưởng chu trình âm.

### 3.3. Hợp đồng Generator, Sự kiện, Snapshot/Delta & Web Worker
- **Interface mỗi thuật toán:**
  - `id`, `name`, `complexity`, `supportsDirected`, `supportsWeighted`, `validate(graph, params) -> { ok, reasonKey, suggestionKey }`, `run*(graph, params, context)`.
  - `yield { kind: 'step', event }` (khi `context.recordSteps === true`) và `yield { kind: 'checkpoint' }` định kỳ (mỗi $\le 256$ thao tác nhỏ) kể cả ở chế độ chạy nhanh.
  - `return result` chuẩn hóa: `{ status, algorithmId, params, edgeCountAfterDedup, summaryKey, summaryParams, pathVertices, pathEdgeIds, totalWeightUnits, cycleVertices, cycleEdgeIds, matrix, complexity, stats }`. **Kết quả cuối luôn lấy từ `return`, không dựng lại từ lịch sử mô phỏng.**
- **Sự kiện (`event`):** `{ type, vertices, edges, delta, textKey, textParams, semanticState }` — không chứa màu CSS hay chuỗi HTML thô.
- **Snapshot + Delta (`src/player/`):**
  - Reducer thuần `applyEvent(state, event)` phân tách trạng thái bền vững (`visitedVertices`, `selectedEdges`, `dist`, `queue/stack/dsu/matrix`...) với highlight tạm thời của riêng bước hiện tại (`activeVertices`, `activeEdges`).
  - Lưu snapshot deep-clone tại bước `0` và mỗi `K = 50` bước. Lùi/nhảy về bước `t`: nạp snapshot $\le t$ gần nhất rồi chạy `applyEvent` tiến tới `t`.
  - Giới hạn lịch sử: tối đa **20.000 sự kiện** (cấu hình trong `limits.js`). Khi chạm trần: dừng ghi thêm sự kiện, thông báo rõ trên UI và tiếp tục chạy để lấy `result` đầy đủ (không cắt thầm bước).
- **Web Worker Runner tối thiểu (`src/runner/` & `src/workers/`):**
  - Giao thức: `start(runId, graph, params, limits)` → `chunk(runId, batchId, events)` (mỗi lô tối đa 500–1.000 sự kiện) → `done(runId, result)` / `cancelled(runId)` / `error(runId, message)`.
  - Nhường event loop định kỳ giữa các đợt (~5ms hoặc 2.000 thao tác nhỏ) bằng `MessageChannel` (fallback `setTimeout(0)`) để nhận lệnh `cancel` mềm qua `AbortController` nội bộ worker.
  - Nút **Hủy ngay** hoặc khi đổi đồ thị: gửi `cancel` và gọi `worker.terminate()` nếu cần + khởi tạo lại worker mới; main thread luôn bỏ mọi tin nhắn có `runId` khác `activeRunId`.

### 3.4. Quy tắc Vẽ SVG & Tương tác
- **Hình học SVG (`src/renderer/geometry.js`):**
  - Đỉnh: hình tròn bán kính cố định, nhãn số ở giữa, biểu tượng ghim nhỏ khi `pinned === true`.
  - Cạnh đơn: đoạn thẳng nối từ viền đỉnh nguồn tới viền đỉnh đích (mũi tên chấm đúng mép tròn, không bị che khuất).
  - Cạnh song song: nhóm theo cặp đỉnh, vẽ đường cong **Bézier bậc 2** với độ cong đối xứng tăng dần, giữ thứ tự ổn định khi kéo đỉnh.
  - Cạnh ngược chiều (đồ thị có hướng): luôn cong tách sang hai phía, mũi tên và nhãn riêng biệt.
  - Cạnh khuyên: **Bézier bậc 3** vòng ra ngoài đỉnh; nhiều khuyên cùng đỉnh tách góc/kích thước.
  - Nhãn trọng số: chữ nằm ngang đặt trên khung nền (pill/rect trùng màu nền canvas) để không bị nét cạnh cắt ngang.
- **Tương tác (Tự cố định ban đầu + Kéo thả kiểu CS Academy):**
  - **Ban đầu sau khi nhập đồ thị / đổi layout:** Thuật toán bố trí tính tọa độ đẹp rồi **hội tụ và đứng yên ngay** (không rung lắc liên tục).
  - **Mặc định (Chế độ Tĩnh — Tự cố định):** Người dùng kéo đỉnh nào thì **chỉ đỉnh đó di chuyển** và các cạnh liên quan tự co giãn theo (`requestAnimationFrame`); các đỉnh khác đứng yên, thả chuột ra đỉnh nằm đúng vị trí mới.
  - **Tùy chọn Lực đẩy trực tiếp (Live Force kiểu CS Academy):** Công tắc bật/tắt (mặc định **Tắt**). Khi **Bật**, kéo 1 đỉnh sẽ kéo theo các đỉnh chưa ghim co giãn mềm theo lực `d3-force`, rồi có thể tắt đi hoặc bấm **Cố định** để khóa lại.
  - **Ghim / Bỏ ghim (`Pin`):** Ghim từng đỉnh (double-click hoặc nút ghim khi chọn đỉnh) hoặc ghim/bỏ ghim toàn bộ; đỉnh đã ghim không bao giờ bị xê dịch khi bật Live Force hoặc khi bấm *Sắp xếp lại tự động*.
  - Kéo nền để pan; lăn chuột zoom quanh vị trí con trỏ; nút `Fit to view` có khoảng lề.
  - Hover xem nhanh thông tin đỉnh/cạnh (`edgeId`, trọng số gốc, `sourceLine`); click giữ lựa chọn; vùng bắt click của cạnh có nét trong suốt rộng hơn nét hiển thị.
  - Khi đang mô phỏng: đóng băng layout (tắt Live Force nếu đang bật), vẫn cho pan/zoom và kéo chỉnh vị trí đỉnh để quan sát rõ hơn; sửa dữ liệu đầu vào hoặc tham số sẽ hủy phiên chạy cũ.

### 3.5. Các Thuật toán Bố trí & Làm đẹp Đồ thị (Giảm Cắt cạnh & Chống Chồng đè)

Để đồ thị hiển thị ra thoáng, cân đối và **ít cạnh cắt nhau nhất có thể**, hệ thống kết hợp **nhiều thuật toán vẽ đồ thị (Graph Drawing)** theo 2 tầng: **nhận diện cấu trúc để chọn layout tối ưu** và **pipeline làm sạch hình 3 mức (A → B → C)**.

#### A. Bộ nhận diện cấu trúc & Chọn Layout Tự động (`structureDetector.js` + `layoutManager.js`)
Khi vẽ đồ thị mới (hoặc khi người dùng bấm *Tự động sắp xếp*), từng thành phần liên thông được phân loại theo thứ tự ưu tiên từ cấu trúc đẹp nhất (0 cắt cạnh) xuống tổng quát:

```mermaid
flowchart LR
    Comp["Tách thành phần (BFS/DFS)"] --> Tree{"Cây / Rừng?"}
    Tree -- "Có" --> TreeL["Tree Layout (0 cắt cạnh)"]
    Tree -- "Không" --> DAG{"Có hướng không chu trình (DAG)?"}
    DAG -- "Có (Mốc 5)" --> DAGL["Phân tầng Sugiyama + Barycenter"]
    DAG -- "Không" --> Cyc{"Chu trình đơn?"}
    Cyc -- "Có" --> CirL["Ordered Circle (0 cắt cạnh)"]
    Cyc -- "Không" --> ForceL["Force-Directed + Collision"]
    TreeL --> Pack["Shelf Packing (Xếp thành phần)"]
    DAGL --> Pack
    CirL --> Pack
    ForceL --> Pack
```

#### B. Chi tiết từng Thuật toán Làm đẹp Đồ thị theo 3 Mức triển khai

| Mức & Mốc | Thuật toán | Nguyên lý hoạt động | Tác dụng trực quan & Giảm cắt cạnh |
| :--- | :--- | :--- | :--- |
| **Mức A** *(Mốc 1 — Làm ngay)* | **Force-Directed (`d3-force`)** | Mô phỏng vật lý: lực đẩy giữa mọi cặp đỉnh (`forceManyBody` – Coulomb) + lực lò xo trên cạnh (`forceLink` – Hooke) + lực hút tâm (`forceCenter`). Dùng PRNG cố định (`randomSource(prng(seed))`). Không dùng trọng số âm làm lực hút. | Tự động trải đều đồ thị tổng quát, đưa các đỉnh kề nhau lại gần và đẩy cụm không liên quan ra xa → **giảm mạnh cạnh cắt nhau tự nhiên**. |
| **Mức A** *(Mốc 1 — Làm ngay)* | **Circle Collision Resolution (`d3.forceCollide`)** | Ràng buộc khoảng cách tâm 2 đỉnh $\ge r_1 + r_2 + \text{đệm}$, kiểm tra lại sau khi hội tụ; bỏ qua việc đẩy các đỉnh đã ghim. | **Chống chồng đè đỉnh**; giữ hình thoáng và đọc rõ số thứ tự đỉnh. |
| **Mức A** *(Mốc 1 — Làm ngay)* | **Tách thành phần (BFS/DFS) + Shelf Packing cơ bản** | Tách thành phần liên thông (vô hướng) / liên thông yếu (có hướng), tính khung bao (gồm đỉnh, nhãn, khuyên) và xếp thành từng hàng có khoảng đệm. | Đồ thị rời rạc hoặc có đỉnh cô lập không bị trôi tít ra ngoài hay chồng lên nhau. |
| **Mức A** *(Mốc 1 — Làm ngay)* | **Ordered Circle Layout** | Nếu thành phần là chu trình đơn, duyệt đúng thứ tự các đỉnh dọc chu trình rồi đặt đều trên đường tròn; nếu tổng quát thì đặt theo chỉ số để làm bố cục khởi đầu. | Đảm bảo **0 cạnh cắt nhau** với chu trình đơn; làm nền sạch cho chế độ chỉnh tay. |
| **Mức A** *(Mốc 1 — Làm ngay)* | **Warm Start + Position Anchoring** | Khi thêm/sửa nhẹ đồ thị, tái sử dụng tọa độ cũ của các đỉnh không đổi, neo nhẹ để tinh chỉnh ngắn; giữ nguyên vị trí mọi đỉnh ghim (`fx, fy`). | Hình vẽ **ổn định**, không bị xáo trộn tung tóe mỗi khi sửa 1 cạnh. |
| **Mức A** *(Mốc 1 — Làm ngay)* | **Symmetric Bézier Routing** | Tự động nhóm cạnh song song/ngược chiều để uốn Bézier bậc 2 tách đều hai phía; uốn Bézier bậc 3 tách góc cho cạnh khuyên. | Phân biệt rạch ròi mọi cạnh, mũi tên và nhãn trên đa đồ thị. |
| **Mức B** *(Mốc 3 hoặc Mốc 5)* | **Tree / Forest Layout** | Nhận diện cây vô hướng (gốc chọn tay hoặc đỉnh nhỏ nhất) hoặc cây có hướng (1 gốc bậc vào 0, mọi đỉnh khác đúng 1 cha); chia độ rộng theo kích thước nhánh con rồi đặt theo từng tầng. | **0 cạnh cắt nhau tuyệt đối** cho cây và rừng; nhìn ra ngay cấu trúc phân cấp. |
| **Mức B** *(Mốc 5 — Nâng cao)* | **Phân tầng DAG tự cài (Sugiyama-lite)** | 6 bước: (1) Sắp xếp Topo → (2) Gán tầng để mọi cạnh đi xuôi chiều → (3) Chèn **đỉnh giả** cho cạnh nhảy nhiều tầng → (4) Quét **Barycenter Ordering** + **Adjacent Swap** đổi chỗ đỉnh trong cùng tầng → (5) Gán tọa độ → (6) Dựng đường cạnh & bỏ đỉnh giả (đỉnh giả không tham gia thuật toán đồ thị). | Tối ưu hóa cực mạnh cho đồ thị có hướng không chu trình (DAG): mọi mũi tên đi cùng 1 hướng và **giảm tối đa số cạnh giao cắt giữa các tầng**. |
| **Mức B** *(Mốc 5 — Nâng cao)* | **Greedy Candidate Placement (Đặt nhãn)** | Sinh nhiều vị trí ứng viên quanh trung điểm cạnh (trên, dưới, lệch trái/phải); chấm điểm phạt theo: đè đỉnh, đè nhãn khác, cắt cạnh khác, khoảng cách tới cạnh gốc → chọn vị trí ít phạt nhất. | Tránh chữ trọng số đè lên đỉnh hoặc đè lên nhau trên đồ thị dày. |
| **Mức B** *(Mốc 5 — Nâng cao)* | **Shelf Packing tránh vật cản ghim** | Coi các thành phần chứa đỉnh ghim là vật cản cố định; kiểm tra va chạm để xếp các thành phần tự do vào vùng trống xung quanh mà không làm xê dịch đỉnh ghim. | Giữ nguyên bố cục người dùng đã ghim khi thêm thành phần mới. |
| **Mức C** *(Mốc 5 — Nếu còn thời gian)* | **Crossing Minimization Local Search** | Đếm chính xác số cặp cạnh cắt nhau bằng phép thử hướng hình học (CCW orientation test); thử dịch/hoán đổi cặp đỉnh không ghim, chỉ chấp nhận nước đi làm giảm hàm mục tiêu $F = w_1 \cdot \text{Crossings} + w_2 \cdot \text{Overlaps} + w_3 \cdot \text{EdgeLength}$ (có giới hạn bước/thời gian). | **Giảm trực tiếp số cạnh cắt nhau** trên đồ thị tổng quát sau khi Force-Directed đã hội tụ. |
| **Mức C** *(Mốc 5 — Nếu còn thời gian)* | **Heuristic Edge Routing tránh đỉnh** | Phát hiện cạnh đi xuyên qua vùng tròn của đỉnh thứ 3; thử uốn cong Bézier tăng dần về 2 phía và chọn đường ít xung đột nhất. | Không còn cảnh một cạnh dài đâm xuyên qua giữa một đỉnh không liên quan. |

> [!TIP]
> **Gợi ý ưu tiên thực tế:** Các thuật toán **Mức A** đã làm ngay trong **Mốc 1** giúp đồ thị đẹp và mượt ngay từ đầu. Nếu bạn muốn gây ấn tượng mạnh hơn về chủ đề *"giảm cạnh cắt nhau"* khi bảo vệ mà không tốn nhiều công, có thể kéo **Tree Layout** (Mức B, rất gọn ~50 dòng code, 0 cắt cạnh) và **Phân tầng DAG (Barycenter)** hoặc **Greedy Label Placement** lên làm ngay ở **Mốc 3** thay vì chờ đến Mốc 5.

### 3.6. Giao diện, Màu sắc & Trải nghiệm
- **Bố cục 3 khu vực:**
  - **Cột trái (`ControlPanel`):** chọn Vô hướng/Có hướng, Không/Có trọng số; ô nhập `n m` + danh sách cạnh (báo lỗi đúng dòng + cảnh báo loại trùng có thể mở rộng xem chi tiết); dropdown nạp nhanh **Đồ thị mẫu**; chọn thuật toán + tham số (`source`, `target`, chế độ); nút chọn Layout, Ghim/Bỏ ghim toàn bộ, Xuất/Nhập JSON.
  - **Giữa (`GraphCanvas` + `PlayerBar`):** khung SVG chiếm diện tích lớn nhất; thanh công cụ nổi (Zoom `+/-`, Fit, Cố định tất cả, Mở rộng trình chiếu, Chú giải màu/nét); thanh Player ngay bên dưới (Chạy/Dừng, Bước trước/sau, Về đầu, Chạy lại, Thanh trượt tốc độ, Bộ đếm bước, Nút Chạy nhanh / Hủy).
  - **Khung dưới (`ResultPanel`):** tóm tắt kết quả + lời nhận xét chi tiết đường đi/cây/chu trình (lấy từ `result`); hộp diễn giải từng bước chạy (`aria-live="polite"` có giới hạn tần suất cập nhật); bảng trạng thái (`StateTable`) hoặc **ma trận tương tác `FloydMatrix`** (click ô `(u, v)` để highlight ngay đường đi màu xanh trên SVG).
- **Quy ước trực quan (không dùng màu làm dấu hiệu duy nhất):**
  - Bình thường: xám, nét mảnh.
  - Đang xét (`active`): cam, nét đậm.
  - Đã thăm (`visited`): xanh dương.
  - Kết quả (`selected`): **xanh lá**, nét đậm (nổi rõ trên đồ thị).
  - Chu trình (`cycle`): tím, nét đứt dài.
  - Chu trình âm / xung đột (`negative_cycle`): đỏ + ký hiệu `!`.
- **Phím tắt an toàn:** `Space` (chạy/dừng), `←` / `→` (lùi/tiến 1 bước), `Home` (về bước 0) — chỉ kích hoạt khi `document.activeElement` không phải `input`/`textarea`/`select` và không có hộp thoại mở.

---

## 4. Bộ Đồ thị Mẫu & Hồi quy (Tinh chỉnh cho 8 Thuật toán)

Các mẫu được lưu trong `src/samples/presets.js` kèm `directed`, `weighted`, `rawInput`, `params`, `seed`, `expected` (giữ nguyên mã định danh từ Phụ lục A của Bản 5 để dễ đối chiếu, loại bỏ các mẫu riêng của Euler/Max Flow và thêm mẫu cho Floyd–Warshall):

| Mã | Tên mẫu & Loại | Dữ liệu (`n m; cạnh...`) | Kỳ vọng kiểm chứng |
| :--- | :--- | :--- | :--- |
| **A01** | Cạnh âm, có hướng | `4 4; 1 2 4; 1 3 5; 2 3 -2; 3 4 3` | Bellman-Ford & Floyd $1\to 4$: `1→2→3→4`, chi phí `5`. Dijkstra từ chối. |
| **A02** | Chu trình âm ảnh hưởng đích (có hướng) | `4 4; 1 2 1; 2 3 -2; 3 2 1; 3 4 1` | Bellman-Ford & Floyd $1\to 4$: `NEGATIVE_CYCLE` (không hữu hạn). |
| **A03** | Chu trình âm không dẫn tới đích (có hướng) | `5 5; 1 2 1; 2 3 -2; 3 2 1; 1 4 2; 4 5 2` | Chu trình âm ở `2,3` tới được từ `1`, nhưng khoảng cách $1\to 5 = 4$. |
| **A04** | Chu trình âm không tới được từ nguồn (có hướng) | `5 4; 1 2 2; 2 5 2; 3 4 -2; 4 3 1` | $1\to 5 = 4$; chu trình âm ở `3,4` không ảnh hưởng $1\to 5$ (Floyd vẫn báo $D[3][3]<0$). |
| **A05** | DAG không trọng số (có hướng) | `5 5; 1 2; 1 3; 2 4; 3 4; 4 5` | DFS không có chu trình; BFS $1\to 5$ dài `3` cạnh. |
| **A06** | Rừng vô hướng có trọng số | `6 3; 1 2 3; 2 3 1; 4 5 -2` | 3 thành phần (gồm đỉnh cô lập `6`); Kruskal = Prim: rừng 3 cây, tổng `2`. |
| **A07** | Đa cạnh & khuyên (vô hướng, trọng số) | `3 5; 1 2 5; 2 1 5; 1 2 8; 2 2 0; 2 3 1` | Loại dòng cạnh thứ 2 (dòng vật lý 3); còn 4 cạnh gồm 2 cạnh `1-2` khác trọng số & khuyên `2-2`. |
| **A11** | Hamilton có (vô hướng) | `5 6; 1 2; 2 3; 3 4; 4 5; 5 1; 1 3` | Có chu trình Hamilton hợp lệ (vd `1→2→3→4→5→1`). |
| **A12** | Hamilton không có (vô hướng) | `4 3; 1 2; 1 3; 1 4` | `NO_SOLUTION` sau khi duyệt đầy đủ không gian tìm kiếm. |
| **A15** | Cạnh âm vô hướng | `3 2; 1 2 -1; 2 3 2` | Bellman-Ford & Floyd $1\to 3$: `NEGATIVE_CYCLE` do `1→2→1` giảm mỗi vòng. |
| **A16** | Đích không tới được (có hướng) | `4 2; 1 2 3; 3 4 1` | $1\to 4$: `UNREACHABLE`, không nhầm thành chu trình âm. |
| **A18** | Ca số học fixed-point (có hướng, hồi quy) | `3 3; 1 2 0.1; 2 3 0.2; 3 1 -0.3` | Tổng = `0` → không báo chu trình âm; đổi `-0.3` thành `-0.301` → báo chu trình âm dưới mọi thứ tự cạnh. |
| **F01** | Floyd–Warshall đa cặp có cạnh âm (có hướng) | `4 5; 1 2 3; 2 3 -2; 1 3 5; 3 4 2; 4 2 4` | Không chu trình âm; kiểm tra đủ ma trận 16 cặp khớp 100% với Bellman-Ford mọi nguồn. |

---

## 5. Lộ trình Triển khai Chi tiết theo 5 Mốc

> [!IMPORTANT]
> Nguyên tắc triển khai: **Xong trọn vẹn từng mốc (code + giao diện chạy được + bộ test Vitest xanh) rồi mới chuyển sang mốc tiếp theo.** Với các thuật toán ở Mốc 2–3, hoàn tất đầy đủ kết quả, mô phỏng và test của từng thuật toán trước khi thêm thuật toán kế tiếp.

### Mốc 1 — Nền tảng, Đồ thị tương tác, Worker/Player & BFS / DFS
**Mục tiêu:** Có ngay sản phẩm web chạy hoàn chỉnh end-to-end với 2 thuật toán đầu tiên, kéo thả mượt và mô phỏng tiến/lùi đầy đủ.

1. **Khởi tạo dự án:**
   - Tạo `package.json` (React, ReactDOM, Vite, `@vitejs/plugin-react`, `d3-force`, Vitest), `vite.config.js`, `index.html`.
   - Khởi tạo `src/config/limits.js` (200 đỉnh, 1.000 cạnh, 20.000 sự kiện, K=50, timeout Hamilton/Force) và `src/i18n/vi.js`.
2. **Lõi đồ thị & số học (`src/graph/`):**
   - Viết `fixedPoint.js`, `parser.js`, `normalizer.js`, `idManager.js`, `adjacency.js`.
   - Viết test `fixedPoint.test.js` và `parserNormalizer.test.js` (phủ ca lỗi dòng, `0.1+0.2-0.3`, A07, A18, tái dùng ID).
3. **SVG Renderer & Layout Mức A (`src/renderer/`, `src/layout/`):**
   - Viết `geometry.js` (viền tròn, Symmetric Bézier bậc 2/3 cho đa cạnh/ngược chiều/khuyên, nhãn ngang) và `svgController.js` (kéo đỉnh rAF, ghim/bỏ ghim, pan/zoom quanh chuột, fit-to-view, hover/click).
   - Viết `prng.js`, `components.js`, `structureDetector.js`, `circleLayout.js` (Ordered Circle cho chu trình đơn), `forceLayout.js` (`d3-force` + `forceCollide` + Warm Start + tôn trọng ghim), `shelfPacking.js` (cơ bản), `layoutManager.js`.
   - Viết test `forceLayout.test.js` (seed tái hiện, đỉnh ghim không dịch chuyển, 0 cặp chồng nhau trên mẫu khả thi).
4. **Runner, Web Worker & Player (`src/runner/`, `src/workers/`, `src/player/`):**
   - Viết `scheduler.js`, `runnerCore.js`, `algorithm.worker.js`, `workerClient.js`.
   - Viết `reducer.js` và `historyStore.js` (snapshot mỗi 50 bước + delta tiến/lùi).
   - Viết test `runnerCore.test.js` và `playerReducer.test.js`.
5. **Thuật toán 1 & 2 (`bfs.js`, `dfs.js`):**
   - Cài đặt BFS (duyệt, đường ít cạnh nhất) và DFS (duyệt, tìm 1 đường, phát hiện chu trình có hướng & vô hướng hỗ trợ đa cạnh/khuyên).
   - Viết test `bfsDfs.test.js` (phủ A05, A07, A16, khuyên, cạnh song song).
6. **Giao diện React (`src/components/`, `src/styles/`):**
   - Dựng `App.jsx`, `ControlPanel.jsx`, `GraphCanvas.jsx`, `PlayerBar.jsx`, `ResultPanel.jsx`, `StateTable.jsx` và bộ CSS sạch, dễ nhìn.

**Tiêu chí nghiệm thu Mốc 1:** Nhập đồ thị có/không hướng, có/không trọng số (kể cả số âm, đa cạnh, khuyên) → vẽ đẹp không đè chữ; kéo thả & ghim đỉnh mượt; chạy BFS & DFS qua Web Worker, xem highlight xanh đường đi + nhận xét bên dưới + tua tiến/lùi mượt; hủy chạy không treo; toàn bộ Vitest Mốc 1 xanh.

---

### Mốc 2 — Đường đi ngắn nhất & Cây khung nhỏ nhất (Thuật toán 3 → 7)
**Mục tiêu:** Hoàn thiện trọn bộ 5 thuật toán cốt lõi về tối ưu đường đi và cây khung, kèm kiểm thử chéo chặt chẽ.

1. **Tiện ích chung:** Cài đặt `src/graph/binaryHeap.js` (lazy binary min-heap) kèm unit test.
2. **Thuật toán 3 — Dijkstra (`dijkstra.js`):**
   - Từ chối đồ thị có cạnh âm; xử lý đồ thị không trọng số (`w = 1`); lưu `prevEdgeId`; hiển thị bảng `dist[]`, `prev`, đỉnh đã chốt.
3. **Thuật toán 4 — Bellman-Ford (`bellmanFord.js`):**
   - Relax $n-1$ lượt từ đỉnh hữu hạn; lượt $n$ tìm tập đỉnh giảm tiếp rồi BFS/DFS đánh dấu vùng ảnh hưởng chu trình âm; dựng 1 chu trình âm làm chứng cứ; xử lý đúng cạnh âm vô hướng (A15).
4. **Thuật toán 5 — Floyd–Warshall (`floydWarshall.js` + `FloydMatrix.jsx`):**
   - Khởi tạo ma trận từ `weightUnits` tối ưu trên đa cạnh & khuyên; 3 vòng lặp `k, i, j` kiểm tra `isSafeInteger` chống tràn; đánh dấu vùng $-\infty$; chế độ tự động chạy nhanh khi $n > 35$.
   - Dựng component `FloydMatrix.jsx`: hiện ma trận $n \times n$, nổi bật hàng $i$ / cột $j$ / đỉnh $k$ khi mô phỏng; khi xong cho **click trực tiếp vào ô $(u, v)$** để tô xanh đường đi ngắn nhất $u \to v$ trên SVG + in nhận xét chi tiết.
5. **Thuật toán 6 & 7 — Kruskal (`kruskal.js`) & Prim (`prim.js`):**
   - Kruskal dùng DSU (path compression + union by rank), hiển thị danh sách cạnh sắp xếp & tập DSU.
   - Prim dùng lazy binary heap, tự động duyệt tiếp các thành phần chưa thăm để ra rừng khung nhỏ nhất tính cả đỉnh cô lập.
   - Cả hai đều nhận trọng số âm, bỏ qua khuyên có giải thích, chỉ chạy trên đồ thị vô hướng.
6. **Kiểm thử chéo (`shortestPath.test.js`, `mst.test.js`):**
   - `Dijkstra == Bellman-Ford == Floyd-Warshall` trên mọi đồ thị không cạnh âm.
   - `BFS == Dijkstra` khi mọi cạnh có trọng số `1`.
   - `Floyd-Warshall == Bellman-Ford` chạy từ mọi đỉnh nguồn trên đồ thị có cạnh âm (phủ A01–A04, A15, A16, A18, F01).
   - `Kruskal == Prim` về tổng trọng số rừng, không chu trình, đủ phủ thành phần & đỉnh cô lập (phủ A06, A07).

**Tiêu chí nghiệm thu Mốc 2:** Cả 7 thuật toán chạy ổn định với mô phỏng tiến/lùi, bảng trạng thái đúng từng thuật toán, ma trận Floyd click chọn đường đi tức thì, toàn bộ test kiểm thử chéo xanh.

---

### Mốc 3 — Hamilton Backtracking, Lưu/Tải JSON & Hoàn thiện Bản Giao nộp
**Mục tiêu:** Đủ toàn bộ 8 thuật toán, lưu/tải JSON an toàn và hoàn thiện UX trình chiếu/bảo vệ.

1. **Thuật toán 8 — Hamilton Backtracking (`hamilton.js`):**
   - Cài đặt generator phẳng với stack tường minh (không đệ quy `yield*`), cắt nhánh cơ bản (kiểm tra đỉnh bậc quá nhỏ trước khi chạy), ngân sách **10s hoặc 2.000.000 trạng thái**, phân biệt `LIMIT_REACHED` và `NO_SOLUTION`.
   - Viết test `hamilton.test.js`: đối chiếu với bộ vét cạn độc lập trên đồ thị nhỏ $n \le 8$, kiểm tra A11, A12, đồ thị có hướng 2 đỉnh có 2 cung ngược chiều, ca vượt ngân sách và ca hủy tác vụ.
2. **Lưu/Tải JSON (`src/storage/jsonStorage.js`):**
   - Xuất JSON schema `version: 1` gồm `graph` (`directed`, `weighted`, `weightScale: 1000`, `n`, `edges` với `w` dạng chuỗi chuẩn tắc `"0.125"`), `normalizationReport`, `rawInput` tùy chọn, `layout` (`mode`, `positions`, `pinned`, `seed`), `settings`.
   - Nhập JSON: kiểm tra schema, version (từ chối version mới hơn), ID duy nhất, tọa độ hữu hạn, áp dụng loại trùng nếu cần; **lỗi tuyệt đối không làm mất đồ thị hiện tại**.
   - Viết test `jsonStorage.test.js`.
3. **Hoàn thiện giao diện & trình chiếu:**
   - Đủ bộ nút nạp nhanh các mẫu A01–A07, A11–A12, A15–A16, F01.
   - Chế độ **Mở rộng khung vẽ để trình chiếu**, chú giải màu sắc + kiểu nét rõ ràng, chế độ responsive ngăn kéo/tab cho màn hình nhỏ, phím tắt an toàn (`Space`, `←`, `→`, `Home`), tùy chọn giảm chuyển động & `aria-live="polite"`.
   - Kiểm tra build tĩnh `npm run build` và chạy thử bản production cục bộ bằng `npm run preview`.

**Tiêu chí nghiệm thu Mốc 3:** Hoàn thành 100% tính năng cốt lõi của dự án PRJ1 (đủ 8 thuật toán, JSON, trình chiếu, bộ mẫu chuẩn, build tĩnh chạy ngon).

---

### Mốc 4 — Kiểm thử Tổng thể, Đo hiệu năng & Chuẩn bị Bảo vệ
1. Chạy toàn bộ bộ test Vitest (`npx vitest run`), rà soát lại mọi ca biên (`m = 0`, `n = 1`, nguồn = đích, khuyên âm, cạnh âm vô hướng, tràn số `isSafeInteger`, hủy giữa chừng trên đồ thị Hamilton lớn).
2. Kiểm tra thủ công toàn bộ tương tác trên trình duyệt: kéo/ghim/bỏ ghim, zoom/pan, đổi dữ liệu khi đang chạy Worker, tải file JSON lỗi, mở rộng trình chiếu, độ dễ đọc nhãn/mũi tên trên tất cả đồ thị mẫu.
3. Đo thực tế độ mượt ở ngưỡng tối đa **200 đỉnh / 1.000 cạnh** và hiệu chỉnh tham số trong `src/config/limits.js` nếu cần.
4. Rà soát code sạch sẽ, bổ sung JSDoc ngắn gọn ở các hàm thuật toán chính để bạn dễ ôn lại và giải thích trôi chảy từng dòng khi bảo vệ.

---

### Mốc 5 — Mở rộng Nâng cao (Thực hiện sau khi Mốc 1–4 đã hoàn chỉnh)
Chỉ triển khai sau khi bản giao nộp Mốc 1–4 đã chạy ổn định và còn dư thời gian:
- **Layout nâng cao (Mức B & C):** `treeLayout.js` (Cây/Rừng 0 cắt cạnh), `dagLayout.js` (Phân tầng DAG tự cài: Topo sort → gán tầng → đỉnh giả → Barycenter & Adjacent Swap), `labelPlacement.js` (Greedy Candidate Placement chống đè nhãn), mở rộng `shelfPacking.js` tránh nhóm đỉnh ghim, `crossingLocalSearch.js` (đếm giao cắt CCW + Local Search giảm cạnh cắt nhau), `edgeRouting.js` (uốn Bézier tránh xuyên đỉnh).
- **Tiện ích nâng cao:** `IndexedDB` tự lưu phiên có debounce, `Undo/Redo` (50 thao tác cho kéo/ghim/đổi layout), xuất ảnh SVG/PNG kèm chú giải.
- **Hạ tầng & E2E:** Điều tiết bộ đệm ACK cho Worker (nếu đo thấy cần), kiểm thử E2E bằng Playwright cho Worker thật và tương tác trình duyệt.

---

## 6. Rủi ro Chính & Cách Phòng ngừa

| Rủi ro | Ảnh hưởng | Cách xử lý ngay trong thiết kế |
| :--- | :--- | :--- |
| React re-render khi kéo đỉnh / chạy `d3-force` | Giật lag khung vẽ SVG | Tách `svgController.js` chạy thuần JS gắn qua `useRef`, dùng `requestAnimationFrame`, chỉ báo ngược React khi kết thúc thao tác (`onDragEnd`, `onSelect`). |
| Tràn số lũy thừa trong Floyd–Warshall khi có chu trình âm | Kết quả sai lệch hoặc `Infinity`/`NaN` | Kiểm tra `Number.isSafeInteger` tại mọi phép cộng; tách trạng thái `-Infinity` nội bộ (xuất JSON thành `status`/`null`), không để nhân đôi vô hạn. |
| Hamilton Backtracking hoặc đồ thị lớn làm treo trình duyệt | Đơ tab, không hủy được | Mọi thuật toán chạy trong Web Worker qua generator phẳng có `checkpoint`; hỗ trợ cả `cancel` mềm lẫn `worker.terminate()` cứng. |
| Nhầm lẫn giữa đơn vị hiển thị `w` và `weightUnits` nội bộ | Sai chi phí / sai so sánh | Đặt quy ước tên biến nghiêm ngặt (`weightUnits` chỉ dùng số nguyên đã nhân `1000`, `weightLabel` là chuỗi hiển thị); cô lập phép đổi trong `fixedPoint.js`. |
