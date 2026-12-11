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

export function resolveAlgorithmId(selectedId, graphOrMeta) {
  if (selectedId !== 'auto_sp') {
    return selectedId;
  }
  if (!graphOrMeta || !graphOrMeta.weighted) {
    return 'bfs';
  }
  const hasNegative =
    graphOrMeta.hasNegativeEdge === true ||
    (Array.isArray(graphOrMeta.edges) && graphOrMeta.edges.some((e) => e.weightUnits < 0));
  return hasNegative ? 'bellman_ford' : 'dijkstra';
}

export function getAlgorithmById(selectedId, graph) {
  const actualId = resolveAlgorithmId(selectedId, graph);
  return ALGORITHM_REGISTRY[actualId] || null;
}
