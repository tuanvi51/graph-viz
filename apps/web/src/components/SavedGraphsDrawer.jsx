import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LIMITS } from '../config/limits.js';
import {
  deleteUserGraph,
  getUserGraphDetail,
  listUserGraphs,
} from '../services/graphService.js';
import { useModalDialog } from '../utils/useModalDialog.js';

export default function SavedGraphsDrawer({
  isOpen,
  onClose,
  onLoadGraph,
  onDeleteGraph,
  onRunServerGraph,
}) {
  const [graphs, setGraphs] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [openingId, setOpeningId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [error, setError] = useState('');

  const dialogRef = useRef(null);

  const fetchInitial = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await listUserGraphs({ limit: 20 });
      setGraphs(res.graphs);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err?.message || 'Không tải được danh sách đồ thị.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      fetchInitial();
    }
  }, [isOpen, fetchInitial]);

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
      const res = await listUserGraphs({ cursor: nextCursor, limit: 20 });
      setGraphs((prev) => [...prev, ...res.graphs]);
      setNextCursor(res.nextCursor);
    } catch (err) {
      setError(err?.message || 'Không tải thêm được danh sách.');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleOpen = async (id) => {
    setOpeningId(id);
    setError('');
    try {
      const detail = await getUserGraphDetail(id);
      if (detail.rawInput == null || detail.vertexCount > LIMITS.MAX_VERTICES || detail.edgeCount > LIMITS.MAX_EDGES) {
        setError('Đồ thị này quá lớn để nạp lên canvas (200 đỉnh, 1000 cạnh). Dùng "Chạy trên server" để xử lý và xem preview.');
        return;
      }
      await onLoadGraph(detail);
      onClose();
    } catch (err) {
      setError(err?.message || 'Không mở được đồ thị này.');
    } finally {
      setOpeningId(null);
    }
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    setError('');
    try {
      await deleteUserGraph(id);
      setGraphs((prev) => prev.filter((item) => item.id !== id));
      onDeleteGraph?.(id);
    } catch (err) {
      setError(err?.message || 'Không xóa được đồ thị.');
    } finally {
      setDeletingId(null);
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
        aria-labelledby="saved-graphs-title"
      >
        <div className="pro-modal-header">
          <div className="pro-modal-badge" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
            </svg>
          </div>
          <div className="pro-modal-title-group">
            <h2 id="saved-graphs-title" className="pro-modal-title">
              Đồ thị đã lưu
            </h2>
            <p className="pro-modal-subtitle">
              Quản lý các đồ thị cá nhân để nạp nhanh lên khung vẽ hoặc chạy trên máy chủ.
            </p>
          </div>
          <div className="pro-header-actions">
            <button type="button" className="btn-sm" onClick={fetchInitial} disabled={loading}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="23 4 23 10 17 10" />
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
              Làm mới
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng danh sách">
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
            <span>Đang tải danh sách đồ thị...</span>
          </div>
        ) : graphs.length === 0 ? (
          <div className="empty-state-box">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
            </svg>
            <strong>Chưa có đồ thị nào được lưu</strong>
            <span className="muted-note">Nhập tên đồ thị ở bảng điều khiển bên trái rồi bấm "Lưu" để đồng bộ lên tài khoản.</span>
          </div>
        ) : (
          <div className="saved-list">
            {graphs.map((item) => (
              <div key={item.id} className="saved-item">
                <div className="saved-item-row">
                  <div className="saved-item-main">
                    <div className="saved-item-title">{item.title}</div>
                    <div className="saved-item-chips">
                      <span className="mini-tag">{item.directed ? 'Có hướng' : 'Vô hướng'}</span>
                      <span className="mini-tag">{item.weighted ? 'Có trọng số' : 'Không trọng số'}</span>
                      <span className="mini-tag">{item.vertexCount} đỉnh</span>
                      <span className="mini-tag">{item.edgeCount} cạnh</span>
                    </div>
                    <div className="muted-note" style={{ fontSize: '0.75rem' }}>
                      Hash: <code>{item.graphHash.slice(0, 12)}…</code> •{' '}
                      {new Date(item.createdAt).toLocaleString('vi-VN')}
                    </div>
                  </div>
                  <div className="saved-item-actions">
                    {onRunServerGraph && (
                      <button
                        type="button"
                        className="btn-sm secondary-soft"
                        disabled={deletingId === item.id}
                        onClick={() => onRunServerGraph(item)}
                      >
                        Chạy trên server
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-sm primary"
                      disabled={openingId === item.id || deletingId === item.id}
                      onClick={() => handleOpen(item.id)}
                    >
                      {openingId === item.id ? 'Đang mở...' : 'Mở lại'}
                    </button>
                    <button
                      type="button"
                      className="btn-sm danger-outline"
                      disabled={openingId === item.id || deletingId === item.id}
                      onClick={() => handleDelete(item.id)}
                    >
                      {deletingId === item.id ? 'Đang xóa...' : 'Xóa'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {nextCursor && (
          <div style={{ marginTop: 14, textAlign: 'center' }}>
            <button type="button" onClick={handleLoadMore} disabled={loadingMore}>
              {loadingMore ? 'Đang tải...' : 'Tải thêm đồ thị'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
