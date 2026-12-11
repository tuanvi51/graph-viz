import { getAlgorithmById } from '@prj/graph-core/algorithms';
import { createMessageChannelScheduler, startRunnerTask } from './runner.js';

let activeRunId = null;
let activeTask = null;
let scheduler = createMessageChannelScheduler();

self.onmessage = (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'cancel') {
    if (msg.runId === activeRunId && activeTask) {
      activeTask.cancel();
    }
    return;
  }

  if (msg.type === 'start') {
    if (activeTask) {
      activeTask.cancel();
      activeTask = null;
    }
    scheduler.close();
    scheduler = createMessageChannelScheduler();

    activeRunId = msg.runId;
    const algorithm = getAlgorithmById(msg.algorithmId, msg.graph, msg.params);
    if (!algorithm) {
      self.postMessage({
        type: 'error',
        runId: msg.runId,
        message: `Không tìm thấy thuật toán "${msg.algorithmId}".`,
      });
      return;
    }

    activeTask = startRunnerTask({
      runId: msg.runId,
      algorithm,
      graph: msg.graph,
      params: msg.params,
      limits: msg.limits,
      transport: self,
      scheduler,
    });
  }
};
