import React, { useEffect, useState } from 'react';
import { VI, formatMessage } from '../config/vi.js';
import { uploadUserGraphFile } from '../services/graphService.js';
import {
  cancelServerJob,
  createServerJob,
  downloadServerJobResult,
  getServerJob,
  subscribeServerJobProgress,
} from '../services/jobService.js';

const STAGE_LABELS = {
  PENDING: 'Đang xếp hàng đợi',
  PARSING: 'Đang đọc & chuẩn hóa đồ thị',
  COMPUTING: 'Đang tính toán thuật toán',
  WRITING_OUTPUT: 'Đang ghi file kết quả',
  COMPLETED: 'Hoàn thành',
  FAILED: 'Thất bại',
  TIMEOUT: 'Quá thời gian',
  CANCELLED: 'Đã hủy',
};

export default function LargeJobPanel({ isOpen, onClose, onPreviewSubgraph, initialGraph = null }) {
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [inputFormat, setInputFormat] = useState('AUTO');
  const [directed, setDirected] = useState(false);
  const [weighted, setWeighted] = useState(true);
  const [zeroIndexed, setZeroIndexed] = useState(false);

  const [algorithmId, setAlgorithmId] = useState('auto_sp');
  const [source, setSource] = useState('1');
  const [target, setTarget] = useState('');
  const [privateCache, setPrivateCache] = useState(false);

  const [uploadedGraph, setUploadedGraph] = useState(null);
  const [job, setJob] = useState(null);
  const [stage, setStage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!initialGraph) return;
    setUploadedGraph(initialGraph);
    setFile(null);
    setTitle(initialGraph.title);
    setDirected(initialGraph.directed);
    setWeighted(initialGraph.weighted);
    setJob(null);
    setStage('');
    setError('');
  }, [initialGraph]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!job || (job.status !== 'PENDING' && job.status !== 'RUNNING')) {
      return undefined;
    }

    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (!active || refreshing) return;
      refreshing = true;
      try {
        const latest = await getServerJob(job.id);
        if (active) {
          setJob(latest);
          if (!['PENDING', 'RUNNING'].includes(latest.status)) setStage(latest.status);
        }
      } catch {
        // Retry on the next poll if the event stream or this request failed.
      } finally {
        refreshing = false;
      }
    };
    const unsubscribe = subscribeServerJobProgress(job.id, ev => {
      if (!active) return;
      if (ev.stage) setStage(ev.stage);
      if (!['PENDING', 'RUNNING'].includes(ev.status)) void refresh();
    }, refresh);
    const timer = window.setInterval(refresh, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [job?.id, job?.status]);

  if (!isOpen) return null;

  const handleUploadAndRun = async (e) => {
    e.preventDefault();
    setError('');

    if (!uploadedGraph && !file) {
      setError('Vui lòng chọn file đồ thị (.txt, .csv hoặc .json).');
      return;
    }

    setSubmitting(true);
    try {
      let graph = uploadedGraph;
      if (file) {
        graph = await uploadUserGraphFile({
          file,
          title: title.trim() || file.name,
          inputFormat,
          directed,
          weighted,
          zeroIndexed,
        });
        setUploadedGraph(graph);
        setFile(null);
      }

      const params = {
        source: Number(source) || 1,
        ...(target.trim() ? { target: Number(target.trim()) } : {}),
      };
      const created = await createServerJob({
        graphId: graph.id,
        algorithmId,
        params,
        cacheScope: privateCache ? 'PRIVATE' : 'SHARED',
      });
      setJob(created);
      setStage(created.status);
    } catch (err) {
      setError(err?.message || 'Không thể tải file hoặc chạy tác vụ.');
    } finally {
      setSubmitting(false);
    }
  };

  const summaryText = job?.summaryJson?.summaryKey
    ? formatMessage(job.summaryJson.summaryKey, job.summaryJson.summaryParams)
    : null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="large-job-title"
      >
        <div className="modal-header">
          <h2 id="large-job-title" style={{ margin: 0, fontSize: '1.05rem' }}>
            Xử lý file đồ thị lớn (TXT / CSV / JSON)
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </div>

        <form onSubmit={handleUploadAndRun} className="field-group">
          <div className="row-2">
            <label style={{ fontSize: '0.84rem' }}>
              Chọn file (tối đa 25 MiB)
              <input
                type="file"
                accept=".txt,.csv,.json,text/plain,text/csv,application/json"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setFile(f);
                  if (f && !title) setTitle(f.name);
                  setUploadedGraph(null);
                }}
              />
            </label>
            <label style={{ fontSize: '0.84rem' }}>
              Tên đồ thị
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="VD: road-network.csv"
              />
            </label>
          </div>

          <div className="row-wrap" style={{ gap: 14 }}>
            <label style={{ fontSize: '0.82rem' }}>
              Định dạng:
              <select
                value={inputFormat}
                onChange={(e) => setInputFormat(e.target.value)}
                style={{ width: 'auto', marginLeft: 6 }}
              >
                <option value="AUTO">Tự nhận diện theo đuôi file</option>
                <option value="TXT_EDGE_LIST">TXT (n m + cạnh)</option>
                <option value="CSV">CSV (u,v[,w])</option>
                <option value="JSON">JSON</option>
              </select>
            </label>
            <label className="inline-toggle" style={{ fontSize: '0.82rem' }}>
              <input type="checkbox" checked={directed} onChange={(e) => setDirected(e.target.checked)} />
              Có hướng
            </label>
            <label className="inline-toggle" style={{ fontSize: '0.82rem' }}>
              <input type="checkbox" checked={weighted} onChange={(e) => setWeighted(e.target.checked)} />
              Có trọng số
            </label>
            <label className="inline-toggle" style={{ fontSize: '0.82rem' }}>
              <input type="checkbox" checked={zeroIndexed} onChange={(e) => setZeroIndexed(e.target.checked)} />
              Đỉnh đánh số từ 0 (TXT)
            </label>
          </div>

          <div className="row-wrap">
            <label style={{ fontSize: '0.82rem', flex: 1 }}>
              Thuật toán
              <select value={algorithmId} onChange={(e) => setAlgorithmId(e.target.value)}>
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
            </label>
            <label style={{ fontSize: '0.82rem', width: 100 }}>
              Nguồn (s)
              <input type="number" min={1} value={source} onChange={(e) => setSource(e.target.value)} />
            </label>
            <label style={{ fontSize: '0.82rem', width: 100 }}>
              Đích (t)
              <input
                type="number"
                min={1}
                placeholder="Trống"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </label>
          </div>

          <label className="inline-toggle" style={{ fontSize: '0.8rem' }}>
            <input
              type="checkbox"
              checked={privateCache}
              onChange={(e) => setPrivateCache(e.target.checked)}
            />
            Cache riêng tư (chỉ tài khoản này)
          </label>

          {error && (
            <div className="alert-box alert-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="primary" disabled={submitting}>
            {submitting
              ? 'Đang tải lên & xếp hàng...'
              : uploadedGraph
                ? 'Chạy lại trên đồ thị đã tải'
                : 'Tải lên & Chạy trên Server'}
          </button>
        </form>

        {uploadedGraph && (
          <div className="alert-box alert-info" style={{ marginTop: 10 }}>
            Đã lưu đồ thị <strong>{uploadedGraph.title}</strong> ({uploadedGraph.vertexCount} đỉnh,{' '}
            {uploadedGraph.edgeCount} cạnh • Hash: {uploadedGraph.graphHash.slice(0, 12)}…)
          </div>
        )}

        {job && (
          <div className={`result-summary status-${job.status}`} style={{ marginTop: 10 }}>
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <strong>Trạng thái:</strong>{' '}
                <span className={`job-pill job-pill-${job.status}`}>
                  {STAGE_LABELS[stage] || STAGE_LABELS[job.status] || job.status}
                </span>
                {job.cacheHit && (
                  <span className="job-pill job-pill-CACHE" style={{ marginLeft: 6 }}>
                    Cache Hit
                  </span>
                )}
              </div>
              {(job.status === 'PENDING' || job.status === 'RUNNING') && (
                <button
                  type="button"
                  className="danger-outline"
                  onClick={async () => {
                    const updated = await cancelServerJob(job.id);
                    setJob(updated);
                    setStage('CANCELLED');
                  }}
                >
                  Hủy tác vụ
                </button>
              )}
            </div>

            {summaryText && <div style={{ marginTop: 6 }}>{summaryText}</div>}
            {job.errorMessage && (
              <div style={{ marginTop: 6, color: '#b91c1c' }}>{job.errorMessage}</div>
            )}

            {job.status === 'COMPLETED' && (
              <div className="row-wrap" style={{ marginTop: 8 }}>
                {job.previewSubgraph && (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      onPreviewSubgraph?.(job.previewSubgraph);
                      onClose();
                    }}
                  >
                    Xem đồ thị kết quả ({job.previewSubgraph.n} đỉnh)
                  </button>
                )}
                {job.artifactAvailable && (
                  <>
                    <button type="button" onClick={() => downloadServerJobResult(job.id, 'json')}>
                      Tải JSON
                    </button>
                    <button type="button" onClick={() => downloadServerJobResult(job.id, 'txt')}>
                      Tải TXT
                    </button>
                    <button type="button" onClick={() => downloadServerJobResult(job.id, 'csv')}>
                      Tải CSV
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
