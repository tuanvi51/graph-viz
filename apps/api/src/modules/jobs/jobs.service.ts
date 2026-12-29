import { randomUUID } from 'node:crypto';
import {
  ALGO_VERSIONS,
  SERVER_LIMITS,
  buildCacheKey,
  extractPreviewSubgraph,
  formatArtifactOutput,
  getArtifactFormatMeta,
  reconstructFloydPath,
  reconstructSingleSourcePath,
  sha256Hex,
} from '@prj/graph-core';
import {
  ERROR_CODES,
  type CreateJobInput,
  type JobDto,
  type JobSummaryJson,
  type ListJobsQuery,
  type PairQueryResultDto,
  type PreviewSubgraphDto,
} from '@prj/shared';
import { AppError } from '../../core/errors/AppError.js';
import type { JobProgressEvent, JobQueue } from '../../core/queue/JobQueue.js';
import type { StorageProvider } from '../../core/storage/StorageProvider.js';
import type { ComputationJobWithRelations, JobsRepository } from './jobs.repository.js';
import { streamArtifact } from './artifactStream.js';

function sanitizeDownloadFilename(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, '_');
}

function artifactKeyWithinRetention(job: ComputationJobWithRelations): string | null {
  if (job.status !== 'COMPLETED' || (job.artifactExpiresAt && job.artifactExpiresAt <= new Date())) {
    return null;
  }
  return job.outputStorageKey;
}

export function toJobDto(job: ComputationJobWithRelations): JobDto {
  return {
    id: job.id,
    userGraphId: job.userGraphId,
    graphTitle: job.userGraph?.title ?? null,
    graphBlobId: job.graphBlobId,
    requestedAlgorithmId: job.requestedAlgorithmId,
    resolvedAlgorithmId: job.resolvedAlgorithmId,
    params: (job.params as Record<string, unknown>) ?? {},
    status: job.status,
    cacheHit: job.cacheHit,
    cacheScope: job.cacheScope,
    cacheId: job.cacheId,
    summaryJson: (job.summaryJson as JobSummaryJson | null) ?? null,
    previewSubgraph: (job.previewSubgraphJson as PreviewSubgraphDto | null) ?? null,
    artifactAvailable: artifactKeyWithinRetention(job) !== null,
    artifactExpiresAt: job.artifactExpiresAt ? job.artifactExpiresAt.toISOString() : null,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt ? job.startedAt.toISOString() : null,
    completedAt: job.completedAt ? job.completedAt.toISOString() : null,
  };
}

export class JobsService {
  private readonly algoVersions: Record<string, number>;

  constructor(
    private readonly repo: JobsRepository,
    private readonly queue: JobQueue,
    private readonly storage: StorageProvider,
    private readonly maxConcurrentJobsPerUser: number,
    private readonly artifactTtlDays = 30,
    algoVersions?: Record<string, number>
  ) {
    this.algoVersions = algoVersions ?? { ...ALGO_VERSIONS };
  }

  private async availableArtifactKey(job: ComputationJobWithRelations): Promise<string | null> {
    const key = artifactKeyWithinRetention(job);
    return key && await this.storage.exists(key) ? key : null;
  }

  private async requireArtifactKey(job: ComputationJobWithRelations): Promise<string> {
    const key = await this.availableArtifactKey(job);
    if (key === null) {
      throw new AppError(
        410,
        ERROR_CODES.ARTIFACT_EXPIRED,
        'File kết quả không còn khả dụng. Vui lòng chạy lại tác vụ.'
      );
    }
    return key;
  }

