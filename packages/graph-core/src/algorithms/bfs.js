import { LIMITS } from '../limits.js';

export const bfsAlgorithm = {
  id: 'bfs',
  name: 'BFS',
  complexity: 'O(n + m)',
  supportsDirected: true,
  supportsWeighted: false,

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

    const visited = new Uint8Array(n + 1);
    const level = new Int32Array(n + 1).fill(-1);
    const parentVertex = new Int32Array(n + 1);
    const parentEdgeId = new Array(n + 1).fill(null);

    const queue = [source];
    const order = [];
    visited[source] = 1;
    level[source] = 0;

    let ops = 0;

    if (context.recordSteps) {
      const initDist = {};
      for (let v = 1; v <= n; v++) initDist[v] = v === source ? '0' : '∞';
      yield {
        kind: 'step',
        event: {
          type: 'enqueue',
          vertices: [source],
          edges: [],
          vertexStates: { [source]: 'visited' },
          delta: { queue: [...queue], distPatch: initDist },
          textKey: 'bfs.enqueue',
          textParams: { v: source, level: 0 },
        },
      };
    }

    if (hasTarget && source === target) {
      return {
        status: 'FOUND',
        algorithmId: 'bfs',
        params: { source, target },
        edgeCountAfterDedup: graph.edges.length,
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

    let head = 0;
    let foundTarget = false;

    while (head < queue.length && !foundTarget) {
      if (context.signal?.aborted) return { status: 'CANCELLED' };
      const u = queue[head++];
      order.push(u);

      if (context.recordSteps) {
        yield {
          kind: 'step',
          event: {
            type: 'visit',
            vertices: [u],
            edges: parentEdgeId[u] ? [parentEdgeId[u]] : [],
            vertexStates: { [u]: 'visited' },
            delta: { queue: queue.slice(head) },
            textKey: 'bfs.visit',
            textParams: { v: u, level: level[u] },
          },
        };
      }

      const neighbors = graph.adj[u] || [];
      for (const edge of neighbors) {
        ops += 1;
        if (ops % LIMITS.CHECKPOINT_OPS === 0) {
          yield { kind: 'checkpoint' };
          if (context.signal?.aborted) return { status: 'CANCELLED' };
        }

        const v = edge.to;
        if (!visited[v]) {
          visited[v] = 1;
          level[v] = level[u] + 1;
          parentVertex[v] = u;
          parentEdgeId[v] = edge.edgeId;
          queue.push(v);

          if (context.recordSteps) {
            yield {
              kind: 'step',
              event: {
                type: 'enqueue',
                vertices: [u, v],
                edges: [edge.edgeId],
                vertexStates: { [v]: 'visited' },
                edgeStates: { [edge.edgeId]: 'visited' },
                delta: {
                  queue: queue.slice(head),
                  distPatch: { [v]: String(level[v]) },
                  prevPatch: { [v]: String(u) },
                },
                textKey: 'bfs.enqueue',
                textParams: { v, from: u, level: level[v] },
              },
            };
          }

          if (hasTarget && v === target) {
            foundTarget = true;
            if (context.recordSteps) {
              yield {
                kind: 'step',
                event: {
                  type: 'done',
                  vertices: [v],
                  edges: [edge.edgeId],
                  textKey: 'bfs.target_reached',
                  textParams: { target, hops: level[v] },
                },
              };
            }
            break;
          }
        } else if (context.recordSteps && queue.length <= 80) {
          yield {
            kind: 'step',
            event: {
              type: 'skip',
              vertices: [u, v],
              edges: [edge.edgeId],
              textKey: 'bfs.skip',
              textParams: { u, v },
            },
          };
        }
      }
    }

    if (hasTarget) {
      if (!visited[target]) {
        return {
          status: 'UNREACHABLE',
          algorithmId: 'bfs',
          params: { source, target },
          edgeCountAfterDedup: graph.edges.length,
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
        pathEdgeIds.push(parentEdgeId[cur]);
        cur = parentVertex[cur];
      }
      pathVertices.reverse();
      pathEdgeIds.reverse();

      return {
        status: 'FOUND',
        algorithmId: 'bfs',
        params: { source, target },
        edgeCountAfterDedup: graph.edges.length,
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

    return {
      status: 'FOUND',
      algorithmId: 'bfs',
      params: { source },
      edgeCountAfterDedup: graph.edges.length,
      order,
      visitedVertices: order,
      parentTree: {
        n,
        source,
        level: Array.from(level),
        parentVertex: Array.from(parentVertex),
        parentEdgeIds: parentEdgeId,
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
  },
};
