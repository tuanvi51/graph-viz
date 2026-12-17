import { LIMITS } from '../limits.js';
import { bigIntToSafeNumber, formatWeightUnits } from '../graph/fixedPoint.js';

/**
 * Truy vết đường đi ngắn nhất giữa cặp đỉnh (u, v) từ kết quả Floyd-Warshall.
 * Từ chối dựng đường cho cặp UNREACHABLE hoặc bị ảnh hưởng bởi chu trình âm (-∞).
 * Giới hạn tối đa n bước để phát hiện vòng lặp bất thường.
 * @param {object} fwResult
 * @param {number} u
 * @param {number} v
 * @returns {{ ok: boolean, status: string, pathVertices: number[], pathEdgeIds: string[], costLabel: string }}
 */
export function reconstructFloydPath(fwResult, u, v) {
  if (!fwResult || !fwResult.matrix) {
    return { ok: false, status: 'UNREACHABLE', pathVertices: [], pathEdgeIds: [], costLabel: '∞' };
  }
  const { n, cellStatus, distUnits, nextVertex, nextEdgeId } = fwResult.matrix;
  if (!Number.isInteger(u) || !Number.isInteger(v) || u < 1 || u > n || v < 1 || v > n) {
    return { ok: false, status: 'INVALID', pathVertices: [], pathEdgeIds: [], costLabel: '∞' };
  }

  const st = cellStatus[u][v];
  if (st === 'NEGATIVE_CYCLE') {
    return { ok: false, status: 'NEGATIVE_CYCLE', pathVertices: [], pathEdgeIds: [], costLabel: '-∞' };
  }
  if (st === 'UNREACHABLE' || nextVertex[u][v] === 0) {
    return { ok: false, status: 'UNREACHABLE', pathVertices: [], pathEdgeIds: [], costLabel: '∞' };
  }

  if (u === v) {
    return {
      ok: true,
      status: 'FOUND',
      pathVertices: [u],
      pathEdgeIds: [],
      costLabel: formatWeightUnits(distUnits[u][v]),
    };
  }

  const pathVertices = [u];
  const pathEdgeIds = [];
  let cur = u;
  let steps = 0;

  while (cur !== v) {
    if (steps >= n) {
      // Bảo vệ phát hiện vòng lặp trong bảng truy vết
      return { ok: false, status: 'NEGATIVE_CYCLE', pathVertices: [], pathEdgeIds: [], costLabel: '-∞' };
    }
    const nxt = nextVertex[cur][v];
    const eid = nextEdgeId[cur][v];
    if (!nxt || !eid) {
      return { ok: false, status: 'UNREACHABLE', pathVertices: [], pathEdgeIds: [], costLabel: '∞' };
    }
    pathEdgeIds.push(eid);
    pathVertices.push(nxt);
    cur = nxt;
    steps += 1;
  }

  return {
    ok: true,
    status: 'FOUND',
    pathVertices,
    pathEdgeIds,
    costLabel: formatWeightUnits(distUnits[u][v]),
  };
}

