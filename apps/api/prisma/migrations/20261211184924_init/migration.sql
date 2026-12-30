-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "GraphInputFormat" AS ENUM ('TXT_EDGE_LIST', 'CSV', 'JSON');

-- CreateEnum
CREATE TYPE "CacheScope" AS ENUM ('SHARED', 'PRIVATE');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'USER',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_quotas" (
    "user_id" TEXT NOT NULL,
    "max_storage_bytes" BIGINT NOT NULL DEFAULT 104857600,
    "max_concurrent_jobs" INTEGER NOT NULL DEFAULT 2,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_quotas_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "user_agent" TEXT,
    "ip_address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "graph_blobs" (
    "id" TEXT NOT NULL,
    "graph_hash" TEXT NOT NULL,
    "directed" BOOLEAN NOT NULL,
    "weighted" BOOLEAN NOT NULL,
    "has_negative_edge" BOOLEAN NOT NULL DEFAULT false,
    "vertex_count" INTEGER NOT NULL,
    "edge_count" INTEGER NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "graph_blobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_graphs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "graph_blob_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "original_filename" TEXT,
    "input_format" "GraphInputFormat" NOT NULL DEFAULT 'TXT_EDGE_LIST',
    "label_map_storage_key" TEXT,
    "metadata" JSONB,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_graphs_pkey" PRIMARY KEY ("id")
);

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
CREATE TABLE "computation_jobs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "user_graph_id" TEXT,
    "graph_blob_id" TEXT NOT NULL,
    "cache_id" TEXT,
    "cache_scope" "CacheScope" NOT NULL DEFAULT 'SHARED',
    "label_map_storage_key" TEXT,
    "output_storage_key" TEXT,
    "artifact_expires_at" TIMESTAMP(3),
    "requested_algorithm_id" TEXT NOT NULL,
    "resolved_algorithm_id" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "cache_hit" BOOLEAN NOT NULL DEFAULT false,
    "summary_json" JSONB,
    "preview_subgraph_json" JSONB,
    "error_code" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "computation_jobs_pkey" PRIMARY KEY ("id")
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
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_idx" ON "refresh_tokens"("user_id");

-- CreateIndex
CREATE INDEX "refresh_tokens_expires_at_idx" ON "refresh_tokens"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "graph_blobs_graph_hash_key" ON "graph_blobs"("graph_hash");

-- CreateIndex
CREATE INDEX "user_graphs_user_id_created_at_idx" ON "user_graphs"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "user_graphs_graph_blob_id_idx" ON "user_graphs"("graph_blob_id");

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
CREATE INDEX "computation_jobs_user_id_created_at_idx" ON "computation_jobs"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "computation_jobs_user_id_status_idx" ON "computation_jobs"("user_id", "status");

-- CreateIndex
CREATE INDEX "computation_jobs_status_created_at_idx" ON "computation_jobs"("status", "created_at");

-- CreateIndex
CREATE INDEX "computation_jobs_artifact_expires_at_idx" ON "computation_jobs"("artifact_expires_at");

-- CreateIndex
CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_records_user_id_operation_key_key" ON "idempotency_records"("user_id", "operation", "key");

-- AddForeignKey
ALTER TABLE "user_quotas" ADD CONSTRAINT "user_quotas_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_graphs" ADD CONSTRAINT "user_graphs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_graphs" ADD CONSTRAINT "user_graphs_graph_blob_id_fkey" FOREIGN KEY ("graph_blob_id") REFERENCES "graph_blobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "computation_caches" ADD CONSTRAINT "computation_caches_graph_blob_id_fkey" FOREIGN KEY ("graph_blob_id") REFERENCES "graph_blobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "computation_jobs" ADD CONSTRAINT "computation_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "computation_jobs" ADD CONSTRAINT "computation_jobs_user_graph_id_fkey" FOREIGN KEY ("user_graph_id") REFERENCES "user_graphs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "computation_jobs" ADD CONSTRAINT "computation_jobs_graph_blob_id_fkey" FOREIGN KEY ("graph_blob_id") REFERENCES "graph_blobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "computation_jobs" ADD CONSTRAINT "computation_jobs_cache_id_fkey" FOREIGN KEY ("cache_id") REFERENCES "computation_caches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
