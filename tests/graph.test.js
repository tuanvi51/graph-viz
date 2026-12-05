import { describe, expect, it } from 'vitest';
import {
  bigIntToSafeNumber,
  formatWeightUnits,
  parseStrictInt,
  parseWeightUnits,
  safeAddUnits,
  safeSubUnits,
} from '../src/graph/fixedPoint.js';
import { parseGraphInput } from '../src/graph/graphParser.js';

describe('fixedPoint arithmetic & parsing', () => {
  it('parses valid integers and decimals with up to 3 decimal places accurately', () => {
    expect(parseWeightUnits('0.1')).toMatchObject({ ok: true, weightUnits: 100, canonical: '0.1' });
    expect(parseWeightUnits('0.2')).toMatchObject({ ok: true, weightUnits: 200, canonical: '0.2' });
    expect(parseWeightUnits('-0.3')).toMatchObject({ ok: true, weightUnits: -300, canonical: '-0.3' });
    expect(parseWeightUnits('-0.301')).toMatchObject({ ok: true, weightUnits: -301, canonical: '-0.301' });
    expect(parseWeightUnits('5.000')).toMatchObject({ ok: true, weightUnits: 5000, canonical: '5' });
    expect(parseWeightUnits('-0')).toMatchObject({ ok: true, weightUnits: 0, canonical: '0' });
    expect(parseWeightUnits('+1000000')).toMatchObject({ ok: true, weightUnits: 1_000_000_000 });
  });

  it('guarantees exact 0.1 + 0.2 - 0.3 == 0 (regression A18)', () => {
    const a = parseWeightUnits('0.1').weightUnits;
    const b = parseWeightUnits('0.2').weightUnits;
    const c = parseWeightUnits('-0.3').weightUnits;
    expect(a + b + c).toBe(0);
    expect(a + b + parseWeightUnits('-0.301').weightUnits).toBe(-1);
  });

  it('rejects malformed numbers, scientific notation, commas, >3 decimals, and out-of-range values', () => {
    expect(parseWeightUnits('3abc').ok).toBe(false);
    expect(parseWeightUnits('1,5').ok).toBe(false);
    expect(parseWeightUnits('1e3').ok).toBe(false);
    expect(parseWeightUnits('.5').ok).toBe(false);
    expect(parseWeightUnits('0.1234').ok).toBe(false);
    expect(parseWeightUnits('1000000.001').ok).toBe(false);
    expect(parseWeightUnits('NaN').ok).toBe(false);
    expect(parseWeightUnits('Infinity').ok).toBe(false);
    expect(parseStrictInt('3abc').ok).toBe(false);
  });

  it('checks safe integer overflow on addition/subtraction and BigInt conversion', () => {
    expect(safeAddUnits(Number.MAX_SAFE_INTEGER, 1).ok).toBe(false);
    expect(safeSubUnits(Number.MIN_SAFE_INTEGER, 1).ok).toBe(false);
    expect(bigIntToSafeNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n).ok).toBe(false);
    expect(formatWeightUnits(1250)).toBe('1.25');
    expect(formatWeightUnits(-1005)).toBe('-1.005');
  });
});

describe('graphParser & normalizer', () => {
  it('ignores blank/comment lines, preserves physical sourceLine, and catches exact line errors', () => {
    const text = [
      '# header comment',
      '',
      '3 2',
      '# edge 1',
      '1 2 0.5',
      '2 4 1.0', // invalid vertex 4 on physical line 6
    ].join('\n');

    const res = parseGraphInput(text, { directed: true, weighted: true });
    expect(res.ok).toBe(false);
    expect(res.error.line).toBe(6);
  });

  it('deduplicates once keeping first occurrence and matches A07 expectations', () => {
    const a07 = [
      '3 5',
      '1 2 5',
      '2 1 5', // duplicate of 1-2 (5) on physical line 3
      '1 2 8', // parallel edge with different weight -> kept
      '2 2 0', // self-loop -> kept
      '2 3 1',
    ].join('\n');

    const res = parseGraphInput(a07, { directed: false, weighted: true });
    expect(res.ok).toBe(true);
    expect(res.graph.edges).toHaveLength(3);
    expect(res.graph.normalizationReport.droppedCount).toBe(1);
    expect(res.graph.normalizationReport.droppedLines).toEqual([3]);
    expect(res.graph.edges.some((e) => e.u === 2 && e.v === 2)).toBe(false);
  });

  it('reuses edge IDs for unchanged canonical keys and creates new ID when weight changes', () => {
    const g1 = parseGraphInput('3 2\n1 2 5\n2 3 1', { directed: true, weighted: true }).graph;
    const g2 = parseGraphInput('3 2\n# comment\n2 3 1\n1 2 9', {
      directed: true,
      weighted: true,
      prevGraph: g1,
    }).graph;

    const id23_g1 = g1.edges.find((e) => e.u === 2 && e.v === 3).id;
    const id23_g2 = g2.edges.find((e) => e.u === 2 && e.v === 3).id;
    const id12_g1 = g1.edges.find((e) => e.u === 1 && e.v === 2).id;
    const id12_g2 = g2.edges.find((e) => e.u === 1 && e.v === 2).id;

    expect(id23_g2).toBe(id23_g1);
    expect(id12_g2).not.toBe(id12_g1);
  });
});
