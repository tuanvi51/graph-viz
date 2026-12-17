import { cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const targetArg = process.argv[2];
if (!targetArg) {
  console.error('Cách dùng: node scripts/export-starter-base.mjs <thư-mục-đích>');
  process.exit(1);
}

const outDir = path.resolve(targetArg);

async function replaceInTsFiles(dir, from, to) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await replaceInTsFiles(fullPath, from, to);
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      const content = await readFile(fullPath, 'utf8');
      if (content.includes(from)) {
        await writeFile(fullPath, content.replaceAll(from, to), 'utf8');
      }
    }
  }
}

function isSameOrParentPath(candidateDir, childDir) {
  const normCandidate = path.resolve(candidateDir).toLowerCase();
  const normChild = path.resolve(childDir).toLowerCase();
  if (normCandidate === normChild) return true;
  const rel = path.relative(normCandidate, normChild);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

if (isSameOrParentPath(outDir, rootDir) || isSameOrParentPath(rootDir, outDir)) {
  console.error(
    `Từ chối xuất Starter Base: đường dẫn đích "${outDir}" trùng hoặc nằm chung cây thư mục với dự án nguồn "${rootDir}".`
  );
  process.exit(1);
}

try {
  const existingStat = await stat(outDir);
  if (!existingStat.isDirectory()) {
    console.error(`Từ chối xuất Starter Base: "${outDir}" tồn tại nhưng không phải thư mục.`);
    process.exit(1);
  }
  const existingEntries = await readdir(outDir);
  if (existingEntries.length > 0) {
    console.error(
      `Từ chối xuất Starter Base: thư mục đích "${outDir}" không rỗng (${existingEntries.length} mục). Hãy chọn thư mục mới hoặc rỗng.`
    );
    process.exit(1);
  }
} catch (err) {
  if (err && err.code !== 'ENOENT') {
    throw err;
  }
}

await mkdir(path.join(outDir, 'apps/api/src/modules/health'), { recursive: true });
await mkdir(path.join(outDir, 'apps/api/prisma'), { recursive: true });
await mkdir(path.join(outDir, 'packages/shared/src'), { recursive: true });
await mkdir(path.join(outDir, '.github/workflows'), { recursive: true });

// 1) Copy Core Base từ apps/api/src/core, types, health
await cp(path.join(rootDir, 'apps/api/src/core'), path.join(outDir, 'apps/api/src/core'), {
  recursive: true,
});
await cp(path.join(rootDir, 'apps/api/src/types'), path.join(outDir, 'apps/api/src/types'), {
  recursive: true,
});
await cp(
  path.join(rootDir, 'apps/api/src/modules/health'),
  path.join(outDir, 'apps/api/src/modules/health'),
  { recursive: true }
);
await replaceInTsFiles(path.join(outDir, 'apps/api/src'), '@prj/shared', '@starter/shared');

await cp(path.join(rootDir, 'apps/api/tsconfig.json'), path.join(outDir, 'apps/api/tsconfig.json'));
await cp(
  path.join(rootDir, 'apps/api/vitest.config.ts'),
  path.join(outDir, 'apps/api/vitest.config.ts')
);

// 2) Sinh app.ts, server.ts và package.json sạch (chỉ nối Core + Auth + Health)
await writeFile(
  path.join(outDir, 'apps/api/src/app.ts'),
  `import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { ERROR_CODES } from '@starter/shared';
import type { AppEnv } from './core/config/env.js';
import { AppError } from './core/errors/AppError.js';
import { createErrorHandler } from './core/errors/errorHandler.js';
import { createHttpLogger } from './core/http/logger.js';
import { createRateLimiters } from './core/http/rateLimit.js';
import { requestIdMiddleware } from './core/http/requestId.js';
import { createAuthenticateMiddleware } from './core/middleware/authenticate.js';
import { TokenService } from './core/auth/token.service.js';
import { AuthRepository } from './core/auth/auth.repository.js';
import { AuthService } from './core/auth/auth.service.js';
import { AuthController } from './core/auth/auth.controller.js';
import { createAuthRouter } from './core/auth/auth.routes.js';
import { createHealthRouter } from './modules/health/health.routes.js';

export interface AppDependencies {
  env: AppEnv;
  prisma: PrismaClient;
  logger: Logger;
}

export function createApp(deps: AppDependencies): Express {
  const { env, prisma, logger } = deps;
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY);
  app.use(requestIdMiddleware);

  if (env.NODE_ENV !== 'test') {
    app.use(createHttpLogger(logger));
  }

  app.use(helmet());
  const allowedOrigins = env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, ERROR_CODES.FORBIDDEN, 'Origin không được phép bởi CORS'));
      },
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '6mb' }));

  const rateLimiters = createRateLimiters({ enabled: env.RATE_LIMIT_ENABLED });

  const tokenService = new TokenService(env);
  const authRepo = new AuthRepository(prisma);
  const authService = new AuthService(authRepo, tokenService);
  const authenticate = createAuthenticateMiddleware(tokenService, (userId) =>
    authService.assertActiveUser(userId)
  );
  const authController = new AuthController(authService, env);

  app.use('/api/v1/health', createHealthRouter(prisma));
  app.use(
    '/api/v1/auth',
    createAuthRouter({
      controller: authController,
      authenticate,
      authLimiter: rateLimiters.authLimiter,
    })
  );

  app.use((req, _res, next) => {
    next(
      new AppError(
        404,
        ERROR_CODES.NOT_FOUND,
        \`Không tìm thấy đường dẫn \${req.method} \${req.originalUrl}\`
      )
    );
  });

  app.use(createErrorHandler(logger, env.NODE_ENV === 'production'));

  return app;
}
`,
  'utf8'
);

await writeFile(
  path.join(outDir, 'apps/api/src/server.ts'),
  `import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { loadEnv } from './core/config/env.js';
import { createPrismaClient } from './core/db/prisma.js';
import { createLogger } from './core/http/logger.js';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const prisma = createPrismaClient({
  logQueries: env.NODE_ENV === 'development',
  logger,
});

const app = createApp({ env, prisma, logger });

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Starter API server started');
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down Starter API server');
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
`,
  'utf8'
);

await writeFile(
  path.join(outDir, 'apps/api/package.json'),
  JSON.stringify(
    {
      name: '@starter/api',
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        dev: 'tsx watch src/server.ts',
        build: 'tsc -p tsconfig.json',
        typecheck: 'tsc -p tsconfig.json --noEmit',
        start: 'node dist/server.js',
        test: 'vitest run',
        'prisma:generate': 'prisma generate',
        'prisma:migrate': 'prisma migrate dev',
        'prisma:deploy': 'prisma migrate deploy',
      },
      dependencies: {
        '@aws-sdk/client-s3': '^3.782.0',
        '@prisma/client': '^6.5.0',
        '@starter/shared': '*',
        bcryptjs: '^3.0.2',
        'cookie-parser': '^1.4.7',
        cors: '^2.8.5',
        dotenv: '^16.4.7',
        express: '^5.1.0',
        'express-rate-limit': '^7.5.0',
        helmet: '^8.1.0',
        jsonwebtoken: '^9.0.2',
        pino: '^9.6.0',
        'pino-http': '^10.4.0',
        zod: '^3.24.2',
      },
      devDependencies: {
        '@types/cookie-parser': '^1.4.8',
        '@types/cors': '^2.8.17',
        '@types/express': '^5.0.1',
        '@types/jsonwebtoken': '^9.0.9',
        '@types/node': '^22.13.10',
        '@types/supertest': '^6.0.3',
        prisma: '^6.5.0',
        supertest: '^7.1.0',
        tsx: '^4.19.3',
        typescript: '^5.8.2',
        vitest: '^3.0.8',
      },
    },
    null,
    2
  ) + '\n',
  'utf8'
);

