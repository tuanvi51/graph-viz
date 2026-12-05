import { LIMITS } from '../config/limits.js';
import { formatWeightUnits, safeAddUnits } from '../graph/fixedPoint.js';
import { MinHeap } from '../graph/dataStructures.js';

/**
 * Thuật toán Prim tìm cây/rừng khung nhỏ nhất (chỉ đồ thị vô hướng).
 * Dùng lazy binary min-heap với độ phức tạp O((n + m) log m).
 * Tự động tiếp tục ở các thành phần chưa thăm để trả về đủ rừng khung (tính cả đỉnh cô lập).
 */
export const primAlgorithm = {
  id: 'prim',
  name: 'Prim',
  complexity: 'O((n + m) log m) [lazy heap]',
  supportsDirected: false,
  supportsWeighted: true,

  validate(graph, params = {}) {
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
    if (params.source !== undefined && params.source !== null && params.source !== '') {
      const source = Number(params.source);
      if (!Number.isInteger(source) || source < 1 || source > graph.n) {
        return { ok: false, reasonKey: 'err.invalid_vertex', reasonParams: { n: graph.n } };
      }
    }
    return { ok: true };
  },

  *run(graph, params = {}, context = {}) {
    const n = graph.n;
    const startSource = Number(params.source ?? 1);
    const inTree = new Uint8Array(n + 1);
    const treeEdgeIds = [];
    const treeVertices = [];
    let totalWeightUnits = 0;
    let treeCount = 0;
    let ops = 0;

    const startOrder = [startSource];
    for (let v = 1; v <= n; v++) {
      if (v !== startSource) startOrder.push(v);
    }

    for (const root of startOrder) {
      if (inTree[root]) continue;
      if (context.signal?.aborted) return { status: 'CANCELLED' };

      treeCount += 1;
      inTree[root] = 1;
      treeVertices.push(root);

      if (context.recordSteps) {
        yield {
          kind: 'step',
          event: {
            type: 'init',
            vertices: [root],
            edges: [],
            vertexStates: { [root]: 'selected' },
            delta: { totalCostLabel: formatWeightUnits(totalWeightUnits) },
            textKey: 'prim.start_comp',
            textParams: { start: root, compIndex: treeCount },
          },
        };
      }

      const heap = new MinHeap((a, b) => a.weightUnits - b.weightUnits || a.to - b.to);
      for (const edge of graph.adj[root] || []) {
        if (edge.isSelfLoop) {
          if (context.recordSteps) {
            yield {
              kind: 'step',
              event: {
                type: 'skip',
                vertices: [root],
                edges: [edge.edgeId],
                edgeStates: { [edge.edgeId]: 'rejected' },
                textKey: 'prim.skip_loop',
                textParams: { u: root },
              },
            };
          }
          continue;
        }
        heap.push(edge);
      }

      while (!heap.isEmpty()) {
        if (context.signal?.aborted) return { status: 'CANCELLED' };
        const cand = heap.pop();
        ops += 1;
        if (ops % LIMITS.CHECKPOINT_OPS === 0) {
          yield { kind: 'checkpoint' };
          if (context.signal?.aborted) return { status: 'CANCELLED' };
        }

        if (inTree[cand.to]) {
          if (context.recordSteps && n <= 40) {
            yield {
              kind: 'step',
              event: {
                type: 'skip',
                vertices: [cand.from, cand.to],
                edges: [cand.edgeId],
                edgeStates: { [cand.edgeId]: 'rejected' },
                textKey: 'prim.skip',
                textParams: { u: cand.from, v: cand.to, w: cand.weightLabel },
              },
            };
          }
          continue;
        }

        const addRes = safeAddUnits(totalWeightUnits, cand.weightUnits);
        if (!addRes.ok) {
          return {
            status: 'NUMERIC_RANGE',
            algorithmId: 'prim',
            params,
            edgeCountAfterDedup: graph.edges.length,
            summaryKey: 'err.numeric_range',
            summaryParams: { detail: 'tổng trọng số cây khung' },
            complexity: primAlgorithm.complexity,
          };
        }

        totalWeightUnits = addRes.value;
        inTree[cand.to] = 1;
        treeEdgeIds.push(cand.edgeId);
        treeVertices.push(cand.to);

        if (context.recordSteps) {
          yield {
            kind: 'step',
            event: {
              type: 'pick',
              vertices: [cand.from, cand.to],
              edges: [cand.edgeId],
              vertexStates: { [cand.to]: 'selected' },
              edgeStates: { [cand.edgeId]: 'selected' },
              delta: { totalCostLabel: formatWeightUnits(totalWeightUnits) },
              textKey: 'prim.pick',
              textParams: { u: cand.from, v: cand.to, w: cand.weightLabel },
            },
          };
        }

        for (const nextEdge of graph.adj[cand.to] || []) {
          if (nextEdge.isSelfLoop) continue;
          if (!inTree[nextEdge.to]) {
            heap.push(nextEdge);
          }
        }
      }
    }

    const totalCostLabel = formatWeightUnits(totalWeightUnits);
    return {
      status: 'FOUND',
      algorithmId: 'prim',
      params: { source: startSource },
      edgeCountAfterDedup: graph.edges.length,
      treeEdgeIds,
      treeVertices,
      treeCount,
      totalWeightUnits,
      totalWeightLabel: totalCostLabel,
      summaryKey: 'prim.summary',
      summaryParams: {
        treeCount,
        edgeCount: treeEdgeIds.length,
        totalCost: totalCostLabel,
      },
      complexity: primAlgorithm.complexity,
      focusResult: true,
    };
  },
};
