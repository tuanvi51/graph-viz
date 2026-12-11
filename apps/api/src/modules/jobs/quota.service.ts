import type { PrismaClient } from '@prisma/client';
import type { UserQuotaDto } from '@prj/shared';

export async function getUserQuotaStats(
  prisma: PrismaClient,
  userId: string,
  defaultMaxStorageBytes: bigint,
  defaultMaxConcurrentJobs: number
): Promise<UserQuotaDto> {
  const [quota, activeJobs, userGraphs] = await Promise.all([
    prisma.userQuota.findUnique({ where: { userId } }),
    prisma.computationJob.count({
      where: { userId, status: { in: ['PENDING', 'RUNNING'] } },
    }),
    prisma.userGraph.findMany({
      where: { userId, deletedAt: null },
      select: { graphBlob: { select: { sizeBytes: true } } },
    }),
  ]);

  const usedStorageBytes = userGraphs.reduce(
    (acc, g) => acc + Number(g.graphBlob.sizeBytes),
    0
  );

  return {
    usedStorageBytes,
    maxStorageBytes: Number(quota?.maxStorageBytes ?? defaultMaxStorageBytes),
    activeJobs,
    maxConcurrentJobs: quota?.maxConcurrentJobs ?? defaultMaxConcurrentJobs,
  };
}
