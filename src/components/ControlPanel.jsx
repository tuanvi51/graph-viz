import React from 'react';
import { formatNormalizationNotice, VI } from '../config/vi.js';
import { resolveAlgorithmId } from '../algorithms/index.js';

export default function ControlPanel({
  rawInput,
  onRawInputChange,
  directed,
  onDirectedChange,
  weighted,
  onWeightedChange,
  parseError,
  graph,
  onUseExample,
  onApplyInput,
  algorithmId,
  onAlgorithmChange,
  params,
  onParamsChange,
  onRunSimulation,
  onRunFast,
  isRunning,
  className = '',
}) {


  const needsSource = ['bfs', 'dfs', 'dijkstra', 'bellman_ford', 'prim', 'hamilton', 'auto_sp'].includes(
    algorithmId
  );
  const needsTarget = ['bfs', 'dfs', 'dijkstra', 'bellman_ford', 'auto_sp'].includes(algorithmId);
  const showDfsMode = algorithmId === 'dfs';

  const report = graph?.normalizationReport;

  return (
    <aside className={`panel-card control-panel ${className}`}>
      <div className="field-group">
        <h2 className="section-title">1. Đồ thị</h2>
        <div className="row-2">
          <label className="inline-toggle">
            <input
              type="checkbox"
              checked={directed}
              onChange={(e) => onDirectedChange(e.target.checked)}
            />
            {VI.graphTypes.directed}
          </label>
          <label className="inline-toggle">
            <input
              type="checkbox"
              checked={weighted}
              onChange={(e) => onWeightedChange(e.target.checked)}
            />
            {VI.graphTypes.weighted}
          </label>
        </div>
      </div>

      <div className="field-group">
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <h2 className="section-title" style={{ margin: 0 }}>2. Nhập dữ liệu (n m)</h2>
          <button type="button" onClick={onUseExample} title="Dùng ví dụ theo loại đồ thị đã chọn">Dùng ví dụ</button>
        </div>
        <span className="muted-note">Tối đa 200 đỉnh, 1.000 cạnh</span>
        <textarea
          className="graph-input"
          aria-label="Danh sách đỉnh và cạnh"
          value={rawInput}
          onChange={(e) => onRawInputChange(e.target.value)}
          placeholder={weighted ? '4 4\n1 2 4\n2 3 -2' : '4 4\n1 2\n2 3'}
        />
        <button type="button" className="primary" onClick={onApplyInput}>
          Nạp &amp; Vẽ đồ thị
        </button>

        {parseError && (
          <div className="alert-box alert-error" role="alert">
            <strong>Lỗi tại dòng {parseError.line ?? '?'}:</strong> {parseError.reason}
            <div className="muted-note" style={{ color: '#7f1d1d', marginTop: 4 }}>
              Cách sửa: {parseError.suggestion}
            </div>
          </div>
        )}

        {formatNormalizationNotice(report) && <div className="alert-box alert-info" role="status">{formatNormalizationNotice(report)}</div>}
        {graph && (rawInput!==graph.rawInput || directed!==graph.directed || weighted!==graph.weighted) && <div className="muted-note">Dữ liệu đã thay đổi, chưa nạp.</div>}
      </div>

      <div className="field-group">
        <h2 className="section-title">3. Thuật toán &amp; Tham số</h2>
        <select
          aria-label="Chọn thuật toán"
          value={algorithmId}
          onChange={(e) => onAlgorithmChange(e.target.value)}
        >
          <option value="auto_sp">{VI.algorithms.auto_sp}</option>
          <option value="bfs">{VI.algorithms.bfs}</option>
          <option value="dfs">{VI.algorithms.dfs}</option>
          <option value="dijkstra">{VI.algorithms.dijkstra}</option>
          <option value="bellman_ford">{VI.algorithms.bellman_ford}</option>
          <option value="floyd_warshall">{VI.algorithms.floyd_warshall}</option>
          <option value="kruskal">{VI.algorithms.kruskal}</option>
          <option value="prim">{VI.algorithms.prim}</option>
          <option value="hamilton">{VI.algorithms.hamilton}</option>
        </select>

        {algorithmId === 'auto_sp' && graph && (
          <div role="status" aria-live="polite">
            Thuật toán áp dụng:{' '}
            <strong>{VI.algorithms[resolveAlgorithmId('auto_sp', graph)]}</strong>
          </div>
        )}

        {showDfsMode && (
          <label className="field-group" style={{ fontSize: '0.84rem' }}>
            Chế độ DFS:
            <select
              value={params.dfsMode || 'cycle'}
              onChange={(e) => onParamsChange({ ...params, dfsMode: e.target.value })}
            >
              <option value="cycle">Tìm chu trình</option>
              <option value="path">Tìm 1 đường đi a → b</option>
              <option value="traversal">Duyệt DFS từ nguồn</option>
            </select>
          </label>
        )}

        <div className="row-2">
          {needsSource && !(showDfsMode && params.dfsMode === 'cycle') && (
            <label style={{ fontSize: '0.84rem' }}>
              Đỉnh nguồn (s)
              <input
                type="number"
                min={1}
                max={graph?.n || 200}
                value={params.source ?? 1}
                onChange={(e) => onParamsChange({ ...params, source: e.target.value })}
              />
            </label>
          )}
          {needsTarget && !(showDfsMode && params.dfsMode !== 'path') && (
            <label style={{ fontSize: '0.84rem' }}>
              Đỉnh đích (t, tùy chọn)
              <input
                type="number"
                min={1}
                max={graph?.n || 200}
                placeholder="Trống = duyệt"
                value={params.target ?? ''}
                onChange={(e) => onParamsChange({ ...params, target: e.target.value })}
              />
            </label>
          )}
        </div>

        <div className="row-2">
          <button
            type="button"
            className="primary"
            disabled={isRunning || !graph}
            onClick={onRunSimulation}
          >
            Chạy mô phỏng
          </button>
          <button type="button" disabled={isRunning || !graph} onClick={onRunFast}>
            Chạy nhanh
          </button>
        </div>
      </div>

    </aside>
  );
}
