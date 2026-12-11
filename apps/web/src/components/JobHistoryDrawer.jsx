import React, { useCallback, useEffect, useState } from 'react';
import { VI, formatMessage } from '../config/vi.js';
import {
  cancelServerJob,
  downloadServerJobResult,
  listServerJobs,
  queryFloydServerPair,
} from '../services/jobService.js';

const JOB_STATUS_LABELS = {
  PENDING: 'Đang chờ',
  RUNNING: 'Đang chạy',
  COMPLETED: 'Hoàn thành',
  FAILED: 'Thất bại',
  TIMEOUT: 'Quá thời gian',
  CANCELLED: 'Đã hủy',
};

export default function JobHistoryDrawer({ isOpen, onClose, onPreviewSubgraph }) {
  const [jobs, setJobs] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [pairTargetJobId, setPairTargetJobId] = useState(null);
  const [pairU, setPairU] = useState('1');
  const [pairV, setPairV] = useState('2');
  const [pairResult, setPairResult] = useState(null);
  const [error, setError] = useState('');

  const fetchJobs = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await listServerJobs({ limit: 20 });
      setJobs(res.jobs);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err?.message || 'Không tải được lịch sử chạy.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      fetchJobs();
    }
  }, [isOpen, fetchJobs]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const hasActive = jobs.some((j) => j.status === 'PENDING' || j.status === 'RUNNING');
    if (!hasActive) return undefined;

    const timer = window.setTimeout(() => {
      fetchJobs({ silent: true });
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [isOpen, jobs, fetchJobs]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError('');
    try {
      const res = await listServerJobs({ cursor: nextCursor, limit: 20 });
      setJobs((prev) => [...prev, ...res.jobs]);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err?.message || 'Không tải thêm được lịch sử.');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleCancel = async (jobId) => {
    setBusyId(jobId);
    setError('');
    try {
      const updated = await cancelServerJob(jobId);
      setJobs((prev) => prev.map((j) => (j.id === jobId ? updated : j)));
    } catch (err) {
      setError(err?.message || 'Không hủy được tác vụ.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDownload = async (jobId, format = 'json') => {
    setBusyId(jobId);
    setError('');
    try {
      await downloadServerJobResult(jobId, format);
    } catch (err) {
      setError(err?.message || 'Không tải được file kết quả.');
    } finally {
      setBusyId(null);
    }
  };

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
        aria-labelledby="job-history-title"
      >
        <div className="modal-header">
          <h2 id="job-history-title" style={{ margin: 0, fontSize: '1.05rem' }}>
            Lịch sử chạy trên Server
          </h2>
          <div className="row-wrap">
            <button type="button" onClick={() => fetchJobs()} disabled={loading}>
              Làm mới
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng lịch sử">
              ✕
            </button>
          </div>
        </div>

        {error && (
          <div className="alert-box alert-error" role="alert" style={{ marginBottom: 10 }}>
            {error}
          </div>
        )}

        {loading ? (
          <div className="muted-note">Đang tải lịch sử tác vụ...</div>
        ) : jobs.length === 0 ? (
          <div className="muted-note">Chưa có tác vụ nào được chạy trên server.</div>
        ) : (
          <div className="saved-list">
            {jobs.map((job) => {
              const summaryText = job.summaryJson?.summaryKey
                ? formatMessage(job.summaryJson.summaryKey, job.summaryJson.summaryParams)
                : null;
              const algoLabel =
                VI.algorithms[job.resolvedAlgorithmId] ||
                VI.algorithms[job.requestedAlgorithmId] ||
                job.resolvedAlgorithmId;
              const isActive = job.status === 'PENDING' || job.status === 'RUNNING';

              return (
                <div key={job.id} className="saved-item">
                  <div className="saved-item-main">
                    <div className="row-wrap" style={{ gap: 6 }}>
                      <span className="saved-item-title">
                        {job.graphTitle || 'Đồ thị đã xóa'} — {algoLabel}
                      </span>
                      <span className={`job-pill job-pill-${job.status}`}>
                        {JOB_STATUS_LABELS[job.status] || job.status}
                      </span>
                      {job.cacheHit && <span className="job-pill job-pill-CACHE">Cache Hit</span>}
                    </div>
                    {summaryText && (
                      <div style={{ fontSize: '0.82rem', marginTop: 4 }}>{summaryText}</div>
                    )}
                    {job.errorMessage && (
                      <div style={{ fontSize: '0.82rem', color: '#b91c1c', marginTop: 4 }}>
                        {job.errorMessage}
                      </div>
                    )}
                    <div className="muted-note" style={{ fontSize: '0.75rem', marginTop: 2 }}>
                      {new Date(job.createdAt).toLocaleString('vi-VN')}
                      {job.summaryJson?.computeTimeMs !== undefined
                        ? ` • ${job.summaryJson.computeTimeMs} ms`
                        : ''}
                    </div>
                  </div>
                  <div className="saved-item-actions">
                    {isActive && (
                      <button
                        type="button"
                        className="danger-outline"
                        disabled={busyId === job.id}
                        onClick={() => handleCancel(job.id)}
                      >
                        Hủy
                      </button>
                    )}
                    {job.status === 'COMPLETED' && job.resolvedAlgorithmId === 'floyd_warshall' && job.artifactAvailable && (
                      <button
                        type="button"
                        onClick={() => {
                          setPairTargetJobId(pairTargetJobId === job.id ? null : job.id);
                          setPairResult(null);
                        }}
                      >
                        Hỏi cặp (u, v)
                      </button>
                    )}
                    {job.status === 'COMPLETED' && job.previewSubgraph && (
                      <button
                        type="button"
                        onClick={() => {
                          onPreviewSubgraph?.(job.previewSubgraph);
                          onClose();
                        }}
                      >
                        Xem Preview
                      </button>
                    )}
                    {job.status === 'COMPLETED' && job.artifactAvailable && (
                      <>
                        <button
                          type="button"
                          className="primary"
                          disabled={busyId === job.id}
                          onClick={() => handleDownload(job.id, 'json')}
                        >
                          JSON
                        </button>
                        <button
                          type="button"
                          disabled={busyId === job.id}
                          onClick={() => handleDownload(job.id, 'txt')}
                        >
                          TXT
                        </button>
                        <button
                          type="button"
                          disabled={busyId === job.id}
                          onClick={() => handleDownload(job.id, 'csv')}
                        >
                          CSV
                        </button>
                      </>
                    )}
                    {job.status === 'COMPLETED' && !job.artifactAvailable && (
                      <span className="muted-note">File hết hạn</span>
                    )}
                  </div>
                  {pairTargetJobId === job.id && (
                    <div className="account-save-box" style={{ width: '100%', marginTop: 6 }}>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <span style={{ fontSize: '0.8rem' }}>Cặp (u → v):</span>
                        <input
                          type="number"
                          min={1}
                          value={pairU}
                          onChange={(e) => setPairU(e.target.value)}
                          style={{ width: 64 }}
                          aria-label="Đỉnh u"
                        />
                        <span>→</span>
                        <input
                          type="number"
                          min={1}
                          value={pairV}
                          onChange={(e) => setPairV(e.target.value)}
                          style={{ width: 64 }}
                          aria-label="Đỉnh v"
                        />
                        <button
                          type="button"
                          className="primary"
                          onClick={async () => {
                            try {
                              const pair = await queryFloydServerPair(job.id, Number(pairU), Number(pairV));
                              setPairResult(pair);
                            } catch (err) {
                              setError(err?.message || 'Không truy vấn được cặp đỉnh.');
                            }
                          }}
                        >
                          Truy vấn
                        </button>
                      </div>
                      {pairResult && (
                        <div style={{ fontSize: '0.82rem' }}>
                          {pairResult.ok
                            ? `${(pairResult.pathVerticesLabeled || pairResult.pathVertices).join(' → ')} (chi phí = ${pairResult.costLabel})`
                            : `Trạng thái: ${pairResult.status}`}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {nextCursor && (
          <div style={{ marginTop: 12, textAlign: 'center' }}>
            <button type="button" onClick={handleLoadMore} disabled={loadingMore}>
              {loadingMore ? 'Đang tải...' : 'Tải thêm'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
