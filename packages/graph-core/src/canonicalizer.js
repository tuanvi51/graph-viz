import { ALGO_VERSIONS, LIMITS } from './limits.js';
import { sha256Hex } from './hash.js';
import { formatWeightUnits } from './graph/fixedPoint.js';
import { buildCanonicalEdgeKey } from './graph/graphParser.js';
import { resolveAlgorithmId } from './algorithms/index.js';

/**
 * Tạo khóa cạnh ổn định, độc lập với số dòng và phiên nhập.
 * @param {boolean} directed
 * @param {boolean} weighted
 * @param {number} u
 * @param {number} v
 * @param {number} weightUnits
 * @returns {string}
 */
export function buildStableEdgeKey(directed, weighted, u, v, weightUnits) {
  return buildCanonicalEdgeKey(directed, weighted, u, v, weightUnits);
}

/**
 * Chuẩn hóa đồ thị về dạng Canonical Compute Graph:
 * - Loại self-loop, đưa cạnh vô hướng về u <= v, loại trùng, sắp theo (u, v, weightUnits)
 * - Gán edge.id = stableKey (không dùng e_1, e_2... hay sourceLine)
 * - Dựng danh sách kề adj[u] sắp theo (to, weightUnits)
 * @param {{ n: number, directed: boolean, weighted: boolean, edges: Array }} graph
 */
export function canonicalizeGraph(graph) {
  if (!graph || !Number.isInteger(graph.n) || graph.n < 1) {
    throw new Error('Đồ thị không hợp lệ để chuẩn hóa (n >= 1).');
  }

  const n = graph.n;
  const directed = Boolean(graph.directed);
  const weighted = Boolean(graph.weighted);
  const weightScale = graph.weightScale ?? LIMITS.WEIGHT_SCALE;

  const seen = new Set();
  const normalizedEdges = [];

  for (const edge of graph.edges || []) {
    if (edge.u === edge.v) continue;
    const u = directed ? edge.u : Math.min(edge.u, edge.v);
    const v = directed ? edge.v : Math.max(edge.u, edge.v);
    const weightUnits = weighted ? edge.weightUnits : weightScale;
    const stableKey = buildStableEdgeKey(directed, weighted, u, v, weightUnits);

    if (seen.has(stableKey)) continue;
    seen.add(stableKey);

    normalizedEdges.push({
      id: stableKey,
      stableKey,
      u,
      v,
      weightUnits,
      weightLabel: weighted ? formatWeightUnits(weightUnits) : '1',
    });
  }

  normalizedEdges.sort(
    (a, b) => a.u - b.u || a.v - b.v || a.weightUnits - b.weightUnits
  );

  const adj = Array.from({ length: n + 1 }, () => []);
  for (const edge of normalizedEdges) {
    adj[edge.u].push({
      edgeId: edge.stableKey,
      stableKey: edge.stableKey,
      from: edge.u,
      to: edge.v,
      weightUnits: edge.weightUnits,
      weightLabel: edge.weightLabel,
      isSelfLoop: false,
    });
    if (!directed) {
      adj[edge.v].push({
        edgeId: edge.stableKey,
        stableKey: edge.stableKey,
        from: edge.v,
        to: edge.u,
        weightUnits: edge.weightUnits,
        weightLabel: edge.weightLabel,
        isSelfLoop: false,
      });
    }
  }

  for (let u = 1; u <= n; u++) {
    adj[u].sort((a, b) => a.to - b.to || a.weightUnits - b.weightUnits);
  }

  const hasNegativeEdge = weighted && normalizedEdges.some((e) => e.weightUnits < 0);

  return {
    n,
    directed,
    weighted,
    weightScale,
    edges: normalizedEdges,
    adj,
    hasNegativeEdge,
    canonical: true,
  };
}

/**
 * Biểu diễn chuỗi chuẩn tắc bất biến của đồ thị (không chứa tọa độ, màu sắc, tên file hay sourceLine).
 * @param {object} graph
 * @returns {string}
 */
export function serializeCanonicalGraph(graph) {
  const canonical = graph?.canonical ? graph : canonicalizeGraph(graph);
  const edgePart = canonical.edges
    .map((e) => (canonical.weighted ? `${e.u},${e.v},${e.weightUnits}` : `${e.u},${e.v}`))
    .join(';');
  return `v1|D${canonical.directed ? 1 : 0}|W${canonical.weighted ? 1 : 0}|N:${canonical.n}|E:${edgePart}`;
}

/**
 * Tính mã băm SHA-256 chuẩn tắc của đồ thị.
 * @param {object} graph
 * @returns {string}
 */
export function computeGraphHash(graph) {
  return sha256Hex(serializeCanonicalGraph(graph));
}

