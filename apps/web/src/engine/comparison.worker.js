import { getAlgorithmById } from '@prj/graph-core/algorithms';
import { canonicalizeGraph } from '@prj/graph-core/canonicalizer';
import { LIMITS } from '../config/limits.js';

function run(algorithmId, graph, params) {
  const algo = getAlgorithmById(algorithmId, graph);
  if (!algo) throw new Error(`Không tìm thấy thuật toán "${algorithmId}".`);
  const validation = algo.validate?.(graph, params) ?? { ok: true };
  if (!validation.ok) return {
    status: 'NOT_APPLICABLE', summaryKey: validation.reasonKey,
    summaryParams: validation.reasonParams, complexity: algo.complexity, computeMs: 0,
  };
  const start = performance.now();
  const iterator = algo.run(graph, params, { recordSteps: false, limits: LIMITS });
  let step;
  do { step = iterator.next(); } while (!step.done);
  return { ...step.value, computeMs: Number((performance.now() - start).toFixed(2)) };
}

self.onmessage = ({ data: { graph, params, paramsA, paramsB, algoA, algoB } }) => {
  try {
    const canon = canonicalizeGraph(graph);
    self.postMessage({ comparison: {
      algoA,
      algoB,
      resA: run(algoA, canon, paramsA ?? params),
      resB: run(algoB, canon, paramsB ?? params),
    } });
  } catch (error) {
    self.postMessage({ error: error?.message || 'Không chạy được so sánh.' });
  }
};
