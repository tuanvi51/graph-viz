import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRootDir = path.resolve(__dirname, '../../..');
const monorepoRootDir = path.resolve(apiRootDir, '../..');

export function resolveStorageDir(rawDir: string): string {
  if (path.isAbsolute(rawDir)) return path.resolve(rawDir);
  const normalized = rawDir.replace(/\\/g, '/').replace(/^\.\//, '');
  if (normalized === 'apps/api' || normalized.startsWith('apps/api/')) {
    return path.resolve(monorepoRootDir, normalized);
  }
  return path.resolve(apiRootDir, rawDir);
}

const booleanFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    const normalized = val.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes';
  });

const trustProxyFromEnv = z
  .union([z.boolean(), z.number(), z.string()])
  .transform((val): boolean | number | string => {
    if (typeof val === 'boolean') return val ? 1 : false;
    if (typeof val === 'number') return val === 0 ? false : val;
    const trimmed = val.trim();
    const lower = trimmed.toLowerCase();
    if (lower === '' || lower === 'false' || lower === '0' || lower === 'no') {
      return false;
    }
    if (lower === 'true' || lower === 'yes') {
      return 1;
    }
    if (/^\d+$/.test(trimmed)) {
      return Number(trimmed);
    }
    return trimmed;
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: trustProxyFromEnv.default(false),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL là bắt buộc'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET phải có ít nhất 32 ký tự'),
  JWT_ACCESS_TTL: z.string().min(1).default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  COOKIE_SECURE: booleanFromEnv.default(false),
  STORAGE_DIR: z.string().min(1).default('./storage'),
  RATE_LIMIT_ENABLED: booleanFromEnv.default(true),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  MAX_QUEUE_DEPTH: z.coerce.number().int().min(1).max(500).default(50),
  MAX_CONCURRENT_JOBS_PER_USER: z.coerce.number().int().min(1).max(20).default(2),
  WORKER_MAX_HEAP_MB: z.coerce.number().int().min(64).max(2048).default(256),
  ARTIFACT_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  DEFAULT_USER_STORAGE_MB: z.coerce.number().int().min(1).max(10240).default(100),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(100).default(25),
  QUEUE_DRIVER: z.enum(['in-process', 'bullmq']).default('in-process'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_KEY_PREFIX: z.string().optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(rawEnv: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`Cấu hình biến môi trường không hợp lệ: ${issues}`);
  }
  return {
    ...parsed.data,
    STORAGE_DIR: resolveStorageDir(parsed.data.STORAGE_DIR),
  };
}
