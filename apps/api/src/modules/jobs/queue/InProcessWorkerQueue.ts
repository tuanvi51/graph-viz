import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import type { CacheScope, Prisma, PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { ALGO_VERSIONS, SERVER_LIMITS, buildCacheKey } from '@prj/graph-core';
import type { StorageProvider } from '../../../core/storage/StorageProvider.js';
import type {
  CancelJobOutcome,
  JobProgressEvent,
  JobQueue,
  QueueStats,
} from '../../../core/queue/JobQueue.js';

const PUMP_RETRY_DELAY_MS = 1_000;

interface InFlightExecution {
  executionId: string;
  cacheKey: string;
  waiters: Set<string>;
  userId: string;
  graphBlobId: string;
  graphHash: string;
  weighted: boolean;
  hasNegativeEdge: boolean;
  cacheScope: CacheScope;
  params: Record<string, unknown>;
  worker: Worker;
  timeoutHandle: NodeJS.Timeout;
  settled: boolean;
  stage: string;
}

export interface InProcessWorkerQueueOptions {
  prisma: PrismaClient;
  storage: StorageProvider;
  logger: Logger;
  maxWorkers: number;
  maxQueueDepth: number;
  workerHeapMb: number;
  artifactTtlDays: number;
  algoVersions?: Record<string, number>;
  timeoutOverridesMs?: Record<string, number>;
  limitsOverride?: Record<string, number>;
}

export class InProcessWorkerQueue implements JobQueue {
  private readonly prisma: PrismaClient;
  private readonly storage: StorageProvider;
  private readonly logger: Logger;
  private readonly maxWorkers: number;
  private readonly maxQueueDepth: number;
  private readonly workerHeapMb: number;
  private readonly artifactTtlDays: number;
  private readonly algoVersions: Record<string, number>;
  private readonly timeoutOverridesMs: Record<string, number>;
  private readonly limitsOverride?: Record<string, number>;
  private readonly workerUrl = new URL('../../../workers/compute.worker.mjs', import.meta.url);

  private readonly pendingIds: string[] = [];
  private readonly pendingSet = new Set<string>();
  private readonly activeExecutions = new Map<string, InFlightExecution>();
  private readonly executionByJobId = new Map<string, InFlightExecution>();
  private readonly events = new EventEmitter();
  private pumping = false;
  private pumpAgain = false;
  private pumpRetryTimer: NodeJS.Timeout | undefined;
  private stopping = false;
  private idleResolvers: Array<() => void> = [];

  constructor(options: InProcessWorkerQueueOptions) {
    this.prisma = options.prisma;
    this.storage = options.storage;
    this.logger = options.logger;
    this.maxWorkers = options.maxWorkers;
    this.maxQueueDepth = options.maxQueueDepth;
    this.workerHeapMb = options.workerHeapMb;
    this.artifactTtlDays = options.artifactTtlDays;
    this.algoVersions = options.algoVersions ?? { ...ALGO_VERSIONS };
    this.timeoutOverridesMs = options.timeoutOverridesMs ?? {};
    this.limitsOverride = options.limitsOverride;
    this.events.setMaxListeners(200);
  }

  getStats(): QueueStats {
    return {
      maxWorkers: this.maxWorkers,
      activeWorkers: this.activeExecutions.size,
      queuedCount: this.pendingIds.length,
      maxQueueDepth: this.maxQueueDepth,
    };
  }

  getJobStage(jobId: string): string | null {
    const exec = this.executionByJobId.get(jobId);
    if (exec) return exec.stage;
    if (this.pendingSet.has(jobId)) return 'PENDING';
    return null;
  }

  subscribeJobEvents(
    jobId: string,
    listener: (ev: JobProgressEvent) => void
  ): () => void {
    const channel = `job:${jobId}`;
    this.events.on(channel, listener);
    return () => {
      this.events.off(channel, listener);
    };
  }

  private emitJobEvent(ev: JobProgressEvent): void {
    this.events.emit(`job:${ev.jobId}`, ev);
  }

  enqueue(jobId: string): void {
    if (this.stopping) return;
    if (this.pendingSet.has(jobId) || this.executionByJobId.has(jobId)) return;
    this.pendingIds.push(jobId);
    this.pendingSet.add(jobId);
    void this.pump();
  }

  async reconcileOnStartup(): Promise<void> {
    const now = new Date();
    const crashed = await this.prisma.computationJob.updateMany({
      where: { status: 'RUNNING' },
      data: {
        status: 'FAILED',
        errorCode: 'SERVER_RESTARTED',
        errorMessage: 'Máy chủ đã khởi động lại khi tác vụ đang chạy',
        completedAt: now,
      },
    });
    if (crashed.count > 0) {
      this.logger.warn({ count: crashed.count }, 'Marked stale RUNNING jobs as SERVER_RESTARTED');
    }

    const pendingJobs = await this.prisma.computationJob.findMany({
      where: { status: 'PENDING' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    for (const job of pendingJobs) {
      this.enqueue(job.id);
    }
    if (pendingJobs.length > 0) {
      this.logger.info({ count: pendingJobs.length }, 'Re-enqueued PENDING jobs on startup');
    }
  }

  async cancel(jobId: string): Promise<CancelJobOutcome> {
    const idx = this.pendingIds.indexOf(jobId);
    if (idx !== -1) {
      this.pendingIds.splice(idx, 1);
      this.pendingSet.delete(jobId);
    }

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
      this.emitJobEvent({
        jobId,
        status: 'CANCELLED',
        stage: 'CANCELLED',
        errorCode: 'CANCELLED_BY_USER',
        errorMessage: 'Tác vụ đã bị hủy bởi người dùng',
      });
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
      this.emitJobEvent({
        jobId,
        status: 'CANCELLED',
        stage: 'CANCELLED',
        errorCode: 'CANCELLED_BY_USER',
        errorMessage: 'Tác vụ đã bị hủy bởi người dùng',
      });

      const exec = this.executionByJobId.get(jobId);
      if (exec) {
        exec.waiters.delete(jobId);
        this.executionByJobId.delete(jobId);

        // Phối hợp Cancel & Coalescing: chỉ terminate worker khi KHÔNG còn waiter nào khác
        if (exec.waiters.size === 0 && !exec.settled) {
          exec.settled = true;
          clearTimeout(exec.timeoutHandle);
          this.activeExecutions.delete(exec.cacheKey);
          try {
            await exec.worker.terminate();
          } catch (err) {
            this.logger.warn({ err, jobId }, 'Error terminating cancelled worker');
          }
          this.notifyIdleIfEmpty();
          void this.pump();
        }
      }
      return 'CANCELLED';
    }

    const exists = await this.prisma.computationJob.findUnique({
      where: { id: jobId },
      select: { id: true },
    });
    return exists ? 'NOT_CANCELLABLE' : 'NOT_FOUND';
  }

  async shutdown(graceMs = 5000): Promise<void> {
    this.stopping = true;
    clearTimeout(this.pumpRetryTimer);
    this.pendingIds.length = 0;
    this.pendingSet.clear();

    if (this.activeExecutions.size > 0) {
      await Promise.race([
        new Promise<void>((resolve) => {
          this.idleResolvers.push(resolve);
        }),
        new Promise<void>((resolve) => setTimeout(resolve, graceMs)),
      ]);
    }

    if (this.activeExecutions.size > 0) {
      const execs = Array.from(this.activeExecutions.values());
      this.activeExecutions.clear();
      this.executionByJobId.clear();
      const now = new Date();

      await Promise.all(
        execs.map(async (exec) => {
          exec.settled = true;
          clearTimeout(exec.timeoutHandle);
          try {
            await exec.worker.terminate();
          } catch {
            // ignore
          }
          const waiterIds = Array.from(exec.waiters);
          if (waiterIds.length > 0) {
            await this.prisma.computationJob.updateMany({
              where: { id: { in: waiterIds }, status: 'RUNNING' },
              data: {
                status: 'FAILED',
                errorCode: 'SERVER_SHUTDOWN',
                errorMessage: 'Máy chủ đang tắt khi tác vụ đang chạy',
                completedAt: now,
              },
            });
          }
        })
      );
    }

    this.notifyIdleIfEmpty();
  }

  private notifyIdleIfEmpty(): void {
    if (this.activeExecutions.size === 0 && this.idleResolvers.length > 0) {
      const resolvers = this.idleResolvers.splice(0);
      for (const resolve of resolvers) resolve();
    }
  }

  private async pump(): Promise<void> {
    if (this.stopping || this.pumpRetryTimer) return;
    if (this.pumping) {
      this.pumpAgain = true;
      return;
    }

    this.pumping = true;
    try {
      do {
        this.pumpAgain = false;
        while (!this.stopping && this.pendingIds.length > 0) {
          const nextJobId = this.pendingIds[0];
          const job = await this.prisma.computationJob.findUnique({
            where: { id: nextJobId },
            include: { graphBlob: true },
          });
          if (this.stopping || this.pendingIds[0] !== nextJobId) continue;

          if (!job || job.status !== 'PENDING') {
            this.pendingIds.shift();
            this.pendingSet.delete(nextJobId);
            continue;
          }

          const { cacheKey } = buildCacheKey({
            scope: job.cacheScope,
            ownerUserId: job.userId,
            graphHash: job.graphBlob.graphHash,
            requestedAlgorithmId: job.requestedAlgorithmId,
            graphMeta: {
              weighted: job.graphBlob.weighted,
              hasNegativeEdge: job.graphBlob.hasNegativeEdge,
            },
            params: (job.params as Record<string, unknown>) || {},
            algoVersions: this.algoVersions,
          });

          // Job Coalescing: nếu phép tính cùng cacheKey đang chạy (SHARED hoặc cùng user), gắn vào waiters mà không mở worker mới
          const existingExec = this.activeExecutions.get(cacheKey);
          if (existingExec) {
            // Cleanup will resume the pump after the result has been persisted.
            if (existingExec.settled) break;
            this.pendingIds.shift();
            this.pendingSet.delete(nextJobId);

            const claimed = await this.prisma.computationJob.updateMany({
              where: { id: nextJobId, status: 'PENDING' },
              data: { status: 'RUNNING', startedAt: new Date() },
            });
            if (claimed.count === 1) {
              if (existingExec.settled || this.activeExecutions.get(cacheKey) !== existingExec) {
                const reverted = await this.prisma.computationJob.updateMany({
                  where: { id: nextJobId, status: 'RUNNING' },
                  data: { status: 'PENDING', startedAt: null },
                });
                if (reverted.count === 1 && !this.stopping) {
                  this.pendingIds.unshift(nextJobId);
                  this.pendingSet.add(nextJobId);
                }
                continue;
              }
              existingExec.waiters.add(nextJobId);
              this.executionByJobId.set(nextJobId, existingExec);
              this.emitJobEvent({
                jobId: nextJobId,
                status: 'RUNNING',
                stage: existingExec.stage,
              });
            }
            continue;
          }

          if (this.activeExecutions.size >= this.maxWorkers) {
            break;
          }

          const reusedCache = await this.completePendingFromCache(nextJobId, cacheKey);
          if (this.stopping || this.pendingIds[0] !== nextJobId) continue;
          this.pendingIds.shift();
          this.pendingSet.delete(nextJobId);
          if (reusedCache) continue;

          const claimed = await this.prisma.computationJob.updateMany({
            where: { id: nextJobId, status: 'PENDING' },
            data: { status: 'RUNNING', startedAt: new Date() },
          });

          if (claimed.count !== 1) {
            continue;
          }

          if (this.stopping) {
            await this.prisma.computationJob.updateMany({
              where: { id: nextJobId, status: 'RUNNING' },
              data: { status: 'PENDING', startedAt: null },
            });
            break;
          }

          try {
            await this.launchWorkerForExecution(job, cacheKey);
          } catch (err) {
            this.logger.error({ err, jobId: job.id }, 'Could not start compute worker');
            const failure = await this.prisma.computationJob.updateMany({
              where: { id: job.id, status: 'RUNNING' },
              data: { status: 'FAILED', errorCode: 'WORKER_START_FAILED', completedAt: new Date(),
                errorMessage: 'Không thể khởi động tác vụ tính toán' },
            });
            if (failure.count) this.emitJobEvent({ jobId: job.id, status: 'FAILED', stage: 'FAILED', errorCode: 'WORKER_START_FAILED' });
          }
        }
      } while (this.pumpAgain && !this.stopping);
    } catch (err) {
      this.logger.error({ err }, 'Worker queue pump failed');
      if (!this.stopping && this.pendingIds.length > 0) {
        this.pumpRetryTimer = setTimeout(() => {
          this.pumpRetryTimer = undefined;
          void this.pump();
        }, PUMP_RETRY_DELAY_MS);
        this.pumpRetryTimer.unref();
      }
    } finally {
      this.pumping = false;
    }
  }

  private async completePendingFromCache(jobId: string, cacheKey: string): Promise<boolean> {
    const cached = await this.prisma.computationCache.findUnique({ where: { cacheKey } });
    if (!cached?.outputStorageKey || (cached.expiresAt && cached.expiresAt <= new Date())) return false;
    if (!(await this.storage.exists(cached.outputStorageKey)) || this.stopping) return false;

    const now = new Date();
    const reused = await this.prisma.$transaction(async (tx) => {
      const stillValid = await tx.computationCache.updateMany({
        where: {
          id: cached.id,
          outputStorageKey: cached.outputStorageKey,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        data: { lastAccessedAt: now },
      });
      if (!stillValid.count) return false;

      const completed = await tx.computationJob.updateMany({
        where: { id: jobId, status: 'PENDING' },
        data: {
          status: 'COMPLETED',
          cacheId: cached.id,
          cacheHit: true,
          resolvedAlgorithmId: cached.algorithmId,
          outputStorageKey: cached.outputStorageKey,
          artifactExpiresAt: cached.expiresAt,
          summaryJson: cached.summaryJson as Prisma.InputJsonValue,
          ...(cached.previewSubgraphJson
            ? { previewSubgraphJson: cached.previewSubgraphJson as Prisma.InputJsonValue }
            : {}),
          startedAt: now,
          completedAt: now,
        },
      });
      return completed.count === 1;
    });
    if (reused) this.emitJobEvent({ jobId, status: 'COMPLETED', stage: 'COMPLETED' });
    return reused;
  }

  private async launchWorkerForExecution(
    job: NonNullable<Awaited<ReturnType<PrismaClient['computationJob']['findUnique']>>> & {
      graphBlob: NonNullable<
        Awaited<ReturnType<PrismaClient['graphBlob']['findUnique']>>
      >;
    },
    cacheKey: string
  ): Promise<void> {
    const algoPolicy = SERVER_LIMITS.ALGORITHMS[job.resolvedAlgorithmId];
    const timeoutMs =
      this.timeoutOverridesMs[job.resolvedAlgorithmId] ??
      this.timeoutOverridesMs[job.requestedAlgorithmId] ??
      algoPolicy?.timeoutMs ??
      30_000;

    let inputFilePath: string | undefined;
    let inputText: string | undefined;
    if (this.storage.resolveLocalPath) {
      inputFilePath = this.storage.resolveLocalPath(job.graphBlob.storageKey);
    } else {
      inputText = await this.storage.getText(job.graphBlob.storageKey);
    }

    const worker = new Worker(this.workerUrl, {
      workerData: {
        jobId: job.id,
        graphHash: job.graphBlob.graphHash,
        inputFilePath,
        inputText,
        directed: job.graphBlob.directed,
        weighted: job.graphBlob.weighted,
        requestedAlgorithmId: job.requestedAlgorithmId,
        params: (job.params as Record<string, unknown>) || {},
        maxVertices: algoPolicy?.maxVertices ?? 100_000,
        maxEdges: algoPolicy?.maxEdges ?? 500_000,
        limitsOverride: this.limitsOverride,
      },
      resourceLimits: {
        maxOldGenerationSizeMb: this.workerHeapMb,
      },
    });

    const timeoutHandle = setTimeout(() => {
      void this.handleTimeout(cacheKey, timeoutMs);
    }, timeoutMs);

    const exec: InFlightExecution = {
      executionId: job.id,
      cacheKey,
      waiters: new Set([job.id]),
      userId: job.userId,
      graphBlobId: job.graphBlobId,
      graphHash: job.graphBlob.graphHash,
      weighted: job.graphBlob.weighted,
      hasNegativeEdge: job.graphBlob.hasNegativeEdge,
      cacheScope: job.cacheScope,
      params: (job.params as Record<string, unknown>) || {},
      worker,
      timeoutHandle,
      settled: false,
      stage: 'PARSING',
    };

    this.activeExecutions.set(cacheKey, exec);
    this.executionByJobId.set(job.id, exec);
    this.emitJobEvent({ jobId: job.id, status: 'RUNNING', stage: 'PARSING' });

    worker.on('message', (msg: {
      type: 'stage' | 'done' | 'error';
      stage?: string;
      resolvedAlgorithmId?: string;
      summaryJson?: Record<string, unknown>;
      previewSubgraphJson?: Record<string, unknown> | null;
      outputJsonString?: string;
      errorCode?: string;
      errorMessage?: string;
    }) => {
      if (msg.type === 'stage' && msg.stage) {
        exec.stage = msg.stage;
        for (const wid of exec.waiters) {
          this.emitJobEvent({ jobId: wid, status: 'RUNNING', stage: msg.stage });
        }
        return;
      }
      void this.handleWorkerMessage(exec, msg);
    });

    worker.on('error', (err) => {
      void this.handleWorkerCrash(exec, err);
    });

    worker.on('exit', (code) => {
      if (!exec.settled && code !== 0) {
        void this.handleWorkerCrash(exec, new Error(`Worker exited with code ${code}`));
      }
    });
  }

  private cleanupExecution(exec: InFlightExecution): void {
    clearTimeout(exec.timeoutHandle);
    if (this.activeExecutions.get(exec.cacheKey) === exec) {
      this.activeExecutions.delete(exec.cacheKey);
    }
    for (const wid of exec.waiters) {
      if (this.executionByJobId.get(wid) === exec) {
        this.executionByJobId.delete(wid);
      }
    }
    this.notifyIdleIfEmpty();
    if (!this.stopping) {
      void this.pump();
    }
  }

  private async handleWorkerMessage(
    exec: InFlightExecution,
    msg: {
      type: 'stage' | 'done' | 'error';
      resolvedAlgorithmId?: string;
      summaryJson?: Record<string, unknown>;
      previewSubgraphJson?: Record<string, unknown> | null;
      outputJsonString?: string;
      errorCode?: string;
      errorMessage?: string;
    }
  ): Promise<void> {
    if (exec.settled) return;
    exec.settled = true;

    const waiterIds = Array.from(exec.waiters);

    try {
      if (msg.type === 'done' && msg.outputJsonString && msg.resolvedAlgorithmId && waiterIds.length > 0) {
        const outputStorageKey = `jobs/${exec.executionId}.json`;
        await this.storage.putText(outputStorageKey, msg.outputJsonString);
        const now = new Date();
        const artifactExpiresAt = new Date(
          now.getTime() + this.artifactTtlDays * 24 * 60 * 60 * 1000
        );

        const resolvedAlgorithmId = msg.resolvedAlgorithmId;
        const { cacheKey, paramsHash, algoVersion } = buildCacheKey({
          scope: exec.cacheScope,
          ownerUserId: exec.userId,
          graphHash: exec.graphHash,
          requestedAlgorithmId: resolvedAlgorithmId,
          graphMeta: {
            weighted: exec.weighted,
            hasNegativeEdge: exec.hasNegativeEdge,
          },
          params: exec.params,
          algoVersions: this.algoVersions,
        });

        const computeTimeMs =
          typeof msg.summaryJson?.computeTimeMs === 'number'
            ? Math.max(0, Math.round(msg.summaryJson.computeTimeMs))
            : 0;

        const previewValue = msg.previewSubgraphJson
          ? (msg.previewSubgraphJson as Prisma.InputJsonValue)
          : undefined;

        const completed = await this.prisma.$transaction(async (tx) => {
          const res = await tx.computationJob.updateManyAndReturn({
            select: { id: true },
            where: { id: { in: waiterIds }, status: 'RUNNING' },
            data: {
              status: 'COMPLETED',
              resolvedAlgorithmId,
              summaryJson: (msg.summaryJson ?? {}) as Prisma.InputJsonValue,
              ...(previewValue ? { previewSubgraphJson: previewValue } : {}),
              outputStorageKey,
              artifactExpiresAt,
              completedAt: now,
            },
          });

          if (!res.length) return res;
          const cache = await tx.computationCache.upsert({
            where: { cacheKey },
            create: {
              cacheKey,
              scope: exec.cacheScope,
              ownerUserId: exec.cacheScope === 'PRIVATE' ? exec.userId : null,
              graphBlobId: exec.graphBlobId,
              algorithmId: resolvedAlgorithmId,
              paramsHash,
              algoVersion,
              summaryJson: (msg.summaryJson ?? {}) as Prisma.InputJsonValue,
              ...(previewValue ? { previewSubgraphJson: previewValue } : {}),
              outputStorageKey,
              computeTimeMs,
              lastAccessedAt: now,
              expiresAt: artifactExpiresAt,
            },
            update: {
              summaryJson: (msg.summaryJson ?? {}) as Prisma.InputJsonValue,
              ...(previewValue ? { previewSubgraphJson: previewValue } : {}),
              outputStorageKey,
              computeTimeMs,
              lastAccessedAt: now,
              expiresAt: artifactExpiresAt,
            },
          });

          await tx.computationJob.updateMany({
            where: { id: { in: res.map(row => row.id) } }, data: { cacheId: cache.id },
          });
          return res;
        });

        if (completed.length === 0) {
          await this.storage.delete(outputStorageKey);
        } else {
          exec.stage = 'COMPLETED';
          for (const { id: wid } of completed) {
            this.emitJobEvent({ jobId: wid, status: 'COMPLETED', stage: 'COMPLETED' });
          }
        }
      } else if (waiterIds.length > 0) {
        const errCode = msg.errorCode || 'WORKER_EXECUTION_ERROR';
        const errMsg = msg.errorMessage || 'Lỗi thực thi thuật toán';
        const changed = await this.prisma.computationJob.updateManyAndReturn({
          select: { id: true },
          where: { id: { in: waiterIds }, status: 'RUNNING' },
          data: {
            status: 'FAILED',
            errorCode: errCode,
            errorMessage: errMsg,
            completedAt: new Date(),
          },
        });
        for (const { id: wid } of changed) {
          this.emitJobEvent({
            jobId: wid,
            status: 'FAILED',
            stage: 'FAILED',
            errorCode: errCode,
            errorMessage: errMsg,
          });
        }
      }
    } catch (err) {
      this.logger.error({ err, executionId: exec.executionId }, 'Failed to persist worker result');
      if (waiterIds.length > 0) {
        const changed = await this.prisma.computationJob.updateManyAndReturn({
          select: { id: true },
          where: { id: { in: waiterIds }, status: 'RUNNING' },
          data: {
            status: 'FAILED',
            errorCode: 'PERSISTENCE_ERROR',
            errorMessage: 'Không thể lưu kết quả tính toán',
            completedAt: new Date(),
          },
        });
        for (const { id: wid } of changed) {
          this.emitJobEvent({
            jobId: wid,
            status: 'FAILED',
            stage: 'FAILED',
            errorCode: 'PERSISTENCE_ERROR',
            errorMessage: 'Không thể lưu kết quả tính toán',
          });
        }
      }
    } finally {
      this.cleanupExecution(exec);
    }
  }

  private async handleTimeout(cacheKey: string, timeoutMs: number): Promise<void> {
    const exec = this.activeExecutions.get(cacheKey);
    if (!exec || exec.settled) return;
    exec.settled = true;

    try {
      await exec.worker.terminate();
    } catch (err) {
      this.logger.warn({ err, executionId: exec.executionId }, 'Error terminating timed-out worker');
    }

    const waiterIds = Array.from(exec.waiters);
    const errMsg = `Tác vụ vượt quá giới hạn thời gian (${timeoutMs} ms)`;
    if (waiterIds.length > 0) {
      const changed = await this.prisma.computationJob.updateManyAndReturn({
          select: { id: true },
        where: { id: { in: waiterIds }, status: 'RUNNING' },
        data: {
          status: 'TIMEOUT',
          errorCode: 'JOB_TIMEOUT',
          errorMessage: errMsg,
          completedAt: new Date(),
        },
      });
      for (const { id: wid } of changed) {
        this.emitJobEvent({
          jobId: wid,
          status: 'TIMEOUT',
          stage: 'TIMEOUT',
          errorCode: 'JOB_TIMEOUT',
          errorMessage: errMsg,
        });
      }
    }

    this.cleanupExecution(exec);
  }

  private async handleWorkerCrash(exec: InFlightExecution, err: Error): Promise<void> {
    if (exec.settled) return;
    exec.settled = true;
    this.logger.error({ err, executionId: exec.executionId }, 'Worker crashed');

    const waiterIds = Array.from(exec.waiters);
    const errMsg = err.message || 'Worker gặp sự cố bất ngờ';
    if (waiterIds.length > 0) {
      const changed = await this.prisma.computationJob.updateManyAndReturn({
          select: { id: true },
        where: { id: { in: waiterIds }, status: 'RUNNING' },
        data: {
          status: 'FAILED',
          errorCode: 'WORKER_CRASHED',
          errorMessage: errMsg,
          completedAt: new Date(),
        },
      });
      for (const { id: wid } of changed) {
        this.emitJobEvent({
          jobId: wid,
          status: 'FAILED',
          stage: 'FAILED',
          errorCode: 'WORKER_CRASHED',
          errorMessage: errMsg,
        });
      }
    }

    this.cleanupExecution(exec);
  }
}
