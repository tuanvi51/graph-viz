import { performance } from 'node:perf_hooks';
import {
  buildCompactGraph,
  canonicalizeGraph,
  generateSampleGraph,
  parseGraphInput,
  runCompactAlgorithm,
} from '../src/index.js';

function bench(label, fn) {
  const startMem = process.memoryUsage().rss;
  const t0 = performance.now();
  const out = fn();
  const ms = (performance.now() - t0).toFixed(1);
  const deltaMb = ((process.memoryUsage().rss - startMem) / (1024 * 1024)).toFixed(1);
  console.log(`${label.padEnd(42)} | ${ms.padStart(8)} ms | RSS delta: ${deltaMb} MiB | ${out}`);
}

console.log('--- PRJ1 Server Resource Benchmark ---');
const g50k = generateSampleGraph({ type: 'random_sparse', n: 50_000, weighted: true, seed: 42 });
const parsed50k = parseGraphInput(g50k.rawInput, {
  directed: false,
  weighted: true,
  maxVertices: 100_000,
  maxEdges: 500_000,
});
const canon50k = canonicalizeGraph(parsed50k.graph);
const csr50k = buildCompactGraph(canon50k);

bench('BFS CSR (n=50k, m=100k)', () => {
  const res = runCompactAlgorithm(csr50k, 'bfs', { source: 1, target: 49_999 });
  return `status=${res.status}`;
});

bench('Dijkstra CSR (n=50k, m=100k)', () => {
  const res = runCompactAlgorithm(csr50k, 'dijkstra', { source: 1, target: 49_999 });
  return `status=${res.status}, w=${res.totalWeightLabel}`;
});

bench('Kruskal CSR (n=50k, m=100k)', () => {
  const res = runCompactAlgorithm(csr50k, 'kruskal', {});
  return `status=${res.status}, edges=${res.treeEdgeIds.length}`;
});
