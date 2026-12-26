import React, { useCallback, useEffect, useRef, useState } from 'react';
import { VI, formatMessage } from '../config/vi.js';
import {
  cancelServerJob,
  downloadServerJobResult,
  listServerJobs,
  queryFloydServerPair,
} from '../services/jobService.js';
import { useModalDialog } from '../utils/useModalDialog.js';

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
  const [pairQuerying, setPairQuerying] = useState(false);
  const [error, setError] = useState('');

  const dialogRef = useRef(null);
  const pairTargetRef = useRef(null);
  pairTargetRef.current = pairTargetJobId;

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

  useModalDialog({
    isOpen,
    onClose,
    dialogRef,
  });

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

  const handleQueryPair = async (jobId) => {
    if (pairQuerying) return;
    setError('');
    setPairQuerying(true);
    try {
      const pair = await queryFloydServerPair(jobId, String(pairU).trim(), String(pairV).trim());
      if (pairTargetRef.current === jobId) {
        setPairResult(pair);
      }
    } catch (err) {
      if (pairTargetRef.current === jobId) {
        setError(err?.message || 'Không truy vấn được cặp đỉnh.');
      }
    } finally {
      setPairQuerying(false);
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
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="job-history-title"
      >
        <div className="pro-modal-header">
          <div className="pro-modal-badge" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
          </div>
          <div className="pro-modal-title-group">
            <h2 id="job-history-title" className="pro-modal-title">
              Lịch sử chạy dữ liệu lớn
            </h2>
            <p className="pro-modal-subtitle">
              Xem lại kết quả tính toán đồ thị lớn, truy vấn cặp đỉnh Floyd và tải lại file kết quả.
            </p>
          </div>
          <div className="pro-header-actions">
            <button type="button" className="btn-sm" onClick={() => fetchJobs()} disabled={loading}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="23 4 23 10 17 10" />
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
              Làm mới
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng lịch sử">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {error && (
          <div className="alert-box alert-error" role="alert" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}

        {loading ? (
          <div className="empty-state-box">
            <svg className="spin-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2.3" strokeLinecap="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
            <span>Đang tải lịch sử tác vụ...</span>
          </div>
        ) : jobs.length === 0 ? (
          <div className="empty-state-box">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            <strong>Chưa có lịch sử xử lý đồ thị lớn</strong>
            <span className="muted-note">Khi bạn tải file hoặc sinh mẫu đồ thị lớn (&gt; 200 đỉnh) rồi chạy thuật toán, kết quả sẽ lưu tại đây.</span>
          </div>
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
                  <div className="saved-item-row">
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
                        <div style={{ fontSize: '0.82rem', color: '#334155' }}>{summaryText}</div>
                      )}
                      {job.errorMessage && (
                        <div style={{ fontSize: '0.82rem', color: '#b91c1c' }}>
                          {job.errorMessage}
                        </div>
                      )}
                      <div className="muted-note" style={{ fontSize: '0.75rem' }}>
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
                          className="btn-sm danger-outline"
                          disabled={busyId === job.id}
                          onClick={() => handleCancel(job.id)}
                        >
                          Hủy
                        </button>
                      )}
                      {job.status === 'COMPLETED' &&
                        job.resolvedAlgorithmId === 'floyd_warshall' &&
                        job.artifactAvailable && (
                          <button
                            type="button"
                            className="btn-sm secondary-soft"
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
                          className="btn-sm secondary-soft"
                          onClick={() => {
                            onPreviewSubgraph?.(job.previewSubgraph, job);
                            onClose();
                          }}
                        >
                          Xem Preview
                        </button>
                      )}
                      {job.status === 'COMPLETED' && job.artifactAvailable && (
                        <>
                          {(['json', 'txt', 'csv']).map((fmt) => {
                            const label = fmt.toUpperCase();
                            return (
                              <button
                                key={fmt}
                                type="button"
                                className="btn-sm export-btn"
                                title={`Tải ${label}`}
                                disabled={busyId === job.id}
                                onClick={() => handleDownload(job.id, fmt)}
                              >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                  <polyline points="7 10 12 15 17 10" />
                                  <line x1="12" y1="15" x2="12" y2="3" />
                                </svg>
                                {label}
                              </button>
                            );
                          })}
                        </>
                      )}
                      {job.status === 'COMPLETED' && !job.artifactAvailable && (
                        <span className="muted-note">File kết quả không còn khả dụng</span>
                      )}
                    </div>
                  </div>

                  {pairTargetJobId === job.id && (
                    <div className="account-save-box">
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <span style={{ fontSize: '0.81rem', fontWeight: 600 }}>Cặp đỉnh (u → v):</span>
                        <input
                          type="text"
                          value={pairU}
                          onChange={(e) => setPairU(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleQueryPair(job.id);
                            }
                          }}
                          style={{ width: 84, padding: '5px 8px' }}
                          aria-label="Đỉnh u"
                        />
                        <span>→</span>
                        <input
                          type="text"
                          value={pairV}
                          onChange={(e) => setPairV(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleQueryPair(job.id);
                            }
                          }}
                          style={{ width: 72, padding: '5px 8px' }}
                          aria-label="Đỉnh v"
                        />
                        <button
                          type="button"
                          className="btn-sm primary"
                          disabled={pairQuerying}
                          onClick={() => void handleQueryPair(job.id)}
                        >
                          {pairQuerying ? 'Đang hỏi...' : 'Truy vấn'}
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
          <div style={{ marginTop: 14, textAlign: 'center' }}>
            <button type="button" onClick={handleLoadMore} disabled={loadingMore}>
              {loadingMore ? 'Đang tải...' : 'Tải thêm lịch sử'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
