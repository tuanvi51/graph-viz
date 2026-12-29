/**
 * Danh mục bài toán và thuật toán hiển thị trên giao diện Web.
 * Giữ nguyên contract algorithmId + params (dfsMode) với graph-core và API.
 */
export const ALGORITHM_CATEGORIES = Object.freeze([
  Object.freeze({
    id: 'path',
    label: 'Tìm đường đi',
    defaultAlgorithmId: 'bfs',
    algorithms: Object.freeze([
      Object.freeze({ id: 'bfs', label: 'BFS' }),
      Object.freeze({ id: 'dfs', label: 'DFS' }),
      Object.freeze({ id: 'dijkstra', label: 'Dijkstra' }),
    ]),
  }),
  Object.freeze({
    id: 'cycle',
    label: 'Tìm chu trình',
    defaultAlgorithmId: 'dfs',
    algorithms: Object.freeze([
      Object.freeze({ id: 'dfs', label: 'DFS' }),
      Object.freeze({ id: 'hamilton', label: 'Hamilton' }),
    ]),
  }),
  Object.freeze({
    id: 'mst',
    label: 'Cây khung nhỏ nhất',
    defaultAlgorithmId: 'kruskal',
    algorithms: Object.freeze([
      Object.freeze({ id: 'kruskal', label: 'Kruskal' }),
      Object.freeze({ id: 'prim', label: 'Prim' }),
    ]),
  }),
]);

export const COMPARE_ALGORITHM_IDS = Object.freeze([
  'bfs',
  'dfs',
  'dijkstra',
  'kruskal',
  'prim',
  'hamilton',
]);

export function hasSourceValue(source) {
  return source !== undefined && source !== null && String(source).trim() !== '';
}

export function hasTargetValue(target) {
  return target !== undefined && target !== null && String(target).trim() !== '';
}

export function getTaskCategory(algorithmId, params = {}) {
  if (algorithmId === 'hamilton') return 'cycle';
  if (algorithmId === 'dfs') {
    return (params?.dfsMode || 'cycle') === 'cycle' ? 'cycle' : 'path';
  }
  if (algorithmId === 'kruskal' || algorithmId === 'prim') return 'mst';
  return 'path';
}

export function getCategoryConfig(categoryId) {
  return ALGORITHM_CATEGORIES.find((cat) => cat.id === categoryId) || ALGORITHM_CATEGORIES[0];
}

export function getSelectionForCategory(categoryId, currentParams = {}, options = {}) {
  const category = getCategoryConfig(categoryId);
  if (category.id === 'cycle') {
    return {
      algorithmId: category.defaultAlgorithmId,
      params: { ...currentParams, source: '', dfsMode: 'cycle' },
    };
  }
  if (category.id === 'path') {
    const defaultSource = options.defaultSource ?? 1;
    return {
      algorithmId: category.defaultAlgorithmId,
      params: {
        ...currentParams,
        source: hasSourceValue(currentParams?.source) ? currentParams.source : defaultSource,
        dfsMode: hasTargetValue(currentParams?.target) ? 'path' : 'traversal',
      },
    };
  }
  return {
    algorithmId: category.defaultAlgorithmId,
    params: { ...currentParams },
  };
}

export function getSelectionForAlgorithmInCategory(categoryId, algorithmId, currentParams = {}) {
  const category = getCategoryConfig(categoryId);
  const resolvedAlgorithmId = category.algorithms.some((item) => item.id === algorithmId)
    ? algorithmId
    : category.defaultAlgorithmId;

  if (category.id === 'cycle' && resolvedAlgorithmId === 'dfs') {
    return {
      algorithmId: 'dfs',
      params: { ...currentParams, dfsMode: 'cycle' },
    };
  }
  if (category.id === 'path' && resolvedAlgorithmId === 'dfs') {
    return {
      algorithmId: 'dfs',
      params: {
        ...currentParams,
        dfsMode: hasTargetValue(currentParams?.target) ? 'path' : 'traversal',
      },
    };
  }
  return {
    algorithmId: resolvedAlgorithmId,
    params: { ...currentParams },
  };
}

export function getAlgorithmInputRequirements(algorithmId, params = {}) {
  const categoryId = getTaskCategory(algorithmId, params);
  if (categoryId === 'path') {
    return { needsSource: true, needsTarget: true };
  }
  if (categoryId === 'cycle') {
    return { needsSource: algorithmId === 'dfs', needsTarget: false };
  }
  return { needsSource: false, needsTarget: false };
}
