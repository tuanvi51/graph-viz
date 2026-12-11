import type { NextFunction, Request, Response } from 'express';
import { ERROR_CODES } from '@prj/shared';
import { AppError } from '../errors/AppError.js';

export function authorize(...allowedRoles: Array<'USER' | 'ADMIN'>) {
  return function authorizeMiddleware(req: Request, _res: Response, next: NextFunction): void {
    if (!req.user) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Chưa xác thực người dùng');
    }
    if (!allowedRoles.includes(req.user.role)) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Bạn không có quyền thực hiện thao tác này');
    }
    next();
  };
}
