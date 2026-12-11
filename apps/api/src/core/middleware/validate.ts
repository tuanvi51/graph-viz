import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';

export interface ValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export function validate(schemas: ValidationSchemas) {
  return function validateMiddleware(req: Request, _res: Response, next: NextFunction): void {
    const validated: { body?: unknown; query?: unknown; params?: unknown } = {};

    if (schemas.params) {
      validated.params = schemas.params.parse(req.params);
    }
    if (schemas.query) {
      validated.query = schemas.query.parse(req.query);
    }
    if (schemas.body) {
      const parsedBody = schemas.body.parse(req.body);
      req.body = parsedBody;
      validated.body = parsedBody;
    }

    req.validated = validated;
    next();
  };
}
