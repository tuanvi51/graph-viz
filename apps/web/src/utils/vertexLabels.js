const SINGLE_VERTEX_PARAM_KEYS = [
  'v',
  'u',
  'from',
  'source',
  'target',
  'start',
  'last',
  'k',
  'i',
  'j',
];

const SEQUENCE_VERTEX_PARAM_KEYS = ['path', 'order', 'cycle'];

/**
 * Định dạng ID đỉnh nội bộ (1..n) thành nhãn hiển thị gốc nếu có.
 */
export function formatVertexLabel(id, displayLabels) {
  if (id === null || id === undefined) return '';
  if (displayLabels && Object.prototype.hasOwnProperty.call(displayLabels, id)) {
    const label = displayLabels[id];
    if (label !== null && label !== undefined) return String(label);
  }
  return String(id);
}

/**
 * Chuẩn hóa tham số thông điệp (textParams/summaryParams) để thay ID đỉnh nội bộ bằng displayLabels.
 */
export function formatMessageParams(params, displayLabels) {
  if (!params || !displayLabels) return params;
  const next = { ...params };
  for (const key of SINGLE_VERTEX_PARAM_KEYS) {
    if (next[key] !== undefined && next[key] !== null && next[key] !== '') {
      next[key] = formatVertexLabel(next[key], displayLabels);
    }
  }
  for (const key of SEQUENCE_VERTEX_PARAM_KEYS) {
    if (typeof next[key] === 'string' && next[key].length > 0) {
      next[key] = next[key]
        .split(' → ')
        .map((token) => formatVertexLabel(token.trim(), displayLabels))
        .join(' → ');
    }
  }
  if (typeof next.detail === 'string' && next.detail.length > 0) {
    next.detail = next.detail
      .replace(
        /^(Khởi tạo (?:Dijkstra|Bellman-Ford) từ nguồn )(\d+)(: dist\[)(\d+)(\] = 0\.)$/,
        (_, p1, id1, p2, id2, p3) =>
          `${p1}${formatVertexLabel(id1, displayLabels)}${p2}${formatVertexLabel(id2, displayLabels)}${p3}`
      )
      .replace(
        /^(\d+) -> (\d+)$/,
        (_, u, v) =>
          `${formatVertexLabel(u, displayLabels)} -> ${formatVertexLabel(v, displayLabels)}`
      )
      .replace(
        /^D\[(\d+)\]\[(\d+)\]$/,
        (_, i, j) =>
          `D[${formatVertexLabel(i, displayLabels)}][${formatVertexLabel(j, displayLabels)}]`
      );
  }
  return next;
}

/**
 * Kiểm tra và ánh xạ giá trị đỉnh người dùng nhập sang ID nội bộ 1..n.
 * Khi có displayLabels, chỉ khớp chính xác nhãn (trimmed); chỉ fallback về số nguyên 1..n khi !displayLabels.
 */
export function resolveVertexInput(rawValue, n, displayLabels) {
  if (rawValue === null || rawValue === undefined) {
    return { ok: false, reason: 'Vui lòng nhập đỉnh.' };
  }
  const trimmed = String(rawValue).trim();
  if (!trimmed) {
    return { ok: false, reason: 'Vui lòng nhập đỉnh.' };
  }
  if (!Number.isInteger(n) || n < 1) {
    return { ok: false, reason: 'Đồ thị không có đỉnh hợp lệ.' };
  }

  if (displayLabels) {
    for (let id = 1; id <= n; id++) {
      const label = displayLabels[id];
      if (label !== null && label !== undefined && String(label).trim() === trimmed) {
        return { ok: true, id };
      }
    }
    return { ok: false, reason: `Không tìm thấy đỉnh "${trimmed}" trong đồ thị.` };
  }

  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, reason: `Đỉnh phải là số nguyên từ 1 đến ${n}.` };
  }
  const id = Number(trimmed);
  if (!Number.isInteger(id) || id < 1 || id > n) {
    return { ok: false, reason: `Đỉnh phải nằm trong khoảng từ 1 đến ${n}.` };
  }
  return { ok: true, id };
}

/**
 * Ràng buộc tham số source/target vào phạm vi 1..n khi kích thước đồ thị thay đổi.
 */
export function clampParamsToGraph(params = {}, n = 1) {
  const safeN = Number.isInteger(n) && n >= 1 ? n : 1;
  const rawSource = params?.source;
  const parsedSource =
    rawSource === '' || rawSource === null || rawSource === undefined ? NaN : Number(rawSource);
  const source =
    Number.isInteger(parsedSource) && parsedSource >= 1 && parsedSource <= safeN
      ? parsedSource
      : 1;

  const rawTarget = params?.target;
  const parsedTarget =
    rawTarget === '' || rawTarget === null || rawTarget === undefined ? NaN : Number(rawTarget);
  const target =
    Number.isInteger(parsedTarget) && parsedTarget >= 1 && parsedTarget <= safeN
      ? parsedTarget
      : '';

  const dfsMode = ['cycle', 'path', 'traversal'].includes(params?.dfsMode)
    ? params.dfsMode
    : 'cycle';

  return { source, target, dfsMode };
}

function parseOptionalVertexParam(rawValue, zeroIndexed, fallback) {
  if (rawValue === undefined || rawValue === null) return fallback;
  const trimmed = String(rawValue).trim();
  if (trimmed === '') return fallback;
  if (zeroIndexed && /^-?\d+$/.test(trimmed)) {
    return Number(trimmed) + 1;
  }
  if (/^[1-9]\d*$/.test(trimmed)) {
    const asNum = Number(trimmed);
    if (Number.isSafeInteger(asNum) && asNum <= 100_000) {
      return asNum;
    }
  }
  return trimmed;
}

/**
 * Lọc và chuẩn hóa tham số theo từng thuật toán trước khi chạy hoặc gửi lên server.
 * Chỉ dịch +1 khi zeroIndexed=true và giá trị là số nguyên không rỗng; không bao giờ dịch target rỗng.
 */
export function buildEffectiveAlgoParams(algorithmId, params = {}, options = {}) {
  const zeroIndexed = Boolean(options?.zeroIndexed);

  if (algorithmId === 'kruskal' || algorithmId === 'floyd_warshall') {
    return {};
  }

  const source = parseOptionalVertexParam(params?.source, zeroIndexed, 1);
  const target = parseOptionalVertexParam(params?.target, zeroIndexed, undefined);
  const hasTarget = target !== undefined;

  if (algorithmId === 'prim' || algorithmId === 'hamilton') {
    return { source };
  }

  if (algorithmId === 'dfs') {
    const mode = params?.dfsMode || (hasTarget ? 'path' : 'cycle');
    if (mode === 'cycle') {
      return { dfsMode: 'cycle' };
    }
    if (mode === 'traversal') {
      return { dfsMode: 'traversal', source };
    }
    return hasTarget ? { dfsMode: 'path', source, target } : { dfsMode: 'path', source };
  }

  return hasTarget ? { source, target } : { source };
}
