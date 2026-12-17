import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  ApiOfflineError,
  apiRequest,
  getAccessToken,
  refreshAccessSession,
  setAccessToken,
  setSessionExpiredListener,
} from '../src/services/apiClient.js';
import { tryRestoreSession } from '../src/services/authService.js';
import {
  downloadServerJobResult,
  subscribeServerJobProgress,
} from '../src/services/jobService.js';

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('Frontend auth session lifecycle & services', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    setAccessToken(null);
    setSessionExpiredListener(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setAccessToken(null);
    setSessionExpiredListener(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('clears accessToken and invokes sessionExpiredListener once when downloadServerJobResult hits 401 and refresh returns 401', async () => {
    setAccessToken('TOKEN_1');
    const expiredListener = vi.fn();
    setSessionExpiredListener(expiredListener);

    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('/download')) {
        return jsonResponse(401, {
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Token expired' },
        });
      }
      if (String(url).endsWith('/auth/refresh')) {
        return jsonResponse(401, {
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Refresh expired' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    globalThis.fetch = fetchMock;

    await expect(downloadServerJobResult('j1', 'json')).rejects.toMatchObject({
      status: 401,
    });

    expect(getAccessToken()).toBeNull();
    expect(expiredListener).toHaveBeenCalledTimes(1);
  });

  it('clears accessToken, invokes sessionExpiredListener once, and exits cleanly when subscribeServerJobProgress hits 401 and refresh returns 401', async () => {
    setAccessToken('TOKEN_1');
    const expiredListener = vi.fn();
    setSessionExpiredListener(expiredListener);
    const onProgress = vi.fn();
    const onError = vi.fn();

    let sseCalls = 0;
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('/events')) {
        sseCalls += 1;
        return jsonResponse(401, {
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Token expired' },
        });
      }
      if (String(url).endsWith('/auth/refresh')) {
        return jsonResponse(401, {
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Refresh expired' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    globalThis.fetch = fetchMock;

    const unsubscribe = subscribeServerJobProgress('j1', onProgress, onError);

    await vi.waitFor(() => {
      expect(expiredListener).toHaveBeenCalledTimes(1);
    });
    // Allow microtasks from async IIFE to settle
    await new Promise((r) => setTimeout(r, 20));

    expect(getAccessToken()).toBeNull();
    expect(sseCalls).toBe(1);
    expect(onProgress).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('does NOT invoke sessionExpiredListener when guest tryRestoreSession receives 401 on /auth/refresh', async () => {
    const expiredListener = vi.fn();
    setSessionExpiredListener(expiredListener);

    globalThis.fetch = vi.fn(async (url) => {
      if (String(url).endsWith('/auth/refresh')) {
        return jsonResponse(401, {
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'No refresh cookie' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await tryRestoreSession();
    expect(result).toEqual({ status: 'guest', user: null });
    expect(getAccessToken()).toBeNull();
    expect(expiredListener).not.toHaveBeenCalled();
  });

  it('preserves accessToken and does NOT invoke sessionExpiredListener when /auth/refresh returns 429 or 503', async () => {
    for (const status of [429, 503]) {
      setAccessToken('TOKEN_1');
      const expiredListener = vi.fn();
      setSessionExpiredListener(expiredListener);

      globalThis.fetch = vi.fn(async (url) => {
        if (String(url).endsWith('/graphs')) {
          return jsonResponse(401, {
            success: false,
            error: { code: 'UNAUTHORIZED', message: 'Expired access token' },
          });
        }
        if (String(url).endsWith('/auth/refresh')) {
          return jsonResponse(status, {
            success: false,
            error: { code: 'TRANSIENT_ERROR', message: 'Busy' },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      await expect(apiRequest('/graphs')).rejects.toMatchObject({ status });
      expect(getAccessToken()).toBe('TOKEN_1');
      expect(expiredListener).not.toHaveBeenCalled();
    }
  });

  it('preserves accessToken and does NOT invoke sessionExpiredListener on network offline during refresh', async () => {
    setAccessToken('TOKEN_1');
    const expiredListener = vi.fn();
    setSessionExpiredListener(expiredListener);

    globalThis.fetch = vi.fn(async (url) => {
      if (String(url).endsWith('/graphs')) {
        return jsonResponse(401, {
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Expired access token' },
        });
      }
      if (String(url).endsWith('/auth/refresh')) {
        throw new TypeError('Network failure');
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(apiRequest('/graphs')).rejects.toBeInstanceOf(ApiOfflineError);
    expect(getAccessToken()).toBe('TOKEN_1');
    expect(expiredListener).not.toHaveBeenCalled();
  });

  it('retries staggered parallel 401 directly with TOKEN_2 without issuing a second /auth/refresh', async () => {
    setAccessToken('TOKEN_1');
    let refreshCount = 0;
    let releaseCall2FirstResponse;
    const call2FirstResponseGate = new Promise((resolve) => {
      releaseCall2FirstResponse = resolve;
    });

    let call1Attempts = 0;
    let call2Attempts = 0;

    globalThis.fetch = vi.fn(async (url, init) => {
      const auth = init?.headers?.Authorization;
      if (String(url).endsWith('/auth/refresh')) {
        refreshCount += 1;
        return jsonResponse(200, {
          success: true,
          data: { accessToken: 'TOKEN_2', user: { id: 'u1' } },
        });
      }
      if (String(url).endsWith('/first')) {
        call1Attempts += 1;
        if (auth === 'Bearer TOKEN_1') {
          return jsonResponse(401, { success: false, error: { code: 'UNAUTHORIZED', message: 'Expired' } });
        }
        return jsonResponse(200, { success: true, data: { ok: 'first', token: auth } });
      }
      if (String(url).endsWith('/second')) {
        call2Attempts += 1;
        if (auth === 'Bearer TOKEN_1') {
          // Hold call #2's initial 401 until call #1 has finished refreshing TOKEN_1 -> TOKEN_2
          await call2FirstResponseGate;
          return jsonResponse(401, { success: false, error: { code: 'UNAUTHORIZED', message: 'Expired' } });
        }
        return jsonResponse(200, { success: true, data: { ok: 'second', token: auth } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const p1 = apiRequest('/first');
    const p2 = apiRequest('/second');

    const r1 = await p1;
    expect(r1.data).toEqual({ ok: 'first', token: 'Bearer TOKEN_2' });
    expect(getAccessToken()).toBe('TOKEN_2');
    expect(refreshCount).toBe(1);

    // Now let call #2 receive its 401 (after TOKEN_2 is already active)
    releaseCall2FirstResponse();
    const r2 = await p2;

    expect(r2.data).toEqual({ ok: 'second', token: 'Bearer TOKEN_2' });
    expect(refreshCount).toBe(1);
    expect(call1Attempts).toBe(2);
    expect(call2Attempts).toBe(2);
  });

  it('notifies sessionExpiredListener once if concurrent refreshAccessSession calls include suppressExpiredEvent: false', async () => {
    setAccessToken('TOKEN_1');
    const expiredListener = vi.fn();
    setSessionExpiredListener(expiredListener);

    let refreshCount = 0;
    globalThis.fetch = vi.fn(async (url) => {
      if (String(url).endsWith('/auth/refresh')) {
        refreshCount += 1;
        await new Promise((r) => setTimeout(r, 10));
        return jsonResponse(401, {
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Expired' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const [res1, res2] = await Promise.allSettled([
      refreshAccessSession({ suppressExpiredEvent: true }),
      refreshAccessSession({ suppressExpiredEvent: false }),
    ]);

    expect(res1.status).toBe('rejected');
    expect(res2.status).toBe('rejected');
    expect(res1.reason).toBeInstanceOf(ApiError);
    expect(refreshCount).toBe(1);
    expect(getAccessToken()).toBeNull();
    expect(expiredListener).toHaveBeenCalledTimes(1);
  });

  it('defers URL.revokeObjectURL in downloadServerJobResult', async () => {
    vi.useFakeTimers();
    setAccessToken('TOKEN_1');

    const anchor = {
      href: '',
      download: '',
      click: vi.fn(),
      remove: vi.fn(),
    };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { appendChild: vi.fn() },
    });

    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-url');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    globalThis.fetch = vi.fn(async () =>
      new Response('{"ok":true}', {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Disposition': 'attachment; filename="job-1.json"',
        },
      })
    );

    await downloadServerJobResult('j1', 'json');

    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');

    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });
});
