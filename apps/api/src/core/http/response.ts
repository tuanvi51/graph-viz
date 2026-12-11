import type { Response } from 'express';
import type { ApiSuccessResponse } from '@prj/shared';

export function sendSuccess<T, M = Record<string, unknown>>(
  res: Response,
  data: T,
  statusCode = 200,
  meta?: M
): void {
  const payload: ApiSuccessResponse<T, M> = meta
    ? { success: true, data, meta }
    : { success: true, data };
  res.status(statusCode).json(payload);
}
