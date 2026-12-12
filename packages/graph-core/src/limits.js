/**
 * Toàn bộ hằng số giới hạn và cấu hình tài nguyên dùng chung cho client và server.
 */
export const LIMITS = Object.freeze({
  // Quy mô đồ thị tương tác trên trình duyệt (SVG)
  MAX_VERTICES: 200,
  MAX_EDGES: 1000,
  MAX_JSON_BYTES: 5 * 1024 * 1024, // 5 MiB

  // Số học fixed-point (scale = 1000 -> tối đa 3 chữ số thập phân)
  WEIGHT_SCALE: 1000,
  MAX_ABS_WEIGHT: 1_000_000,
  MAX_ABS_WEIGHT_UNITS: 1_000_000_000,
  MAX_DECIMAL_PLACES: 3,

  // Lịch sử mô phỏng (giới hạn kép: số sự kiện VÀ dung lượng ước lượng tính cả snapshot)
  MAX_HISTORY_EVENTS: 20_000,
  MAX_HISTORY_BYTES: 32 * 1024 * 1024, // ~32 MiB
  SNAPSHOT_INTERVAL: 50,

  // Runner & Worker
  RUNNER_SLICE_MS: 5,
  RUNNER_SLICE_OPS: 2_000,
  CHECKPOINT_OPS: 256,
  CHUNK_MAX_EVENTS: 500,

  // Thuật toán chuyên biệt
  FLOYD_DETAILED_MAX_N: 35, // Ngưỡng mô phỏng chi tiết từng bước của Floyd-Warshall
  FLOYD_MATRIX_FULL_MAX_N: 25, // Ma trận nhỏ hiển thị đầy đủ; lớn hơn phân trang cửa sổ
  FLOYD_MATRIX_PAGE_SIZE: 20,

  HAMILTON_MAX_MS: 10_000,
  HAMILTON_MAX_STATES: 2_000_000,

  // Layout & hình học SVG
  FORCE_DEFAULT_TICKS: 300,
  FORCE_MAX_MS: 1_000,
  DEFAULT_SEED: 42,
  NODE_RADIUS: 22,
  COLLIDE_PADDING: 18,
  COMPONENT_GAP: 72,
  MIN_ZOOM: 0.2,
  MAX_ZOOM: 4,

  // Phiên bản schema JSON
  JSON_SCHEMA_VERSION: 1,
});

/**
 * Ngân sách mục tiêu phía server cho từng thuật toán (đo thực tế thêm ở V2).
 */
export const SERVER_LIMITS = Object.freeze({
  MAX_UPLOAD_BYTES: 25 * 1024 * 1024, // 25 MiB
  MAX_LINE_LENGTH: 4096,
  MAX_OUTPUT_BYTES: 50 * 1024 * 1024, // 50 MiB
  MAX_ARRAYBUFFER_BYTES: 128 * 1024 * 1024, // 128 MiB TypedArray/CSR budget per job
  PREVIEW_MAX_VERTICES: 200,
  ALGORITHMS: Object.freeze({
    bfs: Object.freeze({ maxVertices: 100_000, maxEdges: 500_000, timeoutMs: 30_000 }),
    dfs: Object.freeze({ maxVertices: 100_000, maxEdges: 500_000, timeoutMs: 30_000 }),
    dijkstra: Object.freeze({ maxVertices: 50_000, maxEdges: 300_000, timeoutMs: 45_000 }),
    kruskal: Object.freeze({ maxVertices: 50_000, maxEdges: 300_000, timeoutMs: 45_000 }),
    prim: Object.freeze({ maxVertices: 50_000, maxEdges: 300_000, timeoutMs: 45_000 }),
    bellman_ford: Object.freeze({ maxVertices: 5_000, maxEdges: 20_000, timeoutMs: 45_000 }),
    floyd_warshall: Object.freeze({ maxVertices: 1_000, maxEdges: 500_000, timeoutMs: 60_000 }),
    hamilton: Object.freeze({ maxVertices: 22, maxEdges: 500, timeoutMs: 15_000 }),
  }),
});

/**
 * Phiên bản logic + định dạng kết quả của từng thuật toán để tự vô hiệu hóa cache khi nâng cấp.
 */
export const ALGO_VERSIONS = Object.freeze({
  bfs: 1,
  dfs: 1,
  dijkstra: 2,
  bellman_ford: 2,
  floyd_warshall: 1,
  kruskal: 1,
  prim: 1,
  hamilton: 1,
});
