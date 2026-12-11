const API_BASE = '/api/v1';

let accessToken = null;
let refreshPromise = null;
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

export async function refreshAccessSession() {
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
      setAccessToken(null);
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
  });

  return refreshPromise;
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

  let res = await execute();

  const skipRefresh =
    !retryOnAuthError ||
    path === '/auth/login' ||
    path === '/auth/register' ||
    path === '/auth/refresh';

  if (res.status === 401 && !skipRefresh && accessToken) {
    try {
      await refreshAccessSession();
      res = await execute();
    } catch (err) {
      setAccessToken(null);
      if (!suppressExpiredEvent && !(err instanceof ApiOfflineError)) {
        sessionExpiredListener?.();
      }
      throw err;
    }
  }

  const payload = await parseJsonSafe(res);
  if (!res.ok || !payload?.success) {
    throw new ApiError(
      res.status,
      payload?.error?.code || 'API_ERROR',
      payload?.error?.message || `Lỗi máy chủ (${res.status})`,
      payload?.error?.details || null
    );
  }

  return {
    data: payload.data,
    meta: payload.meta || null,
  };
}
