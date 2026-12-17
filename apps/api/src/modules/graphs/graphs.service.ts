import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import readline from 'node:readline';
import {
  SERVER_LIMITS,
  parseFlexibleGraphInput,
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

function reconstructLabeledInput(
  canonicalText: string,
  labelMap: Array<string | null>,
  weighted: boolean
): string {
  const lines = canonicalText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return canonicalText;

  const headerTokens = lines[0].split(/\s+/);
  const n = Number(headerTokens[0]);
  if (!Number.isInteger(n) || n < 1) return canonicalText;

  const labels: string[] = [];
  for (let i = 1; i <= n; i++) {
    labels.push(labelMap[i] != null ? String(labelMap[i]) : String(i));
  }

  const seenIds = new Set<number>();
  const parsedEdges: Array<{ uLabel: string; vLabel: string; wToken?: string }> = [];
  for (let idx = 1; idx < lines.length; idx++) {
    const toks = lines[idx].split(/\s+/);
    const u = Number(toks[0]);
    const v = Number(toks[1]);
    if (!Number.isInteger(u) || !Number.isInteger(v) || u < 1 || u > n || v < 1 || v > n) {
      return canonicalText;
    }
    seenIds.add(u);
    seenIds.add(v);
    parsedEdges.push({
      uLabel: labels[u - 1],
      vLabel: labels[v - 1],
      wToken: weighted && toks[2] !== undefined ? toks[2] : undefined,
    });
  }

  const allVerticesCovered = seenIds.size === n && parsedEdges.length > 0;
  const allSimpleTokens = labels.every(
    (lbl) => lbl.length > 0 && !/[\s,]/.test(lbl) && !lbl.startsWith('#') && !lbl.startsWith('{') && !lbl.startsWith('[')
  );

  // Kiểm tra tránh trường hợp dòng cạnh đầu tiên vô tình trùng quy tắc header "n m"
  let collidesWithHeaderRule = false;
  if (allVerticesCovered && allSimpleTokens && !weighted && parsedEdges.length >= 1) {
    const firstEdge = parsedEdges[0];
    if (/^[1-9]\d*$/.test(firstEdge.uLabel) && /^(0|[1-9]\d*)$/.test(firstEdge.vLabel)) {
      const candN = Number(firstEdge.uLabel);
      const candM = Number(firstEdge.vLabel);
      if (parsedEdges.length - 1 === candM) {
        collidesWithHeaderRule = true;
      }
    }
  }

  if (allVerticesCovered && allSimpleTokens && !collidesWithHeaderRule) {
    return parsedEdges
      .map((e) => (e.wToken !== undefined ? `${e.uLabel} ${e.vLabel} ${e.wToken}` : `${e.uLabel} ${e.vLabel}`))
      .join('\n');
  }

  return JSON.stringify(
    {
      vertices: labels,
      edges: parsedEdges.map((e) =>
        e.wToken !== undefined ? [e.uLabel, e.vLabel, Number(e.wToken)] : [e.uLabel, e.vLabel]
      ),
    },
    null,
    2
  );
}

function toSummaryDto(record: UserGraphWithBlob, firstVertexLabel?: string): UserGraphSummaryDto {
  return {
    id: record.id,
    graphBlobId: record.graphBlobId,
    graphHash: record.graphBlob.graphHash,
    title: record.title,
    originalFilename: record.originalFilename,
    inputFormat: record.inputFormat,
    directed: record.graphBlob.directed,
    weighted: record.graphBlob.weighted,
    hasNegativeEdge: record.graphBlob.hasNegativeEdge,
    vertexCount: record.graphBlob.vertexCount,
    edgeCount: record.graphBlob.edgeCount,
    sizeBytes: Number(record.graphBlob.sizeBytes),
    ...(firstVertexLabel !== undefined ? { firstVertexLabel } : {}),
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

      const firstLabel =
        params.labelMap && params.labelMap[1] != null ? String(params.labelMap[1]) : undefined;
      return toSummaryDto(result.userGraph, firstLabel);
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
    const parsed = parseFlexibleGraphInput(input.rawInput, {
      directed: input.directed,
      weighted: input.weighted,
      maxVertices: SERVER_LIMITS.ALGORITHMS.bfs.maxVertices,
      maxEdges: SERVER_LIMITS.ALGORITHMS.bfs.maxEdges,
    });

    if (!parsed.ok || !parsed.canonicalGraph || !parsed.canonicalText || !parsed.graphHash) {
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

    return this.persistCanonicalAndCreateUserGraph({
      userId,
      title: input.title,
      originalFilename: input.originalFilename,
      inputFormat: parsed.inputFormat ?? 'TXT_EDGE_LIST',
      canonical: parsed.canonicalGraph,
      canonicalText: parsed.canonicalText,
      graphHash: parsed.graphHash,
      labelMap: parsed.hasCustomLabels ? parsed.labelMap : null,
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
    preferExplicitFlags?: boolean;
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
        flexibleWeights: true,
        preferExplicitFlags: Boolean(params.preferExplicitFlags),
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
      items: res.items.map((row) => toSummaryDto(row)),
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

    const canonicalRawInput =
      Number(record.graphBlob.sizeBytes) <= INLINE_READ_LIMIT_BYTES
        ? await this.storage.getText(record.graphBlob.storageKey)
        : null;

    let parsedLabelMap: Array<string | null> | null = null;
    if (record.labelMapStorageKey) {
      try {
        const parsed = JSON.parse(await this.storage.getText(record.labelMapStorageKey));
        if (Array.isArray(parsed)) parsedLabelMap = parsed;
      } catch {
        parsedLabelMap = null;
      }
    }
    const firstLabel =
      parsedLabelMap && parsedLabelMap[1] != null ? String(parsedLabelMap[1]) : undefined;

    const rawInput =
      canonicalRawInput && parsedLabelMap
        ? reconstructLabeledInput(canonicalRawInput, parsedLabelMap, record.graphBlob.weighted)
        : canonicalRawInput;

    return {
      ...toSummaryDto(record, firstLabel),
      rawInput,
      ...(rawInput && parsedLabelMap
        ? {
            displayLabels: Object.fromEntries(
              parsedLabelMap.flatMap((label, index) =>
                label == null ? [] : [[index, String(label)]]
              )
            ),
          }
        : {}),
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
