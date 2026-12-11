-- AlterTable
ALTER TABLE "computation_jobs" ADD COLUMN     "preview_subgraph_json" JSONB;

-- CreateTable
CREATE TABLE "user_quotas" (
    "user_id" TEXT NOT NULL,
    "max_storage_bytes" BIGINT NOT NULL DEFAULT 104857600,
    "max_concurrent_jobs" INTEGER NOT NULL DEFAULT 2,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_quotas_pkey" PRIMARY KEY ("user_id")
);

-- AddForeignKey
ALTER TABLE "user_quotas" ADD CONSTRAINT "user_quotas_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
