import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ERROR_CODES } from '@prj/shared';
import { AppError } from '../errors/AppError.js';
import type { StorageProvider, StoredFileEntry } from './StorageProvider.js';

export class LocalDiskStorage implements StorageProvider {
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafePath(storageKey: string): string {
    if (!storageKey || storageKey.includes('\0') || path.isAbsolute(storageKey)) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Storage key không hợp lệ');
    }
    const target = path.resolve(this.baseDir, storageKey);
    const relative = path.relative(this.baseDir, target);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Đường dẫn lưu trữ không hợp lệ');
    }
    return target;
  }

  resolveLocalPath(storageKey: string): string {
    return this.resolveSafePath(storageKey);
  }

  async putText(storageKey: string, content: string): Promise<{ sizeBytes: number }> {
    const filePath = this.resolveSafePath(storageKey);
    await mkdir(path.dirname(filePath), { recursive: true });
    const buf = Buffer.from(content, 'utf8');
    await writeFile(filePath, buf);
    return { sizeBytes: buf.byteLength };
  }

  async getText(storageKey: string): Promise<string> {
    const filePath = this.resolveSafePath(storageKey);
    try {
      return await readFile(filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy file đồ thị trong bộ lưu trữ');
      }
      throw err;
    }
  }

  async getReadStream(storageKey: string): Promise<NodeJS.ReadableStream> {
    const filePath = this.resolveSafePath(storageKey);
    try {
      await stat(filePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Không tìm thấy file đồ thị trong bộ lưu trữ');
      }
      throw err;
    }
    return createReadStream(filePath);
  }

  async exists(storageKey: string): Promise<boolean> {
    const filePath = this.resolveSafePath(storageKey);
    try {
      await stat(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async delete(storageKey: string): Promise<void> {
    const filePath = this.resolveSafePath(storageKey);
    try {
      await unlink(filePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async listFiles(prefix = ''): Promise<StoredFileEntry[]> {
    const startDir = prefix ? this.resolveSafePath(prefix) : this.baseDir;
    const results: StoredFileEntry[] = [];

    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw err;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          let st;
          try {
            st = await stat(full);
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
            throw err;
          }
          const relKey = path.relative(this.baseDir, full).replace(/\\/g, '/');
          results.push({
            storageKey: relKey,
            mtimeMs: st.mtimeMs,
            sizeBytes: st.size,
          });
        }
      }
    };

    await walk(startDir);
    return results;
  }
}
