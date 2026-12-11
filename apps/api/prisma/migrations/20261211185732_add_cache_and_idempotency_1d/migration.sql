-- CreateEnum
CREATE TYPE "CacheScope" AS ENUM ('SHARED', 'PRIVATE');

-- AlterTable
ALTER TABLE "computation_jobs" ADD COLUMN     "cache_id" TEXT,
ADD COLUMN     "cache_scope" "CacheScope" NOT NULL DEFAULT 'SHARED';

-- AlterTable
ALTER TABLE "graph_blobs" ADD COLUMN     "has_negative_edge" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "computation_caches" (
    "id" TEXT NOT NULL,
    "cache_key" TEXT NOT NULL,
    "scope" "CacheScope" NOT NULL DEFAULT 'SHARED',
    "owner_user_id" TEXT,
    "graph_blob_id" TEXT NOT NULL,
    "algorithm_id" TEXT NOT NULL,
    "params_hash" TEXT NOT NULL,
    "algo_version" INTEGER NOT NULL DEFAULT 1,
    "summary_json" JSONB NOT NULL,
    "preview_subgraph_json" JSONB,
    "output_storage_key" TEXT,
    "compute_time_ms" INTEGER NOT NULL,
    "last_accessed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "computation_caches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "response_status" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,
    "resource_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "computation_caches_cache_key_key" ON "computation_caches"("cache_key");

-- CreateIndex
CREATE INDEX "computation_caches_graph_blob_id_algorithm_id_idx" ON "computation_caches"("graph_blob_id", "algorithm_id");

-- CreateIndex
CREATE INDEX "computation_caches_scope_owner_user_id_idx" ON "computation_caches"("scope", "owner_user_id");

-- CreateIndex
CREATE INDEX "computation_caches_expires_at_idx" ON "computation_caches"("expires_at");

-- CreateIndex
CREATE INDEX "computation_caches_last_accessed_at_idx" ON "computation_caches"("last_accessed_at");

-- CreateIndex
CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_records_user_id_operation_key_key" ON "idempotency_records"("user_id", "operation", "key");

-- AddForeignKey
ALTER TABLE "computation_caches" ADD CONSTRAINT "computation_caches_graph_blob_id_fkey" FOREIGN KEY ("graph_blob_id") REFERENCES "graph_blobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "computation_jobs" ADD CONSTRAINT "computation_jobs_cache_id_fkey" FOREIGN KEY ("cache_id") REFERENCES "computation_caches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
