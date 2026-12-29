import { LIMITS } from '../limits.js';

export const dfsAlgorithm = {
  id: 'dfs',
  name: 'DFS',
  complexity: 'O(n + m)',
  supportsDirected: true,
  supportsWeighted: false,

  validate(graph, params = {}) {
    if (!graph || graph.n < 1) {
      return { ok: false, reasonKey: 'err.empty_graph' };
    }
    const hasSource =
      params.source !== undefined &&
      params.source !== null &&
      String(params.source).trim() !== '';
    const hasTarget = String(params.target ?? '').trim() !== '';
    const mode = params.dfsMode || (hasTarget ? 'path' : 'cycle');
    if (mode === 'path' && !hasTarget) {
      return { ok: false, reasonKey: 'err.dfs_target_required' };
    }
    if (mode !== 'cycle' || hasSource) {
      const source = hasSource ? Number(params.source) : 1;
      if (!Number.isInteger(source) || source < 1 || source > graph.n) {
        return { ok: false, reasonKey: 'err.invalid_vertex', reasonParams: { n: graph.n } };
      }
    }
    if (hasTarget) {
      const target = Number(params.target);
      if (!Number.isInteger(target) || target < 1 || target > graph.n) {
        return { ok: false, reasonKey: 'err.invalid_vertex', reasonParams: { n: graph.n } };
      }
    }
    return { ok: true };
  },

  *run(graph, params = {}, context = {}) {
    const n = graph.n;
    const hasSource =
      params.source !== undefined &&
      params.source !== null &&
      String(params.source).trim() !== '';
    const hasTarget = String(params.target ?? '').trim() !== '';
    const mode = params.dfsMode || (hasTarget ? 'path' : 'cycle');
    const source = hasSource ? Number(params.source) : 1;
    const target = hasTarget ? Number(params.target) : null;

    if (mode === 'path' && !hasTarget) {
      return {
        status: 'NOT_APPLICABLE',
        algorithmId: 'dfs',
        summaryKey: 'err.dfs_target_required',
        complexity: dfsAlgorithm.complexity,
      };
    }

    if (mode === 'path' && source === target) {
      return {
        status: 'FOUND',
        algorithmId: 'dfs',
        params: { dfsMode: 'path', source, target },
        edgeCountAfterDedup: graph.edges.length,
        pathVertices: [source],
        pathEdgeIds: [],
        hops: 0,
        visitedVertices: [source],
        summaryKey: 'dfs.summary_path',
        summaryParams: { source, target, path: String(source), hops: 0 },
        complexity: 'O(n + m)',
        focusResult: true,
      };
    }

    // color: 0 = chưa thăm, 1 = đang trên đường đi hiện tại (on stack), 2 = đã xong
    const color = new Uint8Array(n + 1);
    const parentVertex = new Int32Array(n + 1);
    const parentEdgeId = new Array(n + 1).fill(null);
    const order = [];

    const startList =
      mode === 'cycle' && !hasSource
        ? Array.from({ length: n }, (_, idx) => idx + 1)
        : [source];

    let ops = 0;

    for (const root of startList) {
      if (color[root] !== 0) continue;

      const stack = [{ v: root, edgeIdx: 0, viaEdgeId: null }];
      color[root] = 1;
      order.push(root);

      if (context.recordSteps) {
        yield {
          kind: 'step',
          event: {
            type: 'visit',
            vertices: [root],
            edges: [],
            vertexStates: { [root]: 'visited' },
            delta: { stack: stack.map((f) => f.v) },
            textKey: 'dfs.visit',
            textParams: { v: root, depth: 0 },
          },
        };
      }

      while (stack.length > 0) {
        if (context.signal?.aborted) return { status: 'CANCELLED' };

        const frame = stack[stack.length - 1];
        const u = frame.v;
        const neighbors = graph.adj[u] || [];

        if (frame.edgeIdx >= neighbors.length) {
          color[u] = 2;
          stack.pop();
          if (context.recordSteps) {
            yield {
              kind: 'step',
              event: {
                type: 'backtrack',
                vertices: [u],
                edges: [],
                delta: { stack: stack.map((f) => f.v) },
                textKey: 'dfs.backtrack',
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
        }

        const v = edge.to;

        // Quy ước đa đồ thị vô hướng: chỉ bỏ qua đúng edgeId đi từ cha xuống, KHÔNG bỏ qua mọi cạnh tới cha
        if (!graph.directed && edge.edgeId === frame.viaEdgeId) {
          continue;
        }

        if (color[v] === 0) {
          color[v] = 1;
          parentVertex[v] = u;
          parentEdgeId[v] = edge.edgeId;
          order.push(v);
          stack.push({ v, edgeIdx: 0, viaEdgeId: edge.edgeId });

          if (context.recordSteps) {
            yield {
              kind: 'step',
              event: {
                type: 'push',
                vertices: [u, v],
                edges: [edge.edgeId],
                vertexStates: { [v]: 'visited' },
                edgeStates: { [edge.edgeId]: 'visited' },
                delta: {
                  stack: stack.map((f) => f.v),
                  prevPatch: { [v]: String(u) },
                },
                textKey: 'dfs.push',
                textParams: { v, from: u },
              },
            };
          }

          if (mode === 'path' && v === target) {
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

            if (context.recordSteps) {
              yield {
                kind: 'step',
                event: {
                  type: 'done',
                  vertices: pathVertices,
                  edges: pathEdgeIds,
                  textKey: 'dfs.target_reached',
                  textParams: { target },
                },
              };
            }

            return {
              status: 'FOUND',
              algorithmId: 'dfs',
              params: { dfsMode: 'path', source, target },
              edgeCountAfterDedup: graph.edges.length,
              pathVertices,
              pathEdgeIds,
              hops: pathEdgeIds.length,
              visitedVertices: order,
              summaryKey: 'dfs.summary_path',
              summaryParams: {
                source,
                target,
                path: pathVertices.join(' → '),
                hops: pathEdgeIds.length,
              },
              complexity: 'O(n + m)',
              focusResult: true,
            };
          }
        } else if (mode === 'cycle' && color[v] === 1) {
          // Tìm thấy chu trình: lấy đoạn trên stack từ vị trí chứa v tới đỉnh u hiện tại, rồi đóng bằng cạnh (u -> v)
          const startPos = stack.findIndex((f) => f.v === v);
          const cycleVertices = [];
          const cycleEdgeIds = [];
          for (let i = startPos; i < stack.length; i++) {
            cycleVertices.push(stack[i].v);
            if (i > startPos) {
              cycleEdgeIds.push(stack[i].viaEdgeId);
            }
          }
          cycleVertices.push(v);
          cycleEdgeIds.push(edge.edgeId);

          if (context.recordSteps) {
            const vStates = {};
            const eStates = {};
            for (const cv of cycleVertices) vStates[cv] = 'cycle';
            for (const ce of cycleEdgeIds) eStates[ce] = 'cycle';
            yield {
              kind: 'step',
              event: {
                type: 'cycle',
                vertices: cycleVertices,
                edges: cycleEdgeIds,
                vertexStates: vStates,
                edgeStates: eStates,
                textKey: 'dfs.cycle_found',
                textParams: { u, v, cycle: cycleVertices.join(' → ') },
              },
            };
          }

          return {
            status: 'FOUND',
            algorithmId: 'dfs',
            params: hasSource ? { dfsMode: 'cycle', source } : { dfsMode: 'cycle' },
            edgeCountAfterDedup: graph.edges.length,
            hasCycle: true,
            cycleVertices,
            cycleEdgeIds,
            visitedVertices: order,
            summaryKey: 'dfs.summary_cycle',
            summaryParams: {
              cycle: cycleVertices.join(' → '),
              length: cycleEdgeIds.length,
            },
            complexity: 'O(n + m)',
            focusResult: true,
          };
        }
      }
    }

    if (mode === 'path') {
      return {
        status: 'UNREACHABLE',
        algorithmId: 'dfs',
        params: { dfsMode: 'path', source, target },
        edgeCountAfterDedup: graph.edges.length,
        visitedVertices: order,
        summaryKey: 'bfs.summary_unreachable',
        summaryParams: { source, target },
        complexity: 'O(n + m)',
        focusResult: false,
      };
    }

    if (mode === 'cycle') {
      return {
        status: 'NO_SOLUTION',
        algorithmId: 'dfs',
        params: hasSource ? { dfsMode: 'cycle', source } : { dfsMode: 'cycle' },
        edgeCountAfterDedup: graph.edges.length,
        hasCycle: false,
        visitedVertices: order,
        summaryKey: 'dfs.summary_no_cycle',
        summaryParams: hasSource
          ? { n, source, visitedCount: order.length }
          : { n },
        complexity: 'O(n + m)',
        focusResult: false,
      };
    }

    return {
      status: 'FOUND',
      algorithmId: 'dfs',
      params: { dfsMode: 'traversal', source },
      edgeCountAfterDedup: graph.edges.length,
      order,
      visitedVertices: order,
      parentTree: {
        n,
        source,
        parentVertex: Array.from(parentVertex),
        parentEdgeIds: parentEdgeId,
      },
      summaryKey: 'dfs.summary_traversal',
      summaryParams: {
        source,
        order: order.join(' → '),
        visitedCount: order.length,
        n,
      },
      complexity: 'O(n + m)',
      focusResult: false,
    };
  },
};
