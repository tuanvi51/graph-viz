import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import type { StorageProvider } from '../../core/storage/StorageProvider.js';
import { purgeUnreferencedGraphBlob } from '../graphs/graphs.repository.js';

/**
 * Chính sách 1: Dọn artifact hết hạn theo artifactExpiresAt / ComputationCache.expiresAt.
 * Đặt outputStorageKey = null để giữ nguyên summaryJson trong lịch sử và chỉ xóa file vật lý khi không còn bản ghi nào trỏ tới.
 */
export async function runArtifactExpiryGc(
  prisma: PrismaClient,
  storage: StorageProvider,
  logger?: Logger
): Promise<{ expiredJobs: number; expiredCaches: number; deletedFiles: number }> {
  const now = new Date();

  const expiredJobsRows = await prisma.computationJob.findMany({
    where: {
      outputStorageKey: { not: null },
      artifactExpiresAt: { lte: now },
    },
    select: { id: true, outputStorageKey: true },
  });

  const expiredCacheRows = await prisma.computationCache.findMany({
    where: {
      outputStorageKey: { not: null },
      expiresAt: { lte: now },
    },
    select: { id: true, outputStorageKey: true },
  });

  const candidateKeys = new Set<string>();
  for (const row of expiredJobsRows) {
    if (row.outputStorageKey) candidateKeys.add(row.outputStorageKey);
  }
  for (const row of expiredCacheRows) {
    if (row.outputStorageKey) candidateKeys.add(row.outputStorageKey);
  }

  if (expiredJobsRows.length > 0) {
    await prisma.computationJob.updateMany({
      where: {
        id: { in: expiredJobsRows.map((r) => r.id) },
        artifactExpiresAt: { lte: now },
      },
      data: { outputStorageKey: null },
    });
  }

  if (expiredCacheRows.length > 0) {
    await prisma.computationCache.updateMany({
      where: {
        id: { in: expiredCacheRows.map((r) => r.id) },
        expiresAt: { lte: now },
      },
      data: { outputStorageKey: null },
    });
  }

  let deletedFiles = 0;
  for (const key of candidateKeys) {
    const [jobRefs, cacheRefs] = await Promise.all([
      prisma.computationJob.count({ where: { outputStorageKey: key } }),
      prisma.computationCache.count({ where: { outputStorageKey: key } }),
    ]);

    if (jobRefs === 0 && cacheRefs === 0) {
      await storage.delete(key);
      deletedFiles += 1;
    }
  }

  if (deletedFiles > 0) {
    logger?.info(
      { expiredJobs: expiredJobsRows.length, expiredCaches: expiredCacheRows.length, deletedFiles },
      'Artifact expiry GC completed'
    );
  }

  return {
    expiredJobs: expiredJobsRows.length,
    expiredCaches: expiredCacheRows.length,
    deletedFiles,
  };
}

/**
 * Chính sách 2: Dọn file mồ côi (Orphan GC) quá thời gian ân hạn không còn được bất kỳ bảng nào tham chiếu.
 */
export async function runOrphanFileGc(
  prisma: PrismaClient,
  storage: StorageProvider,
  minAgeMs = 24 * 60 * 60 * 1000,
  logger?: Logger
): Promise<{ scanned: number; deleted: number }> {
  if (!storage.listFiles) {
    return { scanned: 0, deleted: 0 };
  }

  const files = await storage.listFiles();
  const cutoff = Date.now() - minAgeMs;
  const fileByKey = new Map(files.map((f) => [f.storageKey, f]));

  const unreferencedBlobs = await prisma.graphBlob.findMany({
    where: {
      userGraphs: { none: { deletedAt: null } },
      jobs: { none: {} },
      caches: { none: {} },
    },
    select: { id: true, storageKey: true, graphHash: true },
  });

  for (const blob of unreferencedBlobs) {
    const fileEntry = fileByKey.get(blob.storageKey);
    if (fileEntry && fileEntry.mtimeMs > cutoff) {
      continue;
    }
    await purgeUnreferencedGraphBlob(prisma, blob.id, blob.graphHash);
  }

  const oldFiles = files.filter((f) => f.mtimeMs <= cutoff);
  if (oldFiles.length === 0) {
    return { scanned: files.length, deleted: 0 };
  }

  const [blobs, userGraphs, jobs, caches] = await Promise.all([
    prisma.graphBlob.findMany({ select: { storageKey: true } }),
    prisma.userGraph.findMany({
      where: { labelMapStorageKey: { not: null }, deletedAt: null },
      select: { labelMapStorageKey: true },
    }),
    prisma.computationJob.findMany({
      where: {
        OR: [{ outputStorageKey: { not: null } }, { labelMapStorageKey: { not: null } }],
      },
      select: { outputStorageKey: true, labelMapStorageKey: true },
    }),
    prisma.computationCache.findMany({
      where: { outputStorageKey: { not: null } },
      select: { outputStorageKey: true },
    }),
  ]);

  const referenced = new Set<string>();
  for (const b of blobs) referenced.add(b.storageKey);
  for (const ug of userGraphs) {
    if (ug.labelMapStorageKey) referenced.add(ug.labelMapStorageKey);
  }
  for (const j of jobs) {
    if (j.outputStorageKey) referenced.add(j.outputStorageKey);
    if (j.labelMapStorageKey) referenced.add(j.labelMapStorageKey);
  }
  for (const c of caches) {
    if (c.outputStorageKey) referenced.add(c.outputStorageKey);
  }

  let deleted = 0;
  for (const file of oldFiles) {
    if (!referenced.has(file.storageKey)) {
      await storage.delete(file.storageKey);
      deleted += 1;
    }
  }

  if (deleted > 0) {
    logger?.info({ scanned: files.length, deleted }, 'Orphan file GC completed');
  }

  return { scanned: files.length, deleted };
}
