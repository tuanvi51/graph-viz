# Graph Input and ELK Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Nếu người dùng chọn giao việc bằng subagent, dùng superpowers:subagent-driven-development. Các bước checkbox dưới đây là công việc tương lai, chưa hoàn thành.

**Goal:** Đơn giản hóa đầu vào và điều khiển, thay D3-force bằng bố cục ELK, làm rõ trọng số/mũi tên và giữ thao tác kéo riêng từng đỉnh.

**Architecture:** Parser tạo một đồ thị chuẩn hóa duy nhất cho renderer và thuật toán. Một Worker riêng chạy ELK, trả vị trí đỉnh, đường cạnh, nhãn và bounds; React chỉ nhận kết quả của yêu cầu bố trí mới nhất và cập nhật scene nguyên khối. SVG controller giữ tương tác trực tiếp, cập nhật hình học khi kéo, không dùng force hoặc tự thay đổi vị trí các đỉnh khác.

**Tech Stack:** Node v24.21.0, npm 11.19.0 đang có; React 19, Vite 6, JavaScript ES Modules, SVG, Vitest theo lockfile hiện tại; thêm `elkjs@0.12.2` với phiên bản cố định. Không nâng các dependency khác.

**Spec:** `../specs/2026-12-03-graph-input-layout-design.md` — phạm vi được người dùng duyệt trong chat ngày 2026-12-03.

## Global Constraints

- Workspace: `D:\HUST\PRJ1`; chỉ sửa các file cần thiết trong workspace, giữ dữ liệu/thay đổi của người dùng.
- Giới hạn: 200 đỉnh, 1.000 dòng cạnh, `WEIGHT_SCALE=1000`, tối đa ba chữ số thập phân; giữ ngân sách thuật toán/lịch sử hiện tại.
- `m` đếm dòng cạnh trước chuẩn hóa; `sourceLine` giữ số dòng vật lý, 1-based.
- Thông báo mẫu chính xác: `Đã gộp 2 cạnh trùng và bỏ 1 cạnh khuyên.`
- Khuyên không âm bị bỏ; khuyên âm từ chối lần nạp; cạnh âm khác khuyên vẫn hợp lệ.
- Chỉ hai checkbox tính chất; bỏ JSON, ghim, Live Force và dropdown layout.
- Bố trí và vẽ không được sửa hướng, trọng số, ID cạnh hay kết quả thuật toán; không dùng trọng số thuật toán làm lực hoặc ưu tiên ELK.
- ELK không được chạy lại ở mỗi lần kéo, mỗi tick mô phỏng hoặc mỗi lần đổi trạng thái highlight.
- Không tự cài công cụ kiểm thử giao diện, chạy benchmark lớn hoặc nâng môi trường chung. Network để cài dependency chỉ dùng ở giai đoạn thực thi, xin escalation nếu môi trường chặn.
- Hiện workspace không có `.git`; không tự `git init`, tạo worktree, commit hoặc xóa thay đổi để phục vụ kế hoạch này.

## Review Focus

1. Nạp đồ thị B khi ELK của A chưa xong: chỉ B được hiển thị; test ở Task 2 và thao tác thật ở Task 4/8.
2. Toàn bộ cạnh bị bỏ, có dòng trống/chú thích hoặc trọng số `-0`: vẫn có đủ đỉnh, đếm đúng, không nhận nhầm khuyên âm; test Task 1.
3. Kéo rồi thả trước frame rAF tiếp theo hoặc pointer rời canvas: vị trí cuối không bị mất, đỉnh khác không dịch; test Task 5.
4. Cạnh ngược chiều/song song, nhãn âm hoặc dài: đúng hướng/ID, nhãn riêng và không cắt mất khi fit; test Task 3/6.
5. Resize, trình chiếu hoặc đổi tab mobile khi canvas ẩn: không fit theo kích thước 0, không mất vị trí chỉnh tay; test và kiểm tra Task 6/8.

## A. Hiện trạng so với implementation_plan.md

Đây là kiểm tra code và test có chọn lọc, không thay thế nghiệm thu toàn bộ trình duyệt.