export const floydWarshallAlgorithm = {
  id: 'floyd_warshall',
  name: 'Floyd–Warshall',
  complexity: 'O(n³)',
  supportsDirected: true,
  supportsWeighted: true,

  validate(graph) {
    if (!graph || graph.n < 1) {
      return { ok: false, reasonKey: 'err.empty_graph' };
    }
    return { ok: true };
  },

  *run(graph, params = {}, context = {}) {
    const n = graph.n;
    const detailed = Boolean(context.recordSteps && n <= LIMITS.FLOYD_DETAILED_MAX_N);

    // Ma trận BigInt trung gian (null = +∞)
    const distBig = Array.from({ length: n + 1 }, () => new Array(n + 1).fill(null));
    const nextVertex = Array.from({ length: n + 1 }, () => new Int32Array(n + 1));
    const ambiguous = Array.from({ length: n + 1 }, () => new Uint8Array(n + 1));
    const nextEdgeId = Array.from({ length: n + 1 }, () => new Array(n + 1).fill(null));

    for (let i = 1; i <= n; i++) {
      distBig[i][i] = 0n;
      nextVertex[i][i] = i;
    }

    const applyInitialEdge = (u, v, wBig, edgeId) => {
      if (distBig[u][v] === null || wBig < distBig[u][v]) {
        distBig[u][v] = wBig;
        if (u !== v) {
          nextVertex[u][v] = v;
          nextEdgeId[u][v] = edgeId;
        }
      }
    };

    for (const e of graph.edges) {
      const wBig = BigInt(e.weightUnits);
      applyInitialEdge(e.u, e.v, wBig, e.id);
      if (!graph.directed && e.u !== e.v) {
        applyInitialEdge(e.v, e.u, wBig, e.id);
      }
    }

    if (detailed) {
      yield {
        kind: 'step',
        event: {
          type: 'init',
          vertices: [],
          edges: [],
          delta: { floydPivot: null, floydHighlight: null },
          textKey: 'step.init',
          textParams: { detail: `Khởi tạo ma trận khoảng cách ${n}×${n} cho Floyd–Warshall.` },
        },
      };
    }

    let ops = 0;
    // Chặn dưới tránh phình BigInt lũy thừa -2^n qua chu trình âm mà vẫn giữ chính xác mọi đường đi DAG âm hợp lệ (>= -(n - 1) * MAX_ABS_WEIGHT_UNITS)
    const minNegBound = -BigInt(n) * BigInt(LIMITS.MAX_ABS_WEIGHT_UNITS) * 4n;

    for (let k = 1; k <= n; k++) {
      if (context.signal?.aborted) return { status: 'CANCELLED' };

      if (detailed) {
        yield {
          kind: 'step',
          event: {
            type: 'pivot',
            vertices: [k],
            edges: [],
            delta: { floydPivot: k, floydHighlight: { k, i: null, j: null } },
            textKey: 'fw.pivot',
            textParams: { k, n },
          },
        };
      }

      for (let i = 1; i <= n; i++) {
        const dik = distBig[i][k];
        if (dik === null) continue;

        for (let j = 1; j <= n; j++) {
          ops += 1;
          if (ops % LIMITS.CHECKPOINT_OPS === 0) {
            yield { kind: 'checkpoint' };
            if (context.signal?.aborted) return { status: 'CANCELLED' };
          }

          const dkj = distBig[k][j];
          if (dkj === null) continue;

          const rawCand = dik + dkj;
          const cand = rawCand < minNegBound ? minNegBound : rawCand;
          if (cand === distBig[i][j] && k !== i && k !== j) {
            ambiguous[i][j] = 1;
          }
          if (distBig[i][j] === null || cand < distBig[i][j]) {
            const prevDist = distBig[i][j];
            distBig[i][j] = cand;
            ambiguous[i][j] = ambiguous[i][k] || ambiguous[k][j];
            nextVertex[i][j] = nextVertex[i][k];
            nextEdgeId[i][j] = nextEdgeId[i][k];

            if (detailed) {
              const oldStr = formatWeightUnits(prevDist);
              const newStr = formatWeightUnits(cand);
              yield {
                kind: 'step',
                event: {
                  type: 'relax',
                  vertices: [i, k, j],
                  edges: [],
                  delta: {
                    floydPivot: k,
                    floydHighlight: { k, i, j },
                    floydCell: { i, j, val: newStr },
                  },
                  textKey: 'fw.relax',
                  textParams: { i, j, k, newDist: newStr, oldDist: oldStr },
                },
              };
            }
          }
        }
      }

      if (detailed && distBig[k][k] !== null && distBig[k][k] < 0n) {
        yield {
          kind: 'step',
          event: {
            type: 'negative_cycle',
            vertices: [k],
            edges: [],
            vertexStates: { [k]: 'negative_cycle' },
            delta: { floydCell: { i: k, j: k, val: formatWeightUnits(distBig[k][k]) } },
            textKey: 'fw.neg_diag',
            textParams: { k, diag: formatWeightUnits(distBig[k][k]) },
          },
        };
      }
    }

    // Phân loại vùng bị ảnh hưởng chu trình âm trước khi chuyển đổi về Number an toàn
    const negDiagVertices = [];
    for (let k = 1; k <= n; k++) {
      if (distBig[k][k] !== null && distBig[k][k] < 0n) {
        negDiagVertices.push(k);
      }
    }

    const cellStatus = Array.from({ length: n + 1 }, () => new Array(n + 1).fill('UNREACHABLE'));
    const distUnits = Array.from({ length: n + 1 }, () => new Array(n + 1).fill(null));
    let affectedPairs = 0;

    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= n; j++) {
        ops += 1;
        if (ops % LIMITS.CHECKPOINT_OPS === 0) {
          yield { kind: 'checkpoint' };
          if (context.signal?.aborted) return { status: 'CANCELLED' };
        }

        let isNegInf = false;
        for (const k of negDiagVertices) {
          if (distBig[i][k] !== null && distBig[k][j] !== null) {
            isNegInf = true;
            break;
          }
        }

        if (isNegInf) {
          cellStatus[i][j] = 'NEGATIVE_CYCLE';
          distUnits[i][j] = null;
          nextVertex[i][j] = 0;
          nextEdgeId[i][j] = null;
          affectedPairs += 1;
        } else if (distBig[i][j] !== null) {
          const conv = bigIntToSafeNumber(distBig[i][j]);
          if (!conv.ok) {
            return {
              status: 'NUMERIC_RANGE',
              algorithmId: 'floyd_warshall',
              params,
              edgeCountAfterDedup: graph.edges.length,
              summaryKey: 'err.numeric_range',
              summaryParams: { detail: `D[${i}][${j}]` },
              complexity: floydWarshallAlgorithm.complexity,
            };
          }
          cellStatus[i][j] = 'FOUND';
          distUnits[i][j] = conv.value;
        }
      }
    }

    const matrix = {
      n,
      cellStatus,
      distUnits,
      ambiguous: ambiguous.map(row => Array.from(row)),
      nextVertex: nextVertex.map((row) => Array.from(row)),
      nextEdgeId,
    };

    const hasNeg = negDiagVertices.length > 0;
    return {
      status: hasNeg ? 'NEGATIVE_CYCLE' : 'FOUND',
      algorithmId: 'floyd_warshall',
      params,
      edgeCountAfterDedup: graph.edges.length,
      hasNegativeCycle: hasNeg,
      affectedVertices: negDiagVertices,
      matrix,
      summaryKey: hasNeg ? 'fw.summary_neg' : 'fw.summary_ok',
      summaryParams: {
        n,
        negVertexCount: negDiagVertices.length,
        affectedPairs,
      },
      complexity: floydWarshallAlgorithm.complexity,
      focusResult: hasNeg,
    };
  },
};
