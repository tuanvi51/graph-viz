import { EventEmitter } from 'node:events';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import type {
  CancelJobOutcome,
  JobProgressEvent,
  JobQueue,
  QueueStats,
} from '../../../core/queue/JobQueue.js';

export const GRAPH_JOBS_QUEUE_NAME = 'graph-jobs';
const TERMINAL_STATUSES = new Set(['COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED']);

export interface BullMqQueueClientLike {
  add(name: string, data: { jobId: string }, opts?: { jobId?: string; removeOnComplete?: boolean; removeOnFail?: boolean }): Promise<unknown>;
  getJob(jobId: string): Promise<{ remove?: () => Promise<void> } | null | undefined>;
  getJobCounts(...types: string[]): Promise<Record<string, number>>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  close(): Promise<void>;
}

export interface BullMqEventsLike {
  on(event: string, listener: (...args: unknown[]) => void): void;
  off?(event: string, listener: (...args: unknown[]) => void): void;
  close(): Promise<void>;
}

export interface RedisPubLike {
  publish(channel: string, message: string): Promise<number>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  quit(): Promise<unknown>;
}

export interface RedisSubLike {
  subscribe(channel: string): Promise<unknown>;
  on(event: string, listener: (...args: unknown[]) => void): void;
  quit(): Promise<unknown>;
}

export interface BullMqJobQueueOptions {
  prisma: PrismaClient;
  logger: Logger;
  redisUrl: string;
  maxWorkers: number;
  maxQueueDepth: number;
  queueClient?: BullMqQueueClientLike;
  eventsClient?: BullMqEventsLike;
  pubClient?: RedisPubLike;
  subClient?: RedisSubLike | null;
}

export class BullMqJobQueue implements JobQueue {
  private readonly prisma: PrismaClient;
  private readonly logger: Logger;
  private readonly maxWorkers: number;
  private readonly maxQueueDepth: number;
  private readonly queue: BullMqQueueClientLike;
  private readonly queueEvents: BullMqEventsLike;
  private readonly pub: RedisPubLike;
  private readonly sub: RedisSubLike | null;
  private readonly events = new EventEmitter();
  private readonly retryTimers = new Map<string, NodeJS.Timeout>();
  private stopping = false;
  private cachedStats: QueueStats;

