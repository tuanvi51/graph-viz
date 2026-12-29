import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@prj/shared';
import { AppError } from '../src/core/errors/AppError.js';
import { GraphsService } from '../src/modules/graphs/graphs.service.js';
import { JobsService } from '../src/modules/jobs/jobs.service.js';

describe('GraphsService.searchGraphVertices & JobsService.resolveVertexRef', () => {
  function createGraphsServiceWithRecord(record: any, labels: Array<string | null> | null) {
    const repo = {
      findUserGraphById: async () => record,
    } as any;
    const storage = {
      getText: async () => JSON.stringify(labels),
    } as any;
    return new GraphsService(repo, storage);
  }

  it('enforces 404 and 403 ownership checks in searchGraphVertices', async () => {
    const svcMissing = createGraphsServiceWithRecord(null, null);
    await expect(
      svcMissing.searchGraphVertices('u1', 'g1', { q: '', limit: 10 })
    ).rejects.toMatchObject({ statusCode: 404, code: ERROR_CODES.NOT_FOUND });

    const svcOtherOwner = createGraphsServiceWithRecord(
      { id: 'g1', userId: 'u2', labelMapStorageKey: null, graphBlob: { vertexCount: 5 } },
      null
    );
    await expect(
      svcOtherOwner.searchGraphVertices('u1', 'g1', { q: '', limit: 10 })
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.FORBIDDEN });
  });

  it('returns first N vertices on empty query and supports numeric fallback without labelMap', async () => {
    const svc = createGraphsServiceWithRecord(
      { id: 'g1', userId: 'u1', labelMapStorageKey: null, graphBlob: { vertexCount: 200 } },
      null
    );
    const emptyRes = await svc.searchGraphVertices('u1', 'g1', { q: '', limit: 5 });
    expect(emptyRes).toEqual({
      total: 200,
      vertices: [
        { id: 1, label: '1' },
        { id: 2, label: '2' },
        { id: 3, label: '3' },
        { id: 4, label: '4' },
        { id: 5, label: '5' },
      ],
    });

    const qRes = await svc.searchGraphVertices('u1', 'g1', { q: '19', limit: 5 });
    expect(qRes.vertices[0]).toEqual({ id: 19, label: '19' });
    expect(qRes.vertices.some((v) => v.label === '190')).toBe(true);
  });

  it('ranks exact match ahead of >50 prefix matches and prefix matches ahead of contains matches', async () => {
    const labels: Array<string | null> = [null];
    for (let i = 1; i <= 55; i++) {
      labels.push(`Node_1_${String(i).padStart(2, '0')}`);
    }
    labels.push('X_Node_1_Tail');
    labels.push('Node_1'); // id = 57, appears after 55 prefix matches

    const svc = createGraphsServiceWithRecord(
      {
        id: 'g1',
        userId: 'u1',
        labelMapStorageKey: 'labels/g1.json',
        graphBlob: { vertexCount: labels.length - 1 },
      },
      labels
    );

    const res = await svc.searchGraphVertices('u1', 'g1', { q: 'node_1', limit: 50 });
    expect(res.total).toBe(57);
    expect(res.vertices).toHaveLength(50);
    expect(res.vertices[0]).toEqual({ id: 57, label: 'Node_1' });
    expect(res.vertices[1]).toEqual({ id: 1, label: 'Node_1_01' });

    const containsRes = await svc.searchGraphVertices('u1', 'g1', { q: 'tail', limit: 10 });
    expect(containsRes.vertices).toEqual([{ id: 56, label: 'X_Node_1_Tail' }]);
  });

  it('resolves exact matches first, unique case-insensitive fallback, and rejects ambiguous collisions in JobsService.resolveVertexRef', () => {
    const resolveVertexRef = (JobsService.prototype as any).resolveVertexRef as (
      raw: number | string | undefined,
      vertexCount: number,
      labelMap: Array<string | null> | null,
      paramLabel: string
    ) => number | undefined;

    const labelMap = [null, 'N001', 'N300', 'Ab', 'aB', 'a', 'A'];

    // Unique case-insensitive match succeeds
    expect(resolveVertexRef('n300', 6, labelMap, 'Đỉnh đích')).toBe(2);
    expect(resolveVertexRef('  n001 ', 6, labelMap, 'Đỉnh nguồn')).toBe(1);

    // Exact match always wins over case-insensitive collision
    expect(resolveVertexRef('a', 6, labelMap, 'Đỉnh nguồn')).toBe(5);
    expect(resolveVertexRef('A', 6, labelMap, 'Đỉnh nguồn')).toBe(6);
    expect(resolveVertexRef('Ab', 6, labelMap, 'Đỉnh nguồn')).toBe(3);

    // Ambiguous case-insensitive match throws 400 with colliding sample labels
    let caught: unknown;
    try {
      resolveVertexRef('ab', 6, labelMap, 'Đỉnh đích');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).statusCode).toBe(400);
    expect((caught as AppError).code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect((caught as AppError).message).toContain('Ab');
    expect((caught as AppError).message).toContain('aB');

    // Numeric fallback works on string-labeled graphs when input is 1..n
    expect(resolveVertexRef(2, 6, labelMap, 'Đỉnh nguồn')).toBe(2);
  });
});