| Mốc cũ | Chứng cứ hiện tại | Trạng thái đánh giá |
|---|---|---|
| 1: nền tảng, parser, SVG, Worker/Player, BFS/DFS | Có `src/graph`, `src/visual`, `src/engine`, các component và hai thuật toán; có force/circle, ghim, pan/zoom | Phần lớn có code; chưa đạt toàn bộ tiêu chí nhãn/đồ thị dễ đọc |
| 2: năm thuật toán đường đi/MST | Đủ Dijkstra, Bellman-Ford, Floyd, Kruskal, Prim; `FloydMatrix` và bảng dist/prev/DSU nằm trong `ResultPanel` | Có chức năng và test; chưa nghiệm thu lại mọi UI/mô phỏng |
| 3: Hamilton, JSON, mẫu, trình chiếu | Có các module, UI và test tương ứng, có `dist`; A18 có trong test số học nhưng không phải mục mẫu UI | Phần lớn có code; chưa xác minh lại production và toàn bộ thao tác |
| 4: nghiệm thu tổng thể/hiệu năng/bảo vệ | Có test quy mô bố cục nhưng không có báo cáo đo tương tác, checklist browser hoặc tài liệu bảo vệ hoàn tất | Chưa đủ chứng cứ hoàn tất |
| 5: layout nâng cao, E2E, tiện ích | Có packing tránh cụm ghim ở mức nền; chưa có tree/DAG layout riêng, nhãn tránh đè, tối ưu giao cắt, tránh xuyên đỉnh, E2E, undo/autosave/xuất ảnh | Phần lớn chưa làm |

- Cấu trúc tên file đã được gộp so với plan: `graphParser.js` chứa parse/normalize/adjacency, `dataStructures.js` chứa heap/DSU, `simulationPlayer.js` chứa reducer/history. Không coi khác tên file là thiếu tính năng.
- Warm start mới dùng trong một số trường hợp có đỉnh ghim; `conflicts` được tính và trả về nhưng `App` không xử lý để sửa va chạm.
- Chưa có ELK trong manifest. Nhãn đang nằm trên cạnh với rect nền; fit dùng đỉnh + đệm cố định; đổi checkbox đang parse tức thì.
- Kiểm tra đã chạy ngày 2026-12-03: `npm test -- tests/layout.test.js tests/engine.test.js tests/algorithms-shortest.test.js`: **3 file, 19 test PASS** (6 + 7 + 6). Không chạy lại full suite hoặc production build trong bước lập plan.
- Code có đủ 8 thuật toán không có nghĩa Mốc 1–3 đã nghiệm thu 100%; còn kiểm tra browser và chất lượng hình. JSON/ghim/force hiện có sẽ bị bỏ theo yêu cầu mới, không phải tính năng còn thiếu.

## B. Phạm vi file và thứ tự phụ thuộc

| File | Trách nhiệm sau thay đổi |
|---|---|
| `src/graph/graphParser.js` | Kiểm tra khuyên âm, gộp/bỏ và báo cáo chuẩn hóa |
| `src/config/vi.js`, `src/config/limits.js` | Copy tiếng Việt, hằng số hình học và giới hạn layout |
| **Mới** `src/visual/elkLayoutEngine.js` | Adapter ELK và bố cục theo thành phần; thay force/circle sau khi tích hợp |
| **Mới** `src/visual/componentPacking.js` | Tách thành phần và xếp bounds của các cụm, gồm nhãn/đường cạnh |
| **Mới** `src/visual/layout.worker.js`, `layoutClient.js` | Chạy ELK ngoài main thread; timeout/hủy/lọc kết quả cũ |
| `src/visual/geometry.js` | Chuẩn hóa route ELK, cắt viền tròn, hình học chỉnh tay, tính bounds |
| **Mới** `src/visual/labelPlacement.js` | Chọn vị trí nhãn khi chỉnh tay dựa trên va chạm hình học |
| **Mới** `src/visual/dragConstraints.js` | Chặn vị trí chồng đỉnh, không dùng lực |
| `src/visual/svgController.js` | Vẽ scene, kéo trực tiếp, cập nhật route/nhãn, fit/zoom/pan |
| `src/App.jsx`, `src/components/GraphCanvas.jsx` | Bản nháp và scene đã nạp; điều phối layout bất đồng bộ |
| `src/components/ControlPanel.jsx`, `src/data/presets.js`, `src/styles/app.css` | Điều khiển gọn, tên mẫu ngắn, typography/canvas |
| `package.json`, `package-lock.json` | Thêm ELK, gỡ D3-force sau khi không còn người dùng |
| `tests/*` liên quan | Sửa kỳ vọng cũ và thêm test vào các hợp đồng thay đổi |

Chỉ gỡ `src/data/jsonStorage.js`, `src/visual/layoutEngine.js` cũ và test chỉ dành cho tính năng đã bỏ sau khi xác nhận không còn tham chiếu. Không tái cấu trúc `src/algorithms` hoặc `src/engine` ngoài thay fixture cần thiết.

## C. Hợp đồng chung giữa các task

