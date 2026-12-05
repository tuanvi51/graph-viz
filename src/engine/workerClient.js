import { LIMITS } from '../config/limits.js';

/**
 * Cầu nối điều khiển Web Worker phía main thread.
 * Quản lý runId để lọc mọi thông điệp từ lượt chạy cũ, hỗ trợ hủy mềm & terminate cứng,
 * và cung cấp destroy() dọn tài nguyên khi component unmount.
 */
export class AlgorithmWorkerClient {
  constructor(workerFactory = null) {
    this.workerFactory =
      workerFactory ||
      (() => new Worker(new URL('./algorithm.worker.js', import.meta.url), { type: 'module' }));
    this.worker = null;
    this.activeRunId = 0;
    this.callbacks = null;
    this.destroyed = false;
  }

  _ensureWorker() {
    if (this.worker || this.destroyed) return;
    this.worker = this.workerFactory();
    this.worker.onmessage = (ev) => {
      if (this.destroyed) return;
      const msg = ev.data;
      if (!msg || msg.runId !== this.activeRunId) {
        // Bỏ triệt để thông điệp thuộc runId cũ
        return;
      }
      const cb = this.callbacks;
      if (!cb) return;

      if (msg.type === 'chunk') {
        cb.onChunk?.(msg.events, Boolean(msg.historyTruncated));
      } else if (msg.type === 'done') {
        this.callbacks = null;
        cb.onDone?.(msg.result, Boolean(msg.historyTruncated));
      } else if (msg.type === 'cancelled') {
        this.callbacks = null;
        cb.onCancelled?.();
      } else if (msg.type === 'error') {
        this.callbacks = null;
        cb.onError?.(msg.message);
      }
    };
    this.worker.onerror = (err) => {
      if (this.destroyed) return;
      const cb = this.callbacks;
      this.callbacks = null;
      this.terminateWorker();
      cb?.onError?.(err?.message || 'Lỗi Web Worker.');
    };
  }

  /**
   * Bắt đầu một lượt chạy thuật toán mới, vô hiệu hóa mọi runId cũ.
   */
  startRun({ algorithmId, graph, params, limits = LIMITS, onChunk, onDone, onCancelled, onError }) {
    if (this.destroyed) return 0;
    if (this.callbacks) {
      this.cancelSoft();
    }
    this._ensureWorker();

    this.activeRunId += 1;
    const runId = this.activeRunId;
    this.callbacks = { onChunk, onDone, onCancelled, onError };

    this.worker.postMessage({
      type: 'start',
      runId,
      algorithmId,
      graph: {
        n: graph.n,
        directed: graph.directed,
        weighted: graph.weighted,
        weightScale: graph.weightScale,
        edges: graph.edges,
        adj: graph.adj,
      },
      params,
      limits,
    });
    return runId;
  }

  /**
   * Hủy mềm: gửi tín hiệu cancel để worker tự dừng ở điểm nhường gần nhất.
   */
  cancelSoft() {
    if (!this.worker || !this.callbacks) return;
    this.worker.postMessage({
      type: 'cancel',
      runId: this.activeRunId,
    });
  }

  /**
   * Hủy cứng: gọi worker.terminate() ngay lập tức và tạo worker mới khi chạy tiếp.
   */
  cancelHard() {
    const cb = this.callbacks;
    this.activeRunId += 1;
    this.callbacks = null;
    this.terminateWorker();
    cb?.onCancelled?.();
  }

  terminateWorker() {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.activeRunId += 1;
    this.callbacks = null;
    this.terminateWorker();
  }
}
