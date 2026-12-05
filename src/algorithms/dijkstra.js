import { LIMITS } from '../config/limits.js';
import { formatWeightUnits, safeAddUnits } from '../graph/fixedPoint.js';
import { MinHeap } from '../graph/dataStructures.js';

/**
 * Thuật toán Dijkstra tìm đường đi ngắn nhất từ một đỉnh nguồn.
 * Dùng lazy binary min-heap với độ phức tạp O((n + m) log m).
 * Từ chối toàn bộ đồ thị nếu có cạnh trọng số âm (trọng số 0 hợp lệ).
 */
export const dijkstraAlgorithm = {
  id: 'dijkstra',
  name: 'Dijkstra',
  complexity: 'O((n + m) log m) [lazy heap]',
  supportsDirected: true,
  supportsWeighted: true,

  validate(graph, params = {}) {
    if (!graph || graph.n < 1) {
      return { ok: false, reasonKey: 'err.empty_graph' };
    }
    const source = Number(params.source ?? 1);
    if (!Number.isInteger(source) || source < 1 || source > graph.n) {
      return { ok: false, reasonKey: 'err.invalid_vertex', reasonParams: { n: graph.n } };
    }
    if (params.target !== undefined && params.target !== null && params.target !== '') {
      const target = Number(params.target);
      if (!Number.isInteger(target) || target < 1 || target > graph.n) {
        return { ok: false, reasonKey: 'err.invalid_vertex', reasonParams: { n: graph.n } };
      }
    }
    if (graph.weighted && graph.edges.some((e) => e.weightUnits < 0)) {
      return {
        ok: false,
        reasonKey: 'err.dijkstra_negative',
        suggestionKey: 'err.dijkstra_negative',
      };
    }
    return { ok: true };
  },

  *run(graph, params = {}, context = {}) {
    const n = graph.n;
    const source = Number(params.source ?? 1);
    const hasTarget = params.target !== undefined && params.target !== null && params.target !== '';
    const target = hasTarget ? Number(params.target) : null;

    const dist = new Array(n + 1).fill(null);
    const finalized = new Uint8Array(n + 1);
    const parentVertex = new Int32Array(n + 1);
    const parentEdgeId = new Array(n + 1).fill(null);

    dist[source] = 0;
    const heap = new MinHeap((a, b) => a.dist - b.dist || a.v - b.v);
    heap.push({ dist: 0, v: source });

    if (context.recordSteps) {
      const initDist = {};
      for (let v = 1; v <= n; v++) initDist[v] = v === source ? '0' : '∞';
      yield {
        kind: 'step',
        event: {
          type: 'init',
          vertices: [source],
          edges: [],
          delta: { distPatch: initDist },
          textKey: 'step.init',
          textParams: { detail: `Khởi tạo Dijkstra từ nguồn ${source}: dist[${source}] = 0.` },
        },
      };
    }

    if (hasTarget && source === target) {
      return {
        status: 'FOUND',
        algorithmId: 'dijkstra',
        params: { source, target },
        edgeCountAfterDedup: graph.edges.length,
        pathVertices: [source],
        pathEdgeIds: [],
        totalWeightUnits: 0,
        totalWeightLabel: '0',
        visitedVertices: [source],
        summaryKey: 'dijkstra.summary_path',
        summaryParams: { source, target, path: String(source), cost: '0' },
        complexity: dijkstraAlgorithm.complexity,
        focusResult: true,
      };
    }

    let ops = 0;
    const settledOrder = [];

    while (!heap.isEmpty()) {
      if (context.signal?.aborted) return { status: 'CANCELLED' };
      const top = heap.pop();
      ops += 1;
      if (ops % LIMITS.CHECKPOINT_OPS === 0) {
        yield { kind: 'checkpoint' };
        if (context.signal?.aborted) return { status: 'CANCELLED' };
      }

      const u = top.v;
      if (finalized[u] || top.dist !== dist[u]) {
        if (context.recordSteps && finalized[u]) {
          yield {
            kind: 'step',
            event: {
              type: 'skip',
              vertices: [u],
              edges: [],
              textKey: 'dijkstra.stale',
              textParams: {
                u,
                cand: formatWeightUnits(top.dist),
                dist: formatWeightUnits(dist[u]),
              },
            },
          };
        }
        continue;
      }

      finalized[u] = 1;
      settledOrder.push(u);

      if (context.recordSteps) {
        yield {
          kind: 'step',
          event: {
            type: 'pick',
            vertices: [u],
            edges: parentEdgeId[u] ? [parentEdgeId[u]] : [],
            vertexStates: { [u]: 'visited' },
            edgeStates: parentEdgeId[u] ? { [parentEdgeId[u]]: 'visited' } : undefined,
            textKey: 'dijkstra.pop',
            textParams: { u, dist: formatWeightUnits(dist[u]) },
          },
        };
      }

      if (hasTarget && u === target) {
        break;
      }

      const neighbors = graph.adj[u] || [];
      for (const edge of neighbors) {
        ops += 1;
        if (ops % LIMITS.CHECKPOINT_OPS === 0) {
          yield { kind: 'checkpoint' };
          if (context.signal?.aborted) return { status: 'CANCELLED' };
        }

        const v = edge.to;
        if (finalized[v]) continue;

        const addRes = safeAddUnits(dist[u], edge.weightUnits);
        if (!addRes.ok) {
          return {
            status: 'NUMERIC_RANGE',
            algorithmId: 'dijkstra',
            params: { source, target },
            edgeCountAfterDedup: graph.edges.length,
            summaryKey: 'err.numeric_range',
            summaryParams: { detail: `${u} -> ${v}` },
            complexity: dijkstraAlgorithm.complexity,
          };
        }

        const cand = addRes.value;
        if (dist[v] === null || cand < dist[v]) {
          const oldLabel = formatWeightUnits(dist[v]);
          dist[v] = cand;
          parentVertex[v] = u;
          parentEdgeId[v] = edge.edgeId;
          heap.push({ dist: cand, v });

          if (context.recordSteps) {
            yield {
              kind: 'step',
              event: {
                type: 'relax',
                vertices: [u, v],
                edges: [edge.edgeId],
                delta: {
                  distPatch: { [v]: formatWeightUnits(cand) },
                  prevPatch: { [v]: String(u) },
                },
                textKey: 'dijkstra.relax',
                textParams: {
                  u,
                  v,
                  w: edge.weightLabel,
                  newDist: formatWeightUnits(cand),
                  oldDist: oldLabel,
                },
              },
            };
          }
        } else if (context.recordSteps && n <= 40) {
          yield {
            kind: 'step',
            event: {
              type: 'skip',
              vertices: [u, v],
              edges: [edge.edgeId],
              textKey: 'dijkstra.no_relax',
              textParams: {
                u,
                v,
                w: edge.weightLabel,
                dist: formatWeightUnits(dist[v]),
              },
            },
          };
        }
      }
    }

    if (hasTarget) {
      if (dist[target] === null) {
        return {
          status: 'UNREACHABLE',
          algorithmId: 'dijkstra',
          params: { source, target },
          edgeCountAfterDedup: graph.edges.length,
          distUnits: dist,
          visitedVertices: settledOrder,
          summaryKey: 'dijkstra.summary_unreachable',
          summaryParams: { source, target },
          complexity: dijkstraAlgorithm.complexity,
          focusResult: false,
        };
      }

      const pathVertices = [];
      const pathEdgeIds = [];
      let cur = target;
      while (cur !== 0) {
        pathVertices.push(cur);
        if (cur === source) break;
        pathEdgeIds.push(parentEdgeId[cur]);
        cur = parentVertex[cur];
      }
      pathVertices.reverse();
      pathEdgeIds.reverse();
      const costLabel = formatWeightUnits(dist[target]);

      return {
        status: 'FOUND',
        algorithmId: 'dijkstra',
        params: { source, target },
        edgeCountAfterDedup: graph.edges.length,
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
        complexity: dijkstraAlgorithm.complexity,
        focusResult: true,
      };
    }

    const reachableCount = dist.slice(1).filter((d) => d !== null).length;
    return {
      status: 'FOUND',
      algorithmId: 'dijkstra',
      params: { source },
      edgeCountAfterDedup: graph.edges.length,
      distUnits: dist,
      visitedVertices: settledOrder,
      summaryKey: 'dijkstra.summary_all',
      summaryParams: { source, reachable: reachableCount, n },
      complexity: dijkstraAlgorithm.complexity,
      focusResult: false,
    };
  },
};