```js
// Tất cả tọa độ trong hệ world của SVG, không phải pixel sau zoom.
// Node position là tâm; label x/y là tâm.
Point = { x: number, y: number }
Bounds = { minX: number, minY: number, maxX: number, maxY: number }
Segment = { kind: 'line', from: Point, to: Point }
        | { kind: 'cubic', from: Point, c1: Point, c2: Point, to: Point }
EdgeRoute = { segments: Segment[], label: null | { x, y, width, height } }
GraphLayout = {
  positions: Record<number, Point>,
  edgeRoutes: Record<string, EdgeRoute>, // khóa là ID cạnh gốc
  bounds: Bounds,
  componentCount: number
}
```

`graph` tiếp tục dùng shape hiện có. `graph.normalizationReport` giữ `inputEdgeCount`, `keptEdgeCount`, `droppedCount`, `droppedLines`, `dropped` và thêm `removedLoopCount`, `removedLoopLines`. `droppedCount` chỉ là số cạnh trùng bị gộp, không trộn với khuyên.

## Task 1: Quy tắc nhập liệu, thông báo và fixture mới

**Files:** Modify `src/graph/graphParser.js`, `src/config/vi.js`, `src/data/presets.js`, `tests/graph.test.js`, `tests/algorithms-basic.test.js`, `tests/algorithms-mst-ham.test.js`.

**Interfaces:** Giữ `parseGraphInput(rawText, options) -> {ok,graph? ,error?}`. Giữ `normalizeGraphData(input) -> graph` cho dữ liệu đã hợp lệ; parser từ chối khuyên âm trước khi gọi nó. Thêm `formatNormalizationNotice(report) -> string` trong `vi.js`.

- [ ] Viết test parser/report trước: `3 6; 1 2 5; 2 1 5; 1 2 5; 2 2 0; 1 2 8; 2 3 1` vô hướng có trọng số phải còn 3 cạnh, gộp 2, bỏ 1 khuyên và đúng chuỗi thông báo đã duyệt.
- [ ] Thêm test khuyên âm ở dòng vật lý sau comment, `-0`, khuyên không trọng số, mọi cạnh đều bị bỏ, cạnh âm không khuyên, cạnh ngược chiều và tái sử dụng ID. Kiểm tra bất biến `inputEdgeCount = keptEdgeCount + droppedCount + removedLoopCount` trên lần nạp thành công.
- [ ] Chạy `npm test -- tests/graph.test.js`, xác nhận test mới thất bại vì thiếu hành vi mong đợi.
- [ ] Kiểm tra mọi dòng đủ cú pháp/miền số trước khi bỏ; từ chối khuyên âm, bỏ khuyên không âm trước dedup. Không thay trọng số hoặc cắt bớt cạnh âm khác khuyên.
- [ ] Cập nhật fixture cũ: A07 còn 3 cạnh sau gộp/bỏ; DFS trên đầu vào chỉ có khuyên không báo chu trình; giữ test chu trình hai cạnh song song. Fixture MST đang có `2 2 -10` phải bỏ dòng đó và giảm `m`, vẫn giữ cạnh âm không khuyên để kiểm chứng MST tổng -2. Không sửa thuật toán để làm test xanh giả.
- [ ] Chạy `npm test -- tests/graph.test.js tests/algorithms-basic.test.js tests/algorithms-mst-ham.test.js tests/algorithms-shortest.test.js`; PASS các quy tắc mới và các hồi quy cạnh âm thông thường.

## Task 2: ELK Worker, chia cụm và hợp đồng bố cục

**Files:** Modify manifest/lockfile, `src/visual/geometry.js`, `src/config/limits.js`; Create `src/visual/elkLayoutEngine.js`, `src/visual/componentPacking.js`, `src/visual/layout.worker.js`, `src/visual/layoutClient.js`, `tests/elk-layout.test.js`, `tests/layout-client.test.js`. Giữ engine cũ tới khi Task 4 đổi import ở App và Task 7 dọn phần cũ.

**Interfaces:**
- `computeGraphLayout(graph, {viewportWidth, viewportHeight}, elk) -> Promise<GraphLayout>`; tham số `elk` là instance có `layout(model)` để test adapter độc lập.
- `extractConnectedComponents(graph) -> {vertices:number[],edges:Edge[]}[]`, chuyển phần tách cụm đang có sang `componentPacking.js`.
- `packComponents(items, {targetWidth,gap}) -> {positions,edgeRoutes,bounds}`; mỗi item có world local positions/routes/bounds.
- `normalizeElkRoutes(elkGraph, originalGraph) -> Record<string,EdgeRoute>` trong `geometry.js`: Task 2 tạo phần chuyển đầu ra thành hợp đồng chung; Task 3 bổ sung cắt viền tròn và kiểm chứng hình học.
- `new LayoutClient(workerFactory?)`; `requestLayout(graph, viewport) -> Promise<GraphLayout>`, `cancel()`, `destroy()`; hủy trả lỗi có `name='LayoutCancelledError'`.

