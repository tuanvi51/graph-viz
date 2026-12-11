import { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';

export function createPrismaClient(options?: { logQueries?: boolean; logger?: Logger }): PrismaClient {
  const logQueries = Boolean(options?.logQueries);
  const prisma = new PrismaClient({
    log: logQueries
      ? [
          { emit: 'event', level: 'query' },
          { emit: 'stdout', level: 'warn' },
          { emit: 'stdout', level: 'error' },
        ]
      : [
          { emit: 'stdout', level: 'warn' },
          { emit: 'stdout', level: 'error' },
        ],
  });

  if (logQueries && options?.logger) {
    prisma.$on('query', (event) => {
      options.logger!.debug(
        { durationMs: event.duration, query: event.query },
        'Prisma SQL query'
      );
    });
  }

  return prisma;
}
