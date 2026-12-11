import { Router, type RequestHandler } from 'express';
import { createGraphSchema, graphIdParamSchema, listGraphsQuerySchema } from '@prj/shared';
import { validate } from '../../core/middleware/validate.js';
import type { GraphsController } from './graphs.controller.js';

export function createGraphsRouter(deps: {
  controller: GraphsController;
  authenticate: RequestHandler;
  apiLimiter: RequestHandler;
}): Router {
  const router = Router();

  router.use(deps.authenticate, deps.apiLimiter);

  router.post('/', validate({ body: createGraphSchema }), deps.controller.create);
  router.post('/upload', deps.controller.upload);
  router.get('/', validate({ query: listGraphsQuerySchema }), deps.controller.list);
  router.get('/:id', validate({ params: graphIdParamSchema }), deps.controller.getById);
  router.delete('/:id', validate({ params: graphIdParamSchema }), deps.controller.remove);

  return router;
}