- [ ] Thêm `elkjs@0.12.2` bằng npm phiên bản cố định, chỉ trong project. Xác nhận package/import hoạt động; nếu registry không có phiên bản này thì báo lỗi cụ thể trước khi thay phiên bản. Chưa gỡ D3 ở task này vì SVG controller cũ vẫn cần nó.
- [ ] Viết test cho một đỉnh, DAG A05, đồ thị có chu trình, A07 đã chuẩn hóa, A06 nhiều cụm, mọi đỉnh cô lập, nhãn âm/dài. Assert đủ ID, tọa độ hữu hạn, không đỉnh chồng, bounds chứa nhãn/routes và dữ liệu graph đầu vào không bị mutate; không snapshot chính xác mọi tọa độ ELK.
- [ ] Viết test fake worker: kết quả A về sau B không được nhận; cancel/timeout/destroy kết thúc promise và worker; lỗi không trả tọa độ giả. Chạy hai file test mới để xác nhận FAIL trước khi cài phần adapter/client.
- [ ] Dùng `layered`, hướng `DOWN`, routing `SPLINES`, spline mode `CONSERVATIVE`, seed 42, node 44x44, node gap 36, layer gap 80, component gap 80, label gap 8. Đây là tham số khởi đầu do người triển khai chọn, được phép tinh chỉnh sau quan sát trong Task 8; giữ tối thiểu khoảng hở đỉnh 12.
- [ ] Có hướng: gửi cạnh gốc. Vô hướng: tạo hướng tạm ổn định theo thứ tự `(độ sâu BFS từ đỉnh nhỏ nhất trong cụm, ID)`; giữ metadata nguồn/đích gốc để phục hồi route. Không gửi `weightUnits` như trọng số ưu tiên layout. Mỗi edge có ID và nhãn cao 20, rộng `max(20, ceil(weightLabel.length * 9) + 8)` world units cho font 15px; dùng cùng công thức trong renderer/test để Worker không phụ thuộc DOM.
- [ ] Bố trí từng cụm có cạnh bằng ELK, xử lý singleton trực tiếp; pack dựa trên bounds thật gồm cả đường cạnh/nhãn, không scale riêng từng cụm. Tất cả việc này nằm trong Worker riêng `new Worker(new URL('./layout.worker.js', import.meta.url), {type:'module'})`; Worker import ELK bundled và không tạo Worker lồng nhau.
- [ ] Client giới hạn 10.000 ms/yêu cầu bằng cách terminate worker; nạp mới hủy yêu cầu cũ. Chạy `npm test -- tests/elk-layout.test.js tests/layout-client.test.js`; dùng ELK thật cho test integration nhỏ, fake worker cho race/error. PASS mới chuyển task; build/preview Worker thật được kiểm tra ở Task 8.

## Task 3: Renderer dùng route/nhãn ELK và hình học đúng viền tròn

**Files:** Modify `src/visual/geometry.js`, `src/visual/svgController.js`, `src/config/limits.js`, `tests/layout.test.js`; Create `src/visual/labelPlacement.js`, `tests/render-geometry.test.js`.

**Interfaces:**
- `normalizeElkRoutes(elkGraph, originalGraph) -> Record<string,EdgeRoute>`: nhận đầy đủ sections, đổi spline control points thành cubic segments, phục hồi hướng cạnh gốc.
- `routeToSvgPath(route) -> string`, `computeVisualBounds(graph,positions,edgeRoutes) -> Bounds` trong `geometry.js`.
- `rerouteManualEdges(graph,positions,previousRoutes,affectedEdgeIds) -> {edgeRoutes,bounds}` trong `geometry.js`.
- `placeEdgeLabels(graph,positions,edgeRoutes) -> Record<string,EdgeRoute>` trong `labelPlacement.js`.
- `GraphSvgController.setScene(graph, layout)` dựng lại khi đổi graph; `setLayout(layout)` áp vị trí/routes cùng graph và giữ selection. Controller giữ GraphLayout hiện tại, phát `onLayoutChange(nextLayout)` sau thả để App lưu cả vị trí/routes/bounds, không chỉ mảng positions.

