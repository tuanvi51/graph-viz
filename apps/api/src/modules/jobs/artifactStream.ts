import { addAbortSignal, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import Parser from 'stream-json/Parser.js';
import Stringer from 'stream-json/Stringer.js';
import { formatWeightUnits } from '@prj/graph-core';

type Token = { name: string; value?: string | boolean | null };
type Segment = string | number;
type OpenSource = () => Promise<NodeJS.ReadableStream>;
type LabelMap = Array<string | null> | null;
type Format = 'json' | 'txt' | 'csv';

const labeledArrays: Record<string, string> = {
  pathVertices: 'pathVerticesLabeled', cycleVertices: 'cycleVerticesLabeled',
  order: 'orderLabeled', visitedVertices: 'visitedVerticesLabeled', treeVertices: 'treeVerticesLabeled',
  pathEdgeIds: 'pathEdgesLabeled', treeEdgeIds: 'treeEdgesLabeled', cycleEdgeIds: 'cycleEdgesLabeled',
};
const edgeFields = ['pathEdgeIds', 'treeEdgeIds', 'cycleEdgeIds'];
const pathFields = ['pathVertices', 'cycleVertices'];
const visitFields = ['order', 'visitedVertices'];

function valueOf(token: Token): string | number | boolean | null {
  if (token.name === 'numberValue') return Number(token.value);
  if (token.name === 'trueValue') return true;
  if (token.name === 'falseValue') return false;
  if (token.name === 'nullValue') return null;
  return String(token.value);
}

function vertex(value: string | number | boolean | null, labels: LabelMap) {
  return labels?.[Number(value)] ?? value;
}

function edge(value: string) {
  const [pair, units] = value.split(':');
  const [u, v] = pair.split(pair.includes('>') ? '>' : '-').map(Number);
  return { u, v, weight: units === undefined ? '1' : formatWeightUnits(Number(units)) };
}

// Retain only the path stack and one scalar at a time, including for matrices.
async function* locatedTokens(open: OpenSource, signal: AbortSignal) {
  signal.throwIfAborted();
  const source = await open();
  const parser = new Parser({ streamValues: false, packValues: true });
  const completion = pipeline(source, parser, { signal });
  void completion.catch(() => {});
  const stack: Array<{ path: Segment[]; array: boolean; index: number; key?: string }> = [];
  try {
    for await (const token of parser as AsyncIterable<Token>) {
      const parent = stack[stack.length - 1];
      if (token.name === 'keyValue') {
        parent.key = String(token.value);
        yield { token, path: [...parent.path, parent.key] };
        continue;
      }
      if (token.name === 'endObject' || token.name === 'endArray') {
        yield { token, path: stack.pop()!.path };
        continue;
      }
      const path = parent ? [...parent.path, parent.array ? parent.index++ : parent.key!] : [];
      if (token.name === 'startObject' || token.name === 'startArray') {
        if (stack.length >= 64) throw new Error('Artifact JSON exceeds the supported nesting depth');
        stack.push({ path, array: token.name === 'startArray', index: 0 });
      }
      yield { token, path };
    }
    await completion;
  } finally {
    parser.destroy();
    (source as Readable).destroy();
    await completion.catch(() => {});
  }
}

async function* labeledProperties(open: OpenSource, labels: LabelMap, signal: AbortSignal): AsyncGenerator<Token> {
  // Replay once to append the labeled arrays without retaining their originals.
  // This works with both disk and S3 and preserves the existing JSON contract.
  for await (const { token, path } of locatedTokens(open, signal)) {
    const field = String(path[1]);
    if (path[0] !== 'result' || !labeledArrays[field]) continue;
    if (path.length === 2 && token.name === 'startArray') {
      yield { name: 'keyValue', value: labeledArrays[field] };
      yield token;
    } else if (path.length === 2 && token.name === 'endArray') {
      yield token;
    } else if (path.length === 3 && token.name.endsWith('Value')) {
      const original = valueOf(token);
      const part = field.endsWith('EdgeIds') ? edge(String(original)) : null;
      const mapped = part
        ? `${vertex(part.u, labels)}->${vertex(part.v, labels)} (${part.weight})`
        : vertex(original, labels);
      yield typeof mapped === 'number'
        ? { name: 'numberValue', value: String(mapped) }
        : mapped === null ? { name: 'nullValue' }
          : { name: 'stringValue', value: String(mapped) };
    }
  }
}

async function* labeledJsonTokens(open: OpenSource, labels: LabelMap, signal: AbortSignal): AsyncGenerator<Token> {
  let hasResult = false;
  for await (const { token, path } of locatedTokens(open, signal)) {
    if (path.length === 1 && path[0] === 'result' && token.name === 'startObject') hasResult = true;
    if (path[0] === 'labelsApplied') continue;
    if (path.length === 1 && path[0] === 'result' && token.name === 'endObject') {
      yield* labeledProperties(open, labels, signal);
    }
    if (path.length === 0 && token.name === 'endObject' && hasResult) {
      yield { name: 'keyValue', value: 'labelsApplied' };
      yield { name: 'trueValue' };
    }
    yield token;
  }
}

async function* jsonChunks(open: OpenSource, labels: LabelMap, signal: AbortSignal) {
  if (!labels) {
    const source = await open();
    addAbortSignal(signal, source as Readable);
    try {
      yield* source as AsyncIterable<Buffer | string>;
    } finally {
      (source as Readable).destroy();
    }
    return;
  }
  const tokens = Readable.from(labeledJsonTokens(open, labels, signal));
  const stringer = new Stringer({ useValues: true });
  const completion = pipeline(tokens, stringer, { signal });
  void completion.catch(() => {});
  try {
    yield* stringer;
    await completion;
  } finally {
    tokens.destroy();
    stringer.destroy();
    await completion.catch(() => {});
  }
}

async function inspect(open: OpenSource, signal: AbortSignal) {
  const root: Record<string, unknown> = {};
  const result: Record<string, unknown> = {};
  const counts = new Map<string, number>();
  for await (const { token, path } of locatedTokens(open, signal)) {
    if (path[0] === 'result' && path.length === 2 && token.name === 'startArray' && labeledArrays[String(path[1])]) {
      counts.set(String(path[1]), 0);
    } else if (path[0] === 'result' && path.length === 3 && token.name.endsWith('Value') && counts.has(String(path[1]))) {
      counts.set(String(path[1]), counts.get(String(path[1]))! + 1);
    } else if (token.name !== 'keyValue' && token.name.endsWith('Value')) {
      // Only the small fields used by TXT/CSV headers; ignore summary strings
      // and matrix/parent-tree contents regardless of how large they are.
      if (path.length === 1 && ['resolvedAlgorithmId', 'requestedAlgorithmId', 'graphHash', 'computeTimeMs'].includes(String(path[0]))) root[String(path[0])] = valueOf(token);
      if (path[0] === 'result' && path.length === 2 && ['status', 'totalWeightLabel', 'hops'].includes(String(path[1]))) result[String(path[1])] = valueOf(token);
    }
  }
  return { root, result, counts };
}

async function* arrayValues(open: OpenSource, field: string, signal: AbortSignal) {
  for await (const { token, path } of locatedTokens(open, signal)) {
    if (path.length === 3 && path[0] === 'result' && path[1] === field && token.name.endsWith('Value')) yield valueOf(token);
  }
}

async function* textChunks(open: OpenSource, format: 'txt' | 'csv', labels: LabelMap, signal: AbortSignal) {
  yield format === 'csv' ? 'type,u,v,weight' : '# Graph Algorithm Result\n';
  const { root, result, counts } = await inspect(open, signal);
  const omitCycle = result.status === 'UNREACHABLE';
  const edges = edgeFields.find(field => !(omitCycle && field === 'cycleEdgeIds') && counts.has(field));
  const visits = visitFields.find(field => counts.has(field));
  if (format === 'csv') {
    if (edges && counts.get(edges)! > 0) {
      for await (const value of arrayValues(open, edges, signal)) {
        const part = edge(String(value));
        const csv = (v: unknown) => `"${String(v).replaceAll('"', '""')}"`;
        yield `\nedge,${csv(vertex(part.u, labels))},${csv(vertex(part.v, labels))},${part.weight}`;
      }
    } else if (visits) {
      let i = 0;
      for await (const value of arrayValues(open, visits, signal)) yield `\nvisit,${++i},"${String(vertex(value, labels)).replaceAll('"', '""')}",`;
    } else {
      yield `\nsummary,,,${result.status || ''}`;
    }
    return;
  }
  yield `# Algorithm: ${root.resolvedAlgorithmId} (requested: ${root.requestedAlgorithmId})\n`;
  yield `# Status: ${result.status || 'UNKNOWN'}\n# GraphHash: ${root.graphHash}\n# ComputeTimeMs: ${root.computeTimeMs}`;
  if (result.totalWeightLabel !== undefined) yield `\n# TotalWeight: ${result.totalWeightLabel}`;
  if (result.hops !== undefined) yield `\n# Hops: ${result.hops}`;
  const vertices = pathFields.find(field => !(omitCycle && field === 'cycleVertices') && counts.has(field));
  if (vertices && counts.get(vertices)! > 0) {
    yield '\nPATH: ';
    let first = true;
    for await (const value of arrayValues(open, vertices, signal)) {
      yield `${first ? '' : ' -> '}${vertex(value, labels)}`;
      first = false;
    }
  }
  if (edges && counts.get(edges)! > 0) {
    yield `\nEDGES (${counts.get(edges)}):`;
    for await (const value of arrayValues(open, edges, signal)) {
      const part = edge(String(value));
      yield `\n${vertex(part.u, labels)} ${vertex(part.v, labels)} ${part.weight}`;
    }
  } else if (visits) {
    yield `\nVERTICES (${counts.get(visits)}):`;
    for await (const value of arrayValues(open, visits, signal)) yield ` ${vertex(value, labels)}`;
  }
}

export function streamArtifact(open: OpenSource, format: Format, labels: LabelMap): Readable {
  const abort = new AbortController();
  const iterator = format === 'json' ? jsonChunks(open, labels, abort.signal) : textChunks(open, format, labels, abort.signal);
  let pulling = false;
  return new Readable({
    read() {
      if (pulling) return;
      pulling = true;
      void iterator.next().then(({ value, done }) => {
        pulling = false;
        if (!this.destroyed) this.push(done ? null : value);
      }).catch(err => this.destroy(err));
    },
    destroy(err, callback) {
      abort.abort();
      void iterator.return(undefined).then(() => callback(err), returnError => callback(err ?? (returnError?.name === 'AbortError' ? null : returnError)));
    },
  });
}
