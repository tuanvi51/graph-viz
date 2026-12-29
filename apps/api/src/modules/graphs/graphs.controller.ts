import { createWriteStream, type WriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import Busboy from 'busboy';
import type { Request, Response } from 'express';
import { SERVER_LIMITS } from '@prj/graph-core';
import {
  ERROR_CODES,
  type CreateGraphInput,
  type ListGraphVerticesQuery,
  type ListGraphsQuery,
} from '@prj/shared';
import { AppError } from '../../core/errors/AppError.js';
import { sendSuccess } from '../../core/http/response.js';
import type { GraphsService } from './graphs.service.js';

function detectFormatFromFilename(filename: string): 'TXT_EDGE_LIST' | 'CSV' | 'JSON' {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.csv') return 'CSV';
  if (ext === '.json') return 'JSON';
  return 'TXT_EDGE_LIST';
}

function parseBoolField(val: string | undefined, fallback = false): boolean {
  if (val === undefined) return fallback;
  const norm = val.trim().toLowerCase();
  return norm === 'true' || norm === '1' || norm === 'yes';
}

async function receiveUploadedFile(
  req: Request,
  res: Response,
  maxBytes: number
): Promise<{
  tempFilePath: string;
  originalFilename: string;
  fields: Record<string, string>;
}> {
  const contentType = req.header('content-type') || '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Yêu cầu Content-Type multipart/form-data');
  }

  return new Promise((resolve, reject) => {
    let busboy: Busboy.Busboy;
    try {
      busboy = Busboy({
        headers: req.headers,
        limits: {
          files: 1,
          // Busboy emits 'limit' as soon as it reaches this byte count.
          fileSize: maxBytes + 1,
          fields: 10,
        },
      });
    } catch (err) {
      reject(
        new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          err instanceof Error ? err.message : 'Header multipart/form-data không hợp lệ'
        )
      );
      return;
    }

    const fields: Record<string, string> = {};
    let tempFilePath: string | null = null;
    let originalFilename = 'graph.txt';
    let fileReceived = false;
    let fileLimitHit = false;
    let writeDone: Promise<void> | null = null;
    let outStream: WriteStream | null = null;
    let settled = false;

    const cleanupListeners = () => {
      req.off('aborted', onAborted);
      res.off('close', onResClose);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      req.unpipe(busboy);
      busboy.destroy();

      const finalize = () => {
        if (tempFilePath) {
          void unlink(tempFilePath)
            .catch(() => {})
            .finally(() => reject(err));
        } else {
          reject(err);
        }
      };

      if (outStream && !outStream.closed) {
        outStream.once('close', finalize);
        if (!outStream.destroyed) {
          outStream.destroy();
        }
      } else {
        finalize();
      }
    };

    const onAborted = () => {
      fail(new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Kết nối tải lên bị ngắt giữa chừng'));
    };

    const onResClose = () => {
      if (!req.complete) {
        fail(new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Kết nối tải lên đã đóng trước khi hoàn tất'));
      }
    };

    req.on('aborted', onAborted);
    res.on('close', onResClose);

    busboy.on('field', (name, val) => {
      fields[name] = val;
    });

    busboy.on('file', (_fieldname, fileStream, info) => {
      if (fileReceived) {
        fileStream.resume();
        return;
      }
      fileReceived = true;
      originalFilename = path.basename(info.filename || 'graph.txt').slice(0, 255);
      tempFilePath = path.join(os.tmpdir(), `prj1-upload-${randomUUID()}.tmp`);

      const out = createWriteStream(tempFilePath);
      outStream = out;
      const currentWriteDone = new Promise<void>((resWrite, rejWrite) => {
        out.on('finish', () => resWrite());
        out.on('error', (err) => rejWrite(err));
      });
      currentWriteDone.catch(() => {});
      writeDone = currentWriteDone;

      fileStream.on('limit', () => {
        fileLimitHit = true;
        fail(
          new AppError(
            413,
            ERROR_CODES.VALIDATION_ERROR,
            `File vượt quá dung lượng tối đa (${Math.round(maxBytes / (1024 * 1024))} MiB)`
          )
        );
      });

      fileStream.on('error', (err) => fail(err));
      fileStream.pipe(out);
    });

    busboy.on('filesLimit', () => {
      fail(new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Chỉ cho phép tải lên 1 file mỗi lần'));
    });

    busboy.on('fieldsLimit', () => {
      fail(new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Số lượng trường biểu mẫu vượt quá giới hạn cho phép'));
    });

    busboy.on('error', (err) => {
      fail(new AppError(400, ERROR_CODES.VALIDATION_ERROR, err instanceof Error ? err.message : 'Lỗi đọc file upload'));
    });

    busboy.on('close', async () => {
      if (settled || fileLimitHit) return;
      if (!fileReceived || !tempFilePath || !writeDone) {
        fail(new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Thiếu trường file trong biểu mẫu tải lên'));
        return;
      }
      try {
        await writeDone;
        settled = true;
        cleanupListeners();
        resolve({ tempFilePath, originalFilename, fields });
      } catch (err) {
        fail(err instanceof Error ? err : new Error('Lỗi ghi file tạm'));
      }
    });

    req.pipe(busboy);
  });
}

export class GraphsController {
  constructor(
    private readonly graphsService: GraphsService,
    private readonly maxUploadBytes = SERVER_LIMITS.MAX_UPLOAD_BYTES
  ) {}

  create = async (req: Request, res: Response): Promise<void> => {
    const input = req.validated!.body as CreateGraphInput;
    const graph = await this.graphsService.saveGraph(req.user!.id, input);
    sendSuccess(res, { graph }, 201);
  };

  upload = async (req: Request, res: Response): Promise<void> => {
    const { tempFilePath, originalFilename, fields } = await receiveUploadedFile(
      req,
      res,
      this.maxUploadBytes
    );

    try {
      const rawFmt = fields.inputFormat?.trim().toUpperCase();
      const inputFormat =
        rawFmt === 'CSV' || rawFmt === 'JSON' || rawFmt === 'TXT_EDGE_LIST'
          ? rawFmt
          : detectFormatFromFilename(originalFilename);

      const title = (fields.title?.trim() || originalFilename || 'Đồ thị tải lên').slice(0, 120);
      const directed = parseBoolField(fields.directed, false);
      const weighted = parseBoolField(fields.weighted, false);
      const zeroIndexed = parseBoolField(fields.zeroIndexed, false);
      const preferExplicitFlags = parseBoolField(fields.preferExplicitFlags, false);

      const graph = await this.graphsService.saveGraphFromUploadedFile({
        userId: req.user!.id,
        filePath: tempFilePath,
        title,
        originalFilename,
        inputFormat,
        directed,
        weighted,
        zeroIndexed,
        preferExplicitFlags,
      });

      sendSuccess(res, { graph }, 201);
    } finally {
      await unlink(tempFilePath).catch(() => {});
    }
  };

  list = async (req: Request, res: Response): Promise<void> => {
    const query = req.validated!.query as ListGraphsQuery;
    const result = await this.graphsService.listGraphs(req.user!.id, query);
    sendSuccess(res, { graphs: result.items }, 200, { nextCursor: result.nextCursor });
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.validated!.params as { id: string };
    const graph = await this.graphsService.getGraphById(req.user!.id, id);
    sendSuccess(res, { graph }, 200);
  };

  listVertices = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.validated!.params as { id: string };
    const query = req.validated!.query as ListGraphVerticesQuery;
    const result = await this.graphsService.searchGraphVertices(req.user!.id, id, query);
    sendSuccess(res, result, 200);
  };

  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.validated!.params as { id: string };
    await this.graphsService.deleteGraph(req.user!.id, id);
    sendSuccess(res, { deleted: true }, 200);
  };
}
