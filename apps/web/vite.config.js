import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const graphCoreSrc = path.resolve(__dirname, '../../packages/graph-core/src');
const sharedSrc = path.resolve(__dirname, '../../packages/shared/src');

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: [
      { find: /^@prj\/graph-core$/, replacement: path.join(graphCoreSrc, 'index.js') },
      { find: /^@prj\/graph-core\/limits$/, replacement: path.join(graphCoreSrc, 'limits.js') },
      { find: /^@prj\/graph-core\/fixedPoint$/, replacement: path.join(graphCoreSrc, 'graph/fixedPoint.js') },
      { find: /^@prj\/graph-core\/dataStructures$/, replacement: path.join(graphCoreSrc, 'graph/dataStructures.js') },
      { find: /^@prj\/graph-core\/graphParser$/, replacement: path.join(graphCoreSrc, 'graph/graphParser.js') },
      { find: /^@prj\/graph-core\/flexibleParser$/, replacement: path.join(graphCoreSrc, 'flexibleParser.js') },
      { find: /^@prj\/graph-core\/canonicalizer$/, replacement: path.join(graphCoreSrc, 'canonicalizer.js') },
      { find: /^@prj\/graph-core\/compactGraph$/, replacement: path.join(graphCoreSrc, 'compactGraph.js') },
      { find: /^@prj\/graph-core\/formats$/, replacement: path.join(graphCoreSrc, 'formats/graphFormats.js') },
      { find: /^@prj\/graph-core\/generator$/, replacement: path.join(graphCoreSrc, 'generator.js') },
      { find: /^@prj\/graph-core\/hash$/, replacement: path.join(graphCoreSrc, 'hash.js') },
      { find: /^@prj\/graph-core\/algorithms$/, replacement: path.join(graphCoreSrc, 'algorithms/index.js') },
      { find: /^@prj\/graph-core\/algorithms\/(.*)$/, replacement: path.join(graphCoreSrc, 'algorithms/$1.js') },
      { find: /^@prj\/shared$/, replacement: path.join(sharedSrc, 'index.js') },
    ],
  },
  worker: {
    format: 'es',
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
  },
});
