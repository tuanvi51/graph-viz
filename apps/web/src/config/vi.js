/**
 * Toàn bộ chuỗi giao diện, thông báo lỗi và mẫu diễn giải thuật toán tiếng Việt.
 * Tập trung tại một file để nhất quán thuật ngữ và dễ bảo trì.
 */
export const VI = Object.freeze({
  appTitle: 'Trực quan hóa Thuật toán Đồ thị',

  graphTypes: {
    undirected: 'Vô hướng',
    directed: 'Có hướng',
    unweighted: 'Không trọng số',
    weighted: 'Có trọng số',
  },

  statusLabels: {
    IDLE: 'Sẵn sàng',
    RUNNING: 'Đang tính toán...',
    FOUND: 'Có kết quả',
    NO_SOLUTION: 'Không tồn tại kết quả',
    UNREACHABLE: 'Không tới được đích',
    NEGATIVE_CYCLE: 'Phát hiện chu trình âm',
    LIMIT_REACHED: 'Hết giới hạn tính toán',
    NUMERIC_RANGE: 'Vượt miền số nguyên an toàn',
    NOT_APPLICABLE: 'Không áp dụng được',
    CANCELLED: 'Đã hủy',
    ERROR: 'Lỗi thực thi',
  },

  layouts: {
    auto: 'Tự động (Chu trình / Lực đẩy)',
    force: 'Lực đẩy (Force-directed)',
    circle: 'Vòng tròn (Circle)',
  },

  algorithms: {
    auto_sp: 'Tự động tìm đường a → b',
    bfs: 'BFS',
    dfs: 'DFS',
    dijkstra: 'Dijkstra',
    bellman_ford: 'Bellman–Ford',
    floyd_warshall: 'Floyd–Warshall',
    kruskal: 'Kruskal',
    prim: 'Prim',
    hamilton: 'Hamilton Backtracking',
  },

  semanticLegend: [
    { key: 'default', label: 'Bình thường (xám, nét mảnh)' },
    { key: 'active', label: 'Đang xét (cam, nét đậm)' },
    { key: 'visited', label: 'Đã thăm (xanh dương)' },
    { key: 'selected', label: 'Kết quả (xanh lá, nét đậm)' },
    { key: 'cycle', label: 'Chu trình (tím, nét đứt)' },
    { key: 'negative_cycle', label: 'Chu trình âm / Xung đột (đỏ, dấu !)' },
    { key: 'rejected', label: 'Bỏ qua / Loại (xám nhạt, nét chấm)' },
  ],

  dedupDisclaimer:
    'Quy tắc chuẩn hóa: ứng dụng loại các cạnh trùng hoàn toàn (cùng cặp đỉnh và cùng trọng số) một lần khi nạp đồ thị, bỏ khuyên không âm, từ chối khuyên âm, giữ cạnh song song khác trọng số; không biểu diễn đầy đủ đa đồ thị có nhiều cạnh cùng giá trị.',
});

export function formatNormalizationNotice(report) {
  const parts = [];
  if (report?.droppedCount) parts.push(`gộp ${report.droppedCount} cạnh trùng`);
  if (report?.removedLoopCount) parts.push(`bỏ ${report.removedLoopCount} cạnh khuyên`);
  if (report?.defaultedWeightCount) {
    parts.push(`tự gán trọng số mặc định = 1 cho ${report.defaultedWeightCount} cạnh thiếu trọng số`);
  }
  if (report?.ignoredWeightCount) {
    parts.push(`bỏ qua trọng số của ${report.ignoredWeightCount} cạnh (đồ thị không trọng số)`);
  }
  if (parts.length === 0) return '';
  if (parts.length === 1) return `Đã ${parts[0]}.`;
  return `Đã ${parts.slice(0, -1).join(', ')} và ${parts[parts.length - 1]}.`;
}

/**
 * Tạo chuỗi diễn giải tiếng Việt có tham số từ khóa sự kiện/tóm tắt.
 * Không nhúng HTML thô từ dữ liệu người dùng.
 */