await writeFile(
  path.join(outDir, 'package.json'),
  JSON.stringify(
    {
      name: 'starter-base-monorepo',
      version: '1.0.0',
      private: true,
      workspaces: ['apps/*', 'packages/*'],
      scripts: {
        'dev:api': 'npm --workspace=@starter/api run dev',
        build: 'npm --workspace=@starter/shared run build && npm --workspace=@starter/api run build',
        typecheck:
          'npm --workspace=@starter/shared run typecheck && npm --workspace=@starter/api run typecheck',
        test: 'npm --workspace=@starter/api run test',
      },
    },
    null,
    2
  ) + '\n',
  'utf8'
);

// 3) Tạo schema.prisma sạch chỉ giữ Auth (User + RefreshToken)
await writeFile(
  path.join(outDir, 'apps/api/prisma/schema.prisma'),
  `generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Role {
  USER
  ADMIN
}

model User {
  id           String   @id @default(uuid())
  email        String   @unique
  passwordHash String   @map("password_hash")
  name         String
  role         Role     @default(USER)
  isActive     Boolean  @default(true) @map("is_active")
  createdAt    DateTime @default(now()) @map("created_at")
  updatedAt    DateTime @updatedAt @map("updated_at")

  refreshTokens RefreshToken[]

  @@map("users")
}

model RefreshToken {
  id        String    @id @default(uuid())
  tokenHash String    @unique @map("token_hash")
  userId    String    @map("user_id")
  user      User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  expiresAt DateTime  @map("expires_at")
  revokedAt DateTime? @map("revoked_at")
  userAgent String?   @map("user_agent")
  ipAddress String?   @map("ip_address")
  createdAt DateTime  @default(now()) @map("created_at")

  @@index([userId])
  @@index([expiresAt])
  @@map("refresh_tokens")
}
`,
  'utf8'
);

