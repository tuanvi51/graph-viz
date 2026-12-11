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
  historyTruncated,
}) {
  const hasSteps = totalSteps > 0;

  return (
    <div className="panel-card player-bar">
      <div className="player-controls">
        <button type="button" disabled={!hasSteps || currentStep === 0} onClick={onReset} title="Về đầu (Home)">
          ⏮ Về đầu
        </button>
        <button type="button" disabled={!hasSteps || currentStep === 0} onClick={onPrev} title="Bước trước (←)">
          ◀ Lùi
        </button>
        <button
          type="button"
          className="primary"
          disabled={!hasSteps}
          onClick={onTogglePlay}
          title="Chạy / Tạm dừng (Space)"
        >
          {isPlaying ? '⏸ Tạm dừng' : '▶ Phát'}
        </button>
        <button
          type="button"
          disabled={!hasSteps || currentStep >= totalSteps}
          onClick={onNext}
          title="Bước sau (→)"
        >
          Tiến ▶
        </button>
        <button type="button" disabled={isRunning} onClick={onRerun}>
          ↻ Chạy lại
        </button>
        {isRunning && (
          <button type="button" className="danger" onClick={onCancelRun}>
            ✕ Hủy tính toán
          </button>
        )}
      </div>

      <div className="row-wrap">
        <span className="step-badge">
          Bước: {currentStep} / {totalSteps}
          {historyTruncated ? ' (đã chạm trần lịch sử)' : ''}
        </span>
        <label className="speed-control">
          Tốc độ:
          <input
            type="range"
            min={80}
            max={1200}
            step={40}
            value={1280 - speedMs}
            onChange={(e) => onSpeedChange(1280 - Number(e.target.value))}
          />
        </label>
      </div>
    </div>
  );
}