  constructor(options: BullMqJobQueueOptions) {
    this.prisma = options.prisma;
    this.logger = options.logger;
    this.maxWorkers = options.maxWorkers;
    this.maxQueueDepth = options.maxQueueDepth;
    this.cachedStats = {
      maxWorkers: this.maxWorkers,
      activeWorkers: 0,
      queuedCount: 0,
      maxQueueDepth: this.maxQueueDepth,
    };

    const connection = { url: options.redisUrl, maxRetriesPerRequest: null };
    this.queue =
      options.queueClient ??
      (new Queue(GRAPH_JOBS_QUEUE_NAME, { connection }) as unknown as BullMqQueueClientLike);
    this.queueEvents =
      options.eventsClient ??
      (new QueueEvents(GRAPH_JOBS_QUEUE_NAME, { connection }) as unknown as BullMqEventsLike);
    this.pub = options.pubClient ?? (new Redis(options.redisUrl) as unknown as RedisPubLike);
    if (options.subClient !== undefined) {
      this.sub = options.subClient;
    } else if (options.pubClient || options.eventsClient) {
      this.sub = null;
    } else {
      this.sub = new Redis(options.redisUrl) as unknown as RedisSubLike;
    }

    this.queue.on?.('error', (err: unknown) => {
      this.logger.error({ err }, 'BullMQ queue error');
    });
    this.queueEvents.on('error', (err: unknown) => {
      this.logger.error({ err }, 'BullMQ queueEvents error');
    });
    this.pub.on?.('error', (err: unknown) => {
      this.logger.error({ err }, 'Redis pub client error');
    });

    if (this.sub) {
      this.sub.on('error', (err: unknown) => {
        this.logger.error({ err }, 'Redis sub client error');
      });
      this.sub.on('message', (...args: unknown[]) => {
        const channel = args[0] as string | undefined;
        const message = args[1] as string | undefined;
        if (channel !== 'prj1:job:terminal' || !message) return;
        try {
          const parsed = JSON.parse(message) as { jobIds?: unknown };
          if (Array.isArray(parsed.jobIds)) {
            for (const id of parsed.jobIds) {
              if (typeof id === 'string' && id) {
                void this.emitPersistedStatus(id);
              }
            }
          }
        } catch (err) {
          this.logger.warn({ err, message }, 'Invalid prj1:job:terminal payload');
        }
      });
      void this.sub.subscribe('prj1:job:terminal').catch((err: unknown) => {
        this.logger.error({ err }, 'Failed to subscribe to prj1:job:terminal');
      });
    }

    this.queueEvents.on('progress', (...args: unknown[]) => {
      const payload = args[0] as { jobId?: string; data?: { stage?: string } } | undefined;
      if (payload?.jobId && payload.data?.stage) {
        void this.emitPersistedStatus(payload.jobId, payload.data.stage);
      }
    });

    this.queueEvents.on('completed', (...args: unknown[]) => {
      const payload = args[0] as { jobId?: string } | undefined;
      if (payload?.jobId) {
        void this.emitPersistedStatus(payload.jobId);
      }
      void this.refreshStats().catch(() => {});
    });

    this.queueEvents.on('drained', () => {
      void this.refreshStats().catch(() => {});
    });

    this.queueEvents.on('failed', (...args: unknown[]) => {
      const payload = args[0] as { jobId?: string; failedReason?: string } | undefined;
      if (payload?.jobId) {
        const failedJobId = payload.jobId;
        const failedReason = payload.failedReason ?? 'Tác vụ worker gặp lỗi bất ngờ';
        void this.prisma.computationJob
          .updateMany({
            where: { id: failedJobId, status: { in: ['PENDING', 'RUNNING'] } },
            data: {
              status: 'FAILED',
              errorCode: 'WORKER_CRASHED',
              errorMessage: failedReason,
              completedAt: new Date(),
            },
          })
          .then(() => this.emitPersistedStatus(failedJobId))
          .catch((err) => this.logger.error({ err, jobId: failedJobId }, 'Could not persist queue failure'));
      }
      void this.refreshStats().catch(() => {});
    });
  }

  getStats(): QueueStats {
    return this.cachedStats;
  }

  private async emitPersistedStatus(jobId: string, stage?: string): Promise<void> {
    if (this.events.listenerCount(`job:${jobId}`) === 0) return;
    try {
      const job = await this.prisma.computationJob.findUnique({
        where: { id: jobId },
        select: { status: true, errorCode: true, errorMessage: true },
      });
      if (!job) return;
      this.events.emit(`job:${jobId}`, {
        jobId,
        status: job.status,
        stage: job.status === 'RUNNING' ? (stage ?? 'RUNNING') : job.status,
        errorCode: job.errorCode,
        errorMessage: job.errorMessage,
      } satisfies JobProgressEvent);
    } catch (err) {
      this.logger.error({ err, jobId }, 'Could not read persisted job status');
    }
  }

  async isQueueFull(): Promise<boolean> {
    const stats = await this.refreshStats();
    return stats.queuedCount >= stats.maxQueueDepth;
  }

  async refreshStats(): Promise<QueueStats> {
    const counts = await this.queue.getJobCounts('waiting', 'active', 'delayed');
    this.cachedStats = {
      maxWorkers: this.maxWorkers,
      activeWorkers: counts.active ?? 0,
      queuedCount: (counts.waiting ?? 0) + (counts.delayed ?? 0),
      maxQueueDepth: this.maxQueueDepth,
    };
    return this.cachedStats;
  }

  enqueue(jobId: string): void {
    if (this.stopping) return;
    void this.queue
      .add(
        'compute',
        { jobId },
        {
          jobId,
          removeOnComplete: true,
          removeOnFail: true,
        }
      )
      .then(() => this.refreshStats().catch(() => {}))
      .catch((err) => {
        this.logger.error({ err, jobId }, 'Failed to enqueue job to BullMQ');
        this.scheduleRetry(jobId);
      });
  }

