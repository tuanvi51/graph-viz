import type { Server } from 'node:http';
import type { JobQueue } from '../queue/JobQueue.js';

export async function drainServer(server: Server, queue: Pick<JobQueue, 'shutdown'>, graceMs: number) {
  const httpClosed = new Promise<void>(resolve => server.close(() => resolve()));
  const forceClose = setTimeout(() => server.closeAllConnections(), graceMs);
  try {
    await Promise.all([httpClosed, queue.shutdown(graceMs)]);
  } finally {
    clearTimeout(forceClose);
  }
}
