import React, { useEffect, useState } from 'react';
import { ApiOfflineError } from '../services/apiClient.js';
import { loginAccount, registerAccount } from '../services/authService.js';

export default function AuthModal({ isOpen, onClose, onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!email.trim()) {
      setError('Vui lòng nhập email.');
      return;
    }
    if (mode === 'register' && !name.trim()) {
      setError('Vui lòng nhập tên hiển thị.');
      return;
    }
    if (password.length < (mode === 'register' ? 8 : 1)) {
      setError(mode === 'register' ? 'Mật khẩu tối thiểu 8 ký tự.' : 'Vui lòng nhập mật khẩu.');
      return;
    }

    setSubmitting(true);
    try {
      const user =
        mode === 'register'
          ? await registerAccount({ email: email.trim(), password, name: name.trim() })
          : await loginAccount({ email: email.trim(), password });
      setPassword('');
      onAuthenticated(user);
      onClose();
    } catch (err) {
      if (err instanceof ApiOfflineError) {
        setError('Máy chủ backend hiện không phản hồi. Bạn vẫn có thể tiếp tục dùng chế độ Khách.');
      } else {
        setError(err?.message || 'Đăng nhập thất bại.');
      }
    } finally {
      setSubmitting(false);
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
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
        <div className="modal-header">
          <h2 id="auth-modal-title" style={{ margin: 0, fontSize: '1.05rem' }}>
            {mode === 'login' ? 'Đăng nhập tài khoản' : 'Đăng ký tài khoản mới'}
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng hộp thoại">
            ✕
          </button>
        </div>

        <div className="row-2" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className={mode === 'login' ? 'primary' : ''}
            onClick={() => {
              setMode('login');
              setError('');
            }}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            className={mode === 'register' ? 'primary' : ''}
            onClick={() => {
              setMode('register');
              setError('');
            }}
          >
            Đăng ký
          </button>
        </div>

        <form onSubmit={handleSubmit} className="field-group">
          {mode === 'register' && (
            <label style={{ fontSize: '0.86rem' }}>
              Tên hiển thị
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nguyễn Văn A"
                autoComplete="name"
                required
              />
            </label>
          )}

          <label style={{ fontSize: '0.86rem' }}>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
            />
          </label>

          <label style={{ fontSize: '0.86rem' }}>
            Mật khẩu {mode === 'register' ? '(tối thiểu 8 ký tự)' : ''}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              required
            />
          </label>

          {error && (
            <div className="alert-box alert-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="primary" disabled={submitting}>
            {submitting
              ? 'Đang xử lý...'
              : mode === 'login'
                ? 'Đăng nhập'
                : 'Tạo tài khoản'}
          </button>
        </form>
      </div>
    </div>
  );
}
