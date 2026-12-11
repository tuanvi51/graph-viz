import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { sendSuccess } from '../../core/http/response.js';
import type { JobQueue } from '../../core/queue/JobQueue.js';

export function createHealthRouter(prisma: PrismaClient, queue?: JobQueue): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      sendSuccess(res, {
        status: 'ok',
        uptimeSeconds: Math.floor(process.uptime()),
        database: 'up',
        ...(queue ? { queue: queue.getStats() } : {}),
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        success: false,
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Không thể kết nối tới cơ sở dữ liệu',
        },
      });
    }
  });

  return router;
}
