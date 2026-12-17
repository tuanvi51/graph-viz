import bcrypt from 'bcryptjs';
import type { User } from '@prisma/client';
import {
  ERROR_CODES,
  type AuthSessionDto,
  type ChangePasswordInput,
  type LoginInput,
  type RegisterInput,
  type UserDto,
  type UserQuotaDto,
} from '@prj/shared';
import { AppError } from '../errors/AppError.js';
import type { AuthRepository } from './auth.repository.js';
import type { TokenService } from './token.service.js';

export interface ClientMetadata {
  userAgent?: string | null;
  ipAddress?: string | null;
}

export interface AuthResult extends AuthSessionDto {
  refreshToken: string;
}

function toUserDto(user: User): UserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

export type UserQuotaProvider = (userId: string) => Promise<UserQuotaDto | undefined>;

export class AuthService {
  private readonly inFlightRefreshes = new Map<string, Promise<AuthResult>>();

  constructor(
    private readonly repo: AuthRepository,
    private readonly tokenService: TokenService,
    private readonly quotaProvider?: UserQuotaProvider
  ) {}

  async assertActiveUser(userId: string): Promise<void> {
    const user = await this.repo.findUserById(userId);
    if (!user || !user.isActive) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Tài khoản đã bị vô hiệu hóa');
    }
  }

  private async issueSession(user: User, meta: ClientMetadata): Promise<AuthResult> {
    const userDto = toUserDto(user);
    const accessToken = this.tokenService.signAccessToken({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });
    const refresh = this.tokenService.generateRefreshToken();

    await this.repo.createRefreshToken({
      tokenHash: refresh.tokenHash,
      userId: user.id,
      expiresAt: refresh.expiresAt,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    return {
      accessToken,
      refreshToken: refresh.rawToken,
      user: userDto,
    };
  }

  async register(input: RegisterInput, meta: ClientMetadata): Promise<AuthResult> {
    const existing = await this.repo.findUserByEmail(input.email);
    if (existing) {
      throw new AppError(409, ERROR_CODES.CONFLICT, 'Email này đã được đăng ký');
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const user = await this.repo.createUser({
      email: input.email,
      passwordHash,
      name: input.name,
    });

    return this.issueSession(user, meta);
  }

  async login(input: LoginInput, meta: ClientMetadata): Promise<AuthResult> {
    const user = await this.repo.findUserByEmail(input.email);
    if (!user) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Email hoặc mật khẩu không đúng');
    }

    const matches = await bcrypt.compare(input.password, user.passwordHash);
    if (!matches) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Email hoặc mật khẩu không đúng');
    }

    if (!user.isActive) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Tài khoản đã bị vô hiệu hóa');
    }

    return this.issueSession(user, meta);
  }

  async refresh(rawRefreshToken: string | undefined, meta: ClientMetadata): Promise<AuthResult> {
    if (!rawRefreshToken) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Thiếu refresh token');
    }

    const tokenHash = this.tokenService.hashRefreshToken(rawRefreshToken);
    const inFlight = this.inFlightRefreshes.get(tokenHash);
    if (inFlight) {
      return inFlight;
    }

    const pending = this.executeRefresh(tokenHash, meta).finally(() => {
      if (this.inFlightRefreshes.get(tokenHash) === pending) {
        this.inFlightRefreshes.delete(tokenHash);
      }
    });
    this.inFlightRefreshes.set(tokenHash, pending);
    return pending;
  }

  private async executeRefresh(tokenHash: string, meta: ClientMetadata): Promise<AuthResult> {
    const stored = await this.repo.findRefreshTokenByHash(tokenHash);
    if (!stored) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Refresh token không hợp lệ');
    }

    const now = new Date();
    if (stored.revokedAt !== null) {
      // Phát hiện dùng lại refresh token đã thu hồi -> thu hồi toàn bộ phiên của user
      await this.repo.revokeAllUserRefreshTokens(stored.userId, now);
      throw new AppError(
        401,
        ERROR_CODES.TOKEN_REUSE_DETECTED,
        'Phát hiện phiên đăng nhập bất thường, vui lòng đăng nhập lại'
      );
    }

    if (stored.expiresAt <= now) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Phiên đăng nhập đã hết hạn');
    }

    if (!stored.user.isActive) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Tài khoản đã bị vô hiệu hóa');
    }

    const nextRefresh = this.tokenService.generateRefreshToken();
    const rotated = await this.repo.rotateRefreshToken({
      oldTokenId: stored.id,
      newTokenHash: nextRefresh.tokenHash,
      userId: stored.userId,
      expiresAt: nextRefresh.expiresAt,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
      now,
    });

    if (!rotated) {
      await this.repo.revokeAllUserRefreshTokens(stored.userId, now);
      throw new AppError(
        401,
        ERROR_CODES.TOKEN_REUSE_DETECTED,
        'Phát hiện phiên đăng nhập xung đột, vui lòng đăng nhập lại'
      );
    }

    const accessToken = this.tokenService.signAccessToken({
      id: stored.user.id,
      email: stored.user.email,
      name: stored.user.name,
      role: stored.user.role,
    });

    return {
      accessToken,
      refreshToken: nextRefresh.rawToken,
      user: toUserDto(stored.user),
    };
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) return;
    const tokenHash = this.tokenService.hashRefreshToken(rawRefreshToken);
    await this.repo.revokeRefreshTokenByHash(tokenHash, new Date());
  }

  async changePassword(userId: string, input: ChangePasswordInput): Promise<void> {
    const user = await this.repo.findUserById(userId);
    if (!user) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tài khoản');
    }
    if (!user.isActive) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Tài khoản đã bị vô hiệu hóa');
    }

    const matches = await bcrypt.compare(input.currentPassword, user.passwordHash);
    if (!matches) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Mật khẩu hiện tại không đúng');
    }

    const newHash = await bcrypt.hash(input.newPassword, 10);
    await this.repo.updatePasswordAndRevokeTokens(userId, newHash, new Date());
  }

  async getMe(userId: string): Promise<UserDto> {
    const user = await this.repo.findUserById(userId);
    if (!user) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy tài khoản');
    }
    if (!user.isActive) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Tài khoản đã bị vô hiệu hóa');
    }
    const quota = this.quotaProvider ? await this.quotaProvider(userId) : undefined;
    return {
      ...toUserDto(user),
      ...(quota ? { quota } : {}),
    };
  }
}
