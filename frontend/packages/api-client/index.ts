import type { ApiEnvelope } from '@frontend/packages/types/index';
import { generateIdempotencyKey } from '@frontend/packages/utilities/index';

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, status: number, details?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const SERVER_URL_STORAGE_KEY = 'sros_local_server_url';
export const SERVER_URL_CHANGED_EVENT = 'sros-server-url-changed';

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

function readStoredServerUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = window.localStorage.getItem(SERVER_URL_STORAGE_KEY);
    return saved ? normalizeServerUrl(saved) : '';
  } catch {
    return '';
  }
}

let inMemoryToken: string | null = null;
let configuredBaseUrl = readStoredServerUrl();

export function isCapacitorRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (typeof win.Capacitor?.isNativePlatform === 'function') {
    return win.Capacitor.isNativePlatform();
  }
  return window.location.protocol === 'capacitor:' || (window.location.hostname === 'localhost' && !window.location.port);
}

export function setApiAccessToken(token: string | null): void {
  inMemoryToken = token;
}

export function getApiAccessToken(): string | null {
  return inMemoryToken;
}

export function getLocalServerBaseUrl(): string {
  return configuredBaseUrl;
}

export function setLocalServerBaseUrl(url: string): void {
  const normalized = normalizeServerUrl(url);
  configuredBaseUrl = normalized;
  if (typeof window !== 'undefined') {
    try {
      if (normalized) {
        window.localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
      }
    } catch {
      // Ignore storage failures
    }
    window.dispatchEvent(new CustomEvent(SERVER_URL_CHANGED_EVENT, { detail: { url: normalized } }));
  }
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${configuredBaseUrl}${normalizedPath}`;
}

export function resolveWsUrl(path = '/ws/local'): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (configuredBaseUrl) {
    try {
      const parsed = new URL(configuredBaseUrl);
      const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProtocol}//${parsed.host}${normalizedPath}`;
    } catch {
      // Fall back to window location
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${normalizedPath}`;
}

export async function testLocalServerConnection(
  candidateUrl: string
): Promise<{ ok: boolean; normalizedUrl: string; message: string; setupCompleted?: boolean }> {
  const normalized = normalizeServerUrl(candidateUrl);
  const target = normalized ? `${normalized}/api/v1/system/health` : '/api/v1/system/health';
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch(target, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    const json = (await res.json().catch(() => null)) as ApiEnvelope<{
      status?: string;
      setup_completed?: boolean;
      runtime_engine?: string;
    }> | null;
    if (!res.ok || !json || !json.success) {
      return {
        ok: false,
        normalizedUrl: normalized,
        message: `Server responded with HTTP ${res.status}.`,
      };
    }
    return {
      ok: true,
      normalizedUrl: normalized,
      setupCompleted: Boolean(json.data.setup_completed),
      message: `Connected (${json.data.runtime_engine ?? 'Smart Restaurant OS'}).`,
    };
  } catch (err) {
    return {
      ok: false,
      normalizedUrl: normalized,
      message: err instanceof Error ? err.message : 'Unable to reach local restaurant server.',
    };
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { idempotent?: boolean } = {}
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('Accept', 'application/json');

  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  if (options.idempotent || (method === 'POST' && !headers.has('Idempotency-Key'))) {
    headers.set('Idempotency-Key', generateIdempotencyKey());
  }

  const response = await fetch(resolveApiUrl(path), {
    ...options,
    method,
    headers,
  });

  const json = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;

  if (!response.ok || !json || !json.success) {
    const code = json && !json.success ? json.error.code : `HTTP_${response.status}`;
    const message =
      json && !json.success
        ? json.error.message
        : `Request failed with status ${response.status}`;
    const details = json && !json.success ? json.error.details : undefined;
    throw new ApiClientError(code, message, response.status, details);
  }

  return json.data;
}
