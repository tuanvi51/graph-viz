import {it,expect} from 'vitest';
import {parseGraphInput} from '@prj/graph-core/graphParser';
import {parseFlexibleGraphInput} from '@prj/graph-core/flexibleParser';
import {generateSampleGraph} from '@prj/graph-core/generator';
import {formatNormalizationNotice} from '../src/config/vi.js';
it('parses a generated negative DAG even when weighted was initially disabled', () => {
  const sample = generateSampleGraph({ type: 'negative_weight_dag', weighted: false, n: 12 });
  expect(sample.weighted).toBe(true);
  expect(parseGraphInput(sample.rawInput, sample).ok).toBe(true);
});
it('gộp cạnh trùng và bỏ khuyên với thông báo chung',()=>{
 const r=parseGraphInput('3 6\n1 2 5\n2 1 5\n1 2 5\n2 2 0\n1 2 8\n2 3 1',{weighted:true});
 expect(r.graph.edges).toHaveLength(3);
 expect(formatNormalizationNotice(r.graph.normalizationReport)).toBe('Đã gộp 2 cạnh trùng và bỏ 1 cạnh khuyên.');
});
it('cảnh báo rõ khi tự gán trọng số mặc định = 1 cho cạnh thiếu trọng số', () => {
 const r = parseFlexibleGraphInput('A B\nB C 5', { directed: false, weighted: true });
 expect(r.ok).toBe(true);
 expect(r.graph.normalizationReport.defaultedWeightCount).toBe(1);
 expect(formatNormalizationNotice(r.graph.normalizationReport)).toBe(
   'Đã tự gán trọng số mặc định = 1 cho 1 cạnh thiếu trọng số.'
 );
});
it('chặn khuyên âm nhưng nhận -0 và cạnh âm thường',()=>{
 expect(parseGraphInput('2 1\n1 1 -0.001',{weighted:true}).error.line).toBe(2);
 expect(parseGraphInput('2 1\n1 1 -0',{weighted:true}).graph.edges).toHaveLength(0);
 expect(parseGraphInput('2 1\n1 2 -1',{weighted:true}).ok).toBe(true);
});
