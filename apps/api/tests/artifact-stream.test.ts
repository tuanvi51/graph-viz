import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { formatArtifactOutput } from '@prj/graph-core';
import { streamArtifact } from '../src/modules/jobs/artifactStream.js';
import { JobsService } from '../src/modules/jobs/jobs.service.js';

const artifact = {
  jobId: 'fixture', graphHash: 'hash', requestedAlgorithmId: 'dijkstra',
  resolvedAlgorithmId: 'dijkstra', computeTimeMs: 4,
  result: {
    status: 'FOUND', pathVertices: [1, 2, 3], pathEdgeIds: ['1>2:1250', '2>3:-500'],
    totalWeightLabel: '0.75', hops: 2, visitedVertices: [1, 2, 3],
    matrix: { distUnits: [[null, 0, 1250], [null, null, -500]] },
    note: 'Quotes " and backslash \\ and unicode Hà Nội 😀',
  },
};
const labels = [null, 'Hà Nội 😀', 'Đà "Nẵng"', 'HCM'];

async function collect(stream: NodeJS.ReadableStream) {
  let text = '';
  for await (const chunk of stream as Readable) text += chunk.toString();
  return text;
}

function chunked(value: unknown, chunkSize = 7) {
  const bytes = Buffer.from(JSON.stringify(value));
  return async () => Readable.from((function* () {
    for (let i = 0; i < bytes.length; i += chunkSize) yield bytes.subarray(i, i + chunkSize);
  })(), { objectMode: false });
}

