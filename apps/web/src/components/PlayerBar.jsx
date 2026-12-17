import React from 'react';

export default function PlayerBar({
  totalSteps,
  currentStep,
  isPlaying,
  isRunning,
  speedMs,
  onSpeedChange,
  onTogglePlay,
  onPrev,
  onNext,
  onReset,
  onRerun,
  onCancelRun,
  onSeekStep,
  historyTruncated,
  hiddenOrLocked = false,
  lockedReason = 'Đồ thị lớn chạy chế độ tốc độ cao — không ghi bước trung gian.',
}) {
  if (hiddenOrLocked) {
    return (
      <div className="panel-card player-bar player-bar-locked" role="status">
        <span className="muted-note">{lockedReason}</span>
      </div>
    );
  }

  const hasSteps = totalSteps > 0;
  const progressPercent = hasSteps ? Math.min(100, Math.round((currentStep / totalSteps) * 100)) : 0;

  return (
    <div className="panel-card player-bar">
      <div className="player-main-row">
        <div className="player-controls">
          <button
            type="button"
            disabled={!hasSteps || currentStep === 0}
            onClick={onReset}
            title="Về bước đầu (Home)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="19 20 9 12 19 4 19 20" />
              <line x1="5" y1="19" x2="5" y2="5" />
            </svg>
            Về đầu
          </button>

          <button
            type="button"
            disabled={!hasSteps || currentStep === 0}
            onClick={onPrev}
            title="Bước trước (←)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            Lùi
          </button>

          <button
            type="button"
            className="primary"
            disabled={!hasSteps}
            onClick={onTogglePlay}
            title="Phát / Tạm dừng (Space)"
          >
            {isPlaying ? (
              <>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="4" width="4" height="16" rx="1" />
                  <rect x="14" y="4" width="4" height="16" rx="1" />
                </svg>
                Tạm dừng
              </>
            ) : (
              <>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <polygon points="6 4 20 12 6 20 6 4" />
                </svg>
                Phát
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!hasSteps || currentStep >= totalSteps}
            onClick={onNext}
            title="Bước kế tiếp (→)"
          >
            Tiến
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>

          <button type="button" disabled={isRunning} onClick={onRerun} title="Chạy lại từ đầu">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="1 4 1 10 7 10" />
              <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
            </svg>
            Chạy lại
          </button>

          {isRunning && (
            <button type="button" className="danger" onClick={onCancelRun}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <line x1="15" y1="9" x2="9" y2="15" />
                <line x1="9" y1="9" x2="15" y2="15" />
              </svg>
              Hủy tính toán
            </button>
          )}
        </div>

        <div className="player-meta">
          <span className="step-badge">
            Bước {currentStep} / {totalSteps}
            {historyTruncated ? ' (chạm trần lịch sử)' : ''}
          </span>
          <label className="speed-control">
            <span>Tốc độ</span>
            <input
              type="range"
              min={80}
              max={1200}
              step={40}
              value={1280 - speedMs}
              onChange={(e) => onSpeedChange(1280 - Number(e.target.value))}
              aria-label="Tốc độ mô phỏng"
            />
          </label>
        </div>
      </div>

      {hasSteps && (
        <div className="player-scrubber-wrap">
          <input
            type="range"
            className="player-scrubber"
            min={0}
            max={totalSteps}
            step={1}
            value={currentStep}
            style={{ '--scrub-pct': `${progressPercent}%` }}
            onChange={(e) => onSeekStep?.(Number(e.target.value))}
            aria-label="Tua nhanh bước mô phỏng"
          />
        </div>
      )}
    </div>
  );
}
