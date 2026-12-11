import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authorize } from '../src/core/middleware/authorize.js';
import { createAuthenticateMiddleware } from '../src/core/middleware/authenticate.js';
import { TokenService } from '../src/core/auth/token.service.js';
import { createErrorHandler } from '../src/core/errors/errorHandler.js';
import { createLogger } from '../src/core/http/logger.js';
import { createTestContext, type TestContext } from './helpers/testApp.js';

describe('Auth API & Security', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = createTestContext({ rateLimitEnabled: false });
    await ctx.resetDb();
  });

  beforeEach(async () => {
    await ctx.resetDb();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('registers, logs in, reads /me, and rejects duplicate emails or invalid payloads', async () => {
    const badRes = await request(ctx.app).post('/api/v1/auth/register').send({
      email: 'not-an-email',
      password: '123',
      name: '',
    });
    expect(badRes.status).toBe(400);
    expect(badRes.body.success).toBe(false);
    expect(badRes.body.error.code).toBe('VALIDATION_ERROR');

    const regRes = await request(ctx.app).post('/api/v1/auth/register').send({
      email: 'Alice@Example.com',
      password: 'password123',
      name: 'Alice',
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.success).toBe(true);
    expect(regRes.body.data.user.email).toBe('alice@example.com');
    expect(regRes.body.data.accessToken).toBeTruthy();
    expect(regRes.headers['set-cookie']).toBeDefined();

    const dupRes = await request(ctx.app).post('/api/v1/auth/register').send({
      email: 'alice@example.com',
      password: 'password123',
      name: 'Alice 2',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('CONFLICT');

    const wrongLogin = await request(ctx.app).post('/api/v1/auth/login').send({
      email: 'alice@example.com',
      password: 'wrong-password',
    });
    expect(wrongLogin.status).toBe(401);

    const loginRes = await request(ctx.app).post('/api/v1/auth/login').send({
      email: 'alice@example.com',
      password: 'password123',
    });
    expect(loginRes.status).toBe(200);

    const noAuthMe = await request(ctx.app).get('/api/v1/auth/me');
    expect(noAuthMe.status).toBe(401);

    const meRes = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.data.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.email).toBe('alice@example.com');
  });

  it('rotates refresh tokens and revokes all user sessions on reuse detection', async () => {
    const agent = request.agent(ctx.app);
    await agent.post('/api/v1/auth/register').send({
      email: 'bob@example.com',
      password: 'password123',
      name: 'Bob',
    });

    // Capture first refresh cookie via direct request
    const login1 = await request(ctx.app).post('/api/v1/auth/login').send({
      email: 'bob@example.com',
      password: 'password123',
    });
    const cookie1 = login1.headers['set-cookie'][0];

    // Rotate once -> gets cookie2
    const refresh1 = await request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1);
    expect(refresh1.status).toBe(200);
    const cookie2 = refresh1.headers['set-cookie'][0];
    expect(cookie2).not.toBe(cookie1);

    // Reuse revoked cookie1 -> triggers reuse detection & revokes cookie2 too!
    const reuseRes = await request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1);
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    // cookie2 must also be revoked now
    const afterReuseRes = await request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie2);
    expect(afterReuseRes.status).toBe(401);
  });

  it('revokes refresh tokens on logout and on change-password', async () => {
    const loginRes = await request(ctx.app).post('/api/v1/auth/register').send({
      email: 'carol@example.com',
      password: 'password123',
      name: 'Carol',
    });
    const token = loginRes.body.data.accessToken;
    const cookie = loginRes.headers['set-cookie'][0];

    // Change password -> revokes existing refresh tokens
    const chgRes = await request(ctx.app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({
        currentPassword: 'password123',
        newPassword: 'newpassword456',
      });
    expect(chgRes.status).toBe(200);

    const refreshOld = await request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie);
    expect(refreshOld.status).toBe(401);

    // Old password rejected, new password works
    const oldLogin = await request(ctx.app).post('/api/v1/auth/login').send({
      email: 'carol@example.com',
      password: 'password123',
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(ctx.app).post('/api/v1/auth/login').send({
      email: 'carol@example.com',
      password: 'newpassword456',
    });
    expect(newLogin.status).toBe(200);
    const newCookie = newLogin.headers['set-cookie'][0];

    const logoutRes = await request(ctx.app)
      .post('/api/v1/auth/logout')
      .set('Cookie', newCookie);
    expect(logoutRes.status).toBe(200);

    const refreshAfterLogout = await request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', newCookie);
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('enforces RBAC 403 and auth rate limiting 429', async () => {
    // RBAC check
    const tokenService = new TokenService({
      JWT_ACCESS_SECRET: 'test-access-secret-key-at-least-32-characters',
      JWT_ACCESS_TTL: '15m',
      JWT_REFRESH_TTL_DAYS: 7,
    });
    const rbacApp = express();
    rbacApp.get(
      '/admin-only',
      createAuthenticateMiddleware(tokenService),
      authorize('ADMIN'),
      (_req, res) => res.json({ ok: true })
    );
    rbacApp.use(createErrorHandler(createLogger('silent'), false));

    const userJwt = tokenService.signAccessToken({
      id: 'u-1',
      email: 'u@example.com',
      name: 'User',
      role: 'USER',
    });
    const forbiddenRes = await request(rbacApp)
      .get('/admin-only')
      .set('Authorization', `Bearer ${userJwt}`);
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');

    // Rate limiter check (30 req / 15m on auth routes)
    const rlCtx = createTestContext({ rateLimitEnabled: true });
    try {
      let lastStatus = 200;
      for (let i = 0; i < 31; i++) {
        const res = await request(rlCtx.app).post('/api/v1/auth/login').send({
          email: 'nobody@example.com',
          password: 'wrong',
        });
        lastStatus = res.status;
      }
      expect(lastStatus).toBe(429);
    } finally {
      await rlCtx.cleanup();
    }
  });
});
