import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { ERROR_CODES } from '@prj/shared';
import type { AppEnv } from './core/config/env.js';
import { AppError } from './core/errors/AppError.js';
import { createErrorHandler } from './core/errors/errorHandler.js';
import { createHttpLogger } from './core/http/logger.js';
import { createRateLimiters } from './core/http/rateLimit.js';
import { requestIdMiddleware } from './core/http/requestId.js';
import { createAuthenticateMiddleware } from './core/middleware/authenticate.js';
import type { StorageProvider } from './core/storage/StorageProvider.js';
import type { JobQueue } from './core/queue/JobQueue.js';
import { InProcessWorkerQueue } from './modules/jobs/queue/InProcessWorkerQueue.js';
import { TokenService } from './core/auth/token.service.js';
import { AuthRepository } from './core/auth/auth.repository.js';
import { AuthService } from './core/auth/auth.service.js';
import { getUserQuotaStats } from './modules/jobs/quota.service.js';
import { AuthController } from './core/auth/auth.controller.js';
import { createAuthRouter } from './core/auth/auth.routes.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { GraphsRepository } from './modules/graphs/graphs.repository.js';
import { GraphsService } from './modules/graphs/graphs.service.js';
import { GraphsController } from './modules/graphs/graphs.controller.js';
import { createGraphsRouter } from './modules/graphs/graphs.routes.js';
import { JobsRepository } from './modules/jobs/jobs.repository.js';
import { JobsService } from './modules/jobs/jobs.service.js';
import { JobsController } from './modules/jobs/jobs.controller.js';
import { createJobsRouter } from './modules/jobs/jobs.routes.js';
import { openApiSpec } from './docs/openapi.js';

export interface AppDependencies {
  env: AppEnv;
  prisma: PrismaClient;
  storage: StorageProvider;
  logger: Logger;
  queue?: JobQueue;
  algoVersions?: Record<string, number>;
  maxUploadBytes?: number;
  defaultMaxStorageBytes?: bigint;
}

export function createApp(deps: AppDependencies): Express {
  const { env, prisma, storage, logger } = deps;
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY);
  app.use(requestIdMiddleware);

  if (env.NODE_ENV !== 'test') {
    app.use(createHttpLogger(logger));
  }

  app.use(helmet());
  const allowedOrigins = env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, ERROR_CODES.FORBIDDEN, 'Origin không được phép bởi CORS'));
      },
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '6mb' }));

  const rateLimiters = createRateLimiters({ enabled: env.RATE_LIMIT_ENABLED });

  // Core Auth
  const tokenService = new TokenService(env);
  const authRepo = new AuthRepository(prisma);
  const defaultMaxStorageBytes =
    deps.defaultMaxStorageBytes ?? BigInt(env.DEFAULT_USER_STORAGE_MB * 1024 * 1024);
  const authService = new AuthService(authRepo, tokenService, (userId) =>
    getUserQuotaStats(
      prisma,
      userId,
      defaultMaxStorageBytes,
      env.MAX_CONCURRENT_JOBS_PER_USER
    )
  );
  const authenticate = createAuthenticateMiddleware(tokenService, (userId) =>
    authService.assertActiveUser(userId)
  );
  const authController = new AuthController(authService, env);

  // Domain Modules
  const graphsRepo = new GraphsRepository(prisma);
  const graphsService = new GraphsService(graphsRepo, storage, defaultMaxStorageBytes, logger);
  const maxUploadBytes = deps.maxUploadBytes ?? env.MAX_UPLOAD_MB * 1024 * 1024;
  const graphsController = new GraphsController(graphsService, maxUploadBytes);

  const queue =
    deps.queue ??
    new InProcessWorkerQueue({
      prisma,
      storage,
      logger,
      maxWorkers: env.WORKER_CONCURRENCY,
      maxQueueDepth: env.MAX_QUEUE_DEPTH,
      workerHeapMb: env.WORKER_MAX_HEAP_MB,
      artifactTtlDays: env.ARTIFACT_TTL_DAYS,
      algoVersions: deps.algoVersions,
    });

  const jobsRepo = new JobsRepository(prisma);
  const jobsService = new JobsService(
    jobsRepo,
    queue,
    storage,
    env.MAX_CONCURRENT_JOBS_PER_USER,
    env.ARTIFACT_TTL_DAYS,
    deps.algoVersions
  );
  const jobsController = new JobsController(jobsService);

  app.get('/docs/openapi.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use('/docs', (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.removeHeader('Content-Security-Policy');
    next();
  }, swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use('/api/v1/health', createHealthRouter(prisma, queue));
  app.use(
    '/api/v1/auth',
    createAuthRouter({
      controller: authController,
      authenticate,
      authLimiter: rateLimiters.authLimiter,
    })
  );
  app.use(
    '/api/v1/graphs',
    createGraphsRouter({
      controller: graphsController,
      authenticate,
      apiLimiter: rateLimiters.apiLimiter,
    })
  );
  app.use(
    '/api/v1/jobs',
    createJobsRouter({
      controller: jobsController,
      authenticate,
      apiLimiter: rateLimiters.apiLimiter,
    })
  );

  app.use((req, _res, next) => {
    next(new AppError(404, ERROR_CODES.NOT_FOUND, `Không tìm thấy đường dẫn ${req.method} ${req.originalUrl}`));
  });

  app.use(createErrorHandler(logger, env.NODE_ENV === 'production'));

  return app;
}
