import { LIMITS } from '../limits.js';
import { formatWeightUnits, safeAddUnits } from '../graph/fixedPoint.js';

function buildDirectedArcs(graph) {
  const arcs = [];
  for (const e of graph.edges) {
    arcs.push({ u: e.u, v: e.v, weightUnits: e.weightUnits, weightLabel: e.weightLabel, edgeId: e.id });
    if (!graph.directed && e.u !== e.v) {
      arcs.push({ u: e.v, v: e.u, weightUnits: e.weightUnits, weightLabel: e.weightLabel, edgeId: e.id });
    }
  }
  // Đảm bảo thứ tự cung hoàn toàn xác định theo (u, v, weightUnits), không phụ thuộc thứ tự dòng nhập
  arcs.sort((a, b) => a.u - b.u || a.v - b.v || a.weightUnits - b.weightUnits);
  return arcs;
}

/**
 * Dựng một chu trình âm làm chứng cứ từ đỉnh seed bị giảm ở lượt kiểm tra thứ n.
 */
function extractNegativeCycleWitness(seedVertex, n, parentVertex, parentEdgeId) {
  let cur = seedVertex;
  for (let i = 0; i < n; i++) {
    if (parentVertex[cur] === 0) return { vertices: [], edgeIds: [] };
    cur = parentVertex[cur];
  }
  const cycleStart = cur;
  const revVertices = [cycleStart];
  const revEdges = [];
  let guard = 0;
  while (guard <= n) {
    const edgeId = parentEdgeId[cur];
    const prev = parentVertex[cur];
    if (!edgeId || prev === 0) break;
    revEdges.push(edgeId);
    revVertices.push(prev);
    cur = prev;
    guard += 1;
    if (cur === cycleStart) break;
  }
  revVertices.reverse();
  revEdges.reverse();
  return { vertices: revVertices, edgeIds: revEdges };
}

/**
 * Thuật toán Bellman-Ford tìm đường đi ngắn nhất một nguồn (hỗ trợ trọng số âm)
 * và phát hiện + đánh dấu chính xác vùng bị ảnh hưởng bởi chu trình âm.
 */
