-- CreateEnum
CREATE TYPE "Role" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "GraphInputFormat" AS ENUM ('TXT_EDGE_LIST', 'CSV', 'JSON');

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

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_graphs" ADD CONSTRAINT "user_graphs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_graphs" ADD CONSTRAINT "user_graphs_graph_blob_id_fkey" FOREIGN KEY ("graph_blob_id") REFERENCES "graph_blobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
