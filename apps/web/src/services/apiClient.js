const API_BASE = '/api/v1';

let accessToken = null;
let refreshPromise = null;
let flightWantsExpiredNotify = false;
let sessionExpiredListener = null;

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ApiOfflineError extends Error {
  constructor(message = 'Không thể kết nối tới máy chủ API') {
    super(message);
    this.name = 'ApiOfflineError';
  }
}

export function setAccessToken(token) {
  accessToken = token || null;
}

export function getAccessToken() {
  return accessToken;
}

export function setSessionExpiredListener(fn) {
  sessionExpiredListener = typeof fn === 'function' ? fn : null;
}

async function parseJsonSafe(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function refreshAccessSession({ suppressExpiredEvent = false } = {}) {
  if (!suppressExpiredEvent) {
    flightWantsExpiredNotify = true;
  }
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    let res;
    try {
      res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch {
      throw new ApiOfflineError();
    }

    const payload = await parseJsonSafe(res);
    if (!res.ok || !payload?.success) {
      if (res.status === 401 || res.status === 403) {
        setAccessToken(null);
        if (flightWantsExpiredNotify) {
          sessionExpiredListener?.();
        }
      }
      throw new ApiError(
        res.status,
        payload?.error?.code || 'UNAUTHORIZED',
        payload?.error?.message || 'Phiên đăng nhập đã hết hạn',
        payload?.error?.details || null
      );
    }

    setAccessToken(payload.data.accessToken);
    return payload.data;
  })().finally(() => {
    refreshPromise = null;
    flightWantsExpiredNotify = false;
  });

  return refreshPromise;
}

export async function executeWithAuthRefresh(
  execute,
  { retryOnAuthError = true, suppressExpiredEvent = false } = {}
) {
  const usedToken = accessToken;
  let res = await execute();

  if (res.status === 401 && retryOnAuthError && usedToken) {
    if (accessToken && accessToken !== usedToken) {
      res = await execute();
    } else if (accessToken === usedToken) {
      await refreshAccessSession({ suppressExpiredEvent });
      res = await execute();
    }
  }

  return res;
}

export async function apiRequest(path, options = {}) {
  const {
    method = 'GET',
    body,
    headers = {},
    retryOnAuthError = true,
    suppressExpiredEvent = false,
  } = options;

  const execute = async () => {
    const reqHeaders = { ...headers };
    if (body !== undefined && !(body instanceof FormData)) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    if (accessToken) {
      reqHeaders.Authorization = `Bearer ${accessToken}`;
    }

    try {
      return await fetch(`${API_BASE}${path}`, {
        method,
        credentials: 'include',
        headers: reqHeaders,
        body:
          body === undefined
            ? undefined
            : body instanceof FormData
              ? body
              : JSON.stringify(body),
      });
    } catch {
      throw new ApiOfflineError();
    }
  };

  const skipRefresh =
    !retryOnAuthError ||
    path === '/auth/login' ||
    path === '/auth/register' ||
    path === '/auth/refresh';

  const res = await executeWithAuthRefresh(execute, {
    retryOnAuthError: !skipRefresh,
    suppressExpiredEvent,
  });

  const payload = await parseJsonSafe(res);
  if (!res.ok || !payload?.success) {
    const baseMsg = payload?.error?.message || `Lỗi máy chủ (${res.status})`;
    const firstDetail = Array.isArray(payload?.error?.details)
      ? payload.error.details[0]?.message
      : null;
    const fullMsg =
      firstDetail && !baseMsg.includes(firstDetail) ? `${baseMsg}: ${firstDetail}` : baseMsg;
    throw new ApiError(
      res.status,
      payload?.error?.code || 'API_ERROR',
      fullMsg,
      payload?.error?.details || null
    );
  }

  return {
    data: payload.data,
    meta: payload.meta || null,
  };
}