export const bellmanFordAlgorithm = {
  id: 'bellman_ford',
  name: 'Bellman-Ford',
  complexity: 'O(nm)',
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
    return { ok: true };
  },

  *run(graph, params = {}, context = {}) {
    const n = graph.n;
    const source = Number(params.source ?? 1);
    const hasTarget = params.target !== undefined && params.target !== null && params.target !== '';
    const target = hasTarget ? Number(params.target) : null;

    const arcs = buildDirectedArcs(graph);
    const dist = new Array(n + 1).fill(null);
    const parentVertex = new Int32Array(n + 1);
    const parentEdgeId = new Array(n + 1).fill(null);
    dist[source] = 0;

    if (context.recordSteps) {
      const initDist = {};
      for (let v = 1; v <= n; v++) initDist[v] = v === source ? '0' : '∞';
      yield {
        kind: 'step',
        event: {
          type: 'init',
          vertices: [source],
          edges: [],
          vertexStates: { [source]: 'visited' },
          delta: { distPatch: initDist, round: 0 },
          textKey: 'step.init',
          textParams: { detail: `Khởi tạo Bellman-Ford từ nguồn ${source}: dist[${source}] = 0.` },
        },
      };
    }

    let ops = 0;

    // n - 1 lượt relax
    for (let round = 1; round <= n - 1; round++) {
      if (context.signal?.aborted) return { status: 'CANCELLED' };
      let changed = false;

      if (context.recordSteps) {
        yield {
          kind: 'step',
          event: {
            type: 'round',
            vertices: [],
            edges: [],
            delta: { round },
            textKey: 'bf.round',
            textParams: { round, totalRounds: n - 1 },
          },
        };
      }

      for (const arc of arcs) {
        ops += 1;
        if (ops % LIMITS.CHECKPOINT_OPS === 0) {
          yield { kind: 'checkpoint' };
          if (context.signal?.aborted) return { status: 'CANCELLED' };
        }

        if (dist[arc.u] === null) continue;
        const addRes = safeAddUnits(dist[arc.u], arc.weightUnits);
        if (!addRes.ok) {
          return {
            status: 'NUMERIC_RANGE',
            algorithmId: 'bellman_ford',
            params: { source, target },
            edgeCountAfterDedup: graph.edges.length,
            summaryKey: 'err.numeric_range',
            summaryParams: { detail: `${arc.u} -> ${arc.v}` },
            complexity: bellmanFordAlgorithm.complexity,
          };
        }

        const cand = addRes.value;
        if (dist[arc.v] === null || cand < dist[arc.v]) {
          const oldLabel = formatWeightUnits(dist[arc.v]);
          dist[arc.v] = cand;
          parentVertex[arc.v] = arc.u;
          parentEdgeId[arc.v] = arc.edgeId;
          changed = true;

          if (context.recordSteps) {
            yield {
              kind: 'step',
              event: {
                type: 'relax',
                vertices: [arc.u, arc.v],
                edges: [arc.edgeId],
                vertexStates: { [arc.v]: 'visited' },
                delta: {
                  distPatch: { [arc.v]: formatWeightUnits(cand) },
                  prevPatch: { [arc.v]: String(arc.u) },
                },
                textKey: 'bf.relax',
                textParams: {
                  round,
                  u: arc.u,
                  v: arc.v,
                  w: arc.weightLabel,
                  newDist: formatWeightUnits(cand),
                  oldDist: oldLabel,
                },
              },
            };
          }
        }
      }

      if (!changed) {
        if (context.recordSteps) {
          yield {
            kind: 'step',
            event: {
              type: 'skip',
              vertices: [],
              edges: [],
              textKey: 'bf.early_stop',
              textParams: { round },
            },
          };
        }
        break;
      }
    }

    // Lượt kiểm tra thứ n: tìm các đỉnh còn giảm được
    const affected = new Uint8Array(n + 1);
    const affectedQueue = [];
    let witnessSeed = 0;

    for (const arc of arcs) {
      ops += 1;
      if (ops % LIMITS.CHECKPOINT_OPS === 0) {
        yield { kind: 'checkpoint' };
        if (context.signal?.aborted) return { status: 'CANCELLED' };
      }

      if (dist[arc.u] === null) continue;
      const addRes = safeAddUnits(dist[arc.u], arc.weightUnits);
      if (!addRes.ok) {
        return {
          status: 'NUMERIC_RANGE',
          algorithmId: 'bellman_ford',
          params: { source, target },
          edgeCountAfterDedup: graph.edges.length,
          summaryKey: 'err.numeric_range',
          summaryParams: { detail: `${arc.u} -> ${arc.v}` },
          complexity: bellmanFordAlgorithm.complexity,
        };
      }
      const cand = addRes.value;
      if (dist[arc.v] === null || cand < dist[arc.v]) {
        dist[arc.v] = cand;
        parentVertex[arc.v] = arc.u;
        parentEdgeId[arc.v] = arc.edgeId;
        if (!witnessSeed) witnessSeed = arc.v;
        if (!affected[arc.v]) {
          affected[arc.v] = 1;
          affectedQueue.push(arc.v);
        }
        if (context.recordSteps) {
          yield {
            kind: 'step',
            event: {
              type: 'negative_cycle',
              vertices: [arc.u, arc.v],
              edges: [arc.edgeId],
              vertexStates: { [arc.v]: 'negative_cycle' },
              edgeStates: { [arc.edgeId]: 'negative_cycle' },
              delta: { distPatch: { [arc.v]: '-∞' } },
              textKey: 'bf.neg_detect',
              textParams: { u: arc.u, v: arc.v, w: arc.weightLabel },
            },
          };
        }
      }
    }

    // Lan truyền vùng bị ảnh hưởng chu trình âm theo chiều cạnh
    for (let head = 0; head < affectedQueue.length; head++) {
      const u = affectedQueue[head];
      const neighbors = graph.adj[u] || [];
      for (const edge of neighbors) {
        const v = edge.to;
        if (!affected[v]) {
          affected[v] = 1;
          affectedQueue.push(v);
          if (context.recordSteps) {
            yield {
              kind: 'step',
              event: {
                type: 'negative_cycle',
                vertices: [u, v],
                edges: [edge.edgeId],
                vertexStates: { [v]: 'negative_cycle' },
                delta: { distPatch: { [v]: '-∞' } },
                textKey: 'bf.neg_propagate',
                textParams: { v },
              },
            };
          }
        }
      }
    }

    const hasNegCycle = affectedQueue.length > 0;
    const witness = hasNegCycle
      ? extractNegativeCycleWitness(witnessSeed, n, parentVertex, parentEdgeId)
      : { vertices: [], edgeIds: [] };
    const witnessStr = witness.vertices.length > 0 ? witness.vertices.join(' → ') : '';
    const affectedList = [];
    const visitedReachable = [];
    for (let v = 1; v <= n; v++) {
      if (affected[v]) affectedList.push(v);
      else if (dist[v] !== null) visitedReachable.push(v);
    }

    if (hasTarget) {
      if (affected[target]) {
        return {
          status: 'NEGATIVE_CYCLE',
          algorithmId: 'bellman_ford',
          params: { source, target },
          edgeCountAfterDedup: graph.edges.length,
          hasNegativeCycle: true,
          affectedVertices: affectedList,
          cycleVertices: witness.vertices,
          cycleEdgeIds: witness.edgeIds,
          distUnits: dist,
          summaryKey: 'bf.summary_neg_target',
          summaryParams: { source, target, cycle: witnessStr },
          complexity: bellmanFordAlgorithm.complexity,
          focusResult: true,
        };
      }

      if (dist[target] === null) {
        return {
          status: 'UNREACHABLE',
          algorithmId: 'bellman_ford',
          params: { source, target },
          edgeCountAfterDedup: graph.edges.length,
          hasNegativeCycle: hasNegCycle,
          affectedVertices: affectedList,
          cycleVertices: witness.vertices,
          cycleEdgeIds: witness.edgeIds,
          distUnits: dist,
          visitedVertices: visitedReachable,
          summaryKey: 'dijkstra.summary_unreachable',
          summaryParams: { source, target },
          complexity: bellmanFordAlgorithm.complexity,
          focusResult: false,
        };
      }

      if (source === target) {
        return {
          status: 'FOUND',
          algorithmId: 'bellman_ford',
          params: { source, target },
          edgeCountAfterDedup: graph.edges.length,
          hasNegativeCycle: hasNegCycle,
          affectedVertices: affectedList,
          pathVertices: [source],
          pathEdgeIds: [],
          totalWeightUnits: 0,
          totalWeightLabel: '0',
          distUnits: dist,
          visitedVertices: visitedReachable,
          summaryKey: 'bf.summary_path',
          summaryParams: {
            source,
            target,
            path: String(source),
            cost: '0',
            extraNote: hasNegCycle
              ? ' (Lưu ý: đồ thị có chu trình âm ở nhánh khác không ảnh hưởng tới đích).'
              : '',
          },
          complexity: bellmanFordAlgorithm.complexity,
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
        pathEdgeIds.push(parentEdgeId[cur]);
        cur = parentVertex[cur];
        guard += 1;
      }
      pathVertices.reverse();
      pathEdgeIds.reverse();
      const costLabel = formatWeightUnits(dist[target]);

      return {
        status: 'FOUND',
        algorithmId: 'bellman_ford',
        params: { source, target },
        edgeCountAfterDedup: graph.edges.length,
        hasNegativeCycle: hasNegCycle,
        affectedVertices: affectedList,
        cycleVertices: witness.vertices,
        cycleEdgeIds: witness.edgeIds,
        pathVertices,
        pathEdgeIds,
        totalWeightUnits: dist[target],
        totalWeightLabel: costLabel,
        distUnits: dist,
        visitedVertices: visitedReachable,
        summaryKey: 'bf.summary_path',
        summaryParams: {
          source,
          target,
          path: pathVertices.join(' → '),
          cost: costLabel,
          extraNote: hasNegCycle
            ? ' (Lưu ý: đồ thị có chu trình âm nhưng không dẫn tới đích).'
            : '',
        },
        complexity: bellmanFordAlgorithm.complexity,
        focusResult: true,
      };
    }

    if (hasNegCycle) {
      return {
        status: 'NEGATIVE_CYCLE',
        algorithmId: 'bellman_ford',
        params: { source },
        edgeCountAfterDedup: graph.edges.length,
        hasNegativeCycle: true,
        affectedVertices: affectedList,
        cycleVertices: witness.vertices,
        cycleEdgeIds: witness.edgeIds,
        distUnits: dist,
        visitedVertices: visitedReachable,
        parentTree: {
          n,
          source,
          parentVertex: Array.from(parentVertex),
          parentEdgeIds: parentEdgeId,
        },
        summaryKey: 'bf.summary_neg_all',
        summaryParams: { source, affectedCount: affectedList.length, cycle: witnessStr },
        complexity: bellmanFordAlgorithm.complexity,
        focusResult: true,
      };
    }

    return {
      status: 'FOUND',
      algorithmId: 'bellman_ford',
      params: { source },
      edgeCountAfterDedup: graph.edges.length,
      hasNegativeCycle: false,
      affectedVertices: [],
      distUnits: dist,
      visitedVertices: visitedReachable,
      parentTree: {
        n,
        source,
        parentVertex: Array.from(parentVertex),
        parentEdgeIds: parentEdgeId,
      },
      summaryKey: 'bf.summary_all',
      summaryParams: { source, reachable: visitedReachable.length, n },
      complexity: bellmanFordAlgorithm.complexity,
      focusResult: false,
    };
  },
};