describe('Artifact streaming', () => {
  it('preserves the JSON contract and labels across split UTF-8 and escaped tokens', async () => {
    const actual = JSON.parse(await collect(streamArtifact(chunked(artifact, 1), 'json', labels)));
    expect(actual).toEqual(JSON.parse(formatArtifactOutput(artifact, 'json', labels).content));
    expect(actual.result.matrix).toEqual(artifact.result.matrix);
  });

  it.each(['txt', 'csv'] as const)('preserves %s output with no label mapping', async format => {
    expect(await collect(streamArtifact(chunked(artifact), format, null)))
      .toBe(formatArtifactOutput(artifact, format).content);
  });

  it('preserves labeled TXT and escapes quotes in labeled CSV', async () => {
    expect(await collect(streamArtifact(chunked(artifact), 'txt', labels)))
      .toBe(formatArtifactOutput(artifact, 'txt', labels).content);
    const csv = await collect(streamArtifact(chunked(artifact), 'csv', labels));
    expect(csv).toContain('edge,"Hà Nội 😀","Đà ""Nẵng""",1.25');
  });

  it.each(['txt', 'csv', 'json'] as const)('handles empty results and traversal arrays for %s', async format => {
    for (const result of [{ status: 'UNREACHABLE' }, { status: 'FOUND', order: [] }, { status: 'FOUND', order: [1, 2, 3] }]) {
      const value = { ...artifact, result };
      const safeLabels = [null, 'Hà Nội', 'Đà Nẵng', 'HCM'];
      const actual = await collect(streamArtifact(chunked(value), format, safeLabels));
      const expected = formatArtifactOutput(value, format, safeLabels).content;
      expect(format === 'json' ? JSON.parse(actual) : actual).toEqual(format === 'json' ? JSON.parse(expected) : expected);
    }
  });

  it.each(['txt', 'csv', 'json'] as const)('omits Bellman-Ford UNREACHABLE side-branch negative cycle in %s stream', async format => {
    const bfUnreachable = {
      ...artifact,
      requestedAlgorithmId: 'bellman_ford',
      resolvedAlgorithmId: 'bellman_ford',
      result: {
        status: 'UNREACHABLE',
        hasNegativeCycle: true,
        affectedVertices: [2, 3],
        cycleVertices: [2, 3, 2],
        cycleEdgeIds: ['2>3:-1000', '3>2:-1000'],
        visitedVertices: [1],
      },
    };
    const actual = await collect(streamArtifact(chunked(bfUnreachable), format, labels));
    const expected = formatArtifactOutput(bfUnreachable, format, labels).content;
    expect(format === 'json' ? JSON.parse(actual) : actual).toEqual(format === 'json' ? JSON.parse(expected) : expected);
    if (format === 'txt') {
      expect(actual).not.toContain('PATH:');
      expect(actual).not.toContain('EDGES');
      expect(actual).toContain('VERTICES (1): Hà Nội 😀');
    } else if (format === 'csv') {
      expect(actual).not.toContain('edge,');
      expect(actual).toContain('visit,1,"Hà Nội 😀",');
    }
  });

  it('starts output before consuming the whole source and closes it when the client cancels', async () => {
    let destroyed = false;
    let sent = false;
    const open = vi.fn(async () => new Readable({
      read() {
        if (!sent) { sent = true; this.push('{"result":{"pathVertices":['); }
      },
      destroy(err, done) { destroyed = true; done(err); },
    }));
    // The first TXT header is independent of the artifact's unbounded array.
    const output = streamArtifact(open, 'txt', labels);
    const iterator = output[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.value.toString()).toContain('# Graph Algorithm Result');
    output.destroy();
    await iterator.return?.();
    // A source opened by prefetch must also be closed on cancellation.
    await new Promise(resolve => setTimeout(resolve, 20));
    if (open.mock.calls.length) expect(destroyed).toBe(true);
  });

  it('propagates malformed JSON and storage stream errors', async () => {
    await expect(collect(streamArtifact(async () => Readable.from(['{"result": [']), 'json', labels))).rejects.toThrow();
    const broken = async () => Readable.from((async function* () {
      yield '{"result":';
      throw new Error('Storage read failed');
    })());
    await expect(collect(streamArtifact(broken, 'csv', labels))).rejects.toThrow('Storage read failed');
  });

  it('closes a pending JSON source when its consumer disconnects', async () => {
    let sent = false;
    let destroyed = false;
    const source = new Readable({
      read() {
        if (!sent) { sent = true; this.push('{"result":{"pathVertices":[1,2],'); }
      },
      destroy(err, done) { destroyed = true; done(err); },
    });
    const output = streamArtifact(async () => source, 'json', labels);
    const iterator = output[Symbol.asyncIterator]();
    expect((await iterator.next()).done).toBe(false);
    output.destroy();
    await iterator.return?.();
    expect(destroyed).toBe(true);
  });

  it('closes the original JSON reader when replaying labels fails', async () => {
    let opens = 0;
    const source = Readable.from([JSON.stringify(artifact)]);
    const open = async () => {
      if (++opens > 1) throw new Error('Replay read failed');
      return source;
    };
    await expect(collect(streamArtifact(open, 'json', labels))).rejects.toThrow('Replay read failed');
    expect(source.destroyed).toBe(true);
  });

  it.each(['txt', 'csv', 'json'] as const)('downloads %s from the storage stream without buffering the artifact', async format => {
    const repo = { findJobById: async () => ({
      id: 'fixture', userId: 'user', status: 'COMPLETED', resolvedAlgorithmId: 'dijkstra',
      outputStorageKey: 'jobs/fixture.json', labelMapStorageKey: 'labels/fixture.json', artifactExpiresAt: null,
    }) };
    const storage = {
      exists: vi.fn(async () => true),
      getText: vi.fn(async (key: string) => {
        if (key !== 'labels/fixture.json') throw new Error('Artifact must not be read into a string');
        return JSON.stringify(labels);
      }),
      getReadStream: vi.fn(chunked(artifact)),
    };
    const service = new JobsService(repo as never, {} as never, storage as never, 2);
    const result = await service.getDownloadStream('user', 'fixture', format);
    const text = await collect(result.stream);
    expect(text).toContain(format === 'json' ? 'pathVerticesLabeled' : format === 'csv' ? 'type,u,v,weight' : 'PATH: Hà Nội');
    expect(storage.getText.mock.calls).toEqual([['labels/fixture.json']]);
    expect(storage.exists).toHaveBeenCalledWith('jobs/fixture.json');
    expect(storage.getReadStream).toHaveBeenCalled();
  });
});