function parseOptionalVertex(value) {
  if (value === undefined || value === null || value === '') return null;
  return Number(value);
}

/**
 * Chuẩn hóa tham số hiệu lực của thuật toán (loại bỏ các trường không ảnh hưởng như fastMode).
 * @param {string} resolvedAlgorithmId
 * @param {object} params
 * @returns {{ normalizedParams: object, paramsHash: string }}
 */
export function canonicalizeAlgorithmParams(resolvedAlgorithmId, params = {}) {
  const p = params || {};
  const rawSource = parseOptionalVertex(p.source);
  const source = rawSource ?? 1;
  const target = parseOptionalVertex(p.target);
  let effective = {};

  switch (resolvedAlgorithmId) {
    case 'bfs':
    case 'dijkstra':
    case 'bellman_ford':
      effective = target !== null ? { source, target } : { source };
      break;
    case 'dfs': {
      const dfsMode = p.dfsMode || (target !== null ? 'path' : 'cycle');
      if (dfsMode === 'cycle') {
        effective = rawSource !== null ? { dfsMode: 'cycle', source: rawSource } : { dfsMode: 'cycle' };
      } else if (dfsMode === 'path') {
        effective = target !== null ? { dfsMode: 'path', source, target } : { dfsMode: 'path', source };
      } else {
        effective = { dfsMode: 'traversal', source };
      }
      break;
    }
    case 'prim':
    case 'hamilton':
      effective = { source };
      break;
    case 'floyd_warshall':
    case 'kruskal':
    default:
      effective = {};
      break;
  }

  const sortedKeys = Object.keys(effective).sort();
  const normalizedParams = {};
  for (const key of sortedKeys) {
    normalizedParams[key] = effective[key];
  }

  return {
    normalizedParams,
    paramsHash: sha256Hex(JSON.stringify(normalizedParams)),
  };
}

/**
 * Tạo khóa cache chuẩn tắc cho phép tính (hỗ trợ resolve auto_sp, scope SHARED/PRIVATE, algoVersion).
 */
export function buildCacheKey({
  scope = 'SHARED',
  ownerUserId = null,
  graphHash,
  requestedAlgorithmId,
  graphMeta,
  params = {},
  algoVersions = ALGO_VERSIONS,
}) {
  if (!graphHash) {
    throw new Error('Thiếu graphHash để tạo cacheKey.');
  }
  if (scope === 'PRIVATE' && !ownerUserId) {
    throw new Error('Phạm vi cache PRIVATE bắt buộc phải có ownerUserId.');
  }

  const resolvedAlgorithmId = resolveAlgorithmId(requestedAlgorithmId, graphMeta);
  const { normalizedParams, paramsHash } = canonicalizeAlgorithmParams(resolvedAlgorithmId, params);
  const algoVersion = algoVersions[resolvedAlgorithmId] ?? 1;
  const scopePrefix = scope === 'PRIVATE' ? `U:${ownerUserId}` : 'GLOBAL';
  const cacheKey = sha256Hex(
    `${scopePrefix}|${graphHash}|${resolvedAlgorithmId}|${paramsHash}|v${algoVersion}`
  );

  return {
    cacheKey,
    scope,
    resolvedAlgorithmId,
    normalizedParams,
    paramsHash,
    algoVersion,
  };
}

/**
 * Truy vết đường đi tới target bất kỳ từ kết quả chạy đầy đủ một nguồn (target = null).
 * Chỉ hợp lệ khi fullResult có parentTree đầy đủ từ đúng source (không phải lần chạy dừng sớm).
 */
