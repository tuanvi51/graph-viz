export interface QueueStats {
  maxWorkers: number;
  activeWorkers: number;
  queuedCount: number;
  maxQueueDepth: number;
}

export type CancelJobOutcome = 'CANCELLED' | 'NOT_CANCELLABLE' | 'NOT_FOUND';

export interface JobProgressEvent {
  jobId: string;
  status: string;
  stage: string;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface JobQueue {
  enqueue(jobId: string): void;
  cancel(jobId: string): Promise<CancelJobOutcome>;
  reconcileOnStartup(): Promise<void>;
  shutdown(graceMs?: number): Promise<void>;
  getStats(): QueueStats;
  isQueueFull?(): Promise<boolean> | boolean;
  getJobStage?(jobId: string): string | null;
  subscribeJobEvents?(jobId: string, listener: (ev: JobProgressEvent) => void): () => void;
}
