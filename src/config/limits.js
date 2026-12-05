/**
 * Toàn bộ hằng số giới hạn và cấu hình tài nguyên của ứng dụng.
 * Hiệu chỉnh tập trung tại đây sau khi đo thực tế.
 */
export const LIMITS = Object.freeze({
  // Quy mô đồ thị tương tác bản đầu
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