export function reconstructSingleSourcePath(fullResult, target) {
  if (!fullResult || !fullResult.parentTree) {
    return null;
  }
  const { n, source, parentVertex, parentEdgeIds, level } = fullResult.parentTree;
  if (!Number.isInteger(target) || target < 1 || target > n) {
    return null;
  }

  const algoId = fullResult.algorithmId;
  const affectedSet = new Set(fullResult.affectedVertices || []);
  if (algoId === 'bellman_ford' && affectedSet.has(target)) {
    return {
      status: 'NEGATIVE_CYCLE',
      algorithmId: 'bellman_ford',
      params: { source, target },
      edgeCountAfterDedup: fullResult.edgeCountAfterDedup,
      hasNegativeCycle: true,
      affectedVertices: fullResult.affectedVertices || [],
      cycleVertices: fullResult.cycleVertices || [],
      cycleEdgeIds: fullResult.cycleEdgeIds || [],
      summaryKey: 'bf.summary_neg_target',
      summaryParams: {
        source,
        target,
        cycle: (fullResult.cycleVertices || []).join(' → '),
      },
      complexity: fullResult.complexity,
      focusResult: true,
    };
  }

  const isReachable =
    algoId === 'bfs'
      ? Array.isArray(level) && level[target] >= 0
      : Array.isArray(fullResult.distUnits) && fullResult.distUnits[target] !== null;

  const bellmanCycleMeta =
    algoId === 'bellman_ford'
      ? {
          hasNegativeCycle: Boolean(fullResult.hasNegativeCycle),
          affectedVertices: fullResult.affectedVertices || [],
          cycleVertices: fullResult.cycleVertices || [],
          cycleEdgeIds: fullResult.cycleEdgeIds || [],
        }
      : {};

  if (!isReachable) {
    return {
      status: 'UNREACHABLE',
      algorithmId: algoId,
      params: { source, target },
      edgeCountAfterDedup: fullResult.edgeCountAfterDedup,
      ...bellmanCycleMeta,
      summaryKey: algoId === 'bfs' ? 'bfs.summary_unreachable' : 'dijkstra.summary_unreachable',
      summaryParams: { source, target },
      complexity: fullResult.complexity,
      focusResult: false,
    };
  }

  if (source === target) {
    if (algoId === 'bfs') {
      return {
        status: 'FOUND',
        algorithmId: 'bfs',
        params: { source, target },
        edgeCountAfterDedup: fullResult.edgeCountAfterDedup,
        pathVertices: [source],
        pathEdgeIds: [],
        hops: 0,
        summaryKey: 'bfs.summary_path',
        summaryParams: { source, target, path: String(source), hops: 0 },
        complexity: fullResult.complexity,
        focusResult: true,
      };
    }
    const isBellmanFord = algoId === 'bellman_ford';
    const hasNegCycle = Boolean(fullResult.hasNegativeCycle);
    return {
      status: 'FOUND',
      algorithmId: algoId,
      params: { source, target },
      edgeCountAfterDedup: fullResult.edgeCountAfterDedup,
      ...(isBellmanFord
        ? {
            hasNegativeCycle: hasNegCycle,
            affectedVertices: fullResult.affectedVertices || [],
          }
        : {}),
      pathVertices: [source],
      pathEdgeIds: [],
      totalWeightUnits: 0,
      totalWeightLabel: '0',
      summaryKey: isBellmanFord ? 'bf.summary_path' : 'dijkstra.summary_path',
      summaryParams: {
        source,
        target,
        path: String(source),
        cost: '0',
        ...(isBellmanFord
          ? {
              extraNote: hasNegCycle
                ? ' (Lưu ý: đồ thị có chu trình âm ở nhánh khác không ảnh hưởng tới đích).'
                : '',
            }
          : {}),
      },
      complexity: fullResult.complexity,
      focusResult: true,
    };
  }

  const pathVertices = [];
  const pathEdgeIds = [];
  let cur = target;
  let guard = 0;
  while (cur !== 0 && guard <= n) {
    pathVertices.push(cur);
    if (cur === source) break;
    pathEdgeIds.push(parentEdgeIds[cur]);
    cur = parentVertex[cur];
    guard += 1;
  }
  pathVertices.reverse();
  pathEdgeIds.reverse();

  const pathStr = pathVertices.join(' → ');

  if (algoId === 'bfs') {
    const hops = level[target];
    return {
      status: 'FOUND',
      algorithmId: 'bfs',
      params: { source, target },
      edgeCountAfterDedup: fullResult.edgeCountAfterDedup,
      pathVertices,
      pathEdgeIds,
      hops,
      summaryKey: 'bfs.summary_path',
      summaryParams: { source, target, path: pathStr, hops },
      complexity: fullResult.complexity,
      focusResult: true,
    };
  }

  const totalWeightUnits = fullResult.distUnits[target];
  const costLabel = formatWeightUnits(totalWeightUnits);
  return {
    status: 'FOUND',
    algorithmId: algoId,
    params: { source, target },
    edgeCountAfterDedup: fullResult.edgeCountAfterDedup,
    ...bellmanCycleMeta,
    pathVertices,
    pathEdgeIds,
    totalWeightUnits,
    totalWeightLabel: costLabel,
    summaryKey: algoId === 'bellman_ford' ? 'bf.summary_path' : 'dijkstra.summary_path',
    summaryParams: {
      source,
      target,
      path: pathStr,
      cost: costLabel,
      ...(algoId === 'bellman_ford'
        ? {
            extraNote: fullResult.hasNegativeCycle
              ? ' (Lưu ý: đồ thị có chu trình âm nhưng không dẫn tới đích).'
              : '',
          }
        : {}),
    },
    complexity: fullResult.complexity,
    focusResult: true,
  };
}