- [ ] Viết test route cubic/line và nhiều section, cạnh bị đảo trong bước layout, hai cạnh ngược chiều, ba cạnh song song, đầu tên ở viền tròn và labels dài/âm. Assert route/label giữ đúng edge ID, bounds hữu hạn và chứa toàn bộ hình; chạy `npm test -- tests/render-geometry.test.js` để xác nhận FAIL.
- [ ] Chuyển tọa độ ELK về hệ world thống nhất. Không nối các cubic control points bằng đường gấp khúc. Cắt đầu/cuối bằng giao với đường tròn (tìm điểm cắt trên curve), không chỉ trừ một gap theo đường nối hai tâm. Marker dùng `userSpaceOnUse`, đầu tip tại endpoint, kích thước 11x11.
- [ ] Dùng route ELK trong lần tự xếp; chỉ làm thẳng đoạn thực sự thẳng và không làm sai vùng tránh đỉnh. Không gọi geometry cũ để ghi đè toàn bộ route mỗi lần React đổi highlight.
- [ ] Khi chỉnh tay, chỉ vô hiệu route của cạnh kề đỉnh di chuyển và các route khác bị đỉnh mới che. Dựng các ứng viên thẳng/Bézier lệch hai phía (offset 0, ±24, ±48, ±72 world units), giữ thứ tự slot ổn định cho song song/ngược chiều. Chọn theo số va chạm với đỉnh rồi độ lệch/độ dài; không dịch chuyển đỉnh khác hoặc chạy ELK. Nếu thao tác tay tạo bố cục không thể tránh hết giao cắt, giữ graph đúng và cho phép `Sắp xếp lại`.
- [ ] Nhãn chỉnh tay thử vị trí tại 35%, 50%, 65% chiều dài đường với offset pháp tuyến ±18 và ±28; ưu tiên không đè đỉnh/nhãn khác, sau đó ít cắt cạnh khác và gần cạnh gốc. Giữ tọa độ nhãn ELK nếu vẫn không va chạm; xử lý ổn định theo thứ tự ID cạnh.
- [ ] Chuyển test geometry cũ khỏi hành vi vẽ khuyên vốn không còn đi tới renderer. Giữ test cạnh song song/ngược chiều, bounds và số học không NaN. Chạy `npm test -- tests/render-geometry.test.js tests/elk-layout.test.js` và các test geometry còn phù hợp trong `tests/layout.test.js`.

## Task 4: Nạp scene nguyên khối và thu gọn điều khiển

**Files:** Modify `src/App.jsx`, `src/components/ControlPanel.jsx`, `src/components/GraphCanvas.jsx`, `src/config/vi.js`, `src/data/presets.js`.

**Interfaces:** App giữ `draft = {rawInput,directed,weighted}` riêng và `scene = {graph,layout}`; giữ thêm `layoutStatus: 'idle'|'loading'|'error'` và `fitRevision`. GraphCanvas nhận `graph`, `layout`, `onLayoutChange(nextLayout)`, `fitRevision`, overlay, presentation và trạng thái; không nhận liveForce/pinned callbacks. App đổi import sang `elkLayoutEngine.js` qua LayoutClient, không gọi engine force cũ.

- [ ] Ghi lại ca kiểm tra trước sửa: tick đổi loại khi văn bản chưa hợp lệ làm checkbox và hình khác nhau; nhãn mẫu dài, JSON/ghim/force còn chiếm bảng điều khiển. Đây là sửa luồng UI, không viết test chỉ để khớp JSX hoặc chuỗi class.
- [ ] Checkbox và textarea chỉ sửa draft; chỉ báo `Dữ liệu đã thay đổi, chưa nạp.` khi draft khác nội dung/cấu hình đã nạp. Nút nạp parse trước, sau đó gọi LayoutClient. Chỉ commit `{graph,layout}` của yêu cầu mới nhất khi layout thành công; parse/layout lỗi giữ scene hợp lệ cũ.
- [ ] Dùng counter yêu cầu ở App để bảo vệ cả callback sau unmount/preset mới; khởi tạo layout trong effect, không gọi hàm async trong initializer state. Cho phép nạp bản nháp mới khi đang layout để thay yêu cầu cũ; tắt chạy thuật toán/relayout/kéo trong lúc layout đang pending. Hiện `Đang sắp xếp…` và thông báo lỗi có thể thử lại.
- [ ] GraphCanvas chỉ `setScene` khi graph đổi, `setLayout` khi layout cùng graph đổi; bỏ qua echo cùng layout object do controller vừa phát. Tăng `fitRevision` sau bố trí tự động thành công, không tăng sau chỉnh tay. Cập nhật semantic overlay không được dựng lại route hoặc xóa selection.
- [ ] Chọn mẫu cập nhật draft, params và algorithm cùng lần yêu cầu; scene chuyển khi thành công. `Sắp xếp lại` chạy trên graph đã nạp, không đọc draft chưa áp dụng, không thay ID/revision hoặc xóa kết quả thuật toán. Việc nạp graph thành công mới hủy/reset lịch sử graph cũ; ngăn khởi chạy mới khi pending.
- [ ] Bỏ JSON, dropdown layout, pin all/unpin all/liveForce, ghim theo đỉnh và hướng dẫn double-click. Đánh số lại nhóm điều khiển gọn: mẫu + tính chất, dữ liệu, thuật toán + tham số; đặt nút sắp xếp ở khu vực khung vẽ. Đổi Fit thành `Vừa khung`. Dùng `formatNormalizationNotice`, không in báo cáo kỹ thuật dài mặc định.
- [ ] Đổi tên mẫu ngắn (ví dụ `DAG`, `Cạnh song song`, `Rừng và đỉnh cô lập`, `Chu trình âm ảnh hưởng đích`); giữ ID, dữ liệu và mục đích kiểm thử. Kiểm tra UI: nạp lỗi, toàn bộ cạnh bị bỏ, nạp A rồi B nhanh, nạp khi worker thuật toán đang chạy, relayout khi draft khác scene. Kết quả cuối phải khớp scene đang hiện; stale callback không được làm lệch.

