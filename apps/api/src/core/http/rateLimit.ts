import rateLimit from 'express-rate-limit';
import type { NextFunction, Request, Response } from 'express';
import { ERROR_CODES } from '@prj/shared';

function passThrough(_req: Request, _res: Response, next: NextFunction): void {
  next();
}

function buildLimiter(windowMs: number, limit: number, message: string) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler(req, res) {
      res.status(429).json({
        success: false,
        error: {
          code: ERROR_CODES.RATE_LIMITED,
          message,
          ...(req.requestId ? { requestId: req.requestId } : {}),
        },
      });
    },
  });
}

export function createRateLimiters(options: { enabled: boolean }) {
  if (!options.enabled) {
    return {
      authLimiter: passThrough,
      apiLimiter: passThrough,
    };
  }

  return {
    authLimiter: buildLimiter(15 * 60 * 1000, 30, 'Quá nhiều yêu cầu xác thực, vui lòng thử lại sau.'),
    apiLimiter: buildLimiter(60 * 1000, 120, 'Quá nhiều yêu cầu tới hệ thống, vui lòng chậm lại.'),
  };
}
