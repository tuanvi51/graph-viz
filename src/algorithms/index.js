import { dfsAlgorithm } from './dfs.js';
import { hamiltonAlgorithm } from './hamilton.js';

export const ALGORITHM_REGISTRY = {
  dfs: dfsAlgorithm,
  hamilton: hamiltonAlgorithm,
};

/**
 * Nhánh demo chỉ cho phép chạy DFS và Hamilton.
 * Mã nguồn các thuật toán khác vẫn được giữ trong project.
 */
export function getAlgorithmById(selectedId) {
  return Object.hasOwn(ALGORITHM_REGISTRY, selectedId)
    ? ALGORITHM_REGISTRY[selectedId]
    : null;
}
