import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { ERROR_CODES } from '@prj/shared';
import { AppError } from '../errors/AppError.js';
import type { StorageProvider, StoredFileEntry } from './StorageProvider.js';

export interface S3StorageOptions {
  bucket: string;
  region?: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  keyPrefix?: string;
  client?: S3ClientLike;
}

export interface S3ClientLike {
  send(command: unknown): Promise<unknown>;
}

export class S3StorageProvider implements StorageProvider {
  private readonly client: S3ClientLike;
  private readonly bucket: string;
  private readonly keyPrefix: string;

  constructor(options: S3StorageOptions) {
    this.bucket = options.bucket;
    const cleanPrefix = (options.keyPrefix ?? '').replace(/^\/+|\/+$/g, '');
    this.keyPrefix = cleanPrefix ? `${cleanPrefix}/` : '';
    this.client =
      options.client ??
      new S3Client({
        region: options.region || 'auto',
        ...(options.endpoint ? { endpoint: options.endpoint } : {}),
        forcePathStyle: options.forcePathStyle ?? Boolean(options.endpoint),
        ...(options.accessKeyId && options.secretAccessKey
          ? {
              credentials: {
                accessKeyId: options.accessKeyId,
                secretAccessKey: options.secretAccessKey,
              },
            }
          : {}),
      });
  }

  private fullKey(storageKey: string): string {
    const clean = storageKey.replace(/^\/+/, '');
    if (!clean || clean.includes('..') || clean.includes('\0')) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Storage key không hợp lệ');
    }
    return `${this.keyPrefix}${clean}`;
  }

  async putText(storageKey: string, content: string): Promise<{ sizeBytes: number }> {
    const buf = Buffer.from(content, 'utf8');
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.fullKey(storageKey),
        Body: buf,
        ContentType: storageKey.endsWith('.json')
          ? 'application/json; charset=utf-8'
          : 'text/plain; charset=utf-8',
      })
    );
    return { sizeBytes: buf.byteLength };
  }

  async getText(storageKey: string): Promise<string> {
    try {
      const res = (await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: this.fullKey(storageKey),
        })
      )) as { Body?: { transformToString?: (enc?: string) => Promise<string> } };

      if (!res.Body?.transformToString) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không đọc được dữ liệu từ Object Storage');
      }
      return await res.Body.transformToString('utf-8');
    } catch (err) {
      const code = (err as { name?: string; $metadata?: { httpStatusCode?: number } })?.name;
      const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
      if (code === 'NoSuchKey' || status === 404) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy file trong Object Storage');
      }
      throw err;
    }
  }

  async getReadStream(storageKey: string): Promise<NodeJS.ReadableStream> {
    try {
      const res = (await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: this.fullKey(storageKey),
        })
      )) as { Body?: NodeJS.ReadableStream & { transformToString?: (enc?: string) => Promise<string> } };

      if (!res.Body) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không đọc được dữ liệu từ Object Storage');
      }
      if (typeof (res.Body as { pipe?: unknown }).pipe === 'function') {
        return res.Body;
      }
      if (res.Body.transformToString) {
        return Readable.from([await res.Body.transformToString('utf-8')]);
      }
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không đọc được luồng dữ liệu từ Object Storage');
    } catch (err) {
      const code = (err as { name?: string; $metadata?: { httpStatusCode?: number } })?.name;
      const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
      if (code === 'NoSuchKey' || status === 404) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy file trong Object Storage');
      }
      throw err;
    }
  }

  async exists(storageKey: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: this.fullKey(storageKey),
        })
      );
      return true;
    } catch (err) {
      const s3Err = err as {
        name?: string;
        message?: string;
        $metadata?: { httpStatusCode?: number };
      };
      if (
        s3Err?.name === 'NotFound' ||
        s3Err?.name === 'NoSuchKey' ||
        s3Err?.message === 'NotFound' ||
        s3Err?.$metadata?.httpStatusCode === 404
      ) {
        return false;
      }
      throw err;
    }
  }

  async delete(storageKey: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: this.fullKey(storageKey),
      })
    );
  }

  async listFiles(prefix = ''): Promise<StoredFileEntry[]> {
    const fullPrefix = `${this.keyPrefix}${prefix.replace(/^\/+/, '')}`;
    const entries: StoredFileEntry[] = [];
    let continuationToken: string | undefined;

    do {
      const res = (await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: fullPrefix,
          ContinuationToken: continuationToken,
        })
      )) as {
        Contents?: Array<{ Key?: string; LastModified?: Date; Size?: number }>;
        NextContinuationToken?: string;
      };

      for (const obj of res.Contents ?? []) {
        if (!obj.Key) continue;
        const relKey = this.keyPrefix && obj.Key.startsWith(this.keyPrefix)
          ? obj.Key.slice(this.keyPrefix.length)
          : obj.Key;
        entries.push({
          storageKey: relKey,
          mtimeMs: obj.LastModified ? obj.LastModified.getTime() : Date.now(),
          sizeBytes: obj.Size ?? 0,
        });
      }

      continuationToken = res.NextContinuationToken;
    } while (continuationToken);

    return entries;
  }
}
