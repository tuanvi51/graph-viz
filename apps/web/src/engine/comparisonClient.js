export class ComparisonClient {
  constructor(workerFactory = () => new Worker(new URL('./comparison.worker.js', import.meta.url), { type: 'module' })) {
    this.workerFactory = workerFactory;
    this.worker = null;
    this.reject = null;
  }

  run(input) {
    this.cancel();
    return new Promise((resolve, reject) => {
      this.reject = reject;
      try {
        const worker = this.workerFactory();
        this.worker = worker;
        worker.onmessage = ({ data }) => {
          if (this.worker !== worker) return;
          this.finish();
          if (data.error) reject(new Error(data.error));
          else resolve(data.comparison);
        };
        worker.onerror = (error) => {
          if (this.worker !== worker) return;
          this.finish();
          reject(new Error(error?.message || 'Lỗi worker so sánh.'));
        };
        worker.postMessage(structuredClone(input));
      } catch (error) {
        this.finish();
        reject(error);
      }
    });
  }

  finish() {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
    }
    this.worker = null;
    this.reject = null;
  }

  cancel() {
    const reject = this.reject;
    this.finish();
    reject?.(new DOMException('Đã hủy so sánh.', 'AbortError'));
  }
}
