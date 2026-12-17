import React, { useEffect, useRef, useState } from 'react';
import { VI, formatMessage } from '../config/vi.js';
import { uploadUserGraphFile } from '../services/graphService.js';
import {
  cancelServerJob,
  createServerJob,
  downloadServerJobResult,
  getServerJob,
  subscribeServerJobProgress,
} from '../services/jobService.js';
import { buildEffectiveAlgoParams } from '../utils/vertexLabels.js';
import { useModalDialog } from '../utils/useModalDialog.js';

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

function getActiveFormat(file, inputFormat, uploadedGraph) {
  if (file) {
    if (inputFormat !== 'AUTO') return inputFormat;
    const lower = file.name?.toLowerCase() || '';
    if (lower.endsWith('.csv')) return 'CSV';
    if (lower.endsWith('.json')) return 'JSON';
    if (lower.endsWith('.txt')) return 'TXT_EDGE_LIST';
    return 'AUTO';
  }
  return uploadedGraph?.inputFormat || inputFormat;
}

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
  const [cancelling, setCancelling] = useState(false);
  const [downloadingFormat, setDownloadingFormat] = useState(null);
  const [error, setError] = useState('');

  const dialogRef = useRef(null);
  const prevInitialIdRef = useRef(initialGraph?.id ?? null);
  useEffect(() => {
    const prevId = prevInitialIdRef.current;
    prevInitialIdRef.current = initialGraph?.id ?? null;
    if (!initialGraph) {
      if (prevId) {
        setUploadedGraph((prev) => (prev?.id === prevId ? null : prev));
        setJob((prev) => (prev?.graphId === prevId ? null : prev));
        setTitle('');
      }
      return;
    }
    setUploadedGraph(initialGraph);
    setFile(null);
    setTitle(initialGraph.title);
    setDirected(initialGraph.directed);
    setWeighted(initialGraph.weighted);
    setZeroIndexed(false);
    setJob(null);
    setStage('');
    setError('');
  }, [initialGraph]);

  useModalDialog({
    isOpen,
    onClose,
    dialogRef,
    closeDisabled: submitting,
  });

  useEffect(() => {
    if (!isOpen || !job || (job.status !== 'PENDING' && job.status !== 'RUNNING')) {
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
    const unsubscribe = subscribeServerJobProgress(
      job.id,
      (ev) => {
        if (!active) return;
        if (ev.stage) setStage(ev.stage);
        if (!['PENDING', 'RUNNING'].includes(ev.status)) void refresh();
      },
      refresh
    );
    const timer = window.setInterval(refresh, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [isOpen, job?.id, job?.status]);

  if (!isOpen) return null;

  const handleCancelJob = async () => {
    if (!job || cancelling) return;
    setCancelling(true);
    setError('');
    try {
      const updated = await cancelServerJob(job.id);
      setJob(updated);
      setStage(updated.status || 'CANCELLED');
    } catch (err) {
      setError(err?.message || 'Không hủy được tác vụ.');
    } finally {
      setCancelling(false);
    }
  };

  const handleDownloadResult = async (format) => {
    if (!job || downloadingFormat) return;
    setDownloadingFormat(format);
    setError('');
    try {
      await downloadServerJobResult(job.id, format);
    } catch (err) {
      setError(err?.message || 'Không tải được file kết quả.');
    } finally {
      setDownloadingFormat(null);
    }
  };

  const handleUploadAndRun = async (e) => {
    e.preventDefault();
    setError('');

    if (!uploadedGraph && !file) {
      setError('Vui lòng chọn file đồ thị (.txt, .csv hoặc .json).');
      return;
    }

    const hadNewFile = Boolean(file);
    const activeFormat = getActiveFormat(file, inputFormat, uploadedGraph);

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

      const effectiveZeroIndexed =
        Boolean(zeroIndexed) &&
        (hadNewFile ? graph?.inputFormat || activeFormat : uploadedGraph?.inputFormat) ===
          'TXT_EDGE_LIST';
      const params = buildEffectiveAlgoParams(
        algorithmId,
        { source, target },
        { zeroIndexed: effectiveZeroIndexed }
      );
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

  const activeFormat = getActiveFormat(file, inputFormat, uploadedGraph);
  const isZeroIndexedTxt = Boolean(zeroIndexed) && activeFormat === 'TXT_EDGE_LIST';
  const minVertexInput = isZeroIndexedTxt ? 0 : 1;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="large-job-title"
      >
        <div className="pro-modal-header">
          <div className="pro-modal-badge" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
          </div>
          <div className="pro-modal-title-group">
            <h2 id="large-job-title" className="pro-modal-title">
              Xử lý file đồ thị lớn (TXT / CSV / JSON)
            </h2>
            <p className="pro-modal-subtitle">
              Streaming trực tiếp file tới 25 MiB và tính toán bất đồng bộ trên Server Worker.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={submitting}
            aria-label="Đóng"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleUploadAndRun} className="field-group" style={{ gap: 12 }}>
          <div className="row-2">
            <label className="field-label">
              Chọn file đồ thị (tối đa 25 MiB)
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
            <label className="field-label">
              Tên đồ thị lưu trữ
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="VD: road-network.csv"
              />
            </label>
          </div>

          <div className="row-wrap" style={{ gap: 10 }}>
            <label className="field-label" style={{ minWidth: 210, flex: 1 }}>
              Định dạng đầu vào
              <select
                value={inputFormat}
                onChange={(e) => setInputFormat(e.target.value)}
              >
                <option value="AUTO">Tự nhận diện theo đuôi file</option>
                <option value="TXT_EDGE_LIST">TXT (n m + danh sách cạnh)</option>
                <option value="CSV">CSV (u,v[,w])</option>
                <option value="JSON">JSON</option>
              </select>
            </label>

            <div className="row-wrap" style={{ gap: 8, paddingTop: 18 }}>
              <label className={`toggle-chip ${directed ? 'is-checked' : ''}`}>
                <input type="checkbox" checked={directed} onChange={(e) => setDirected(e.target.checked)} />
                <span>Có hướng</span>
              </label>
              <label className={`toggle-chip ${weighted ? 'is-checked' : ''}`}>
                <input type="checkbox" checked={weighted} onChange={(e) => setWeighted(e.target.checked)} />
                <span>Có trọng số</span>
              </label>
              <label className={`toggle-chip ${zeroIndexed ? 'is-checked' : ''}`}>
                <input type="checkbox" checked={zeroIndexed} onChange={(e) => setZeroIndexed(e.target.checked)} />
                <span>Đỉnh từ 0 (TXT)</span>
              </label>
            </div>
          </div>

          <div className="row-wrap" style={{ alignItems: 'flex-end' }}>
            <label className="field-label" style={{ flex: 1, minWidth: 200 }}>
              Thuật toán thực thi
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
            <label className="field-label" style={{ width: 112 }}>
              Nguồn (s)
              <input
                type="number"
                min={minVertexInput}
                value={source}
                onChange={(e) => setSource(e.target.value)}
              />
            </label>
            <label className="field-label" style={{ width: 112 }}>
              Đích (t)
              <input
                type="number"
                min={minVertexInput}
                placeholder="Trống"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </label>
          </div>

          <label className="inline-toggle" style={{ fontSize: '0.82rem' }}>
            <input
              type="checkbox"
              checked={privateCache}
              onChange={(e) => setPrivateCache(e.target.checked)}
            />
            Cache riêng tư (chỉ dùng cho tài khoản này)
          </label>

          {error && (
            <div className="alert-box alert-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="primary" style={{ minHeight: 42 }} disabled={submitting}>
            {submitting && (
              <svg className="spin-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-6.219-8.56" />
              </svg>
            )}
            {submitting
              ? 'Đang tải lên & xếp hàng...'
              : uploadedGraph
                ? 'Chạy lại trên đồ thị đã tải'
                : 'Tải lên & Chạy trên Server'}
          </button>
        </form>

        {uploadedGraph && (
          <div className="alert-box alert-info" style={{ marginTop: 12 }}>
            Đã nạp đồ thị <strong>{uploadedGraph.title}</strong> ({uploadedGraph.vertexCount} đỉnh,{' '}
            {uploadedGraph.edgeCount} cạnh • Hash: <code>{uploadedGraph.graphHash.slice(0, 12)}…</code>)
          </div>
        )}

        {job && (
          <div className={`result-summary status-${job.status}`} style={{ marginTop: 12 }}>
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div className="row-wrap" style={{ gap: 6 }}>
                <strong>Tiến độ:</strong>
                <span className={`job-pill job-pill-${job.status}`}>
                  {STAGE_LABELS[stage] || STAGE_LABELS[job.status] || job.status}
                </span>
                {job.cacheHit && (
                  <span className="job-pill job-pill-CACHE">Cache Hit</span>
                )}
              </div>
              {(job.status === 'PENDING' || job.status === 'RUNNING') && (
                <button
                  type="button"
                  className="btn-sm danger-outline"
                  disabled={cancelling}
                  onClick={handleCancelJob}
                >
                  {cancelling ? 'Đang hủy...' : 'Hủy tác vụ'}
                </button>
              )}
            </div>

            {summaryText && <div>{summaryText}</div>}
            {job.errorMessage && (
              <div style={{ color: '#b91c1c' }}>{job.errorMessage}</div>
            )}

            {job.status === 'COMPLETED' && (
              <div className="row-wrap" style={{ marginTop: 4 }}>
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
                    <button
                      type="button"
                      disabled={Boolean(downloadingFormat)}
                      onClick={() => handleDownloadResult('json')}
                    >
                      {downloadingFormat === 'json' ? 'Đang tải...' : 'Tải JSON'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(downloadingFormat)}
                      onClick={() => handleDownloadResult('txt')}
                    >
                      {downloadingFormat === 'txt' ? 'Đang tải...' : 'Tải TXT'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(downloadingFormat)}
                      onClick={() => handleDownloadResult('csv')}
                    >
                      {downloadingFormat === 'csv' ? 'Đang tải...' : 'Tải CSV'}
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
