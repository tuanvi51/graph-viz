import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import type { CreateJobInput, ListJobsQuery } from '@prj/shared';
import { sendSuccess } from '../../core/http/response.js';
import type { JobsService } from './jobs.service.js';

const TERMINAL_STATUSES = new Set(['COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED']);

export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  create = async (req: Request, res: Response): Promise<void> => {
    const input = req.validated!.body as CreateJobInput;
    const rawHeader = req.header('idempotency-key');
    const idempotencyKey = rawHeader !== undefined ? rawHeader.trim() : undefined;
    const result = await this.jobsService.createJob(req.user!.id, input, idempotencyKey);
    sendSuccess(res, result.body, result.statusCode);
  };

  list = async (req: Request, res: Response): Promise<void> => {
    const query = req.validated!.query as ListJobsQuery;
    const result = await this.jobsService.listJobs(req.user!.id, query);
    sendSuccess(res, { jobs: result.items }, 200, { nextCursor: result.nextCursor });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.validated!.params as { id: string };
    const job = await this.jobsService.getJobById(req.user!.id, id);
    sendSuccess(res, { job }, 200);
  };

  cancel = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.validated!.params as { id: string };
    const job = await this.jobsService.cancelJob(req.user!.id, id);
    sendSuccess(res, { job }, 200);
  };

  download = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.validated!.params as { id: string };
    const { format } = req.validated!.query as { format: 'json' | 'txt' | 'csv' };
    const { filename, contentType, stream } = await this.jobsService.getDownloadStream(
      req.user!.id,
      id,
      format
    );
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200);
    await pipeline(stream, res);
  };

  pair = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.validated!.params as { id: string };
    const { u, v } = req.validated!.query as { u: number | string; v: number | string };
    const pair = await this.jobsService.queryFloydPair(req.user!.id, id, u, v);
    sendSuccess(res, { pair }, 200);
  };

  events = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.validated!.params as { id: string };
    let closed = false;

    const sendSse = (payload: unknown) => {
      if (closed) return;
      res.write(`event: progress\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const { initial, unsubscribe, start } = await this.jobsService.subscribeJobProgress(
      req.user!.id,
      id,
      (ev) => {
        sendSse(ev);
        if (TERMINAL_STATUSES.has(ev.status)) {
          closed = true;
          unsubscribe();
          res.end();
        }
      }
    );

    if (res.destroyed) { unsubscribe(); return; }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sendSse(initial);

    if (TERMINAL_STATUSES.has(initial.status)) {
      closed = true;
      unsubscribe();
      res.end();
      return;
    }

    const keepAlive = setInterval(() => {
      if (!closed) res.write(': ping\n\n');
    }, 15_000);

    res.on('close', () => {
      closed = true;
      clearInterval(keepAlive);
      unsubscribe();
    });
    start();
  };
}
