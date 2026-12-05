import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ALGORITHM_REGISTRY, getAlgorithmById } from '../src/algorithms/index.js';
import { PRESETS } from '../src/data/presets.js';
import ControlPanel from '../src/components/ControlPanel.jsx';

describe('Available algorithms', () => {
  it('only resolves DFS and Hamilton, including requests made outside the selector', () => {
    expect(Object.keys(ALGORITHM_REGISTRY).sort()).toEqual(['dfs', 'hamilton']);
    for (const id of ['bfs', 'dijkstra', 'bellman_ford', 'floyd_warshall', 'kruskal', 'prim', 'auto_sp']) {
      expect(getAlgorithmById(id, { weighted: false })).toBeNull();
    }
  });

  it('only offers DFS and Hamilton in the interface', () => {
    const html = renderToStaticMarkup(React.createElement(ControlPanel, {
      rawInput: '', directed: false, weighted: false,
      algorithmId: 'dfs', params: { dfsMode: 'cycle' },
    }));
    const selector = html.match(/<select aria-label="Chọn thuật toán"[\s\S]*?<\/select>/)[0];
    const values = [...selector.matchAll(/<option value="([^"]+)"/g)].map((match) => match[1]);
    expect(values).toEqual(['dfs', 'hamilton']);
  });

  it('starts with DFS and every preset uses an available algorithm', () => {
    expect(PRESETS[0].defaultAlgo).toBe('dfs');
    for (const preset of PRESETS) {
      expect(getAlgorithmById(preset.defaultAlgo)).not.toBeNull();
    }
  });
});
