function createMulberry32(seed) {
  let state = (Number(seed) || 42) >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Sinh đồ thị mẫu/benchmark theo cấu trúc chuẩn `n m` và danh sách cạnh.
 */
export function generateSampleGraph({
  type = 'random_sparse',
  n = 10,
  directed = false,
  weighted = true,
  minWeight = 1,
  maxWeight = 20,
  seed = 42,
} = {}) {
  const safeN = Math.max(2, Math.min(100_000, Math.trunc(n)));
  const rand = createMulberry32(seed);
  const pickWeight = () => {
    const span = Math.max(1, maxWeight - minWeight + 1);
    return Math.floor(rand() * span) + minWeight;
  };

  const edgeSet = new Set();
  const edges = [];
  const addEdge = (u, v, w) => {
    if (u === v) return false;
    const key = effDirected ? `${u}>${v}` : `${Math.min(u, v)}-${Math.max(u, v)}`;
    if (edgeSet.has(key)) return false;
    edgeSet.add(key);
    edges.push(effWeighted ? `${u} ${v} ${w}` : `${u} ${v}`);
    return true;
  };

  let effDirected = directed;
  let effWeighted = weighted;

  if (type === 'tree') {
    effDirected = false;
    for (let v = 2; v <= safeN; v++) {
      const p = Math.floor(rand() * (v - 1)) + 1;
      addEdge(p, v, pickWeight());
    }
  } else if (type === 'grid') {
    const cols = Math.max(2, Math.ceil(Math.sqrt(safeN)));
    for (let idx = 0; idx < safeN; idx++) {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const u = idx + 1;
      if (c + 1 < cols && idx + 1 < safeN) addEdge(u, u + 1, pickWeight());
      if (r + 1 < Math.ceil(safeN / cols) && idx + cols < safeN) addEdge(u, u + cols, pickWeight());
    }
  } else if (type === 'dag' || type === 'negative_weight_dag') {
    effDirected = true;
    if (type === 'negative_weight_dag') effWeighted = true;
    const targetM = Math.min(safeN * 3, Math.floor((safeN * (safeN - 1)) / 2));
    for (let v = 2; v <= safeN; v++) {
      const p = Math.floor(rand() * (v - 1)) + 1;
      const w = type === 'negative_weight_dag' ? Math.floor(rand() * 15) - 5 : pickWeight();
      addEdge(p, v, w);
    }
    let attempts = 0;
    while (edges.length < targetM && attempts < targetM * 5) {
      attempts += 1;
      const a = Math.floor(rand() * safeN) + 1;
      const b = Math.floor(rand() * safeN) + 1;
      if (a < b) {
        const w = type === 'negative_weight_dag' ? Math.floor(rand() * 15) - 5 : pickWeight();
        addEdge(a, b, w);
      }
    }
  } else {
    const maxPossible = directed ? safeN * (safeN - 1) : Math.floor((safeN * (safeN - 1)) / 2);
    const desired =
      type === 'random_dense'
        ? Math.min(maxPossible, Math.max(safeN, Math.floor(safeN * Math.min(safeN - 1, 8))))
        : Math.min(maxPossible, Math.max(safeN - 1, safeN * 2));
    // Đảm bảo liên thông cơ bản trước
    for (let v = 2; v <= safeN && edges.length < desired; v++) {
      const p = Math.floor(rand() * (v - 1)) + 1;
      addEdge(p, v, pickWeight());
    }
    let attempts = 0;
    while (edges.length < desired && attempts < desired * 6) {
      attempts += 1;
      const u = Math.floor(rand() * safeN) + 1;
      const v = Math.floor(rand() * safeN) + 1;
      addEdge(u, v, pickWeight());
    }
  }

  return {
    n: safeN,
    m: edges.length,
    directed: effDirected,
    weighted: effWeighted,
    rawInput: `${safeN} ${edges.length}\n${edges.join('\n')}`,
  };
}
