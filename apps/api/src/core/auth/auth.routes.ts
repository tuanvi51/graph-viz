import { Router, type RequestHandler } from 'express';
import { changePasswordSchema, loginSchema, registerSchema } from '@prj/shared';
import { validate } from '../middleware/validate.js';
import type { AuthController } from './auth.controller.js';

export function createAuthRouter(deps: {
  controller: AuthController;
  authenticate: RequestHandler;
  authLimiter: RequestHandler;
}): Router {
  const router = Router();

  router.post(
    '/register',
    deps.authLimiter,
    validate({ body: registerSchema }),
    deps.controller.register
  );
  router.post(
    '/login',
    deps.authLimiter,
    validate({ body: loginSchema }),
    deps.controller.login
  );
  router.post('/refresh', deps.authLimiter, deps.controller.refresh);
  router.post('/logout', deps.controller.logout);
  router.post(
    '/change-password',
    deps.authLimiter,
    deps.authenticate,
    validate({ body: changePasswordSchema }),
    deps.controller.changePassword
  );
  router.get('/me', deps.authenticate, deps.controller.me);

  return router;
}