## Task 5: Kéo trực tiếp không lực và không chồng đỉnh

**Files:** Create `src/visual/dragConstraints.js`, `tests/drag-constraints.test.js`; Modify `src/visual/svgController.js`, `src/components/GraphCanvas.jsx`.

**Interfaces:** `constrainDraggedPosition(vertexId, proposed, positions, minDistance) -> Point|null`; trả null nếu vị trí đề xuất không hợp lệ để controller giữ điểm hợp lệ cuối. `minDistance = 2*NODE_RADIUS + 12 = 56` world units khi bán kính 22.

- [ ] Viết test đúng ngưỡng 56, trùng tâm, NaN/Infinity, graph một đỉnh và các điểm đầu vào không bị mutate. Chạy `npm test -- tests/drag-constraints.test.js` để xác nhận FAIL, rồi cài hàm thuần.
- [ ] Xóa simulation/liveForce, ghim, double-click và timers dành cho force khỏi controller. Pointer giữ offset khi bắt đầu kéo, chuyển screen/world đúng zoom, có pointer capture và cleanup pointercancel.
- [ ] Trong rAF, chấp nhận hoặc từ chối vị trí đề xuất bằng hàm trên; không đẩy/làm trượt các đỉnh khác. Cập nhật route/nhãn qua `rerouteManualEdges` và `placeEdgeLabels`, không gọi bố trí toàn graph.
- [ ] Khi pointerup, flush tọa độ pending trước khi phát `onLayoutChange(nextLayout)` gồm cả routes/bounds mới; hủy rAF cũ để không ghi đè về sau. Thả/cancel không để trạng thái kéo bị kẹt; unmount không phát callback muộn.
- [ ] Kiểm tra bằng browser: kéo vào đỉnh khác, kéo nhanh rồi thả, kéo ra ngoài canvas, kéo sau zoom, so vị trí các đỉnh không kéo trước/sau. Bổ sung fake rAF test controller nếu cần để tái hiện chắc chắn mất frame cuối, không cài DOM framework chỉ cho thay đổi này.
- [ ] Giữ pan/zoom và kéo chỉnh tay khi mô phỏng như hiện tại; không có lực hoặc bố trí tự động chạy theo bước thuật toán. Chỉ khóa kéo khi đang chờ layout mới. Kiểm tra thay vị trí nhìn không đổi graph revision, lịch sử hoặc kết quả. Chạy test drag và test geometry sau thay đổi.

## Task 6: Khung nhìn, trọng số, mũi tên và responsive

**Files:** Modify `src/styles/app.css`, `src/components/GraphCanvas.jsx`, `src/visual/svgController.js`, `src/visual/geometry.js`, `src/config/limits.js`; Create `tests/viewport.test.js` cho hàm transform thuần.

**Interfaces:** `computeFitTransform(bounds,{width,height},padding=40) -> {x,y,k}` trong `geometry.js`; `fitToView()` dùng bounds scene đang vẽ và kích thước vùng trống dưới toolbar/HUD, không dùng bán kính + đệm cố định.

