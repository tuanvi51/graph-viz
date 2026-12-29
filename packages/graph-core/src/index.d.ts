export interface LimitsConfig {
  MAX_VERTICES: number;
  MAX_EDGES: number;
  MAX_JSON_BYTES: number;
  WEIGHT_SCALE: number;
  MAX_ABS_WEIGHT: number;
  MAX_ABS_WEIGHT_UNITS: number;
  MAX_DECIMAL_PLACES: number;
  MAX_HISTORY_EVENTS: number;
  MAX_HISTORY_BYTES: number;
  SNAPSHOT_INTERVAL: number;
  RUNNER_SLICE_MS: number;
  RUNNER_SLICE_OPS: number;
  CHECKPOINT_OPS: number;
  CHUNK_MAX_EVENTS: number;
  FLOYD_DETAILED_MAX_N: number;
  FLOYD_MATRIX_FULL_MAX_N: number;
  FLOYD_MATRIX_PAGE_SIZE: number;
  HAMILTON_MAX_MS: number;
  HAMILTON_MAX_STATES: number;
  FORCE_DEFAULT_TICKS: number;
  FORCE_MAX_MS: number;
  DEFAULT_SEED: number;
  NODE_RADIUS: number;
  COLLIDE_PADDING: number;
  COMPONENT_GAP: number;
  MIN_ZOOM: number;
  MAX_ZOOM: number;
  JSON_SCHEMA_VERSION: number;
}

export declare function formatWeightUnits(units: number | bigint | null | undefined): string;

export interface GraphEdge {
  id: string;
  stableKey?: string;
  u: number;
  v: number;
  weightUnits: number;
  weightLabel: string;
  sourceLine?: number;
}

export interface AdjacencyEdge {
  edgeId: string;
  stableKey?: string;
  from: number;
  to: number;
  weightUnits: number;
  weightLabel: string;
  isSelfLoop: boolean;
}

export interface ParsedGraph {
  n: number;
  directed: boolean;
  weighted: boolean;
  weightScale: number;
  edges: GraphEdge[];
  adj: AdjacencyEdge[][];
  graphRevision?: number;
  inputRevision?: number;
  rawInput?: string;
  normalizationReport?: {
    inputEdgeCount: number;
    keptEdgeCount: number;
    droppedCount: number;
    droppedLines: number[];
    dropped: Array<{ sourceLine: number | null; u: number; v: number; weightLabel: string }>;
    removedLoopCount: number;
    removedLoopLines: Array<number | undefined>;
    defaultedWeightCount?: number;
    ignoredWeightCount?: number;
    usedHeaderFormat?: boolean;
    headerFallbackLine?: number;
  };
  displayLabels?: Record<number, string>;
}

export interface CanonicalGraph {
  n: number;
  directed: boolean;
  weighted: boolean;
  weightScale: number;
  edges: GraphEdge[];
  adj: AdjacencyEdge[][];
  hasNegativeEdge: boolean;
  canonical: true;
}

export interface ParseGraphError {
  line: number | null;
  reason: string;
  suggestion: string;
}

export interface ParseGraphResult {
  ok: boolean;
  graph?: ParsedGraph;
  error?: ParseGraphError;
}

export declare const LIMITS: Readonly<LimitsConfig>;
export declare const SERVER_LIMITS: Readonly<{
  MAX_UPLOAD_BYTES: number;
  MAX_LINE_LENGTH: number;
  MAX_OUTPUT_BYTES: number;
  MAX_ARRAYBUFFER_BYTES: number;
  PREVIEW_MAX_VERTICES: number;
  ALGORITHMS: Record<string, { maxVertices: number; maxEdges: number; timeoutMs: number }>;
}>;
export declare const ALGO_VERSIONS: Readonly<Record<string, number>>;

export declare function assertArrayBufferBudget(
  n: number,
  m: number,
  directed: boolean,
  maxBytes?: number
): { totalBytes: number; arcCount: number };

export declare function parseGraphStream(
  lineIterable: AsyncIterable<string> | Iterable<string>,
  options?: {
    jsonChunks?: boolean;
    inputFormat?: 'TXT_EDGE_LIST' | 'CSV' | 'JSON';
    directed?: boolean;
    weighted?: boolean;
    zeroIndexed?: boolean;
    flexibleWeights?: boolean;
    preferExplicitFlags?: boolean;
    maxVertices?: number;
    maxEdges?: number;
    maxLineLength?: number;
    maxArrayBufferBytes?: number;
  }
): Promise<{
  ok: boolean;
  inputFormat?: 'TXT_EDGE_LIST' | 'CSV' | 'JSON';
  canonicalGraph?: CanonicalGraph;
  canonicalText?: string;
  graphHash?: string;
  hasCustomLabels?: boolean;
  labelMap?: Array<string | null> | null;
  error?: ParseGraphError;
}>;

