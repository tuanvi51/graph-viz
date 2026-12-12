import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import { parentPort, workerData } from 'node:worker_threads';
import {
  LIMITS,
  SERVER_LIMITS,
  assertArrayBufferBudget,
  buildCompactGraph,
  extractPreviewSubgraph,
  getAlgorithmById,
  parseGraphStream,
  runCompactAlgorithm,
} from '@prj/graph-core';

const COMPACT_ALGORITHMS = new Set(['bfs', 'dijkstra', 'kruskal']);
const COMPACT_THRESHOLD_VERTICES = 2000;

function emitStage(stage) {
  parentPort?.postMessage({ type: 'stage', stage });
}

function buildSummaryJson(result, computeTimeMs) {
  const summary = {
    status: result.status,
    algorithmId: result.algorithmId,
    computeTimeMs,
  };

  if (result.edgeCountAfterDedup !== undefined) summary.edgeCountAfterDedup = result.edgeCountAfterDedup;
  if (result.summaryKey) summary.summaryKey = result.summaryKey;
  if (result.summaryParams) summary.summaryParams = result.summaryParams;
  if (result.complexity) summary.complexity = result.complexity;
  if (result.totalWeightUnits !== undefined) summary.totalWeightUnits = result.totalWeightUnits;
  if (result.totalWeightLabel !== undefined) summary.totalWeightLabel = result.totalWeightLabel;
  if (result.hops !== undefined) summary.hops = result.hops;
  if (result.treeCount !== undefined) summary.treeCount = result.treeCount;
  if (result.hasNegativeCycle !== undefined) summary.hasNegativeCycle = result.hasNegativeCycle;
  if (result.stats) summary.stats = result.stats;

  return summary;
}

async function runWorker() {
  const {
    jobId,
    graphHash,
    inputFilePath,
    inputText,
    directed,
    weighted,
    requestedAlgorithmId,
    params,
    maxVertices,
    maxEdges,
    limitsOverride,
  } = workerData;

  const startedAt = Date.now();
  emitStage('PARSING');
  let canonical = null;

  // Both storage adapters use the canonical streaming parser. Iterating a
  // legacy text payload by line avoids building another graph and adjacency list.
  function* textLines(text) {
    let start = 0;
    while (start < text.length) {
      const end = text.indexOf('\n', start);
      if (end < 0) { yield text.slice(start); return; }
      yield text.slice(start, end);
      start = end + 1;
    }
  }
  const stream = inputFilePath ? createReadStream(inputFilePath, { encoding: 'utf8' }) : null;
  const lines = stream && readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    const parsed = await parseGraphStream(lines ?? textLines(inputText ?? ''), {
      inputFormat: 'TXT_EDGE_LIST', directed: Boolean(directed), weighted: Boolean(weighted),
      maxVertices, maxEdges, maxArrayBufferBytes: SERVER_LIMITS.MAX_ARRAYBUFFER_BYTES,
    });
    if (!parsed.ok || !parsed.canonicalGraph) {
      parentPort?.postMessage({ type: 'error', errorCode: 'GRAPH_PARSE_ERROR',
        errorMessage: parsed.error?.reason || 'Dữ liệu đồ thị không hợp lệ' });
      return;
    }
    canonical = parsed.canonicalGraph;
  } finally {
    lines?.close();
    stream?.destroy();
  }
  const algorithm = getAlgorithmById(requestedAlgorithmId, canonical);

  if (!algorithm) {
    parentPort?.postMessage({
      type: 'error',
      errorCode: 'ALGORITHM_NOT_APPLICABLE',
      errorMessage: `Không tìm thấy thuật toán "${requestedAlgorithmId}"`,
    });
    return;
  }

  const validation = algorithm.validate ? algorithm.validate(canonical, params) : { ok: true };
  if (!validation.ok) {
    parentPort?.postMessage({
      type: 'error',
      errorCode: 'ALGORITHM_NOT_APPLICABLE',
      errorMessage: validation.reasonKey || 'Thuật toán không áp dụng được cho đồ thị này',
    });
    return;
  }

  emitStage('COMPUTING');
  let result;
  if (canonical.n > COMPACT_THRESHOLD_VERTICES && COMPACT_ALGORITHMS.has(algorithm.id)) {
    assertArrayBufferBudget(
      canonical.n,
      canonical.edges.length,
      canonical.directed,
      SERVER_LIMITS.MAX_ARRAYBUFFER_BYTES
    );
    const csr = buildCompactGraph(canonical, SERVER_LIMITS.MAX_ARRAYBUFFER_BYTES);
    result = runCompactAlgorithm(csr, algorithm.id, params);
  } else {
    const mergedLimits = limitsOverride ? { ...LIMITS, ...limitsOverride } : LIMITS;
    const iterator = algorithm.run(canonical, params, {
      recordSteps: false,
      limits: mergedLimits,
    });

    while (true) {
      const step = iterator.next();
      if (step.done) {
        result = step.value;
        break;
      }
    }
  }

  emitStage('WRITING_OUTPUT');
  const computeTimeMs = Date.now() - startedAt;
  const summaryJson = buildSummaryJson(result, computeTimeMs);
  const previewSubgraphJson = extractPreviewSubgraph(
    result,
    canonical,
    null,
    SERVER_LIMITS.PREVIEW_MAX_VERTICES
  );

  const outputPayload = {
    jobId,
    graphHash,
    requestedAlgorithmId,
    resolvedAlgorithmId: algorithm.id,
    params,
    computeTimeMs,
    completedAt: new Date().toISOString(),
    summary: summaryJson,
    result,
  };

  const outputJsonString = JSON.stringify(outputPayload);
  const maxOutputBytes = limitsOverride?.MAX_OUTPUT_BYTES ?? SERVER_LIMITS.MAX_OUTPUT_BYTES;
  const outputBytes = Buffer.byteLength(outputJsonString, 'utf8');
  if (outputBytes > maxOutputBytes) {
    parentPort?.postMessage({
      type: 'error',
      errorCode: 'OUTPUT_TOO_LARGE',
      errorMessage: `Kích thước kết quả (${outputBytes} bytes) vượt quá giới hạn ${maxOutputBytes} bytes`,
    });
    return;
  }

  parentPort?.postMessage({
    type: 'done',
    resolvedAlgorithmId: algorithm.id,
    summaryJson,
    previewSubgraphJson,
    outputJsonString,
  });
}

runWorker().catch((err) => {
  parentPort?.postMessage({
    type: 'error',
    errorCode: 'WORKER_EXECUTION_ERROR',
    errorMessage: err instanceof Error ? err.message : 'Lỗi thực thi worker',
  });
});