- [ ] Viết test fit cho nhãn dài ở ngoài node bounds, curve vượt xa hai đầu, canvas kích thước 0, khung hẹp và giới hạn zoom. Chạy test để xác nhận FAIL trước khi đổi fit.
- [ ] Dùng node radius 22, chữ đỉnh 16px, trọng số 15px, nét mặc định 2px, marker 11px làm giá trị khởi đầu. Trọng số không rect viền, có halo cùng nền; đường và viền trung tính tương phản tốt, giữ các màu/nét semantic hiện tại.
- [ ] Canvas nền sáng sạch, bỏ grid chấm; toolbar gọn gồm sắp xếp lại, +/−, vừa khung, chú giải, trình chiếu. HUD nêu graph đã nạp và thông tin cạnh khi chọn, không hướng dẫn ghim hoặc hiển thị nhãn `(tự do)`.
- [ ] Fit sau nạp/relayout thành công, không auto-fit mỗi lần kéo. Resize dùng ResizeObserver và cập nhật viewport, không gọi ELK lại; canvas đang ẩn chỉ đánh dấu cần fit, thực hiện khi có kích thước dương. Đổi trình chiếu fit trên bounds hiện tại nhưng giữ nguyên tọa độ đỉnh đã chỉnh.
- [ ] Kiểm tra 1366x768, 1024x768 và 390x844: tên mẫu/toolbar không tràn, graph không bị HUD che mất, nhãn đọc được, không buộc thu nhỏ mọi chữ đến mức khó đọc chỉ để chứa toàn bộ graph lớn. Cho pan/zoom khi graph dày.
- [ ] Chạy test viewport/geometry/drag; kiểm tra đầu tên ở trạng thái thường và highlight (độ dày thay đổi mà kích thước marker không phình).

## Task 7: Dọn phần bị thay thế và đồng bộ tài liệu

**Files:** Modify manifest/lockfile, `src/config/vi.js`, `src/config/limits.js`, `implementation_plan.md`; Remove `src/data/jsonStorage.js`, `src/visual/layoutEngine.js` cũ, `tests/storage.test.js`, `tests/layout.test.js` khi các ca còn giá trị đã chuyển sang test mới và không còn người dùng.

- [ ] Tìm tham chiếu trong `src`, `tests`, manifest: `d3-force`, liveForce, pin callbacks, JSON import/export và geometry khuyên. Phân biệt copy/logic sản phẩm với tài liệu lịch sử; không sửa mù bằng replace toàn workspace.
- [ ] Sau khi không còn import D3, gỡ bằng `npm uninstall d3-force`; xóa module/test JSON đã bỏ và các hằng số chỉ phục vụ JSON/force. Giữ tiện ích chung đang được thuật toán dùng.
- [ ] Chuyển các test layout cũ còn giá trị sang hợp đồng mới; bỏ kiểm tra force seed/pin/circle vốn đã bị thay thế. Không xóa hồi quy thành phần rời, quy mô giới hạn và cạnh song song.
- [ ] Thêm ghi chú ngắn đầu plan cũ, liên kết thiết kế/plan mới và chỉ rõ phần nào bị thay thế; không viết lại lịch sử như thể ELK đã có từ trước. Giữ status các task mới chưa hoàn thành cho tới khi có chứng cứ.
- [ ] Chạy `rg -n 'd3-force|liveForce|onPinToggle|onExportJson|onImportJson' src package.json` và kiểm tra không còn đường chạy cũ; đọc diff manifest/lockfile xác nhận không nâng dependency không liên quan.

## Task 8: Nghiệm thu đúng phạm vi thay đổi

**Files:** Update checklist trong plan này và tạo `docs/superpowers/plans/2026-12-03-graph-input-layout-verification.md` khi thực thi; không tạo báo cáo PASS trước khi chạy.

