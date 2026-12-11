import { Router, type RequestHandler } from 'express';
import {
  createJobSchema,
  downloadFormatSchema,
  jobIdParamSchema,
  listJobsQuerySchema,
  pairQuerySchema,
} from '@prj/shared';
import { validate } from '../../core/middleware/validate.js';
import type { JobsController } from './jobs.controller.js';

export function createJobsRouter(deps: {
  controller: JobsController;
  authenticate: RequestHandler;
  apiLimiter: RequestHandler;
}): Router {
  const router = Router();

  router.use(deps.authenticate, deps.apiLimiter);

  router.post('/', validate({ body: createJobSchema }), deps.controller.create);
  router.get('/', validate({ query: listJobsQuerySchema }), deps.controller.list);
  router.get('/:id', validate({ params: jobIdParamSchema }), deps.controller.getById);
  router.post('/:id/cancel', validate({ params: jobIdParamSchema }), deps.controller.cancel);
  router.get(
    '/:id/download',
    validate({ params: jobIdParamSchema, query: downloadFormatSchema }),
    deps.controller.download
  );
  router.get('/:id/events', validate({ params: jobIdParamSchema }), deps.controller.events);
  router.get(
    '/:id/pair',
    validate({ params: jobIdParamSchema, query: pairQuerySchema }),
    deps.controller.pair
  );

  return router;
}
