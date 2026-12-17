import type { NextFunction, Request, Response } from 'express';
import { ERROR_CODES } from '@prj/shared';
import { AppError } from '../errors/AppError.js';
import type { TokenVerifier } from '../auth/token.service.js';

export function createAuthenticateMiddleware(
  tokenVerifier: TokenVerifier,
  assertUserActive?: (userId: string) => Promise<void>
) {
  return async function authenticate(
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    const authHeader = req.header('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Vui lòng đăng nhập để thực hiện thao tác này');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Thiếu access token');
    }

    const user = tokenVerifier.verifyAccessToken(token);
    if (assertUserActive) {
      await assertUserActive(user.id);
    }
    req.user = user;
    next();
  };
}
