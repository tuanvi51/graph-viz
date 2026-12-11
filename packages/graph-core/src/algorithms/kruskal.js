import { LIMITS } from '../limits.js';
import { formatWeightUnits, safeAddUnits } from '../graph/fixedPoint.js';
import { DisjointSet } from '../graph/dataStructures.js';

export const kruskalAlgorithm = {
  id: 'kruskal',
  name: 'Kruskal',
  complexity: 'O(n + m log m) [DSU]',
  supportsDirected: false,
  supportsWeighted: true,

  validate(graph) {
    if (!graph || graph.n < 1) {
      return { ok: false, reasonKey: 'err.empty_graph' };
    }
    if (graph.directed) {
      return {
        ok: false,
        reasonKey: 'err.mst_directed',
        suggestionKey: 'err.mst_directed',
      };
    }
    return { ok: true };
  },

  *run(graph, params = {}, context = {}) {
    const n = graph.n;
    // Phân xử đồng trọng số theo cặp đầu mút chuẩn hóa (min(u,v), max(u,v)), không phụ thuộc sourceLine
    const sortedEdges = [...graph.edges].sort((a, b) => {
      if (a.weightUnits !== b.weightUnits) return a.weightUnits - b.weightUnits;
      const aMin = Math.min(a.u, a.v);
      const bMin = Math.min(b.u, b.v);
      if (aMin !== bMin) return aMin - bMin;
      return Math.max(a.u, a.v) - Math.max(b.u, b.v);
    });

    const dsu = new DisjointSet(n);
    const treeEdgeIds = [];
    const vertexSet = new Set();
    let totalWeightUnits = 0;
    let ops = 0;

    if (context.recordSteps) {
      const initDsu = {};
      for (let v = 1; v <= n; v++) initDsu[v] = String(v);
      yield {
        kind: 'step',
        event: {
          type: 'init',
          vertices: [],
          edges: [],
          delta: { dsuPatch: initDsu, totalCostLabel: '0' },
          textKey: 'step.init',
          textParams: {
            detail: `Sắp xếp ${sortedEdges.length} cạnh tăng dần theo trọng số; khởi tạo ${n} tập DSU rời nhau.`,
          },
        },
      };
    }

    for (const edge of sortedEdges) {
      if (context.signal?.aborted) return { status: 'CANCELLED' };
      ops += 1;
      if (ops % LIMITS.CHECKPOINT_OPS === 0) {
        yield { kind: 'checkpoint' };
        if (context.signal?.aborted) return { status: 'CANCELLED' };
      }

      if (edge.u === edge.v) {
        if (context.recordSteps) {
          yield {
            kind: 'step',
            event: {
              type: 'skip',
              vertices: [edge.u],
              edges: [edge.id],
              edgeStates: { [edge.id]: 'rejected' },
              textKey: 'kruskal.skip_loop',
              textParams: { u: edge.u },
            },
          };
        }
        continue;
      }

      if (dsu.union(edge.u, edge.v)) {
        const addRes = safeAddUnits(totalWeightUnits, edge.weightUnits);
        if (!addRes.ok) {
          return {
            status: 'NUMERIC_RANGE',
            algorithmId: 'kruskal',
            params,
            edgeCountAfterDedup: graph.edges.length,
            summaryKey: 'err.numeric_range',
            summaryParams: { detail: 'tổng trọng số cây khung' },
            complexity: kruskalAlgorithm.complexity,
          };
        }
        totalWeightUnits = addRes.value;
        treeEdgeIds.push(edge.id);
        vertexSet.add(edge.u);
        vertexSet.add(edge.v);

        if (context.recordSteps) {
          const dsuPatch = {};
          for (let v = 1; v <= n; v++) dsuPatch[v] = String(dsu.find(v));
          yield {
            kind: 'step',
            event: {
              type: 'pick',
              vertices: [edge.u, edge.v],
              edges: [edge.id],
              vertexStates: { [edge.u]: 'selected', [edge.v]: 'selected' },
              edgeStates: { [edge.id]: 'selected' },
              delta: { dsuPatch, totalCostLabel: formatWeightUnits(totalWeightUnits) },
              textKey: 'kruskal.pick',
              textParams: { u: edge.u, v: edge.v, w: edge.weightLabel },
            },
          };
        }

        if (treeEdgeIds.length === n - 1) break;
      } else if (context.recordSteps) {
        yield {
          kind: 'step',
          event: {
            type: 'skip',
            vertices: [edge.u, edge.v],
            edges: [edge.id],
            edgeStates: { [edge.id]: 'rejected' },
            textKey: 'kruskal.skip_cycle',
            textParams: { u: edge.u, v: edge.v, w: edge.weightLabel },
          },
        };
      }
    }

    const treeCount = n - treeEdgeIds.length;
    const totalCostLabel = formatWeightUnits(totalWeightUnits);

    return {
      status: 'FOUND',
      algorithmId: 'kruskal',
      params,
      edgeCountAfterDedup: graph.edges.length,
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
      complexity: kruskalAlgorithm.complexity,
      focusResult: true,
    };
  },
};
