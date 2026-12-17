import { SERVER_LIMITS } from './limits.js';
import { formatWeightUnits, safeAddUnits } from './graph/fixedPoint.js';
import { DisjointSet, MinHeap } from './graph/dataStructures.js';

/**
 * Ước lượng bộ nhớ TypedArray (ArrayBuffer ngoài V8 heap) trước khi cấp phát CSR.
 * @param {number} n
 * @param {number} m
 * @param {boolean} directed
 */
export function estimateCompactGraphBytes(n, m, directed) {
  const safeN = Math.max(0, Number(n) || 0);
  const safeM = Math.max(0, Number(m) || 0);
  const arcCount = directed ? safeM : safeM * 2;
  const headBytes = (safeN + 2) * 4; // Int32Array
  const toBytes = arcCount * 4; // Int32Array
  const weightBytes = arcCount * 8; // Float64Array
  const edgeIdxBytes = arcCount * 4; // Int32Array
  const edgeTableBytes = safeM * 16; // edgeU (4) + edgeV (4) + edgeWeight (8)
  const totalBytes = headBytes + toBytes + weightBytes + edgeIdxBytes + edgeTableBytes;
  return { totalBytes, arcCount };
}

/**
 * Kiểm tra ngân sách ArrayBuffer trước khi cấp phát mảng CSR cho đồ thị lớn.
 */
export function assertArrayBufferBudget(
  n,
  m,
  directed,
  maxBytes = SERVER_LIMITS.MAX_ARRAYBUFFER_BYTES
) {
  if (!Number.isInteger(n) || n < 1 || !Number.isInteger(m) || m < 0) {
    throw new RangeError('Thông số (n, m) không hợp lệ để cấp phát bộ nhớ đồ thị');
  }
  const { totalBytes, arcCount } = estimateCompactGraphBytes(n, m, directed);
  if (!Number.isFinite(totalBytes) || totalBytes > maxBytes) {
    const mb = (totalBytes / (1024 * 1024)).toFixed(1);
    const limitMb = (maxBytes / (1024 * 1024)).toFixed(1);
    throw new RangeError(
      `Đồ thị vượt ngân sách bộ nhớ TypedArray (${mb} MiB > ${limitMb} MiB) cho (n=${n}, m=${m})`
    );
  }
  return { totalBytes, arcCount };
}

function assertVertex(v, n, label = 'vertex') {
  if (!Number.isInteger(v) || v < 1 || v > n) {
    throw new RangeError(`${label} (${v}) phải là số nguyên trong [1, ${n}]`);
  }
}

export function formatStableEdgeKeyFromParts(directed, weighted, u, v, weightUnits) {
  const pair = directed ? `${u}>${v}` : `${Math.min(u, v)}-${Math.max(u, v)}`;
  return weighted ? `${pair}:${weightUnits}` : pair;
}

/**
 * Dựng biểu diễn CSR (Compressed Sparse Row) dùng TypedArray từ tập cạnh chuẩn tắc đã sắp theo (u, v, weightUnits).
 * @param {{ n: number, directed: boolean, weighted: boolean, edges: Array<{ u: number, v: number, weightUnits: number }> }} graph
 */
