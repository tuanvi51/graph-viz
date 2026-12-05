import { bfsAlgorithm } from './bfs.js';
import { dfsAlgorithm } from './dfs.js';
import { dijkstraAlgorithm } from './dijkstra.js';
import { bellmanFordAlgorithm } from './bellmanFord.js';
import { floydWarshallAlgorithm } from './floydWarshall.js';
import { kruskalAlgorithm } from './kruskal.js';
import { primAlgorithm } from './prim.js';
import { hamiltonAlgorithm } from './hamilton.js';

export const ALGORITHM_REGISTRY = {
  bfs: bfsAlgorithm,
  dfs: dfsAlgorithm,
  dijkstra: dijkstraAlgorithm,
  bellman_ford: bellmanFordAlgorithm,
  floyd_warshall: floydWarshallAlgorithm,
  kruskal: kruskalAlgorithm,
  prim: primAlgorithm,
  hamilton: hamiltonAlgorithm,
};

/**
 * Chọn thuật toán thực tế cho ID đã chọn.
 * Với 'auto_sp': Không trọng số -> BFS; có trọng số không âm -> Dijkstra; có cạnh âm -> Bellman-Ford.
 * Khi người dùng chọn thủ công, tuyệt đối không âm thầm đổi sang thuật toán khác.
 */
export function resolveAlgorithmId(selectedId, graph) {
  if (selectedId !== 'auto_sp') {
    return selectedId;
  }
  if (!graph || !graph.weighted) {
    return 'bfs';
  }
  const hasNegative = graph.edges.some((e) => e.weightUnits < 0);
  return hasNegative ? 'bellman_ford' : 'dijkstra';
}

export function getAlgorithmById(selectedId, graph) {
  const actualId = resolveAlgorithmId(selectedId, graph);
  return ALGORITHM_REGISTRY[actualId] || null;
}
