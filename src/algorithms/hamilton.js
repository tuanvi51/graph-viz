import { LIMITS } from '../config/limits.js';

/**
 * Thuật toán tìm một chu trình Hamilton bằng Backtracking (cài đặt bằng generator phẳng
 * với ngăn xếp tường minh, không dùng đệ quy yield*).
 * Bỏ qua trọng số; dừng ngay khi tìm thấy 1 chu trình; có ngân sách thời gian & số trạng thái.
 */
export const hamiltonAlgorithm = {
  id: 'hamilton',
  name: 'Hamilton Backtracking',
  complexity: 'O(n!) xấu nhất',
  supportsDirected: true,
  supportsWeighted: false,

  validate(graph, params = {}) {
    if (!graph || graph.n < 1) {
      return { ok: false, reasonKey: 'err.empty_graph' };
    }
    if (!graph.directed && graph.n < 3) {
      return {
        ok: false,
        reasonKey: 'err.hamilton_small_undirected',
        suggestionKey: 'err.hamilton_small_undirected',
      };
    }
    if (graph.directed && graph.n < 2) {
      return {
        ok: false,
        reasonKey: 'err.hamilton_small_directed',
        suggestionKey: 'err.hamilton_small_directed',
      };
    }
    const source = Number(params.source ?? 1);
    if (!Number.isInteger(source) || source < 1 || source > graph.n) {
      return { ok: false, reasonKey: 'err.invalid_vertex', reasonParams: { n: graph.n } };
    }
    return { ok: true };
  },

  *run(graph, params = {}, context = {}) {
    const n = graph.n;
    const start = Number(params.source ?? 1);
    const maxStates = context.limits?.HAMILTON_MAX_STATES ?? LIMITS.HAMILTON_MAX_STATES;
    const maxMs = context.limits?.HAMILTON_MAX_MS ?? LIMITS.HAMILTON_MAX_MS;
    const now = context.now || (() => Date.now());
    const startTime = now();

    // Dựng danh sách kề đơn giản hóa (bỏ khuyên, giữ 1 cạnh đại diện cho mỗi cặp kề khác nhau)
    const simpleAdj = Array.from({ length: n + 1 }, () => []);
    const inCounts = new Int32Array(n + 1);
    for (let u = 1; u <= n; u++) {
      const seenNbr = new Set();
      for (const edge of graph.adj[u] || []) {
        if (edge.to === u) continue;
        if (seenNbr.has(edge.to)) continue;
        seenNbr.add(edge.to);
        simpleAdj[u].push(edge);
        inCounts[edge.to] += 1;
      }
      simpleAdj[u].sort((a, b) => a.to - b.to);
    }

    // Cắt nhánh sớm theo điều kiện bậc tối thiểu
    for (let v = 1; v <= n; v++) {
      if (graph.directed) {
        if (simpleAdj[v].length < 1 || inCounts[v] < 1) {
          return {
            status: 'NO_SOLUTION',
            algorithmId: 'hamilton',
            params: { source: start },
            edgeCountAfterDedup: graph.edges.length,
            summaryKey: 'ham.summary_none',
            summaryParams: { states: 1 },
            complexity: hamiltonAlgorithm.complexity,
            stats: { states: 1 },
          };
        }
      } else if (simpleAdj[v].length < 2) {
        return {
          status: 'NO_SOLUTION',
          algorithmId: 'hamilton',
          params: { source: start },
          edgeCountAfterDedup: graph.edges.length,
          summaryKey: 'ham.summary_none',
          summaryParams: { states: 1 },
          complexity: hamiltonAlgorithm.complexity,
          stats: { states: 1 },
        };
      }
    }

    // Bản đồ tra nhanh cạnh đóng chu trình về start
    const closingEdgeToStart = new Map();
    for (let u = 1; u <= n; u++) {
      for (const edge of simpleAdj[u]) {
        if (edge.to === start) {
          closingEdgeToStart.set(u, edge.edgeId);
        }
      }
    }

    const visited = new Uint8Array(n + 1);
    visited[start] = 1;
    const pathVertices = [start];
    const pathEdgeIds = [];
    const stack = [{ v: start, edgeIdx: 0 }];

    let states = 1;
    let ops = 0;

    if (context.recordSteps) {
      yield {
        kind: 'step',
        event: {
          type: 'init',
          vertices: [start],
          edges: [],
          vertexStates: { [start]: 'visited' },
          delta: { stack: [start] },
          textKey: 'ham.try',
          textParams: { v: start, depth: 1, n },
        },
      };
    }

    while (stack.length > 0) {
      if (context.signal?.aborted) return { status: 'CANCELLED' };

      const frame = stack[stack.length - 1];
      const u = frame.v;

      // Đủ n đỉnh -> kiểm tra cạnh đóng về start
      if (pathVertices.length === n) {
        const closeEid = closingEdgeToStart.get(u);
        if (closeEid) {
          const cycleVertices = [...pathVertices, start];
          const cycleEdgeIds = [...pathEdgeIds, closeEid];
          if (context.recordSteps) {
            yield {
              kind: 'step',
              event: {
                type: 'done',
                vertices: cycleVertices,
                edges: cycleEdgeIds,
                textKey: 'ham.found',
                textParams: { last: u, start, cycle: cycleVertices.join(' → ') },
              },
            };
          }
          return {
            status: 'FOUND',
            algorithmId: 'hamilton',
            params: { source: start },
            edgeCountAfterDedup: graph.edges.length,
            cycleVertices,
            cycleEdgeIds,
            summaryKey: 'ham.summary_found',
            summaryParams: { cycle: cycleVertices.join(' → '), states },
            complexity: hamiltonAlgorithm.complexity,
            stats: { states },
            focusResult: true,
          };
        }

        // Không đóng được về start -> quay lui
        stack.pop();
        visited[u] = 0;
        pathVertices.pop();
        pathEdgeIds.pop();
        if (context.recordSteps) {
          yield {
            kind: 'step',
            event: {
              type: 'backtrack',
              vertices: [u],
              edges: [],
              vertexStates: { [u]: null },
              delta: { stack: [...pathVertices] },
              textKey: 'ham.backtrack',
              textParams: { v: u },
            },
          };
        }
        continue;
      }

      const neighbors = simpleAdj[u];
      if (frame.edgeIdx >= neighbors.length) {
        stack.pop();
        if (stack.length === 0) break;
        visited[u] = 0;
        pathVertices.pop();
        const removedEid = pathEdgeIds.pop();
        if (context.recordSteps) {
          yield {
            kind: 'step',
            event: {
              type: 'backtrack',
              vertices: [u],
              edges: [],
              vertexStates: { [u]: null },
              edgeStates: removedEid ? { [removedEid]: null } : undefined,
              delta: { stack: [...pathVertices] },
              textKey: 'ham.backtrack',
              textParams: { v: u },
            },
          };
        }
        continue;
      }

      const edge = neighbors[frame.edgeIdx];
      frame.edgeIdx += 1;
      ops += 1;

      if (ops % LIMITS.CHECKPOINT_OPS === 0) {
        yield { kind: 'checkpoint' };
        if (context.signal?.aborted) return { status: 'CANCELLED' };
        if (now() - startTime >= maxMs) {
          return {
            status: 'LIMIT_REACHED',
            algorithmId: 'hamilton',
            params: { source: start },
            edgeCountAfterDedup: graph.edges.length,
            summaryKey: 'ham.summary_limit',
            summaryParams: { reason: `quá thời gian ${maxMs} ms`, states },
            complexity: hamiltonAlgorithm.complexity,
            stats: { states },
          };
        }
      }

      const nxt = edge.to;
      if (visited[nxt]) continue;

      states += 1;
      if (states > maxStates) {
        return {
          status: 'LIMIT_REACHED',
          algorithmId: 'hamilton',
          params: { source: start },
          edgeCountAfterDedup: graph.edges.length,
          summaryKey: 'ham.summary_limit',
          summaryParams: { reason: `vượt ngưỡng ${maxStates} trạng thái`, states },
          complexity: hamiltonAlgorithm.complexity,
          stats: { states },
        };
      }

      visited[nxt] = 1;
      pathVertices.push(nxt);
      pathEdgeIds.push(edge.edgeId);
      stack.push({ v: nxt, edgeIdx: 0 });

      if (context.recordSteps) {
        yield {
          kind: 'step',
          event: {
            type: 'try',
            vertices: [u, nxt],
            edges: [edge.edgeId],
            vertexStates: { [nxt]: 'visited' },
            edgeStates: { [edge.edgeId]: 'visited' },
            delta: { stack: [...pathVertices] },
            textKey: 'ham.try',
            textParams: { v: nxt, depth: pathVertices.length, n },
          },
        };
      }
    }

    return {
      status: 'NO_SOLUTION',
      algorithmId: 'hamilton',
      params: { source: start },
      edgeCountAfterDedup: graph.edges.length,
      summaryKey: 'ham.summary_none',
      summaryParams: { states },
      complexity: hamiltonAlgorithm.complexity,
      stats: { states },
    };
  },
};