export function buildCompactGraph(graph, maxBytes = SERVER_LIMITS.MAX_ARRAYBUFFER_BYTES) {
  const n = graph.n;
  const directed = Boolean(graph.directed);
  const weighted = Boolean(graph.weighted);
  const edges = graph.edges;
  const m = edges.length;

  const { totalBytes, arcCount } = assertArrayBufferBudget(n, m, directed, maxBytes);

  const edgeU = new Int32Array(m);
  const edgeV = new Int32Array(m);
  const edgeWeight = new Float64Array(m);
  const deg = new Int32Array(n + 1);

  for (let i = 0; i < m; i++) {
    const e = edges[i];
    assertVertex(e.u, n, 'edge.u');
    assertVertex(e.v, n, 'edge.v');
    edgeU[i] = e.u;
    edgeV[i] = e.v;
    edgeWeight[i] = e.weightUnits;
    deg[e.u] += 1;
    if (!directed) deg[e.v] += 1;
  }

  const head = new Int32Array(n + 2);
  for (let u = 1; u <= n; u++) {
    head[u + 1] = head[u] + deg[u];
  }

  const cursor = head.slice();
  const to = new Int32Array(arcCount);
  const weightUnits = new Float64Array(arcCount);
  const edgeIndex = new Int32Array(arcCount);

  for (let i = 0; i < m; i++) {
    const u = edgeU[i];
    const v = edgeV[i];
    const w = edgeWeight[i];

    const p1 = cursor[u]++;
    to[p1] = v;
    weightUnits[p1] = w;
    edgeIndex[p1] = i;

    if (!directed) {
      const p2 = cursor[v]++;
      to[p2] = u;
      weightUnits[p2] = w;
      edgeIndex[p2] = i;
    }
  }

  // Sắp từng đoạn kề của đỉnh u tăng dần theo (to, weightUnits) để giữ tính xác định
  const idxBuf = [];
  for (let u = 1; u <= n; u++) {
    const start = head[u];
    const end = head[u + 1];
    const len = end - start;
    if (len <= 1) continue;

    idxBuf.length = len;
    for (let k = 0; k < len; k++) idxBuf[k] = start + k;
    idxBuf.sort((a, b) => to[a] - to[b] || weightUnits[a] - weightUnits[b]);

    const tmpTo = new Int32Array(len);
    const tmpW = new Float64Array(len);
    const tmpEi = new Int32Array(len);
    for (let k = 0; k < len; k++) {
      const src = idxBuf[k];
      tmpTo[k] = to[src];
      tmpW[k] = weightUnits[src];
      tmpEi[k] = edgeIndex[src];
    }
    to.set(tmpTo, start);
    weightUnits.set(tmpW, start);
    edgeIndex.set(tmpEi, start);
  }

  const hasNegativeEdge = Boolean(graph.hasNegativeEdge || edgeWeight.some((w) => w < 0));

  return {
    n,
    m,
    directed,
    weighted,
    hasNegativeEdge,
    estimatedBytes: totalBytes,
    head,
    to,
    weightUnits,
    edgeIndex,
    edgeU,
    edgeV,
    edgeWeight,
  };
}

function edgeKey(csr, idx) {
  return formatStableEdgeKeyFromParts(
    csr.directed,
    csr.weighted,
    csr.edgeU[idx],
    csr.edgeV[idx],
    csr.edgeWeight[idx]
  );
}

/**
 * Chạy các thuật toán đồ thị tuyến tính / logarit trực tiếp trên cấu trúc CSR TypedArray (không cấp phát object cạnh).
 */
