import { z } from 'zod';

export const ALGORITHM_IDS = [
  'auto_sp',
  'bfs',
  'dfs',
  'dijkstra',
  'bellman_ford',
  'floyd_warshall',
  'kruskal',
  'prim',
  'hamilton',
] as const;

export const JOB_STATUSES = [
  'PENDING',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'TIMEOUT',
  'CANCELLED',
] as const;

export type AlgorithmId = (typeof ALGORITHM_IDS)[number];
export type JobStatusDto = (typeof JOB_STATUSES)[number];

function vertexRefSchema(max: number) {
  return z.preprocess(
    (v) => {
      if (typeof v === 'number') return v;
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (/^[1-9]\d*$/.test(trimmed)) {
          const asNum = Number(trimmed);
          if (Number.isSafeInteger(asNum) && asNum <= max) return asNum;
        }
        return trimmed;
      }
      return v;
    },
    z.union([
      z.number().int().min(1).max(max),
      z
        .string()
        .min(1)
        .max(128)
        .refine((s) => !/^-\d+$/.test(s) && !/^-?\d+\.\d+$/.test(s), {
          message: 'Đỉnh không hợp lệ',
        }),
    ])
  );
}

function optionalVertexSchema(max = 100_000) {
  return z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : v),
    vertexRefSchema(max).optional()
  );
}

export const jobParamsSchema = z
  .object({
    source: optionalVertexSchema(100_000),
    target: optionalVertexSchema(100_000),
    dfsMode: z.enum(['cycle', 'path', 'traversal']).optional(),
  })
  .default({});

export const CACHE_SCOPES = ['SHARED', 'PRIVATE'] as const;
export type CacheScopeDto = (typeof CACHE_SCOPES)[number];

export const createJobSchema = z.object({
  graphId: z.string().uuid('ID đồ thị không hợp lệ'),
  algorithmId: z.enum(ALGORITHM_IDS, {
    errorMap: () => ({ message: 'Thuật toán không được hỗ trợ' }),
  }),
  params: jobParamsSchema,
  cacheScope: z.enum(CACHE_SCOPES).default('SHARED'),
});

export const listJobsQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  graphId: z.string().uuid().optional(),
});

export const jobIdParamSchema = z.object({
  id: z.string().uuid('ID tác vụ không hợp lệ'),
});

export type CreateJobInput = z.infer<typeof createJobSchema>;
export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;

export interface JobSummaryJson {
  status: string;
  algorithmId: string;
  edgeCountAfterDedup?: number;
  summaryKey?: string;
  summaryParams?: Record<string, unknown>;
  complexity?: string;
  totalWeightUnits?: number;
  totalWeightLabel?: string;
  hops?: number;
  treeCount?: number;
  hasNegativeCycle?: boolean;
  computeTimeMs?: number;
  stats?: Record<string, unknown>;
}

export const downloadFormatSchema = z.object({
  format: z.enum(['json', 'txt', 'csv']).default('json'),
});

export const pairQuerySchema = z.object({
  u: vertexRefSchema(1_000),
  v: vertexRefSchema(1_000),
});

export interface PairQueryResultDto {
  u: number;
  v: number;
  uLabel: string;
  vLabel: string;
  ok: boolean;
  status: string;
  pathVertices: number[];
  pathVerticesLabeled?: string[];
  pathEdgeIds: string[];
  costLabel: string;
}

export interface PreviewSubgraphDto {
  n: number;
  edgeCount: number;
  directed: boolean;
  weighted: boolean;
  displayLabels: Record<number, string>;
  rawInput: string;
}

export interface JobDto {
  id: string;
  userGraphId: string | null;
  graphTitle: string | null;
  graphBlobId: string;
  requestedAlgorithmId: string;
  resolvedAlgorithmId: string;
  params: Record<string, unknown>;
  status: JobStatusDto;
  cacheHit: boolean;
  cacheScope: CacheScopeDto;
  cacheId: string | null;
  summaryJson: JobSummaryJson | null;
  previewSubgraph: PreviewSubgraphDto | null;
  artifactAvailable: boolean;
  artifactExpiresAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}
