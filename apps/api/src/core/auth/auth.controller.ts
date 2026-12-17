import type { CookieOptions, Request, Response } from 'express';
import type { ChangePasswordInput, LoginInput, RegisterInput } from '@prj/shared';
import { AppError } from '../errors/AppError.js';
import { sendSuccess } from '../http/response.js';
import type { AppEnv } from '../config/env.js';
import type { AuthService, ClientMetadata } from './auth.service.js';

export const REFRESH_COOKIE_NAME = 'prj1_refresh_token';

function extractClientMeta(req: Request): ClientMetadata {
  return {
    userAgent: req.header('user-agent') ?? null,
    ipAddress: req.ip ?? null,
  };
}

function extractRefreshCookie(req: Request): string | undefined {
  const raw = req.cookies?.[REFRESH_COOKIE_NAME];
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

export class AuthController {
  private readonly cookieBaseOptions: CookieOptions;
  private readonly refreshMaxAgeMs: number;

  constructor(
    private readonly authService: AuthService,
    env: Pick<AppEnv, 'COOKIE_SECURE' | 'JWT_REFRESH_TTL_DAYS'>
  ) {
    this.refreshMaxAgeMs = env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000;
    this.cookieBaseOptions = {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.COOKIE_SECURE,
      path: '/api/v1/auth',
    };
  }

  private setRefreshCookie(res: Response, rawToken: string): void {
    res.cookie(REFRESH_COOKIE_NAME, rawToken, {
      ...this.cookieBaseOptions,
      maxAge: this.refreshMaxAgeMs,
    });
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE_NAME, this.cookieBaseOptions);
  }

  register = async (req: Request, res: Response): Promise<void> => {
    const input = req.validated!.body as RegisterInput;
    const session = await this.authService.register(input, extractClientMeta(req));
    this.setRefreshCookie(res, session.refreshToken);
    sendSuccess(res, { accessToken: session.accessToken, user: session.user }, 201);
  };

  login = async (req: Request, res: Response): Promise<void> => {
    const input = req.validated!.body as LoginInput;
    const session = await this.authService.login(input, extractClientMeta(req));
    this.setRefreshCookie(res, session.refreshToken);
    sendSuccess(res, { accessToken: session.accessToken, user: session.user }, 200);
  };

  refresh = async (req: Request, res: Response): Promise<void> => {
    const cookieToken = extractRefreshCookie(req);
    try {
      const session = await this.authService.refresh(cookieToken, extractClientMeta(req));
      this.setRefreshCookie(res, session.refreshToken);
      sendSuccess(res, { accessToken: session.accessToken, user: session.user }, 200);
    } catch (err) {
      if (err instanceof AppError && (err.statusCode === 401 || err.statusCode === 403)) {
        this.clearRefreshCookie(res);
      }
      throw err;
    }
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    const cookieToken = extractRefreshCookie(req);
    await this.authService.logout(cookieToken);
    this.clearRefreshCookie(res);
    sendSuccess(res, { loggedOut: true }, 200);
  };

  changePassword = async (req: Request, res: Response): Promise<void> => {
    const input = req.validated!.body as ChangePasswordInput;
    await this.authService.changePassword(req.user!.id, input);
    this.clearRefreshCookie(res);
    sendSuccess(res, { passwordChanged: true }, 200);
  };

  me = async (req: Request, res: Response): Promise<void> => {
    const user = await this.authService.getMe(req.user!.id);
    sendSuccess(res, { user }, 200);
  };
}
