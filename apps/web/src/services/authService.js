import {
  ApiOfflineError,
  apiRequest,
  refreshAccessSession,
  setAccessToken,
} from './apiClient.js';

export async function checkBackendHealth() {
  try {
    const { data } = await apiRequest('/health', { retryOnAuthError: false });
    return { online: data?.status === 'ok', data };
  } catch (err) {
    if (err instanceof ApiOfflineError) {
      return { online: false };
    }
    return { online: false };
  }
}

export async function tryRestoreSession() {
  try {
    const session = await refreshAccessSession({ suppressExpiredEvent: true });
    return { status: 'authenticated', user: session.user };
  } catch (err) {
    if (err instanceof ApiOfflineError || err?.status >= 500) {
      return { status: 'offline', user: null };
    }
    return { status: 'guest', user: null };
  }
}

export async function registerAccount({ email, password, name }) {
  const { data } = await apiRequest('/auth/register', {
    method: 'POST',
    body: { email, password, name },
    retryOnAuthError: false,
  });
  setAccessToken(data.accessToken);
  return data.user;
}

export async function loginAccount({ email, password }) {
  const { data } = await apiRequest('/auth/login', {
    method: 'POST',
    body: { email, password },
    retryOnAuthError: false,
  });
  setAccessToken(data.accessToken);
  return data.user;
}

export async function logoutAccount() {
  try {
    await apiRequest('/auth/logout', {
      method: 'POST',
      retryOnAuthError: false,
      suppressExpiredEvent: true,
    });
  } finally {
    setAccessToken(null);
  }
}
