# Hướng Dẫn Sử Dụng Starter Base Cho Dự Án Mới

Sau khi hoàn thiện và kiểm chứng qua V1–V3 trong `PRJ1`, phần lõi hạ tầng có thể trích xuất nhanh bằng lệnh:

```bash
node scripts/export-starter-base.mjs ../my-new-project
```

### Thành phần được trích xuất (sạch domain đồ thị)
- `apps/api/src/core/`:
  - `config/env.ts` (Zod env validation)
  - `db/prisma.ts` (Prisma singleton + SQL dev logging)
  - `errors/` (`AppError`, global `errorHandler` cho Express 5)
  - `http/` (`response.ts`, `requestId.ts`, `logger.ts` Pino, `rateLimit.ts`)
  - `middleware/` (`validate.ts`, `authenticate.ts`, `authorize.ts`)
  - `auth/` (JWT Access + Refresh Rotation + Reuse Detection + `change-password`)
  - `storage/` (`StorageProvider` interface + `LocalDiskStorage` + `S3StorageProvider`)
  - `queue/` (`JobQueue` interface)
- `apps/api/src/modules/health/`, `apps/api/src/app.ts`, `apps/api/src/server.ts`, `apps/api/package.json`, root `package.json`: khung ứng dụng Express 5 tối giản chỉ gắn `/api/v1/health` và `/api/v1/auth`.
- `apps/api/prisma/schema.prisma`: chỉ giữ `User` và `RefreshToken`.
- `packages/shared/src/`: `api.ts` + `auth.ts` (`@starter/shared`).
- `docker-compose.yml`, `.env.example`, `.gitignore`, `.github/workflows/ci.yml`.
