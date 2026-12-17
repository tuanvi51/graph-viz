import { canonicalizeGraph, computeGraphHash } from '@prj/graph-core/canonicalizer';
import { formatArtifactOutput } from '@prj/graph-core/formats';

function toStableEdgeId(id, edgeById, directed) {
  if (typeof id !== 'string') return String(id);
  if (id.includes('>') || id.includes('-')) return id;
  const edge = edgeById.get(id);
  if (!edge) return id;
  const pair = directed
    ? `${edge.u}>${edge.v}`
    : `${Math.min(edge.u, edge.v)}-${Math.max(edge.u, edge.v)}`;
  return `${pair}:${edge.weightUnits ?? 1000}`;
}

export function buildLabelMapArray(graph) {
  const displayLabels = graph?.displayLabels;
  if (!displayLabels || !graph?.n) return null;
  const arr = [null];
  for (let i = 1; i <= graph.n; i++) {
    arr.push(displayLabels[i] != null ? String(displayLabels[i]) : String(i));
  }
  return arr;
}

export function buildLocalArtifactPayload({ result, graph, algorithmId, params = {} }) {
  const edgeById = new Map();
  if (Array.isArray(graph?.edges)) {
    for (const e of graph.edges) {
      if (e?.id) edgeById.set(e.id, e);
    }
  }
  const directed = Boolean(graph?.directed);
  const convertEdges = (ids) =>
    Array.isArray(ids) ? ids.map((id) => toStableEdgeId(id, edgeById, directed)) : ids;

  let graphHash = 'local-graph';
  if (graph && Array.isArray(graph.edges) && graph.n >= 1) {
    try {
      graphHash = computeGraphHash(canonicalizeGraph(graph));
    } catch {
      graphHash = 'local-graph';
    }
  }

  const normalizedResult = result
    ? {
        ...result,
        ...(result.pathEdgeIds ? { pathEdgeIds: convertEdges(result.pathEdgeIds) } : {}),
        ...(result.treeEdgeIds ? { treeEdgeIds: convertEdges(result.treeEdgeIds) } : {}),
        ...(result.cycleEdgeIds ? { cycleEdgeIds: convertEdges(result.cycleEdgeIds) } : {}),
      }
    : {};

  const resolvedAlgorithmId = result?.algorithmId || algorithmId || 'unknown';

  return {
    jobId: 'local-browser-run',
    graphHash,
    requestedAlgorithmId: algorithmId || resolvedAlgorithmId,
    resolvedAlgorithmId,
    params,
    computeTimeMs: result?.computeMs ?? 0,
    completedAt: new Date().toISOString(),
    summary: {
      status: result?.status || 'UNKNOWN',
      algorithmId: resolvedAlgorithmId,
      ...(result?.totalWeightLabel !== undefined ? { totalWeightLabel: result.totalWeightLabel } : {}),
      ...(result?.hops !== undefined ? { hops: result.hops } : {}),
    },
    result: normalizedResult,
  };
}

export function exportLocalResultArtifact({
  result,
  graph,
  algorithmId,
  params = {},
  format = 'json',
}) {
  const payload = buildLocalArtifactPayload({ result, graph, algorithmId, params });
  const labelMap = buildLabelMapArray(graph);
  return formatArtifactOutput(payload, format, labelMap);
}

export function downloadLocalResultArtifact({
  result,
  graph,
  algorithmId,
  params = {},
  format = 'json',
}) {
  if (typeof document === 'undefined' || !result) return;
  const out = exportLocalResultArtifact({ result, graph, algorithmId, params, format });
  const resolved = result?.algorithmId || algorithmId || 'graph';
  const blob = new Blob([out.content], { type: out.contentType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `result-${resolved}.${out.extension}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