  private async loadLabelMap(labelMapStorageKey: string | null): Promise<Array<string | null> | null> {
    if (!labelMapStorageKey) return null;
    try {
      const text = await this.storage.getText(labelMapStorageKey);
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  private resolveVertexRef(
    raw: number | string | undefined,
    vertexCount: number,
    labelMap: Array<string | null> | null,
    paramLabel: string
  ): number | undefined {
    if (raw === undefined) return undefined;
    const trimmed = String(raw).trim();

    if (labelMap) {
      const ciMatches: Array<{ id: number; label: string }> = [];
      const lowerTarget = trimmed.toLowerCase();
      for (let id = 1; id <= vertexCount; id++) {
        const lbl = labelMap[id];
        if (lbl === null || lbl === undefined) continue;
        const normalizedLabel = String(lbl).trim();
        if (normalizedLabel === trimmed) {
          return id;
        }
        if (normalizedLabel.toLowerCase() === lowerTarget) {
          ciMatches.push({ id, label: normalizedLabel });
        }
      }
      if (ciMatches.length === 1) {
        return ciMatches[0]!.id;
      }
      if (ciMatches.length > 1) {
        const sample = ciMatches.slice(0, 3).map((m) => m.label).join(', ');
        throw new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          `${paramLabel} "${trimmed}" bị trùng không phân biệt hoa/thường (${sample}). Vui lòng nhập đúng chữ hoa/thường.`
        );
      }
      const hasNumericLabels = labelMap.some(
        (lbl, idx) => idx >= 1 && lbl !== null && lbl !== undefined && /^(0|[1-9]\d*)$/.test(String(lbl).trim())
      );
      if (!hasNumericLabels) {
        const num = typeof raw === 'number' ? raw : /^[1-9]\d*$/.test(trimmed) ? Number(trimmed) : NaN;
        if (Number.isInteger(num) && num >= 1 && num <= vertexCount) {
          return num;
        }
      }
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `Không tìm thấy ${paramLabel} "${trimmed}" trong đồ thị`
      );
    }

    const num = typeof raw === 'number' ? raw : /^[1-9]\d*$/.test(trimmed) ? Number(trimmed) : NaN;
    if (!Number.isInteger(num) || num < 1) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `${paramLabel} "${trimmed}" không hợp lệ (cần số nguyên 1..${vertexCount})`
      );
    }
    if (num > vertexCount) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `${paramLabel} ${num} vượt quá số đỉnh n = ${vertexCount}`
      );
    }
    return num;
  }

  private async applyLabelsToSummary(
    summary: JobSummaryJson | null,
    labelMapStorageKey: string | null
  ): Promise<JobSummaryJson | null> {
    if (!summary || !summary.summaryParams || !labelMapStorageKey) return summary;
    const labelMap = await this.loadLabelMap(labelMapStorageKey);
    if (!labelMap) return summary;

    const mapId = (val: unknown): string => {
      const idx = Number(String(val).trim());
      if (Number.isInteger(idx) && idx >= 1 && labelMap[idx] != null) {
        return String(labelMap[idx]);
      }
      return String(val);
    };

    const nextParams: Record<string, unknown> = { ...summary.summaryParams };
    for (const key of ['v', 'u', 'from', 'source', 'target', 'start', 'last', 'k', 'i', 'j']) {
      if (nextParams[key] !== undefined && nextParams[key] !== null && nextParams[key] !== '') {
        nextParams[key] = mapId(nextParams[key]);
      }
    }
    for (const seqKey of ['path', 'order', 'cycle']) {
      if (typeof nextParams[seqKey] === 'string' && (nextParams[seqKey] as string).length > 0) {
        nextParams[seqKey] = (nextParams[seqKey] as string)
          .split(' → ')
          .map((tok) => mapId(tok))
          .join(' → ');
      }
    }
    return {
      ...summary,
      summaryParams: nextParams,
    };
  }

  private async applyLabelsToPreview(
    preview: PreviewSubgraphDto | null,
    labelMapStorageKey: string | null
  ): Promise<PreviewSubgraphDto | null> {
    if (!preview || !labelMapStorageKey) return preview;
    const labelMap = await this.loadLabelMap(labelMapStorageKey);
    if (!labelMap) return preview;
    const updatedLabels: Record<number, string> = {};
    for (const [k, orig] of Object.entries(preview.displayLabels || {})) {
      const idx = Number(orig);
      updatedLabels[Number(k)] = String(labelMap[idx] ?? orig);
    }
    return {
      ...preview,
      displayLabels: updatedLabels,
    };
  }

  async createJob(
    userId: string,
    input: CreateJobInput,
    idempotencyKey?: string
  ): Promise<{ statusCode: number; body: unknown }> {
    if (idempotencyKey !== undefined) {
      if (!idempotencyKey || idempotencyKey.length > 128) {
        throw new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          'Header Idempotency-Key phải dài từ 1 đến 128 ký tự'
        );
      }
    }

    const userGraph = await this.repo.findUserGraphForJob(input.graphId);
    if (!userGraph) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy đồ thị yêu cầu');
    }
    if (userGraph.userId !== userId) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền chạy thuật toán trên đồ thị này');
    }

    if (
      input.algorithmId === 'dfs' &&
      input.params?.dfsMode === 'path' &&
      input.params.target === undefined
    ) {
      throw new AppError(
        400,
        ERROR_CODES.ALGORITHM_NOT_APPLICABLE,
        'Chế độ tìm đường DFS yêu cầu đỉnh đích.'
      );
    }

    const blob = userGraph.graphBlob;
    const graphLabelMap = await this.loadLabelMap(userGraph.labelMapStorageKey);
    const source = this.resolveVertexRef(
      input.params?.source,
      blob.vertexCount,
      graphLabelMap,
      'Đỉnh nguồn'
    );
    const target = this.resolveVertexRef(
      input.params?.target,
      blob.vertexCount,
      graphLabelMap,
      'Đỉnh đích'
    );
    const resolvedInputParams: {
      source?: number;
      target?: number;
      dfsMode?: 'cycle' | 'path' | 'traversal';
    } = {
      ...(source !== undefined ? { source } : {}),
      ...(target !== undefined ? { target } : {}),
      ...(input.params?.dfsMode !== undefined ? { dfsMode: input.params.dfsMode } : {}),
    };

    const cacheScope = input.cacheScope ?? 'SHARED';
    const { cacheKey, resolvedAlgorithmId, normalizedParams, paramsHash, algoVersion } =
      buildCacheKey({
        scope: cacheScope,
        ownerUserId: userId,
        graphHash: blob.graphHash,
        requestedAlgorithmId: input.algorithmId,
        graphMeta: {
          weighted: blob.weighted,
          hasNegativeEdge: blob.hasNegativeEdge,
        },
        params: resolvedInputParams,
        algoVersions: this.algoVersions,
      });

    if ((resolvedAlgorithmId === 'kruskal' || resolvedAlgorithmId === 'prim') && blob.directed) {
      throw new AppError(
        400,
        ERROR_CODES.ALGORITHM_NOT_APPLICABLE,
        'Kruskal và Prim chỉ áp dụng cho đồ thị vô hướng'
      );
    }

    const algoPolicy = SERVER_LIMITS.ALGORITHMS[resolvedAlgorithmId];
    if (algoPolicy) {
      if (blob.vertexCount > algoPolicy.maxVertices || blob.edgeCount > algoPolicy.maxEdges) {
        throw new AppError(
          400,
          ERROR_CODES.ALGORITHM_NOT_APPLICABLE,
          `Đồ thị vượt giới hạn cho phép của thuật toán ${resolvedAlgorithmId} (tối đa ${algoPolicy.maxVertices} đỉnh, ${algoPolicy.maxEdges} cạnh)`
        );
      }
    }

    // Tối ưu V3: nếu exact cache chưa có và đang hỏi cặp (source -> target) trên bfs/dijkstra/bellman_ford,
    // thử suy xuất từ Single-Source Cache (target = null) hoặc All-Pairs Floyd-Warshall Cache
    let derivedHit:
      | {
          summaryJson: Record<string, unknown>;
          previewSubgraphJson: Record<string, unknown> | null;
          outputStorageKey: string;
        }
      | undefined;

    const exactCache = await this.repo.findValidCacheByKey(cacheKey);
    if (
      !exactCache &&
      target !== undefined &&
      (resolvedAlgorithmId === 'bfs' ||
        resolvedAlgorithmId === 'dijkstra' ||
        resolvedAlgorithmId === 'bellman_ford')
    ) {
      const effectiveSource = source ?? 1;
      const fullSourceKey = buildCacheKey({
        scope: cacheScope,
        ownerUserId: userId,
        graphHash: blob.graphHash,
        requestedAlgorithmId: resolvedAlgorithmId,
        graphMeta: { weighted: blob.weighted, hasNegativeEdge: blob.hasNegativeEdge },
        params: { source: effectiveSource },
        algoVersions: this.algoVersions,
      }).cacheKey;

      let derivedResult: Record<string, unknown> | null = null;
      let derivedFromCacheId: string | null = null;

      const fullCache = await this.repo.findValidCacheByKey(fullSourceKey);
      if (fullCache?.outputStorageKey && (await this.storage.exists(fullCache.outputStorageKey))) {
        const rawFull = JSON.parse(await this.storage.getText(fullCache.outputStorageKey)) as {
          result?: Record<string, unknown>;
        };
        if (rawFull.result) {
          derivedResult = reconstructSingleSourcePath(rawFull.result, target);
          derivedFromCacheId = fullCache.id;
        }
      }

      // Thử tiếp All-Pairs Floyd-Warshall cache cho bài toán có trọng số (hoặc dijkstra/bellman_ford)
      if (
        !derivedResult &&
        (resolvedAlgorithmId === 'dijkstra' || resolvedAlgorithmId === 'bellman_ford') &&
        !(resolvedAlgorithmId === 'dijkstra' && blob.hasNegativeEdge)
      ) {
        const floydKey = buildCacheKey({
          scope: cacheScope,
          ownerUserId: userId,
          graphHash: blob.graphHash,
          requestedAlgorithmId: 'floyd_warshall',
          graphMeta: { weighted: blob.weighted, hasNegativeEdge: blob.hasNegativeEdge },
          params: {},
          algoVersions: this.algoVersions,
        }).cacheKey;

        const fwCache = await this.repo.findValidCacheByKey(floydKey);
        if (fwCache?.outputStorageKey && (await this.storage.exists(fwCache.outputStorageKey))) {
          const rawFw = JSON.parse(await this.storage.getText(fwCache.outputStorageKey)) as {
            result?: Record<string, unknown>;
          };
          if (rawFw.result && !(resolvedAlgorithmId === 'bellman_ford' && Boolean(rawFw.result.hasNegativeCycle))) {
            const fwPair = reconstructFloydPath(rawFw.result, effectiveSource, target);
            const fwEdgeCount = rawFw.result.edgeCountAfterDedup as number | undefined;
            const matrix = rawFw.result.matrix as {
              ambiguous?: number[][];
              distUnits: (number | null)[][];
            };
            if (fwPair.status === 'FOUND' && matrix?.ambiguous?.[effectiveSource]?.[target] === 0) {
              derivedResult = {
                status: 'FOUND',
                algorithmId: resolvedAlgorithmId,
                params: { source: effectiveSource, target },
                edgeCountAfterDedup: fwEdgeCount,
                pathVertices: fwPair.pathVertices,
                pathEdgeIds: fwPair.pathEdgeIds,
                totalWeightUnits: matrix.distUnits[effectiveSource][target],
                totalWeightLabel: fwPair.costLabel,
                summaryKey: resolvedAlgorithmId === 'bellman_ford' ? 'bf.summary_path' : 'dijkstra.summary_path',
                summaryParams: {
                  source: effectiveSource,
                  target,
                  path: fwPair.pathVertices.join(' → '),
                  cost: fwPair.costLabel,
                  ...(resolvedAlgorithmId === 'bellman_ford' ? { extraNote: '' } : {}),
                },
                complexity: 'O(1) [from Floyd-Warshall All-Pairs Cache]',
                focusResult: true,
              };
            } else if (fwPair.status === 'UNREACHABLE' || fwPair.status === 'NEGATIVE_CYCLE') {
              derivedResult = {
                status: fwPair.status,
                algorithmId: resolvedAlgorithmId,
                params: { source: effectiveSource, target },
                edgeCountAfterDedup: fwEdgeCount,
                summaryKey:
                  fwPair.status === 'NEGATIVE_CYCLE'
                    ? 'bf.summary_neg_target'
                    : 'dijkstra.summary_unreachable',
                summaryParams: { source: effectiveSource, target, cycle: '' },
                complexity: 'O(1) [from Floyd-Warshall All-Pairs Cache]',
                focusResult: fwPair.status === 'NEGATIVE_CYCLE',
              };
            }
            derivedFromCacheId = fwCache.id;
          }
        }
      }

      if (derivedResult) {
        const derivedSummary: Record<string, unknown> = {
          status: derivedResult.status,
          algorithmId: resolvedAlgorithmId,
          computeTimeMs: 0,
          edgeCountAfterDedup: derivedResult.edgeCountAfterDedup,
          summaryKey: derivedResult.summaryKey,
          summaryParams: derivedResult.summaryParams,
          complexity: derivedResult.complexity,
          ...(derivedResult.totalWeightUnits !== undefined
            ? { totalWeightUnits: derivedResult.totalWeightUnits }
            : {}),
          ...(derivedResult.totalWeightLabel !== undefined
            ? { totalWeightLabel: derivedResult.totalWeightLabel }
            : {}),
          ...(derivedResult.hops !== undefined ? { hops: derivedResult.hops } : {}),
          ...(derivedResult.hasNegativeCycle !== undefined
            ? { hasNegativeCycle: derivedResult.hasNegativeCycle }
            : {}),
        };

        const preview = extractPreviewSubgraph(
          derivedResult,
          {
            n: blob.vertexCount,
            directed: blob.directed,
            weighted: blob.weighted,
            weightScale: 1000,
            edges: [],
            adj: [],
            hasNegativeEdge: blob.hasNegativeEdge,
            canonical: true,
          },
          null,
          SERVER_LIMITS.PREVIEW_MAX_VERTICES
        );

        const derivedStorageKey = `jobs/derived-${randomUUID()}.json`;
        const artifactPayload = {
          jobId: 'derived',
          graphHash: blob.graphHash,
          requestedAlgorithmId: input.algorithmId,
          resolvedAlgorithmId,
          params: normalizedParams,
          computeTimeMs: 0,
          derivedFromCacheId,
          completedAt: new Date().toISOString(),
          summary: derivedSummary,
          result: derivedResult,
        };
        await this.storage.putText(derivedStorageKey, JSON.stringify(artifactPayload));
        derivedHit = {
          summaryJson: derivedSummary,
          previewSubgraphJson: preview as Record<string, unknown> | null,
          outputStorageKey: derivedStorageKey,
        };
      }
    }

    const requestHash = sha256Hex(
      JSON.stringify({
        graphId: input.graphId,
        algorithmId: input.algorithmId,
        params: normalizedParams,
        cacheScope,
      })
    );

    let outcome;
    try {
      outcome = await this.repo.submitJobAtomic({
        userId,
        userGraphId: userGraph.id,
        graphBlobId: blob.id,
        labelMapStorageKey: userGraph.labelMapStorageKey,
        requestedAlgorithmId: input.algorithmId,
        resolvedAlgorithmId,
        normalizedParams,
        cacheScope,
        cacheKey,
        paramsHash,
        algoVersion,
        maxConcurrentJobs: this.maxConcurrentJobsPerUser,
        defaultArtifactTtlDays: this.artifactTtlDays,
        derivedHit,
        idempotency: idempotencyKey
          ? {
              operation: 'POST:/api/v1/jobs',
              key: idempotencyKey,
              requestHash,
            }
          : undefined,
        verifyArtifactExists: (storageKey) => this.storage.exists(storageKey),
        verifyGraphInputExists: () => this.storage.exists(blob.storageKey),
        maxQueueDepth: this.queue.getStats().maxQueueDepth,
        isQueueFull: () => {
          if (this.queue.isQueueFull) {
            return this.queue.isQueueFull();
          }
          const s = this.queue.getStats();
          return s.queuedCount >= s.maxQueueDepth;
        },
        serializeJobDto: toJobDto,
      });
    } catch (err) {
      if (derivedHit) {
        await this.storage.delete(derivedHit.outputStorageKey);
      }
      throw err;
    }

    if (
      derivedHit &&
      (outcome.kind === 'IDEMPOTENT_REPLAY' ||
        (outcome.kind === 'CACHE_HIT' && outcome.job.outputStorageKey !== derivedHit.outputStorageKey))
    ) {
      await this.storage.delete(derivedHit.outputStorageKey);
    }

    if (outcome.kind === 'IDEMPOTENT_REPLAY') {
      const body = outcome.responseBody as { job: JobDto };
      let artifactAvailable = false;
      if (body.job.artifactAvailable) {
        const job = await this.repo.findJobById(body.job.id);
        artifactAvailable = job !== null && (await this.availableArtifactKey(job)) !== null;
      }
      return {
        statusCode: outcome.statusCode,
        body: {
          ...body,
          job: {
            ...body.job,
            artifactAvailable,
            summaryJson: await this.applyLabelsToSummary(
              body.job.summaryJson,
              userGraph.labelMapStorageKey
            ),
            previewSubgraph: await this.applyLabelsToPreview(
              body.job.previewSubgraph,
              userGraph.labelMapStorageKey
            ),
          },
        },
      };
    }

    if (outcome.kind === 'CACHE_HIT') {
      const dto = await this.labeledDto(outcome.job);
      return {
        statusCode: 200,
        body: { job: dto },
      };
    }

    this.queue.enqueue(outcome.job.id);
    return {
      statusCode: 202,
      body: { job: toJobDto(outcome.job) },
    };
  }

  async listJobs(
    userId: string,
    query: ListJobsQuery
  ): Promise<{ items: JobDto[]; nextCursor: string | null }> {
    const res = await this.repo.listJobs(userId, query);
    return {
      items: await Promise.all(res.items.map(job => this.labeledDto(job))),
      nextCursor: res.nextCursor,
    };
  }

  async getJobById(userId: string, jobId: string): Promise<JobDto> {
    const job = await this.repo.findJobById(jobId);
    if (!job) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tác vụ');
    }
    if (job.userId !== userId) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền truy cập tác vụ này');
    }
    return this.labeledDto(job);
  }

  private async labeledDto(job: ComputationJobWithRelations): Promise<JobDto> {
    const dto = toJobDto(job);
    dto.artifactAvailable = (await this.availableArtifactKey(job)) !== null;
    dto.summaryJson = await this.applyLabelsToSummary(dto.summaryJson, job.labelMapStorageKey);
    dto.previewSubgraph = await this.applyLabelsToPreview(
      dto.previewSubgraph,
      job.labelMapStorageKey
    );
    return dto;
  }

  async cancelJob(userId: string, jobId: string): Promise<JobDto> {
    const job = await this.repo.findJobById(jobId);
    if (!job) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tác vụ');
    }
    if (job.userId !== userId) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền hủy tác vụ này');
    }

    const outcome = await this.queue.cancel(jobId);
    if (outcome === 'NOT_CANCELLABLE') {
      throw new AppError(
        409,
        ERROR_CODES.JOB_NOT_CANCELLABLE,
        'Tác vụ đã kết thúc nên không thể hủy'
      );
    }
    if (outcome === 'NOT_FOUND') {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tác vụ');
    }

    const updated = await this.repo.findJobById(jobId);
    if (!updated) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tác vụ');
    }
    return this.labeledDto(updated);
  }

  async getDownloadPayload(
    userId: string,
    jobId: string,
    format: 'json' | 'txt' | 'csv' = 'json'
  ): Promise<{ filename: string; contentType: string; content: string }> {
    const job = await this.repo.findJobById(jobId);
    if (!job) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tác vụ');
    }
    if (job.userId !== userId) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền tải kết quả tác vụ này');
    }
    if (job.status !== 'COMPLETED') {
      throw new AppError(
        409,
        ERROR_CODES.CONFLICT,
        'Tác vụ chưa hoàn thành nên chưa có file kết quả'
      );
    }
    const rawJson = await this.storage.getText(await this.requireArtifactKey(job));
    const labelMap = await this.loadLabelMap(job.labelMapStorageKey);
    const artifact = JSON.parse(rawJson) as Record<string, unknown>;
    const formatted = formatArtifactOutput(artifact, format, labelMap);
    const filename = sanitizeDownloadFilename(
      `result-${job.resolvedAlgorithmId}-${job.id.slice(0, 8)}.${formatted.extension}`
    );

    return {
      filename,
      contentType: formatted.contentType,
      content: formatted.content,
    };
  }

  async getDownloadStream(
    userId: string,
    jobId: string,
    format: 'json' | 'txt' | 'csv' = 'json'
  ): Promise<{ filename: string; contentType: string; stream: NodeJS.ReadableStream }> {
    const job = await this.repo.findJobById(jobId);
    if (!job) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tác vụ');
    }
    if (job.userId !== userId) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền tải kết quả tác vụ này');
    }
    if (job.status !== 'COMPLETED') {
      throw new AppError(
        409,
        ERROR_CODES.CONFLICT,
        'Tác vụ chưa hoàn thành nên chưa có file kết quả'
      );
    }
    const storageKey = await this.requireArtifactKey(job);

    const meta = getArtifactFormatMeta(format);
    const filename = sanitizeDownloadFilename(
      `result-${job.resolvedAlgorithmId}-${job.id.slice(0, 8)}.${meta.extension}`
    );

    if (!this.storage.getReadStream) {
      throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Storage không hỗ trợ đọc artifact theo luồng');
    }
    if (format === 'json' && !job.labelMapStorageKey) {
      const stream = await this.storage.getReadStream(storageKey);
      return {
        filename,
        contentType: meta.contentType,
        stream,
      };
    }

    const labelMap = await this.loadLabelMap(job.labelMapStorageKey);
    const stream = streamArtifact(() => this.storage.getReadStream!(storageKey), format, labelMap);

    return {
      filename,
      contentType: meta.contentType,
      stream,
    };
  }

  async queryFloydPair(
    userId: string,
    jobId: string,
    rawU: number | string,
    rawV: number | string
  ): Promise<PairQueryResultDto> {
    const job = await this.repo.findJobById(jobId);
    if (!job) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tác vụ');
    }
    if (job.userId !== userId) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền truy vấn tác vụ này');
    }
    if (job.resolvedAlgorithmId !== 'floyd_warshall') {
      throw new AppError(
        400,
        ERROR_CODES.ALGORITHM_NOT_APPLICABLE,
        'Truy vấn cặp (u, v) chỉ hỗ trợ cho tác vụ Floyd-Warshall'
      );
    }
    if (job.status !== 'COMPLETED') {
      throw new AppError(409, ERROR_CODES.CONFLICT, 'Tác vụ Floyd-Warshall chưa hoàn thành');
    }
    const storageKey = await this.requireArtifactKey(job);

    const labelMap = await this.loadLabelMap(job.labelMapStorageKey);
    const u = this.resolveVertexRef(rawU, job.graphBlob.vertexCount, labelMap, 'Đỉnh u')!;
    const v = this.resolveVertexRef(rawV, job.graphBlob.vertexCount, labelMap, 'Đỉnh v')!;

    const rawJson = await this.storage.getText(storageKey);
    const artifact = JSON.parse(rawJson) as { result?: Record<string, unknown> };
    const pair = reconstructFloydPath(artifact.result ?? {}, u, v);

    return {
      u,
      v,
      uLabel: String(labelMap?.[u] ?? u),
      vLabel: String(labelMap?.[v] ?? v),
      ok: pair.ok,
      status: pair.status,
      pathVertices: pair.pathVertices,
      ...(labelMap
        ? { pathVerticesLabeled: pair.pathVertices.map((id) => String(labelMap[id] ?? id)) }
        : {}),
      pathEdgeIds: pair.pathEdgeIds,
      costLabel: pair.costLabel,
    };
  }

  async subscribeJobProgress(
    userId: string,
    jobId: string,
    onEvent: (ev: JobProgressEvent) => void
  ): Promise<{ initial: JobProgressEvent; unsubscribe: () => void; start: () => void }> {
    let ready = false;
    let buffered: JobProgressEvent | undefined;
    const unsubscribe = this.queue.subscribeJobEvents?.(jobId, ev => {
      if (ready) onEvent(ev);
      else buffered = ev;
    }) ?? (() => {});
    try {
      const job = await this.repo.findJobById(jobId);
      if (!job) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tác vụ');
      if (job.userId !== userId) throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền theo dõi tác vụ này');
      const initial = {
        jobId, status: job.status, stage: this.queue.getJobStage?.(jobId) ?? job.status,
        errorCode: job.errorCode, errorMessage: job.errorMessage,
      };
      return { initial, unsubscribe, start() {
        ready = true;
        if (buffered) onEvent(buffered);
      } };
    } catch (err) {
      unsubscribe();
      throw err;
    }
  }
}