export declare function getArtifactFormatMeta(format?: 'json' | 'txt' | 'csv'): {
  contentType: string;
  extension: string;
};

export declare function streamFormattedArtifactChunks(
  artifact: Record<string, unknown>,
  format?: 'json' | 'txt' | 'csv',
  labelMap?: Array<string | null> | null
): Generator<string, void, unknown>;

export declare function formatArtifactOutput(
  artifact: Record<string, unknown>,
  format?: 'json' | 'txt' | 'csv',
  labelMap?: Array<string | null> | null
): {
  contentType: string;
  extension: string;
  content: string;
};

export declare function extractPreviewSubgraph(
  result: Record<string, unknown>,
  canonicalGraph: CanonicalGraph,
  labelMap?: Array<string | null> | null,
  maxVertices?: number
): {
  n: number;
  edgeCount: number;
  directed: boolean;
  weighted: boolean;
  displayLabels: Record<number, string>;
  rawInput: string;
} | null;

export declare function reconstructSingleSourcePath(
  fullResult: Record<string, unknown>,
  target: number
): Record<string, unknown> | null;

export declare function reconstructFloydPath(
  fwResult: Record<string, unknown>,
  u: number,
  v: number
): {
  ok: boolean;
  status: string;
  pathVertices: number[];
  pathEdgeIds: string[];
  costLabel: string;
};

export declare function generateSampleGraph(options?: {
  type?: 'random_sparse' | 'random_dense' | 'tree' | 'dag' | 'grid' | 'negative_weight_dag';
  n?: number;
  m?: number;
  directed?: boolean;
  weighted?: boolean;
  minWeight?: number;
  maxWeight?: number;
  seed?: number;
}): {
  n: number;
  m: number;
  directed: boolean;
  weighted: boolean;
  rawInput: string;
};

export declare function sha256Hex(input: string | Uint8Array): string;
export declare function parseGraphInput(
  rawText: string,
  options?: {
    directed?: boolean;
    weighted?: boolean;
    prevGraph?: ParsedGraph | null;
    graphRevision?: number;
    inputRevision?: number;
    maxVertices?: number;
    maxEdges?: number;
  }
): ParseGraphResult;

export declare function parseFlexibleGraphInput(
  rawText: string,
  options?: {
    directed?: boolean;
    weighted?: boolean;
    prevGraph?: ParsedGraph | null;
    maxVertices?: number;
    maxEdges?: number;
    flexibleWeights?: boolean;
    preferExplicitFlags?: boolean;
    preserveVertexLabelCase?: boolean;
  }
): {
  ok: boolean;
  inputFormat?: 'TXT_EDGE_LIST' | 'CSV' | 'JSON';
  usedHeaderFormat?: boolean;
  inferredDirected?: boolean;
  inferredWeighted?: boolean;
  graph?: ParsedGraph;
  canonicalGraph?: CanonicalGraph;
  canonicalText?: string;
  graphHash?: string;
  hasCustomLabels?: boolean;
  labelMap?: Array<string | null> | null;
  displayLabels?: Record<number, string> | null;
  error?: ParseGraphError;
};
export declare function canonicalizeGraph(graph: {
  n: number;
  directed: boolean;
  weighted: boolean;
  weightScale?: number;
  edges: Array<{ u: number; v: number; weightUnits: number }>;
}): CanonicalGraph;
export declare function serializeCanonicalGraph(graph: CanonicalGraph | ParsedGraph): string;
export declare function computeGraphHash(graph: CanonicalGraph | ParsedGraph): string;
export declare function resolveAlgorithmId(
  selectedId: string,
  graphOrMeta?: { weighted?: boolean; hasNegativeEdge?: boolean; edges?: GraphEdge[] }
): string;
export declare function buildCacheKey(input: {
  scope?: 'SHARED' | 'PRIVATE';
  ownerUserId?: string | null;
  graphHash: string;
  requestedAlgorithmId: string;
  graphMeta?: { weighted?: boolean; hasNegativeEdge?: boolean; edges?: GraphEdge[] };
  params?: Record<string, unknown>;
  algoVersions?: Record<string, number>;
}): {
  cacheKey: string;
  scope: 'SHARED' | 'PRIVATE';
  resolvedAlgorithmId: string;
  normalizedParams: Record<string, unknown>;
  paramsHash: string;
  algoVersion: number;
};
