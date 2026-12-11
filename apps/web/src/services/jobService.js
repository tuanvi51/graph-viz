import {
  ApiError,
  ApiOfflineError,
  apiRequest,
  getAccessToken,
  refreshAccessSession,
} from './apiClient.js';

export async function createServerJob({
  graphId,
  algorithmId,
  params = {},
  cacheScope = 'SHARED',
  idempotencyKey,
}) {
  const key =
    idempotencyKey ||
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

  const { data } = await apiRequest('/jobs', {
    method: 'POST',
    headers: {
      'Idempotency-Key': key,
    },
    body: { graphId, algorithmId, params, cacheScope },
  });
  return data.job;
}

export async function listServerJobs({ cursor, limit = 20, graphId } = {}) {
  const qs = new URLSearchParams();
  qs.set('limit', String(limit));
  if (cursor) qs.set('cursor', cursor);
  if (graphId) qs.set('graphId', graphId);
  const { data, meta } = await apiRequest(`/jobs?${qs.toString()}`);
  return {
    jobs: data.jobs || [],
    nextCursor: meta?.nextCursor || null,
  };
}

export async function getServerJob(id) {
  const { data } = await apiRequest(`/jobs/${encodeURIComponent(id)}`);
  return data.job;
}

export async function cancelServerJob(id) {
  const { data } = await apiRequest(`/jobs/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  });
  return data.job;
}

export async function queryFloydServerPair(id, u, v) {
  const { data } = await apiRequest(
    `/jobs/${encodeURIComponent(id)}/pair?u=${encodeURIComponent(u)}&v=${encodeURIComponent(v)}`
  );
  return data.pair;
}

export async function downloadServerJobResult(id, format = 'json') {
  const fetchFile = () => {
    const token = getAccessToken();
    return fetch(
      `/api/v1/jobs/${encodeURIComponent(id)}/download?format=${encodeURIComponent(format)}`,
      {
        method: 'GET',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
  };

  let res;
  try {
    res = await fetchFile();
    if (res.status === 401 && getAccessToken()) {
      await refreshAccessSession();
      res = await fetchFile();
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiOfflineError();
  }

  if (!res.ok) {
    const text = await res.text();
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
    throw new ApiError(
      res.status,
      payload?.error?.code || 'DOWNLOAD_FAILED',
      payload?.error?.message || `Không tải được file kết quả (${res.status})`
    );
  }

  const disposition = res.headers.get('content-disposition') || '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match?.[1] || `result-${id.slice(0, 8)}.${format}`;
  const blob = await res.blob();

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function subscribeServerJobProgress(jobId, onProgress, onError) {
  const controller = new AbortController();

  (async () => {
    try {
      const openStream = () => {
        const token = getAccessToken();
        return fetch(`/api/v1/jobs/${encodeURIComponent(jobId)}/events`, {
          method: 'GET',
          credentials: 'include',
          signal: controller.signal,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
      };

      let res = await openStream();
      if (res.status === 401 && getAccessToken()) {
        await refreshAccessSession();
        res = await openStream();
      }
      if (!res.ok || !res.body) {
        onError?.(new Error(`SSE error (${res.status})`));
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() || '';
        for (const block of blocks) {
          const dataLine = block
            .split('\n')
            .find((line) => line.startsWith('data:'));
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine.slice(5).trim());
            onProgress?.(payload);
          } catch {
            // ignore malformed SSE chunk
          }
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        onError?.(err);
      }
    }
  })();

  return () => controller.abort();
}
