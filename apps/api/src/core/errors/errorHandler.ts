import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { ERROR_CODES, type ApiErrorResponse } from '@prj/shared';
import { AppError } from './AppError.js';

interface PrismaLikeError {
  code?: string;
  meta?: { target?: string[] };
}

function isPrismaKnownError(err: unknown): err is PrismaLikeError {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as PrismaLikeError).code === 'string' &&
    (err as PrismaLikeError).code!.startsWith('P')
  );
}

export function createErrorHandler(logger: Logger, isProduction: boolean) {
  return function errorHandler(
    err: unknown,
    req: Request,
    res: Response,
    _next: NextFunction
  ): void {
    const requestId = req.requestId;

    if (res.headersSent || res.destroyed) {
      logger.error({ err, requestId }, 'Error after headers sent');
      if (!res.destroyed) res.end();
      return;
    }

    if (err instanceof AppError) {
      const body: ApiErrorResponse = {
        success: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
          ...(requestId ? { requestId } : {}),
        },
      };
      if (err.code === ERROR_CODES.QUEUE_FULL) res.setHeader('Retry-After', '1');
      res.status(err.statusCode).json(body);
      return;
    }

    if (err instanceof ZodError) {
      const body: ApiErrorResponse = {
        success: false,
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Dữ liệu đầu vào không hợp lệ',
          details: err.issues.map((issue) => ({
            field: issue.path.join('.') || undefined,
            message: issue.message,
          })),
          ...(requestId ? { requestId } : {}),
        },
      };
      res.status(400).json(body);
      return;
    }

    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      const body: ApiErrorResponse = {
        success: false,
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'JSON đầu vào không đúng cú pháp',
          ...(requestId ? { requestId } : {}),
        },
      };
      res.status(400).json(body);
      return;
    }

    if (isPrismaKnownError(err)) {
      if (err.code === 'P2002') {
        const body: ApiErrorResponse = {
          success: false,
          error: {
            code: ERROR_CODES.CONFLICT,
            message: 'Dữ liệu đã tồn tại',
            ...(requestId ? { requestId } : {}),
          },
        };
        res.status(409).json(body);
        return;
      }
      if (err.code === 'P2025') {
        const body: ApiErrorResponse = {
          success: false,
          error: {
            code: ERROR_CODES.NOT_FOUND,
            message: 'Không tìm thấy bản ghi yêu cầu',
            ...(requestId ? { requestId } : {}),
          },
        };
        res.status(404).json(body);
        return;
      }
    }

    if (
      typeof err === 'object' &&
      err !== null &&
      ((err as { status?: number }).status === 413 ||
        (err as { type?: string }).type === 'entity.too.large')
    ) {
      const body: ApiErrorResponse = {
        success: false,
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Dữ liệu tải lên vượt quá dung lượng cho phép',
          ...(requestId ? { requestId } : {}),
        },
      };
      res.status(413).json(body);
      return;
    }

    logger.error({ err, requestId, path: req.originalUrl, method: req.method }, 'Unhandled API error');

    const body: ApiErrorResponse = {
      success: false,
      error: {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: isProduction ? 'Đã xảy ra lỗi hệ thống' : (err instanceof Error ? err.message : 'Lỗi không xác định'),
        ...(requestId ? { requestId } : {}),
      },
    };
    res.status(500).json(body);
  };
}
