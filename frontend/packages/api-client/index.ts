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

let inMemoryToken: string | null = null;
let configuredBaseUrl = '';

export function setApiAccessToken(token: string | null): void {
  inMemoryToken = token;
}

export function getApiAccessToken(): string | null {
  return inMemoryToken;
}

export function setLocalServerBaseUrl(url: string): void {
  configuredBaseUrl = url.replace(/\/$/, '');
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

  const response = await fetch(`${configuredBaseUrl}${path}`, {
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