  private scheduleRetry(jobId: string): void {
    if (this.stopping || this.retryTimers.has(jobId)) return;
    const timer = setTimeout(async () => {
      this.retryTimers.delete(jobId);
      try {
        const job = await this.prisma.computationJob.findUnique({ where: { id: jobId }, select: { status: true } });
        if (job?.status === 'PENDING') this.enqueue(jobId);
      } catch (err) {
        this.logger.warn({ err, jobId }, 'Could not inspect pending publication');
        this.scheduleRetry(jobId);
      }
    }, 1000);
    timer.unref();
    this.retryTimers.set(jobId, timer);
  }

  subscribeJobEvents(
    jobId: string,
    listener: (ev: JobProgressEvent) => void
  ): () => void {
    const channel = `job:${jobId}`;
    let terminalSent = false;
    const wrapped = (ev: JobProgressEvent) => {
      if (TERMINAL_STATUSES.has(ev.status)) {
        if (terminalSent) return;
        terminalSent = true;
      }
      listener(ev);
    };
    this.events.on(channel, wrapped);
    return () => {
      this.events.off(channel, wrapped);
    };
  }

  async cancel(jobId: string): Promise<CancelJobOutcome> {
    const now = new Date();
    const cancelledPending = await this.prisma.computationJob.updateMany({
      where: { id: jobId, status: 'PENDING' },
      data: {
        status: 'CANCELLED',
        errorCode: 'CANCELLED_BY_USER',
        errorMessage: 'Tác vụ đã bị hủy bởi người dùng',
        completedAt: now,
      },
    });

    if (cancelledPending.count === 1) {
      try {
        const bullJob = await this.queue.getJob(jobId);
        await bullJob?.remove?.();
      } catch {
        // Worker also checks DB status before running
      }
      this.events.emit(`job:${jobId}`, {
        jobId,
        status: 'CANCELLED',
        stage: 'CANCELLED',
        errorCode: 'CANCELLED_BY_USER',
      } satisfies JobProgressEvent);
      void this.refreshStats().catch(() => {});
      return 'CANCELLED';
    }

    const cancelledRunning = await this.prisma.computationJob.updateMany({
      where: { id: jobId, status: 'RUNNING' },
      data: {
        status: 'CANCELLED',
        errorCode: 'CANCELLED_BY_USER',
        errorMessage: 'Tác vụ đã bị hủy bởi người dùng',
        completedAt: now,
      },
    });

    if (cancelledRunning.count === 1) {
      try {
        await this.pub.publish('prj1:job:cancel', jobId);
      } catch (err) {
        this.logger.warn({ err, jobId }, 'Failed to publish job cancellation event');
      }
      this.events.emit(`job:${jobId}`, {
        jobId,
        status: 'CANCELLED',
        stage: 'CANCELLED',
        errorCode: 'CANCELLED_BY_USER',
      } satisfies JobProgressEvent);
      void this.refreshStats().catch(() => {});
      return 'CANCELLED';
    }

    const exists = await this.prisma.computationJob.findUnique({
      where: { id: jobId },
      select: { id: true },
    });
    return exists ? 'NOT_CANCELLABLE' : 'NOT_FOUND';
  }

  async reconcileOnStartup(): Promise<void> {
    const runningJobs = await this.prisma.computationJob.findMany({
      where: { status: 'RUNNING' },
      select: { id: true },
    });
    const now = new Date();
    for (const rJob of runningJobs) {
      const existing = await this.queue.getJob(rJob.id);
      if (!existing) {
        await this.prisma.computationJob.updateMany({
          where: { id: rJob.id, status: 'RUNNING' },
          data: {
            status: 'FAILED',
            errorCode: 'SERVER_RESTARTED',
            errorMessage: 'Tiến trình worker đã dừng trước khi tác vụ hoàn tất',
            completedAt: now,
          },
        });
      }
    }

    const pendingJobs = await this.prisma.computationJob.findMany({
      where: { status: 'PENDING' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    for (const job of pendingJobs) {
      this.enqueue(job.id);
    }
    await this.refreshStats().catch(() => {});
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    for (const timer of this.retryTimers.values()) clearTimeout(timer);
    this.retryTimers.clear();
    await Promise.allSettled([
      this.queueEvents.close(),
      this.queue.close(),
      this.pub.quit(),
      ...(this.sub ? [this.sub.quit()] : []),
    ]);
  }
}
