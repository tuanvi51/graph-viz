import { LIMITS } from '../config/limits.js';

export function createMessageChannelScheduler() {
  if (typeof MessageChannel !== 'undefined') {
    const channel = new MessageChannel();
    let pending = null;
    channel.port1.onmessage = () => {
      const cb = pending;
      pending = null;
      if (cb) cb();
    };
    return {
      schedule(cb) {
        pending = cb;
        channel.port2.postMessage(null);
      },
      close() {
        pending = null;
        channel.port1.onmessage = null;
        channel.port1.close?.();
        channel.port2.close?.();
      },
    };
  }

  let timerId = null;
  return {
    schedule(cb) {
      timerId = setTimeout(() => {
        timerId = null;
        cb();
      }, 0);
    },
    close() {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    },
  };
}

function estimateSerializedBytes(obj) {
  try {
    return JSON.stringify(obj).length * 2;
  } catch {
    return 256;
  }
}

/**
 * Lõi chạy thuật toán thuần (không phụ thuộc biến toàn cục Worker hay self).
 * Có thể gọi trực tiếp trong Vitest với transport/scheduler/clock giả.
 */
export function startRunnerTask({
  runId,
  algorithm,
  graph,
  params = {},
  limits = LIMITS,
  transport,
  scheduler,
  now = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now(),
  externalSignal = null,
}) {
  const abortController = new AbortController();
  let stopped = false;

  const cancel = () => {
    if (stopped) return;
    abortController.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      abortController.abort();
    } else {
      externalSignal.addEventListener('abort', cancel, { once: true });
    }
  }

  const validation = algorithm.validate
    ? algorithm.validate(graph, params)
    : { ok: true };

  if (!validation.ok) {
    stopped = true;
    transport.postMessage({
      type: 'done',
      runId,
      historyTruncated: false,
      result: {
        status: 'NOT_APPLICABLE',
        algorithmId: algorithm.id,
        params,
        edgeCountAfterDedup: graph.edges.length,
        summaryKey: validation.reasonKey,
        summaryParams: validation.reasonParams || {},
        suggestionKey: validation.suggestionKey || null,
        complexity: algorithm.complexity,
      },
    });
    return { cancel };
  }

  const maxEvents = params.fastMode ? 0 : (limits.MAX_HISTORY_EVENTS ?? LIMITS.MAX_HISTORY_EVENTS);
  const maxBytes = params.fastMode ? 0 : (limits.MAX_HISTORY_BYTES ?? LIMITS.MAX_HISTORY_BYTES);
  const sliceMs = limits.RUNNER_SLICE_MS ?? LIMITS.RUNNER_SLICE_MS;
  const sliceOps = limits.RUNNER_SLICE_OPS ?? LIMITS.RUNNER_SLICE_OPS;
  const chunkMax = limits.CHUNK_MAX_EVENTS ?? LIMITS.CHUNK_MAX_EVENTS;

  const context = {
    recordSteps: !params.fastMode && maxEvents > 0,
    signal: abortController.signal,
    limits,
    now,
    opsSinceYield: 0,
  };

  const runStartMs = now();
  let iterator;
  try {
    iterator = algorithm.run(graph, params, context);
  } catch (err) {
    stopped = true;
    transport.postMessage({
      type: 'error',
      runId,
      message: err?.message || 'Lỗi khởi tạo thuật toán.',
    });
    return { cancel };
  }

  let batchId = 0;
  let eventCount = 0;
  let approxHistoryBytes = 0;
  let historyTruncated = false;

  function flushChunk(chunk) {
    if (chunk.length === 0) return;
    batchId += 1;
    transport.postMessage({
      type: 'chunk',
      runId,
      batchId,
      events: chunk,
      historyTruncated,
    });
  }

  function stepSlice() {
    if (stopped) return;
    if (abortController.signal.aborted) {
      stopped = true;
      transport.postMessage({ type: 'cancelled', runId });
      return;
    }

    const sliceStart = now();
    let opsInSlice = 0;
    let chunk = [];

    try {
      while (true) {
        if (abortController.signal.aborted) {
          flushChunk(chunk);
          stopped = true;
          transport.postMessage({ type: 'cancelled', runId });
          return;
        }

        const next = iterator.next();
        opsInSlice += 1;

        if (next.done) {
          flushChunk(chunk);
          stopped = true;
          const finalValue =
            next.value && typeof next.value === 'object' && next.value.computeMs === undefined
              ? {
                  ...next.value,
                  computeMs: Number(Math.max(0, now() - runStartMs).toFixed(2)),
                }
              : next.value;
          transport.postMessage({
            type: 'done',
            runId,
            historyTruncated,
            result: finalValue,
          });
          return;
        }

        const yielded = next.value;
        if (yielded && yielded.kind === 'step' && context.recordSteps) {
          const ev = yielded.event;
          const evBytes = estimateSerializedBytes(ev);
          // Ước lượng cả phần snapshot định kỳ (tăng hệ số 1.35 cho snapshot mỗi K=50 bước)
          const projectedBytes = approxHistoryBytes + Math.ceil(evBytes * 1.35);

          if (eventCount + 1 > maxEvents || projectedBytes > maxBytes) {
            context.recordSteps = false;
            historyTruncated = true;
          } else {
            eventCount += 1;
            approxHistoryBytes = projectedBytes;
            chunk.push(ev);
            if (chunk.length >= chunkMax) {
              flushChunk(chunk);
              chunk = [];
            }
          }
        }

        if (opsInSlice >= sliceOps || now() - sliceStart >= sliceMs) {
          flushChunk(chunk);
          scheduler.schedule(stepSlice);
          return;
        }
      }
    } catch (err) {
      flushChunk(chunk);
      stopped = true;
      if (abortController.signal.aborted) {
        transport.postMessage({ type: 'cancelled', runId });
      } else {
        transport.postMessage({
          type: 'error',
          runId,
          message: err?.message || 'Lỗi khi chạy thuật toán.',
        });
      }
    }
  }

  scheduler.schedule(stepSlice);
  return { cancel };
}