export function runCompactAlgorithm(csr, algorithmId, params = {}) {
  const n = csr.n;
  if (algorithmId === 'bfs') {
    const source = Number(params.source ?? 1);
    assertVertex(source, n, 'source');
    const hasTarget = params.target !== undefined && params.target !== null && params.target !== '';
    const target = hasTarget ? Number(params.target) : null;
    if (hasTarget) assertVertex(target, n, 'target');

    if (hasTarget && source === target) {
      return {
        status: 'FOUND',
        algorithmId: 'bfs',
        params: { source, target },
        edgeCountAfterDedup: csr.m,
        pathVertices: [source],
        pathEdgeIds: [],
        hops: 0,
        visitedVertices: [source],
        summaryKey: 'bfs.summary_path',
        summaryParams: { source, target, path: String(source), hops: 0 },
        complexity: 'O(n + m)',
        focusResult: true,
      };
    }

    const visited = new Uint8Array(n + 1);
    const level = new Int32Array(n + 1).fill(-1);
    const parentVertex = new Int32Array(n + 1);
    const parentEdgeIdx = new Int32Array(n + 1).fill(-1);
    const queue = new Int32Array(n);
    let headIdx = 0;
    let tailIdx = 0;

    visited[source] = 1;
    level[source] = 0;
    queue[tailIdx++] = source;
    const order = [];
    let foundTarget = false;

    while (headIdx < tailIdx && !foundTarget) {
      const u = queue[headIdx++];
      order.push(u);
      const start = csr.head[u];
      const end = csr.head[u + 1];
      for (let i = start; i < end; i++) {
        const v = csr.to[i];
        if (!visited[v]) {
          visited[v] = 1;
          level[v] = level[u] + 1;
          parentVertex[v] = u;
          parentEdgeIdx[v] = csr.edgeIndex[i];
          queue[tailIdx++] = v;
          if (hasTarget && v === target) {
            foundTarget = true;
            break;
          }
        }
      }
    }

    if (hasTarget) {
      if (!visited[target]) {
        return {
          status: 'UNREACHABLE',
          algorithmId: 'bfs',
          params: { source, target },
          edgeCountAfterDedup: csr.m,
          visitedVertices: order,
          summaryKey: 'bfs.summary_unreachable',
          summaryParams: { source, target },
          complexity: 'O(n + m)',
          focusResult: false,
        };
      }
      const pathVertices = [];
      const pathEdgeIds = [];
      let cur = target;
      while (cur !== 0) {
        pathVertices.push(cur);
        if (cur === source) break;
        pathEdgeIds.push(edgeKey(csr, parentEdgeIdx[cur]));
        cur = parentVertex[cur];
      }
      pathVertices.reverse();
      pathEdgeIds.reverse();
      return {
        status: 'FOUND',
        algorithmId: 'bfs',
        params: { source, target },
        edgeCountAfterDedup: csr.m,
        pathVertices,
        pathEdgeIds,
        hops: level[target],
        visitedVertices: order,
        summaryKey: 'bfs.summary_path',
        summaryParams: {
          source,
          target,
          path: pathVertices.join(' → '),
          hops: level[target],
        },
        complexity: 'O(n + m)',
        focusResult: true,
      };
    }

    const parentEdgeIds = new Array(n + 1).fill(null);
    for (let v = 1; v <= n; v++) {
      if (parentEdgeIdx[v] >= 0) {
        parentEdgeIds[v] = edgeKey(csr, parentEdgeIdx[v]);
      }
    }

    return {
      status: 'FOUND',
      algorithmId: 'bfs',
      params: { source },
      edgeCountAfterDedup: csr.m,
      order,
      visitedVertices: order,
      parentTree: {
        n,
        source,
        level: Array.from(level),
        parentVertex: Array.from(parentVertex),
        parentEdgeIds,
      },
      summaryKey: 'bfs.summary_traversal',
      summaryParams: {
        source,
        order: order.join(' → '),
        visitedCount: order.length,
        n,
      },
      complexity: 'O(n + m)',
      focusResult: false,
    };
  }

  if (algorithmId === 'dijkstra') {
    const hasNeg = csr.hasNegativeEdge ?? Boolean(csr.edgeWeight?.some((w) => w < 0));
    if (hasNeg) {
      throw new Error('err.dijkstra_negative');
    }
    const source = Number(params.source ?? 1);
    assertVertex(source, n, 'source');
    const hasTarget = params.target !== undefined && params.target !== null && params.target !== '';
    const target = hasTarget ? Number(params.target) : null;
    if (hasTarget) assertVertex(target, n, 'target');

    if (hasTarget && source === target) {
      return {
        status: 'FOUND',
        algorithmId: 'dijkstra',
        params: { source, target },
        edgeCountAfterDedup: csr.m,
        pathVertices: [source],
        pathEdgeIds: [],
        totalWeightUnits: 0,
        totalWeightLabel: '0',
        visitedVertices: [source],
        summaryKey: 'dijkstra.summary_path',
        summaryParams: { source, target, path: String(source), cost: '0' },
        complexity: 'O((n + m) log m) [lazy heap]',
        focusResult: true,
      };
    }

    const dist = new Array(n + 1).fill(null);
    const finalized = new Uint8Array(n + 1);
    const parentVertex = new Int32Array(n + 1);
    const parentEdgeIdx = new Int32Array(n + 1).fill(-1);
    const settledOrder = [];

    dist[source] = 0;
    const heap = new MinHeap((a, b) => a.dist - b.dist || a.v - b.v);
    heap.push({ dist: 0, v: source });

    while (!heap.isEmpty()) {
      const top = heap.pop();
      const u = top.v;
      if (finalized[u] || top.dist !== dist[u]) continue;
      finalized[u] = 1;
      settledOrder.push(u);
      if (hasTarget && u === target) break;

      const start = csr.head[u];
      const end = csr.head[u + 1];
      for (let i = start; i < end; i++) {
        const v = csr.to[i];
        if (finalized[v]) continue;
        const addRes = safeAddUnits(dist[u], csr.weightUnits[i]);
        if (!addRes.ok) {
          return {
            status: 'NUMERIC_RANGE',
            algorithmId: 'dijkstra',
            params: { source, target },
            edgeCountAfterDedup: csr.m,
            summaryKey: 'err.numeric_range',
            summaryParams: { detail: `${u} -> ${v}` },
            complexity: 'O((n + m) log m) [lazy heap]',
          };
        }
        const cand = addRes.value;
        if (dist[v] === null || cand < dist[v]) {
          dist[v] = cand;
          parentVertex[v] = u;
          parentEdgeIdx[v] = csr.edgeIndex[i];
          heap.push({ dist: cand, v });
        }
      }
    }

    if (hasTarget) {
      if (dist[target] === null) {
        return {
          status: 'UNREACHABLE',
          algorithmId: 'dijkstra',
          params: { source, target },
          edgeCountAfterDedup: csr.m,
          distUnits: dist,
          visitedVertices: settledOrder,
          summaryKey: 'dijkstra.summary_unreachable',
          summaryParams: { source, target },
          complexity: 'O((n + m) log m) [lazy heap]',
          focusResult: false,
        };
      }
      const pathVertices = [];
      const pathEdgeIds = [];
      let cur = target;
      while (cur !== 0) {
        pathVertices.push(cur);
        if (cur === source) break;
        pathEdgeIds.push(edgeKey(csr, parentEdgeIdx[cur]));
        cur = parentVertex[cur];
      }
      pathVertices.reverse();
      pathEdgeIds.reverse();
      const costLabel = formatWeightUnits(dist[target]);
      return {
        status: 'FOUND',
        algorithmId: 'dijkstra',
        params: { source, target },
        edgeCountAfterDedup: csr.m,
        distUnits: dist,
        pathVertices,
        pathEdgeIds,
        totalWeightUnits: dist[target],
        totalWeightLabel: costLabel,
        visitedVertices: settledOrder,
        summaryKey: 'dijkstra.summary_path',
        summaryParams: {
          source,
          target,
          path: pathVertices.join(' → '),
          cost: costLabel,
        },
        complexity: 'O((n + m) log m) [lazy heap]',
        focusResult: true,
      };
    }

    const reachableCount = dist.slice(1).filter((d) => d !== null).length;
    const parentEdgeIds = new Array(n + 1).fill(null);
    for (let v = 1; v <= n; v++) {
      if (parentEdgeIdx[v] >= 0) {
        parentEdgeIds[v] = edgeKey(csr, parentEdgeIdx[v]);
      }
    }

    return {
      status: 'FOUND',
      algorithmId: 'dijkstra',
      params: { source },
      edgeCountAfterDedup: csr.m,
      distUnits: dist,
      visitedVertices: settledOrder,
      parentTree: {
        n,
        source,
        parentVertex: Array.from(parentVertex),
        parentEdgeIds,
      },
      summaryKey: 'dijkstra.summary_all',
      summaryParams: { source, reachable: reachableCount, n },
      complexity: 'O((n + m) log m) [lazy heap]',
      focusResult: false,
    };
  }

  if (algorithmId === 'kruskal') {
    if (csr.directed) {
      throw new Error('err.mst_directed');
    }
    const order = new Int32Array(csr.m);
    for (let i = 0; i < csr.m; i++) order[i] = i;
    order.sort((a, b) => {
      if (csr.edgeWeight[a] !== csr.edgeWeight[b]) return csr.edgeWeight[a] - csr.edgeWeight[b];
      const aMin = Math.min(csr.edgeU[a], csr.edgeV[a]);
      const bMin = Math.min(csr.edgeU[b], csr.edgeV[b]);
      if (aMin !== bMin) return aMin - bMin;
      return Math.max(csr.edgeU[a], csr.edgeV[a]) - Math.max(csr.edgeU[b], csr.edgeV[b]);
    });

    const dsu = new DisjointSet(n);
    const treeEdgeIds = [];
    const vertexSet = new Set();
    let totalWeightUnits = 0;

    for (let k = 0; k < csr.m; k++) {
      const idx = order[k];
      const u = csr.edgeU[idx];
      const v = csr.edgeV[idx];
      if (u === v) continue;
      if (dsu.union(u, v)) {
        const addRes = safeAddUnits(totalWeightUnits, csr.edgeWeight[idx]);
        if (!addRes.ok) {
          return {
            status: 'NUMERIC_RANGE',
            algorithmId: 'kruskal',
            params,
            edgeCountAfterDedup: csr.m,
            summaryKey: 'err.numeric_range',
            summaryParams: { detail: 'tổng trọng số cây khung' },
            complexity: 'O(n + m log m) [DSU]',
          };
        }
        totalWeightUnits = addRes.value;
        treeEdgeIds.push(edgeKey(csr, idx));
        vertexSet.add(u);
        vertexSet.add(v);
        if (treeEdgeIds.length === n - 1) break;
      }
    }

    const treeCount = n - treeEdgeIds.length;
    const totalCostLabel = formatWeightUnits(totalWeightUnits);
    return {
      status: 'FOUND',
      algorithmId: 'kruskal',
      params,
      edgeCountAfterDedup: csr.m,
      treeEdgeIds,
      treeVertices: Array.from(vertexSet),
      treeCount,
      totalWeightUnits,
      totalWeightLabel: totalCostLabel,
      summaryKey: 'kruskal.summary',
      summaryParams: {
        treeCount,
        edgeCount: treeEdgeIds.length,
        totalCost: totalCostLabel,
      },
      complexity: 'O(n + m log m) [DSU]',
      focusResult: true,
    };
  }

  throw new Error(`runCompactAlgorithm chưa hỗ trợ "${algorithmId}"`);
}
