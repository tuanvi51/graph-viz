import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import readline from 'node:readline';
import {
  SERVER_LIMITS,
  canonicalizeGraph,
  computeGraphHash,
  parseGraphInput,
  parseGraphStream,
  type CanonicalGraph,
} from '@prj/graph-core';
import {
  ERROR_CODES,
  type CreateGraphInput,
  type ListGraphsQuery,
  type UserGraphDetailDto,
  type UserGraphSummaryDto,
} from '@prj/shared';
import { AppError } from '../../core/errors/AppError.js';
import type { StorageProvider } from '../../core/storage/StorageProvider.js';
import type { GraphsRepository, UserGraphWithBlob } from './graphs.repository.js';

const INLINE_READ_LIMIT_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_STORAGE_BYTES = BigInt(100 * 1024 * 1024);

function serializeCanonicalText(canonical: CanonicalGraph): string {
  const lines = [`${canonical.n} ${canonical.edges.length}`];
  for (const edge of canonical.edges) {
    lines.push(canonical.weighted ? `${edge.u} ${edge.v} ${edge.weightLabel}` : `${edge.u} ${edge.v}`);
  }
  return lines.join('\n');
}

function toSummaryDto(record: UserGraphWithBlob): UserGraphSummaryDto {
  return {
    id: record.id,
    graphBlobId: record.graphBlobId,
    graphHash: record.graphBlob.graphHash,
    title: record.title,
    originalFilename: record.originalFilename,
    inputFormat: record.inputFormat,
    directed: record.graphBlob.directed,
    weighted: record.graphBlob.weighted,
    vertexCount: record.graphBlob.vertexCount,
    edgeCount: record.graphBlob.edgeCount,
    sizeBytes: Number(record.graphBlob.sizeBytes),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export class GraphsService {
  constructor(
    private readonly repo: GraphsRepository,
    private readonly storage: StorageProvider,
    private readonly defaultMaxStorageBytes = DEFAULT_MAX_STORAGE_BYTES
  ) {}

  private async persistCanonicalAndCreateUserGraph(params: {
    userId: string;
    title: string;
    originalFilename?: string | null;
    inputFormat: 'TXT_EDGE_LIST' | 'CSV' | 'JSON';
    canonical: CanonicalGraph;
    canonicalText: string;
    graphHash: string;
    labelMap?: Array<string | null> | null;
    metadata?: Record<string, unknown>;
  }): Promise<UserGraphSummaryDto> {
    const existingBlob = await this.repo.findBlobByHash(params.graphHash);
    let labelMapStorageKey: string | null = null;

    if (params.labelMap && params.labelMap.length > 0) {
      labelMapStorageKey = `labels/${randomUUID()}.json`;
      await this.storage.putText(labelMapStorageKey, JSON.stringify(params.labelMap));
    }

    let candidateStorageKey = existingBlob
      ? existingBlob.storageKey
      : `blobs/${params.graphHash.slice(0, 2)}/${randomUUID()}.txt`;

    let sizeBytes = existingBlob ? existingBlob.sizeBytes : 0n;
    let wroteBlobFile = false;

    if (!existingBlob) {
      const putRes = await this.storage.putText(candidateStorageKey, params.canonicalText);
      sizeBytes = BigInt(putRes.sizeBytes);
      wroteBlobFile = true;
    }

    const createUserGraphTx = (requireExistingBlob: boolean) =>
      this.repo.ensureBlobAndCreateUserGraphWithQuota({
        blob: {
          graphHash: params.graphHash,
          directed: params.canonical.directed,
          weighted: params.canonical.weighted,
          hasNegativeEdge: params.canonical.hasNegativeEdge,
          vertexCount: params.canonical.n,
          edgeCount: params.canonical.edges.length,
          sizeBytes,
          storageKey: candidateStorageKey,
        },
        userGraph: {
          userId: params.userId,
          title: params.title,
          originalFilename: params.originalFilename,
          inputFormat: params.inputFormat,
          labelMapStorageKey,
          metadata: params.metadata,
        },
        defaultMaxStorageBytes: this.defaultMaxStorageBytes,
        requireExistingBlob,
      });

    try {
      let result = await createUserGraphTx(Boolean(existingBlob));
      if (!result) {
        candidateStorageKey = `blobs/${params.graphHash.slice(0, 2)}/${randomUUID()}.txt`;
        const putRes = await this.storage.putText(candidateStorageKey, params.canonicalText);
        sizeBytes = BigInt(putRes.sizeBytes);
        wroteBlobFile = true;
        result = await createUserGraphTx(false);
      }
      if (!result) {
        throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Không thể lưu trữ đồ thị');
      }

      if (wroteBlobFile && result.blobStorageKeyUsed !== candidateStorageKey) {
        await this.storage.delete(candidateStorageKey);
      }

      return toSummaryDto(result.userGraph);
    } catch (err) {
      if (wroteBlobFile) {
        await this.storage.delete(candidateStorageKey);
      }
      if (labelMapStorageKey) {
        await this.storage.delete(labelMapStorageKey);
      }
      throw err;
    }
  }

  async saveGraph(userId: string, input: CreateGraphInput): Promise<UserGraphSummaryDto> {
    const parsed = parseGraphInput(input.rawInput, {
      directed: input.directed,
      weighted: input.weighted,
    });

    if (!parsed.ok || !parsed.graph) {
      throw new AppError(
        400,
        ERROR_CODES.GRAPH_PARSE_ERROR,
        parsed.error?.reason || 'Dữ liệu đồ thị không hợp lệ',
        parsed.error
          ? [
              {
                line: parsed.error.line,
                message: parsed.error.reason,
                suggestion: parsed.error.suggestion,
              },
            ]
          : undefined
      );
    }

    const canonical = canonicalizeGraph(parsed.graph);
    const graphHash = computeGraphHash(canonical);
    const canonicalText = serializeCanonicalText(canonical);

    return this.persistCanonicalAndCreateUserGraph({
      userId,
      title: input.title,
      originalFilename: input.originalFilename,
      inputFormat: 'TXT_EDGE_LIST',
      canonical,
      canonicalText,
      graphHash,
      metadata: input.metadata,
    });
  }

  async saveGraphFromUploadedFile(params: {
    userId: string;
    filePath: string;
    title: string;
    originalFilename: string;
    inputFormat: 'TXT_EDGE_LIST' | 'CSV' | 'JSON';
    directed: boolean;
    weighted: boolean;
    zeroIndexed: boolean;
  }): Promise<UserGraphSummaryDto> {
    const stream = createReadStream(params.filePath, { encoding: 'utf8' });
    const rl = params.inputFormat === 'JSON' ? undefined : readline.createInterface({ input: stream, crlfDelay: Infinity });

    let parsed;
    try {
      parsed = await parseGraphStream(rl ?? stream, {
        jsonChunks: !rl,
        inputFormat: params.inputFormat,
        directed: params.directed,
        weighted: params.weighted,
        zeroIndexed: params.zeroIndexed,
        maxVertices: SERVER_LIMITS.ALGORITHMS.bfs.maxVertices,
        maxEdges: SERVER_LIMITS.ALGORITHMS.bfs.maxEdges,
        maxLineLength: SERVER_LIMITS.MAX_LINE_LENGTH,
        maxArrayBufferBytes: SERVER_LIMITS.MAX_ARRAYBUFFER_BYTES,
      });
    } finally {
      rl?.close();
      stream.destroy();
    }

    if (!parsed.ok || !parsed.canonicalGraph || !parsed.canonicalText || !parsed.graphHash) {
      throw new AppError(
        400,
        ERROR_CODES.GRAPH_PARSE_ERROR,
        parsed.error?.reason || 'File đồ thị không hợp lệ',
        parsed.error
          ? [
              {
                line: parsed.error.line,
                message: parsed.error.reason,
                suggestion: parsed.error.suggestion,
              },
            ]
          : undefined
      );
    }

    return this.persistCanonicalAndCreateUserGraph({
      userId: params.userId,
      title: params.title,
      originalFilename: params.originalFilename,
      inputFormat: parsed.inputFormat ?? params.inputFormat,
      canonical: parsed.canonicalGraph,
      canonicalText: parsed.canonicalText,
      graphHash: parsed.graphHash,
      labelMap: parsed.hasCustomLabels ? parsed.labelMap : null,
    });
  }

  async listGraphs(
    userId: string,
    query: ListGraphsQuery
  ): Promise<{ items: UserGraphSummaryDto[]; nextCursor: string | null }> {
    const res = await this.repo.listUserGraphs(userId, query);
    return {
      items: res.items.map(toSummaryDto),
      nextCursor: res.nextCursor,
    };
  }

  async getGraphById(userId: string, graphId: string): Promise<UserGraphDetailDto> {
    const record = await this.repo.findUserGraphById(graphId);
    if (!record) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy đồ thị');
    }
    if (record.userId !== userId) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền truy cập đồ thị này');
    }

    const rawInput =
      Number(record.graphBlob.sizeBytes) <= INLINE_READ_LIMIT_BYTES
        ? await this.storage.getText(record.graphBlob.storageKey)
        : null;

    return {
      ...toSummaryDto(record),
      rawInput,
      ...(rawInput && record.labelMapStorageKey ? {
        displayLabels: Object.fromEntries(
          (JSON.parse(await this.storage.getText(record.labelMapStorageKey)) as Array<string | null>)
            .flatMap((label, index) => label == null ? [] : [[index, String(label)]])
        ),
      } : {}),
      metadata: (record.metadata as Record<string, unknown> | null) ?? null,
    };
  }

  async deleteGraph(userId: string, graphId: string): Promise<void> {
    const record = await this.repo.findUserGraphById(graphId);
    if (!record) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy đồ thị');
    }
    if (record.userId !== userId) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền xóa đồ thị này');
    }

    const deleted = await this.repo.softDeleteUserGraph(graphId, userId);
    if (!deleted) return;

    if (deleted.labelMapStorageKey) {
      const labelMapReferenced = await this.repo.isLabelMapReferenced(deleted.labelMapStorageKey);
      if (!labelMapReferenced) {
        await this.storage.delete(deleted.labelMapStorageKey);
      }
    }

    const blobDeleted = await this.repo.deleteBlobIfUnreferenced(
      deleted.graphBlobId,
      deleted.graphHash
    );
    if (blobDeleted) {
      await this.storage.delete(deleted.blobStorageKey);
    }
  }
}
