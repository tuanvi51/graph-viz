-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED');

-- CreateTable
CREATE TABLE "computation_jobs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "user_graph_id" TEXT,
    "graph_blob_id" TEXT NOT NULL,
    "label_map_storage_key" TEXT,
    "output_storage_key" TEXT,
    "artifact_expires_at" TIMESTAMP(3),
    "requested_algorithm_id" TEXT NOT NULL,
    "resolved_algorithm_id" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "cache_hit" BOOLEAN NOT NULL DEFAULT false,
    "summary_json" JSONB,
    "error_code" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "computation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "computation_jobs_user_id_created_at_idx" ON "computation_jobs"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "computation_jobs_user_id_status_idx" ON "computation_jobs"("user_id", "status");

-- CreateIndex
CREATE INDEX "computation_jobs_status_created_at_idx" ON "computation_jobs"("status", "created_at");

-- CreateIndex
CREATE INDEX "computation_jobs_artifact_expires_at_idx" ON "computation_jobs"("artifact_expires_at");

-- AddForeignKey
ALTER TABLE "computation_jobs" ADD CONSTRAINT "computation_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "computation_jobs" ADD CONSTRAINT "computation_jobs_user_graph_id_fkey" FOREIGN KEY ("user_graph_id") REFERENCES "user_graphs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "computation_jobs" ADD CONSTRAINT "computation_jobs_graph_blob_id_fkey" FOREIGN KEY ("graph_blob_id") REFERENCES "graph_blobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