- [ ] Chạy các nhóm bị ảnh hưởng: `npm test -- tests/graph.test.js tests/elk-layout.test.js tests/layout-client.test.js tests/render-geometry.test.js tests/drag-constraints.test.js tests/viewport.test.js`. Bỏ tên file nếu logic tương ứng được kiểm chứng ở file đã gộp, ghi lại lệnh thực tế.
- [ ] Chạy hồi quy có lý do: `npm test -- tests/algorithms-basic.test.js tests/algorithms-shortest.test.js tests/algorithms-mst-ham.test.js tests/engine.test.js`, vì parser thay đầu vào của cả tám thuật toán và scene mới phải giữ overlay/worker behavior. Không chạy benchmark hoặc mở rộng không có bằng chứng.
- [ ] Chạy `npm run build`, rồi `npm run preview -- --host 127.0.0.1`; xác nhận ELK Worker tải được trong production, không chỉ dev. Dùng browser có truy cập localhost; nếu IAB không truy cập được, dùng CUA với Edge theo skill tương ứng. Không coi test Node là thay thế browser; nếu bị chặn, ghi rõ phần chưa nghiệm thu.
- [ ] Kiểm tra trên browser các preset A05/A07/A06/A02/A03/A04/A11/A12/A15/A16/F01 và fixture nhiều cụm/chỉ đỉnh cô lập; thêm khuyên âm, khuyên -0, toàn bộ cạnh bị bỏ, trọng số dài, ba cạnh song song và hai chiều. Chụp các hình đại diện trước/sau để so dễ đọc, không cam kết giao cắt bằng 0 trên mọi graph.
- [ ] Chạy từng thuật toán một lần qua UI; kiểm tra phát/lùi/tiến, ma trận Floyd chọn cặp, hủy, đổi graph trong lúc chạy và relayout không đổi kết quả/ID. So các kết quả A01=5, A06 MST=2, A02/A15 chu trình âm, A03/A04 truy vấn 1→5=4.
- [ ] Kiểm tra các tình huống Review Focus, resize/trình chiếu/mobile và kéo thủ công. Một smoke quy mô 200/1.000 kiểm tra responsiveness, timeout và pan/zoom; ghi thời gian quan sát thay vì mặc định đạt 60fps hoặc bố trí dưới một ngưỡng chưa đo.
- [ ] Self-review theo spec: mọi yêu cầu có task/chứng cứ; không còn JSON/pin/force; thông báo đúng mẫu; graph và thuật toán thống nhất. Báo file sửa, lệnh/test thực chạy, ảnh kiểm tra và giới hạn còn lại. Không deploy hoặc thực hiện các tiện ích Mốc 5 ngoài phạm vi.

## D. Điểm cần giữ khi thực thi

- Cạnh cong ELK và đường thẳng/Bezier khi chỉnh tay có thể khác hình thức. Phải kiểm tra chuyển trạng thái không làm nhãn nhảy vào đỉnh hoặc đảo mũi tên; không hứa renderer nhận được toàn bộ lợi ích ELK nếu bỏ qua routes.
- Thuật toán collision không được tự dịch các đỉnh khác. Không cố chữa mọi giao cắt do kéo tay bằng cách chạy ELK lại.
- Nếu đầu ra ELK không thỏa hợp đồng (NaN, thiếu route/ID hoặc không đủ đỉnh), trả lỗi bố trí và giữ scene cũ; không âm thầm quay về D3 hoặc vẽ graph sai.
- `src/algorithms` vẫn có thể giữ khả năng xử lý khuyên ở cấp hàm để không phá code đang đúng; đầu vào sản phẩm mới loại/chặn khuyên trước khi gọi. Test cấp parser phải dùng chính sách mới, không được vô tình đổi bài toán cạnh âm không khuyên.

## E. Nguồn kỹ thuật đã đối chiếu

- ELKJS API, import và Worker: https://github.com/kieler/elkjs
- Bản phát hành cố định được kiểm tra khi lập plan: https://github.com/kieler/elkjs/releases/tag/0.12.2
- ELK Layered, multiedges/labels/options: https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html
- Spline control points: https://eclipse.dev/elk/reference/options/org-eclipse-elk-edgeRouting.html
- Conservative spline tránh đường chui qua node: https://eclipse.dev/elk/reference/options/org-eclipse-elk-layered-edgeRouting-splines-mode.html

## F. Tự rà soát kế hoạch và bàn giao

- [x] Bao phủ tám mục thiết kế đã duyệt; các chi tiết do người triển khai đề xuất được nêu rõ (thông số khởi đầu, khóa thao tác phụ thuộc scene khi layout đang pending).
- [x] Hợp đồng parser/layout/route/client thống nhất tên và hệ tọa độ.
- [x] Mỗi Review Focus có test hoặc ca browser cụ thể; không đánh đồng test lõi với nghiệm thu giao diện.
- [x] Bảo toàn plan cũ làm mốc đối chiếu và phân biệt thay đổi phạm vi với tính năng thiếu.
- [x] Chưa sửa product code, chưa cài ELK, chưa gỡ dependency; các task triển khai đều chưa tick.

Đề xuất thực hiện trực tiếp trong chat này theo từng task vì App, layout, renderer và tương tác phụ thuộc chặt vào cùng hợp đồng scene. Chờ người dùng duyệt kế hoạch trước khi bắt đầu triển khai. Chỉ dùng subagent nếu người dùng chọn cách thực thi đó.
