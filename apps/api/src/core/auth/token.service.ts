import { createHash, randomBytes } from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { ERROR_CODES } from '@prj/shared';
import { AppError } from '../errors/AppError.js';
import type { AppEnv } from '../config/env.js';

export interface TokenVerifier {
  verifyAccessToken(token: string): Express.AuthenticatedUser;
}

export class TokenService implements TokenVerifier {
  private readonly accessSecret: string;
  private readonly accessTtl: string;
  private readonly refreshTtlDays: number;

  constructor(env: Pick<AppEnv, 'JWT_ACCESS_SECRET' | 'JWT_ACCESS_TTL' | 'JWT_REFRESH_TTL_DAYS'>) {
    this.accessSecret = env.JWT_ACCESS_SECRET;
    this.accessTtl = env.JWT_ACCESS_TTL;
    this.refreshTtlDays = env.JWT_REFRESH_TTL_DAYS;
  }

  signAccessToken(user: Express.AuthenticatedUser): string {
    const options: SignOptions = {
      subject: user.id,
      expiresIn: this.accessTtl as SignOptions['expiresIn'],
    };
    return jwt.sign(
      {
        email: user.email,
        name: user.name,
        role: user.role,
      },
      this.accessSecret,
      options
    );
  }

  verifyAccessToken(token: string): Express.AuthenticatedUser {
    try {
      const decoded = jwt.verify(token, this.accessSecret);
      if (typeof decoded !== 'object' || decoded === null || typeof decoded.sub !== 'string') {
        throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Access token không hợp lệ');
      }
      const role = decoded.role === 'ADMIN' ? 'ADMIN' : 'USER';
      return {
        id: decoded.sub,
        email: String(decoded.email ?? ''),
        name: String(decoded.name ?? ''),
        role,
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn');
    }
  }

  generateRefreshToken(): { rawToken: string; tokenHash: string; expiresAt: Date } {
    const rawToken = randomBytes(48).toString('base64url');
    const tokenHash = this.hashRefreshToken(rawToken);
    const expiresAt = new Date(Date.now() + this.refreshTtlDays * 24 * 60 * 60 * 1000);
    return { rawToken, tokenHash, expiresAt };
  }

  hashRefreshToken(rawToken: string): string {
    return createHash('sha256').update(rawToken, 'utf8').digest('hex');
  }
}
