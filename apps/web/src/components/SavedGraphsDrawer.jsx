import React, { useCallback, useEffect, useState } from 'react';
import { LIMITS } from '../config/limits.js';
import {
  deleteUserGraph,
  getUserGraphDetail,
  listUserGraphs,
} from '../services/graphService.js';

export default function SavedGraphsDrawer({ isOpen, onClose, onLoadGraph, onRunServerGraph }) {
  const [graphs, setGraphs] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [openingId, setOpeningId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [error, setError] = useState('');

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
        setError('Đồ thị này quá lớn để nạp lên canvas (200 đỉnh, 1000 cạnh). Dùng Chạy đồ thị lớn để chạy trên server và xem preview.');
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
        className="modal-card modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="saved-graphs-title"
      >
        <div className="modal-header">
          <h2 id="saved-graphs-title" style={{ margin: 0, fontSize: '1.05rem' }}>
            Đồ thị đã lưu
          </h2>
          <div className="row-wrap">
            <button type="button" onClick={fetchInitial} disabled={loading}>
              Làm mới
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng danh sách">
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
          <div className="muted-note">Đang tải danh sách đồ thị...</div>
        ) : graphs.length === 0 ? (
          <div className="muted-note">Bạn chưa lưu đồ thị nào.</div>
        ) : (
          <div className="saved-list">
            {graphs.map((item) => (
              <div key={item.id} className="saved-item">
                <div className="saved-item-main">
                  <div className="saved-item-title">{item.title}</div>
                  <div className="muted-note">
                    {item.directed ? 'Có hướng' : 'Vô hướng'} •{' '}
                    {item.weighted ? 'Có trọng số' : 'Không trọng số'} • {item.vertexCount} đỉnh •{' '}
                    {item.edgeCount} cạnh
                  </div>
                  <div className="muted-note" style={{ fontSize: '0.75rem' }}>
                    Hash: {item.graphHash.slice(0, 12)}… •{' '}
                    {new Date(item.createdAt).toLocaleString('vi-VN')}
                  </div>
                </div>
                <div className="saved-item-actions">
                  {onRunServerGraph && (
                    <button type="button" disabled={deletingId === item.id} onClick={() => onRunServerGraph(item)}>
                      Chạy trên server
                    </button>
                  )}
                  <button
                    type="button"
                    className="primary"
                    disabled={openingId === item.id || deletingId === item.id}
                    onClick={() => handleOpen(item.id)}
                  >
                    {openingId === item.id ? 'Đang mở...' : 'Mở lại'}
                  </button>
                  <button
                    type="button"
                    className="danger-outline"
                    disabled={openingId === item.id || deletingId === item.id}
                    onClick={() => handleDelete(item.id)}
                  >
                    {deletingId === item.id ? 'Đang xóa...' : 'Xóa'}
                  </button>
                </div>
              </div>
            ))}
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
