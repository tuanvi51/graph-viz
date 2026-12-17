import React, { useEffect, useRef, useState } from 'react';
import { ApiOfflineError } from '../services/apiClient.js';
import { loginAccount, registerAccount } from '../services/authService.js';
import { useModalDialog } from '../utils/useModalDialog.js';

export default function AuthModal({ isOpen, onClose, onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const dialogRef = useRef(null);
  const loginTabRef = useRef(null);
  const registerTabRef = useRef(null);
  const nameInputRef = useRef(null);
  const emailInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setShowPassword(false);
  }, [isOpen]);

  useModalDialog({
    isOpen,
    onClose,
    dialogRef,
    initialFocusRef: mode === 'register' ? nameInputRef : emailInputRef,
    closeDisabled: submitting,
  });

  const switchMode = (nextMode, { focusInput = false, focusTab = false } = {}) => {
    setMode(nextMode);
    setError('');
    setShowPassword(false);
    if (focusTab || focusInput) {
      window.requestAnimationFrame(() => {
        if (focusTab) {
          const tabEl = nextMode === 'register' ? registerTabRef.current : loginTabRef.current;
          tabEl?.focus();
        } else if (focusInput) {
          const inputEl = nextMode === 'register' ? nameInputRef.current : emailInputRef.current;
          inputEl?.focus();
        }
      });
    }
  };

  const handleTabKeyDown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = mode === 'login' ? 'register' : 'login';
      switchMode(next, { focusTab: true });
    } else if (e.key === 'Home') {
      e.preventDefault();
      switchMode('login', { focusTab: true });
    } else if (e.key === 'End') {
      e.preventDefault();
      switchMode('register', { focusTab: true });
    }
  };

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (mode === 'register' && !name.trim()) {
      setError('Vui lòng nhập tên hiển thị của bạn.');
      nameInputRef.current?.focus();
      return;
    }
    if (!email.trim()) {
      setError('Vui lòng nhập địa chỉ email.');
      emailInputRef.current?.focus();
      return;
    }
    if (password.length < (mode === 'register' ? 8 : 1)) {
      setError(mode === 'register' ? 'Mật khẩu cần có ít nhất 8 ký tự.' : 'Vui lòng nhập mật khẩu.');
      return;
    }

    setSubmitting(true);
    try {
      const user =
        mode === 'register'
          ? await registerAccount({ email: email.trim(), password, name: name.trim() })
          : await loginAccount({ email: email.trim(), password });
      setPassword('');
      setShowPassword(false);
      onAuthenticated(user);
      onClose();
    } catch (err) {
      if (err instanceof ApiOfflineError) {
        setError('Máy chủ backend hiện không phản hồi. Bạn vẫn có thể tiếp tục dùng chế độ Khách.');
      } else {
        setError(err?.message || 'Xác thực thất bại. Vui lòng kiểm tra lại thông tin.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const passwordLongEnough = password.length >= 8;
  const activeTabId = mode === 'login' ? 'auth-tab-login' : 'auth-tab-register';

  return (
    <div
      className="modal-backdrop auth-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card auth-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        aria-describedby="auth-modal-desc"
      >
        <div className="auth-header">
          <div className="auth-brand-badge" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="6" cy="6" r="3" />
              <circle cx="18" cy="6" r="3" />
              <circle cx="12" cy="18" r="3" />
              <line x1="8.7" y1="7.5" x2="10.7" y2="15.3" />
              <line x1="15.3" y1="7.5" x2="13.3" y2="15.3" />
              <line x1="9" y1="6" x2="15" y2="6" />
            </svg>
          </div>
          <div className="auth-title-group">
            <h2 id="auth-modal-title" className="auth-title">
              {mode === 'login' ? 'Đăng nhập tài khoản' : 'Tạo tài khoản mới'}
            </h2>
            <p id="auth-modal-desc" className="auth-subtitle">
              {mode === 'login'
                ? 'Đồng bộ đồ thị đã lưu, chạy file lớn trên server và xem lịch sử.'
                : 'Lưu trữ đồ thị cá nhân và xử lý thuật toán quy mô lớn trên máy chủ.'}
            </p>
          </div>
          <button
            type="button"
            className="auth-close-btn"
            onClick={onClose}
            disabled={submitting}
            aria-label="Đóng hộp thoại"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="auth-tabs" role="tablist" aria-label="Chọn đăng nhập hoặc đăng ký">
          <button
            ref={loginTabRef}
            id="auth-tab-login"
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            aria-controls="auth-tabpanel"
            tabIndex={mode === 'login' ? 0 : -1}
            className={`auth-tab ${mode === 'login' ? 'is-active' : ''}`}
            onClick={() => switchMode('login')}
            onKeyDown={handleTabKeyDown}
          >
            Đăng nhập
          </button>
          <button
            ref={registerTabRef}
            id="auth-tab-register"
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            aria-controls="auth-tabpanel"
            tabIndex={mode === 'register' ? 0 : -1}
            className={`auth-tab ${mode === 'register' ? 'is-active' : ''}`}
            onClick={() => switchMode('register')}
            onKeyDown={handleTabKeyDown}
          >
            Đăng ký
          </button>
        </div>

        <form
          id="auth-tabpanel"
          role="tabpanel"
          aria-labelledby={activeTabId}
          onSubmit={handleSubmit}
          className="auth-form"
          noValidate
        >
          {mode === 'register' && (
            <div className="auth-field">
              <label htmlFor="auth-name" className="auth-label">
                Tên hiển thị
              </label>
              <div className="auth-input-wrap">
                <span className="auth-input-icon" aria-hidden="true">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                </span>
                <input
                  ref={nameInputRef}
                  id="auth-name"
                  className="auth-input"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ví dụ: Nguyễn Văn A"
                  autoComplete="name"
                  required
                />
              </div>
            </div>
          )}

          <div className="auth-field">
            <label htmlFor="auth-email" className="auth-label">
              Địa chỉ Email
            </label>
            <div className="auth-input-wrap">
              <span className="auth-input-icon" aria-hidden="true">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="4" width="20" height="16" rx="2" />
                  <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                </svg>
              </span>
              <input
                ref={emailInputRef}
                id="auth-email"
                className="auth-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ban@hust.edu.vn"
                autoComplete="email"
                required
              />
            </div>
          </div>

          <div className="auth-field">
            <div className="auth-label-row">
              <label htmlFor="auth-password" className="auth-label">
                Mật khẩu
              </label>
              {mode === 'register' && (
                <span className={`auth-hint-pill ${passwordLongEnough ? 'is-valid' : ''}`}>
                  {passwordLongEnough ? 'Đủ độ dài (≥ 8 ký tự)' : 'Tối thiểu 8 ký tự'}
                </span>
              )}
            </div>
            <div className="auth-input-wrap has-trailing">
              <span className="auth-input-icon" aria-hidden="true">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </span>
              <input
                id="auth-password"
                className="auth-input"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? 'Nhập ít nhất 8 ký tự' : 'Nhập mật khẩu của bạn'}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                required
              />
              <button
                type="button"
                className="auth-visibility-btn"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-pressed={showPassword}
              >
                {showPassword ? (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                ) : (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {error && (
            <div className="auth-error-banner" role="alert">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <span>{error}</span>
            </div>
          )}

          <button type="submit" className="primary auth-submit-btn" disabled={submitting}>
            {submitting && (
              <svg className="auth-spinner" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-6.219-8.56" />
              </svg>
            )}
            <span>
              {submitting
                ? 'Đang xác thực...'
                : mode === 'login'
                  ? 'Đăng nhập'
                  : 'Tạo tài khoản'}
            </span>
          </button>
        </form>

        <div className="auth-footer">
          <div className="auth-switch-row">
            <span>{mode === 'login' ? 'Chưa có tài khoản?' : 'Đã có tài khoản?'}</span>
            <button
              type="button"
              className="auth-switch-link"
              onClick={() =>
                switchMode(mode === 'login' ? 'register' : 'login', { focusInput: true })
              }
            >
              {mode === 'login' ? 'Đăng ký ngay' : 'Đăng nhập'}
            </button>
          </div>
          <p className="auth-guest-note">
            Chế độ Khách vẫn hoạt động đầy đủ cho đồ thị trực quan tối đa 200 đỉnh.
          </p>
        </div>
      </div>
    </div>
  );
}