export function formatMessage(key, params = {}) {
  const p = params || {};
  switch (key) {
    case 'step.init':
      return p.detail || 'Khởi tạo trạng thái ban đầu của thuật toán.';
    case 'step.done':
      return p.detail || 'Hoàn tất thuật toán.';

    // BFS
    case 'bfs.enqueue':
      return `Đưa đỉnh ${p.v} vào hàng đợi (mức ${p.level})${p.from ? ` từ đỉnh ${p.from}` : ''}.`;
    case 'bfs.visit':
      return `Lấy đỉnh ${p.v} ra khỏi hàng đợi (khoảng cách ${p.level} cạnh).`;
    case 'bfs.target_reached':
      return `Đã tới đỉnh đích ${p.target} với độ dài ngắn nhất ${p.hops} cạnh.`;
    case 'bfs.skip':
      return `Bỏ qua cạnh ${p.u} → ${p.v} vì đỉnh ${p.v} đã được thăm.`;
    case 'bfs.summary_path':
      return `BFS tìm thấy đường ít cạnh nhất từ ${p.source} đến ${p.target}: ${p.path} (${p.hops} cạnh). Lưu ý: BFS bỏ qua trọng số cạnh.`;
    case 'bfs.summary_unreachable':
      return `Không có đường đi từ đỉnh ${p.source} đến đỉnh ${p.target}.`;
    case 'bfs.summary_traversal':
      return `Thứ tự duyệt BFS từ đỉnh ${p.source}: ${p.order} (đã thăm ${p.visitedCount}/${p.n} đỉnh). Lưu ý: BFS bỏ qua trọng số cạnh.`;

    // DFS
    case 'dfs.push':
      return `Đưa đỉnh ${p.v} vào ngăn xếp duyệt${p.from ? ` từ đỉnh ${p.from}` : ''}.`;
    case 'dfs.visit':
      return `Thăm đỉnh ${p.v} ở độ sâu ${p.depth}.`;
    case 'dfs.backtrack':
      return `Quay lui khỏi đỉnh ${p.v} vì đã duyệt hết các cạnh kề.`;
    case 'dfs.cycle_found':
      return `Phát hiện chu trình khi gặp lại đỉnh ${p.v} qua cạnh ${p.u} → ${p.v}: ${p.cycle}.`;
    case 'dfs.target_reached':
      return `DFS tìm được một đường đi tới đỉnh đích ${p.target}.`;
    case 'dfs.summary_path':
      return `DFS tìm thấy một đường đi từ ${p.source} đến ${p.target}: ${p.path} (${p.hops} cạnh). Lưu ý: DFS bỏ qua trọng số và không bảo đảm đường ngắn nhất.`;
    case 'dfs.summary_cycle':
      return `Phát hiện chu trình: ${p.cycle} (${p.length} cạnh).`;
    case 'dfs.summary_no_cycle':
      return p.source !== undefined && p.source !== null && p.source !== ''
        ? `Không tìm thấy chu trình nào đi tới được từ đỉnh ${p.source} (đã duyệt ${p.visitedCount}/${p.n} đỉnh).`
        : `Đồ thị không chứa chu trình nào (đã duyệt toàn bộ ${p.n} đỉnh).`;
    case 'dfs.summary_traversal':
      return `Thứ tự duyệt DFS từ đỉnh ${p.source}: ${p.order} (đã thăm ${p.visitedCount}/${p.n} đỉnh). Lưu ý: DFS bỏ qua trọng số cạnh.`;

    // Dijkstra
    case 'dijkstra.pop':
      return `Chốt đỉnh ${p.u} với khoảng cách nhỏ nhất hiện tại dist[${p.u}] = ${p.dist}.`;
    case 'dijkstra.stale':
      return `Bỏ qua bản ghi cũ trong heap của đỉnh ${p.u} (giá trị ${p.cand} > dist[${p.u}] = ${p.dist}).`;
    case 'dijkstra.relax':
      return `Cập nhật dist[${p.v}] = ${p.newDist} qua cạnh ${p.u} → ${p.v} (trọng số ${p.w}, cũ: ${p.oldDist}).`;
    case 'dijkstra.no_relax':
      return `Xét cạnh ${p.u} → ${p.v} (w = ${p.w}): không cải thiện dist[${p.v}] = ${p.dist}.`;
    case 'dijkstra.summary_path':
      return `Dijkstra tìm được đường đi ngắn nhất ${p.source} → ${p.target}: ${p.path}, tổng chi phí = ${p.cost}.`;
    case 'dijkstra.summary_all':
      return `Dijkstra hoàn tất tính khoảng cách ngắn nhất từ nguồn ${p.source} đến ${p.reachable}/${p.n} đỉnh tới được.`;
    case 'dijkstra.summary_unreachable':
      return `Không có đường đi từ ${p.source} đến ${p.target}.`;

    // Bellman-Ford
    case 'bf.round':
      return `Bắt đầu lượt relax thứ ${p.round}/${p.totalRounds}.`;
    case 'bf.relax':
      return `Lượt ${p.round}: cập nhật dist[${p.v}] = ${p.newDist} qua cạnh ${p.u} → ${p.v} (w = ${p.w}, cũ: ${p.oldDist}).`;
    case 'bf.early_stop':
      return `Lượt ${p.round} không còn cạnh nào cải thiện khoảng cách → dừng sớm vòng lặp chính.`;
    case 'bf.neg_detect':
      return `Lượt kiểm tra thứ n: cạnh ${p.u} → ${p.v} (w = ${p.w}) vẫn giảm được dist[${p.v}] → phát hiện chu trình âm!`;
    case 'bf.neg_propagate':
      return `Đánh dấu đỉnh ${p.v} nằm trong vùng bị ảnh hưởng bởi chu trình âm (khoảng cách tiến tới -∞).`;
    case 'bf.summary_path':
      return `Bellman-Ford tìm thấy đường đi ngắn nhất ${p.source} → ${p.target}: ${p.path}, tổng chi phí = ${p.cost}.${p.extraNote || ''}`;
    case 'bf.summary_neg_target':
      return `Không tồn tại khoảng cách hữu hạn từ ${p.source} đến ${p.target} vì đích nằm trong vùng ảnh hưởng chu trình âm${p.cycle ? ` (chứng cứ: ${p.cycle})` : ''}.`;
    case 'bf.summary_neg_all':
      return `Phát hiện chu trình âm tới được từ nguồn ${p.source} (ảnh hưởng ${p.affectedCount} đỉnh${p.cycle ? `, chứng cứ: ${p.cycle}` : ''}). Các đỉnh ngoài vùng ảnh hưởng vẫn có khoảng cách hữu hạn.`;
    case 'bf.summary_all':
      return `Bellman-Ford hoàn tất từ nguồn ${p.source}: không có chu trình âm tới được từ nguồn; tới được ${p.reachable}/${p.n} đỉnh.`;

    // Floyd-Warshall
    case 'fw.pivot':
      return `Xét đỉnh trung gian k = ${p.k} (${p.k}/${p.n}).`;
    case 'fw.relax':
      return `Cập nhật D[${p.i}][${p.j}] = ${p.newDist} đi qua trung gian k = ${p.k} (cũ: ${p.oldDist}).`;
    case 'fw.neg_diag':
      return `Phát hiện D[${p.k}][${p.k}] = ${p.diag} < 0 → đỉnh ${p.k} nằm trên chu trình âm!`;
    case 'fw.summary_ok':
      return `Floyd–Warshall hoàn tất cho mọi cặp đỉnh (${p.n}×${p.n}): không có chu trình âm. Nhấn vào một ô trong ma trận bên dưới để xem đường đi ngắn nhất.`;
    case 'fw.summary_neg':
      return `Floyd–Warshall phát hiện ${p.negVertexCount} đỉnh nằm trên chu trình âm (${p.affectedPairs} cặp đỉnh có khoảng cách tiến tới -∞). Nhấn vào các ô hữu hạn trong ma trận để xem đường đi.`;

    // Kruskal
    case 'kruskal.skip_loop':
      return `Bỏ qua cạnh khuyên (${p.u}, ${p.u}) vì cạnh khuyên không thuộc cây khung.`;
    case 'kruskal.pick':
      return `Chọn cạnh (${p.u}, ${p.v}) trọng số ${p.w} vào cây/rừng khung (nối 2 thành phần rời nhau).`;
    case 'kruskal.skip_cycle':
      return `Loại cạnh (${p.u}, ${p.v}) trọng số ${p.w} vì hai đầu mút đã cùng tập DSU (tạo chu trình).`;
    case 'kruskal.summary':
      return p.treeCount === 1
        ? `Kruskal tìm được cây khung nhỏ nhất gồm ${p.edgeCount} cạnh, tổng trọng số = ${p.totalCost}.`
        : `Đồ thị không liên thông: Kruskal tìm được rừng khung nhỏ nhất gồm ${p.treeCount} cây (tính cả đỉnh cô lập), ${p.edgeCount} cạnh, tổng trọng số = ${p.totalCost}.`;

    // Prim
    case 'prim.start_comp':
      return `Bắt đầu dựng cây khung từ đỉnh ${p.start} (thành phần thứ ${p.compIndex}).`;
    case 'prim.pick':
      return `Nối đỉnh ${p.v} vào cây khung qua cạnh (${p.u}, ${p.v}) trọng số ${p.w}.`;
    case 'prim.skip':
      return `Bỏ qua cạnh ứng viên (${p.u}, ${p.v}) trọng số ${p.w} vì đỉnh ${p.v} đã thuộc cây khung.`;
    case 'prim.skip_loop':
      return `Bỏ qua cạnh khuyên (${p.u}, ${p.u}) vì không thuộc cây khung.`;
    case 'prim.summary':
      return p.treeCount === 1
        ? `Prim tìm được cây khung nhỏ nhất gồm ${p.edgeCount} cạnh, tổng trọng số = ${p.totalCost}.`
        : `Đồ thị không liên thông: Prim tìm được rừng khung nhỏ nhất gồm ${p.treeCount} cây (tính cả đỉnh cô lập), ${p.edgeCount} cạnh, tổng trọng số = ${p.totalCost}.`;

    // Hamilton
    case 'ham.try':
      return `Thử đi tới đỉnh ${p.v} (độ dài đường thử: ${p.depth}/${p.n}).`;
    case 'ham.backtrack':
      return `Quay lui khỏi đỉnh ${p.v}, tìm nhánh khác.`;
    case 'ham.found':
      return `Đóng chu trình Hamilton thành công từ ${p.last} về ${p.start}: ${p.cycle}.`;
    case 'ham.summary_found':
      return `Tìm thấy chu trình Hamilton: ${p.cycle} (sau ${p.states} trạng thái tìm kiếm).`;
    case 'ham.summary_none':
      return `Không tồn tại chu trình Hamilton (đã duyệt đầy đủ ${p.states} trạng thái).`;
    case 'ham.summary_limit':
      return `Chưa xác định được vì chạm giới hạn ngân sách (${p.reason}; đã duyệt ${p.states} trạng thái). Không kết luận là "không tồn tại".`;

    // Validation / errors
    case 'err.numeric_range':
      return `Phép tính vượt miền số nguyên an toàn cho phép (${p.detail || 'overflow'}). Dừng thuật toán thay vì trả kết quả sai.`;
    case 'err.dijkstra_negative':
      return 'Dijkstra không áp dụng được khi đồ thị có cạnh trọng số âm. Hãy dùng đồ thị có trọng số không âm.';
    case 'err.mst_directed':
      return 'Kruskal / Prim chỉ áp dụng cho đồ thị vô hướng. Hãy chuyển loại đồ thị sang "Vô hướng".';
    case 'err.hamilton_small_undirected':
      return 'Chu trình Hamilton trên đồ thị vô hướng yêu cầu ít nhất 3 đỉnh.';
    case 'err.hamilton_small_directed':
      return 'Chu trình Hamilton trên đồ thị có hướng yêu cầu ít nhất 2 đỉnh (có hai cung ngược chiều).';
    case 'err.dfs_target_required':
      return 'Chế độ tìm đường DFS yêu cầu đỉnh đích.';
    case 'err.invalid_vertex':
      return `Tham số đỉnh không hợp lệ (cần từ 1 đến ${p.n}).`;
    case 'err.empty_graph':
      return 'Đồ thị phải có ít nhất 1 đỉnh.';

    default:
      return p.fallback || key;
  }
}