// 4) Copy packages/shared phần core (api.ts + auth.ts)
await cp(
  path.join(rootDir, 'packages/shared/src/api.ts'),
  path.join(outDir, 'packages/shared/src/api.ts')
);
await cp(
  path.join(rootDir, 'packages/shared/src/auth.ts'),
  path.join(outDir, 'packages/shared/src/auth.ts')
);
await cp(
  path.join(rootDir, 'packages/shared/tsconfig.json'),
  path.join(outDir, 'packages/shared/tsconfig.json')
);
await writeFile(
  path.join(outDir, 'packages/shared/src/index.ts'),
  `export * from './api.js';\nexport * from './auth.js';\n`,
  'utf8'
);
await writeFile(
  path.join(outDir, 'packages/shared/package.json'),
  JSON.stringify(
    {
      name: '@starter/shared',
      version: '1.0.0',
      private: true,
      type: 'module',
      main: './dist/index.js',
      types: './dist/index.d.ts',
      exports: {
        '.': { types: './dist/index.d.ts', default: './dist/index.js' },
        './api': { types: './dist/api.d.ts', default: './dist/api.js' },
        './auth': { types: './dist/auth.d.ts', default: './dist/auth.js' },
      },
      scripts: {
        build: 'tsc -p tsconfig.json',
        typecheck: 'tsc -p tsconfig.json --noEmit',
      },
      dependencies: { zod: '^3.24.2' },
      devDependencies: { typescript: '^5.8.2' },
    },
    null,
    2
  ) + '\n',
  'utf8'
);

// 5) Copy infra configs
await cp(path.join(rootDir, 'docker-compose.yml'), path.join(outDir, 'docker-compose.yml'));
await cp(path.join(rootDir, '.env.example'), path.join(outDir, '.env.example'));
await cp(path.join(rootDir, '.gitignore'), path.join(outDir, '.gitignore'));
await mkdir(path.join(outDir, 'apps/api/tests'), { recursive: true });
await writeFile(path.join(outDir, 'apps/api/tests/health.test.ts'),
  `import express from 'express';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { createHealthRouter } from '../src/modules/health/health.routes.js';

it('reports database health', async () => {
  const db = { $queryRaw: vi.fn().mockResolvedValue([{ ok: 1 }]) };
  const app = express().use('/health', createHealthRouter(db as unknown as PrismaClient));
  const response = await request(app).get('/health');
  expect(response.status).toBe(200);
  expect(response.body.data.database).toBe('up');
  expect(db.$queryRaw).toHaveBeenCalledOnce();
});
`
);
await writeFile(path.join(outDir, '.github/workflows/ci.yml'),
  `name: Starter CI
on: [push, pull_request]
jobs:
  build-and-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '24'
      - run: npm install
      - run: npm --workspace=@starter/api run prisma:generate
      - run: npm run build
      - run: npm run typecheck
      - run: npm test
`
);

console.log(`Đã xuất Starter Base sạch (không chứa domain đồ thị) tại: ${outDir}`);
